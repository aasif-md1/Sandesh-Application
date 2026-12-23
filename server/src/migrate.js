import 'dotenv/config';
import mongoose from 'mongoose';
import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { archiveMessage, historyKey, protect, recover, readArchive } from './history.js';

const json = process.argv.includes('--local');
const apply = process.argv.includes('--apply');
const file = process.env.LOCAL_STORE_PATH || fileURLToPath(new URL('../data/store.json', import.meta.url));
const folder = join(dirname(file), 'backups');
const ejson = mongoose.mongo.BSON.EJSON;
const digest = value => createHash('sha256').update(value).digest('hex');
const byId = rows => rows.map(m => String(m._id)).sort().join(',');
const legacy = row => !row.deleted && !row.delivered && !row.archive && !row.ciphertext;
const payload = row => Buffer.from(JSON.stringify({ text: row.text ?? '', image: row.image ?? null }));

async function migrate() {
  if (!json) {
    if (!process.env.MONGODB_URI) throw new Error('Missing database');
    await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 });
  }
  const db = mongoose.connection.db;
  const original = json && readFileSync(file);
  const store = json && JSON.parse(original);
  const messages = json ? store.messages : await db.collection('messages').find().toArray();
  const rooms = json ? store.rooms : await db.collection('rooms').find().toArray();
  const ids = byId(messages), roomIds = byId(rooms);
  const plan = messages.filter(legacy);
  const affected = new Set(messages.filter(m => legacy(m) || m.archive).map(m => String(m.room)));
  const previews = rooms.filter(r => affected.has(String(r._id)) && r.last?.text &&
    !['Encrypted message', 'Message deleted'].includes(r.last.text));
  const expected = new Map();
  for (const m of messages) {
    if (m.archive?.escrow) readArchive(m, m.archive);
    if (!legacy(m)) continue;
    if (!rooms.some(r => String(r._id) === String(m.room))) throw new Error('Unknown room');
    expected.set(String(m._id), digest(payload(m)));
  }
  console.log({ store: json ? 'JSON' : 'MongoDB', messages: messages.length, rooms: rooms.length,
    pending: plan.length, previews: previews.length, archived: messages.filter(m => m.archive).length });
  if (!apply || (!plan.length && !previews.length)) return;
  mkdirSync(folder, { recursive: true });
  historyKey(true);
  const label = (json ? 'json-' : 'mongo-') + randomUUID();
  const snapshot = json ? original : Buffer.from(ejson.stringify({ messages, rooms }, { relaxed: false }));
  const target = join(folder, label + '.enc');
  writeFileSync(target, protect(snapshot, label), { flag: 'wx', mode: 0o600, flush: true });
  if (!recover(readFileSync(target, 'utf8'), label).equals(snapshot)) throw new Error('Backup failed');
  console.log('Verified encrypted backup', target);

  function verify(after, afterRooms) {
    if (ids !== byId(after) || roomIds !== byId(afterRooms)) throw new Error('Unexpected ID change');
    for (const row of after) {
      if (!expected.has(String(row._id))) continue;
      if (row.text != null || row.image != null || digest(readArchive(row, row.archive)) !== expected.get(String(row._id))) {
        throw new Error('Content mismatch');
      }
    }
    if (afterRooms.some(r => previews.some(p => String(p._id) === String(r._id)) && r.last.text !== 'Encrypted message')) {
      throw new Error('Preview mismatch');
    }
  }

  for (const m of plan) {
    const room = rooms.find(r => String(r._id) === String(m.room));
    const archive = archiveMessage(m, room.members);
    if (json) {
      m.archive = archive;
      delete m.text;
      delete m.image;
    } else {
      const match = { _id: m._id, room: m.room, sender: m.sender, deleted: { $ne: true },
        delivered: { $ne: true }, text: m.text ?? null, image: m.image ?? null, ciphertext: null, archive: null };
      const result = await db.collection('messages').updateOne(match,
        { $set: { archive }, $unset: { text: '', image: '' } });
      if (result.matchedCount !== 1) throw new Error('Message changed during migration');
    }
  }
  for (const room of previews) {
    if (json) room.last.text = 'Encrypted message';
    else {
      const result = await db.collection('rooms').updateOne({ _id: room._id, last: room.last },
        { $set: { 'last.text': 'Encrypted message' } });
      if (result.matchedCount !== 1) throw new Error('Preview changed during migration');
    }
  }
  if (json) {
    const tmp = file + '.' + randomUUID() + '.tmp';
    writeFileSync(tmp, JSON.stringify(store), { flag: 'wx', mode: 0o600, flush: true });
    const staged = JSON.parse(readFileSync(tmp));
    verify(staged.messages, staged.rooms);
    if (!original.equals(readFileSync(file))) throw new Error('JSON file changed');
    renameSync(tmp, file);
    const written = JSON.parse(readFileSync(file));
    verify(written.messages, written.rooms);
  } else verify(await db.collection('messages').find().toArray(), await db.collection('rooms').find().toArray());
  console.log('Verified all original message and room IDs, migrated text, photos and previews.');
}
try { await migrate(); }
catch (error) {
  console.error('History migration stopped.', error.name, error.code || '', error.name === 'Error' ? error.message.slice(0, 90) : '');
  process.exitCode = 1;
} finally { await mongoose.disconnect(); }
