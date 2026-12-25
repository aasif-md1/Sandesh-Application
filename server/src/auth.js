import { createHash, randomBytes } from 'node:crypto';
import { parseCookie } from 'cookie';
import { Session, localMode } from './models.js';

const secure = process.env.VERCEL === '1' || process.env.NODE_ENV === 'production';
const name = secure ? '__Host-sandesh' : 'sandesh_session';
const options = { httpOnly: true, secure, sameSite: 'strict', path: '/' };
const lifetime = 7 * 86400000;
const digest = value => createHash('sha256').update(value).digest('hex');
const sessions = new Map();
const sessionId = headers => {
  const value = parseCookie(headers.cookie || '')[name];
  return value && /^[a-f0-9]{64}$/.test(value) ? digest(value) : null;
};

export async function readSession(headers) {
  const id = sessionId(headers);
  if (!id) return null;
  const row = localMode ? sessions.get(id) : await Session.findById(id).lean();
  if (!['otp', 'password'].includes(row?.provider) || row.expiresAt <= new Date()) return null;
  return { id, provider: row.provider, uid: String(row.uid), expiresAt: row.expiresAt, phoneCurve: row.phoneCurve };
}

// Only after device authentication. Logout and session expiration revoke push too.
export async function bindPhone(id, curve) {
  if (localMode) {
    const session = sessions.get(id);
    if (session) session.phoneCurve = curve;
  } else await Session.updateOne({ _id: id, phoneCurve: { $ne: curve } },
    { $set: { phoneCurve: curve }, $unset: { pushToken: 1 } });
}

// A browser grant survives ordinary logout, but is never a session cookie.
// It contains a hash of a random credential, not a password verifier.
const browserKey = (uid, browser) => 'browser:' + digest(uid + ':' + browser);
export async function saveBrowser(uid, browser, loginHash, wrappedRecovery) {
  const id = browserKey(uid, browser);
  const row = { provider: 'browser', uid, loginHash, wrappedRecovery, expiresAt: new Date(Date.now() + 90 * 86400000) };
  if (localMode) sessions.set(id, row);
  else await Session.updateOne({ _id: id }, { $set: row }, { upsert: true });
}

export async function getBrowser(uid, browser) {
  if (typeof browser !== 'string' || !/^[a-f0-9]{64}$/.test(browser)) return null;
  const id = browserKey(uid, browser);
  const row = localMode ? sessions.get(id) : await Session.findById(id).lean();
  if (row?.provider !== 'browser' || String(row.uid) !== uid || row.expiresAt <= new Date()) return null;
  return row;
}

export async function endSession(req, res) {
  const id = sessionId(req.headers);
  if (id) {
    if (localMode) sessions.delete(id);
    else await Session.deleteOne({ _id: id });
    req.app.get('io').in('session:' + id).disconnectSockets(true);
  }
  res.clearCookie(name, options);
}

export async function revokeSessions(req, res) {
  if (localMode) {
    for (const [id, session] of sessions) if (session.uid === req.uid) sessions.delete(id);
  } else await Session.deleteMany({ uid: req.uid });
  req.app.get('io').in('user:' + req.uid).disconnectSockets(true);
  res.clearCookie(name, options);
}

export async function startSession(req, res, uid, provider) {
  await endSession(req, res);
  const token = randomBytes(32).toString('hex');
  const row = { _id: digest(token), uid, provider, expiresAt: new Date(Date.now() + lifetime) };
  if (localMode) {
    for (const [id, session] of sessions) if (session.expiresAt <= new Date()) sessions.delete(id);
    sessions.set(row._id, row);
  } else await Session.create(row);
  res.cookie(name, token, { ...options, maxAge: lifetime });
}

export const unlockTag = session => digest('sandesh-local-cache:' + session.id);

export async function requireAuth(req, res, next) {
  try {
    const session = await readSession(req.headers);
    const expected = req.get('X-Sandesh-User');
    if (!session || (expected && expected !== session.uid)) {
      return res.status(401).json({ message: 'Please sign in again.' });
    }
    req.uid = session.uid;
    req.sessionId = session.id;
    req.phoneCurve = session.phoneCurve;
    req.loginProvider = session.provider;
    req.unlockTag = unlockTag(session);
    // A distinct binding for reloads. Unlike the signing tag, this is never saved in IndexedDB.
    req.resumeTag = digest('sandesh-reload-v1:' + session.id);
    next();
  } catch (err) { next(err); }
}
