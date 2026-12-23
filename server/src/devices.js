import { randomUUID } from 'node:crypto';
import { User, Room } from './models.js';
import { validId } from './media.js';
import { authorizeDevice, curveId, verifyDevice } from './encryption.js';

const stopped = (res, message, status = 409) => res.status(status).json({ message });
const devicesOf = user => (user.devices || []).map(({ curve, keys, proof, cursor }) => ({ curve, keys, proof, cursor }));

// Compare-and-swap prevents concurrent clients from claiming the same prekey.
async function change(uid, modify) {
  for (let retry = 0; retry < 5; retry++) {
    const user = await User.findById(uid);
    if (!user) return null;
    const devices = devicesOf(user);
    const value = modify(devices);
    if (!value) return null;
    const saved = await User.updateOne({ _id: uid, deviceVersion: user.deviceVersion ?? null },
      { $set: { devices, deviceVersion: randomUUID() } });
    if (saved.matchedCount) return value;
  }
  return null;
}

async function members(req) {
  const id = req.params.id;
  if (!validId(id)) return null;
  const room = await Room.findOne({ _id: id, members: req.uid }).populate('members', 'devices');
  return room?.members;
}

export function attachDevices(api, wrap, limit) {
  api.get('/me/devices', wrap(async (req, res) => {
    const user = await User.findById(req.uid);
    res.json(devicesOf(user).map(d => ({ curve: d.curve, left: d.keys.length - d.cursor })));
  }));

  api.post('/me/devices', limit(30), wrap(async (req, res) => {
    const user = await User.findById(req.uid);
    try {
      await verifyDevice(user, req.body);
      await authorizeDevice(user, req.unlockTag, 'publish', req.body.curve, req.body.proof, req.body.authorization);
    } catch { return stopped(res, 'Cannot verify device.', 400); }
    const { curve, keys, proof } = req.body;
    const saved = await change(req.uid, devices => {
      const idx = devices.findIndex(d => d.curve === curve);
      if (idx >= 0 && devices[idx].proof === proof) return true;
      if (idx < 0 && devices.length >= 5) return false;
      if (idx >= 0 && devices[idx].keys.some(k => keys.includes(k))) return false;
      devices[idx < 0 ? devices.length : idx] = { curve, keys, proof, cursor: 0 };
      return true;
    });
    if (!saved) return stopped(res, 'Device limit reached or keys changed. Check linked devices.');
    const rooms = await Room.find({ members: req.uid }).select('_id');
    if (rooms.length) req.app.get('io').to(rooms.map(r => 'room:' + r.id)).emit('rooms:refresh');
    res.json({ ok: true });
  }));

  api.delete('/me/devices/:curve', limit(20), wrap(async (req, res) => {
    if (!curveId(req.params.curve)) return stopped(res, 'Invalid device.', 400);
    try {
      await authorizeDevice(await User.findById(req.uid), req.unlockTag, 'unlink', req.params.curve, null, req.body?.authorization);
    } catch { return stopped(res, 'Unlock your account before unlinking devices.', 403); }
    const changed = await change(req.uid, devices => {
      const index = devices.findIndex(d => d.curve === req.params.curve);
      if (index < 0) return false;
      devices.splice(index, 1);
      return true;
    });
    if (!changed) return stopped(res, 'Device unavailable.');
    res.json({ ok: true });
  }));

  api.get('/rooms/:id/devices', wrap(async (req, res) => {
    const users = await members(req);
    if (!users) return stopped(res, 'Room unavailable.', 403);
    res.json(users.map(m => ({ uid: String(m._id), devices: devicesOf(m) })));
  }));

  api.post('/rooms/:id/prekeys', limit(180), wrap(async (req, res) => {
    const { curves } = req.body || {};
    if (!Array.isArray(curves) || !curves.length || curves.length > 256 ||
        curves.some(c => !curveId(c)) || new Set(curves).size !== curves.length) {
      return stopped(res, 'Invalid device list.', 400);
    }
    const users = await members(req);
    if (!users) return stopped(res, 'Room unavailable.', 403);
    const owners = new Map(users.flatMap(m => devicesOf(m).map(d => [d.curve, String(m._id)])));
    if (curves.some(c => !owners.has(c))) return stopped(res, 'Devices changed.');
    const output = [];
    for (const curve of curves) {
      const id = owners.get(curve);
      const d = await change(id, devices => {
        const entry = devices.find(d => d.curve === curve);
        if (!entry || entry.cursor >= entry.keys.length) return null;
        const index = entry.cursor++;
        return { curve, index, keys: entry.keys, proof: entry.proof };
      });
      if (!d) return stopped(res, 'A device must reconnect to refresh its one-time keys.');
      if (d.index === 23) req.app.get('io').to('user:' + id).emit('device:refill', curve);
      output.push(d);
    }
    res.json(output);
  }));
}
