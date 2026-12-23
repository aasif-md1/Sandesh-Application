import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { clustered, ephemeral, deliveryWait } from './cloud.js';
import { parseCookie } from 'cookie';
import bcrypt from 'bcryptjs';
import { getBrowser } from './auth.js';
import { User, nextCode } from './models.js';
import { publishableKey, consumeClerkSession } from './clerk.js';
import { mailReady, sendOtp } from './mail.js';

const secure = process.env.VERCEL === '1' || process.env.NODE_ENV === 'production';
const cookie = secure ? '__Host-sandesh-otp' : 'sandesh_otp';
const options = { httpOnly: true, secure, sameSite: 'strict', path: '/' };
const duration = 5 * 60 * 1000;
const cooldown = 60 * 1000;
const secret = clustered ? process.env.OTP_HMAC_KEY : randomBytes(32);
if (clustered && !publishableKey && mailReady() && !secret) throw new Error('Set OTP_HMAC_KEY for shared SMTP');
const random = () => randomBytes(32).toString('hex');
const digest = (id, otp) => createHmac('sha256', secret).update('sandesh-otp:' + id + ':' + otp).digest('hex');
const clean = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const validUsername = username => /^[a-z0-9_]{3,20}$/.test(username);
const gmail = email => email.length <= 254 && /^[a-z0-9]+(?:\.[a-z0-9]+)*@gmail\.com$/.test(email);
const mailbox = email => email.split('@')[0].replaceAll('.', '');
const fail = (res, status, message) => res.status(status).json({ message });
const expired = res => fail(res, 410, 'This verification ended. Start again for a new code.');
const flowId = req => parseCookie(req.headers.cookie || '')[cookie];

const flows = ephemeral('otp');
const reservations = ephemeral('reservation');
const deliveries = new Map();
if (!clustered) setInterval(() => {
  for (const [key, item] of deliveries) if (item.expires <= Date.now()) deliveries.delete(key);
}, 60000).unref();

function localWait(key, now) {
  const current = deliveries.get(key);
  const quota = current?.expires > now ? current : { sent: 0, expires: now + 900000 };
  if (quota.sent >= 5 || quota.next > now) return (quota.sent >= 5 ? quota.expires : quota.next) - now;
  deliveries.set(key, { ...quota, sent: quota.sent + 1, next: now + cooldown });
  return 0;
}

async function dispatch(req, res, details) {
  if (!publishableKey && !mailReady()) return fail(res, 503, 'Email verification is temporarily unavailable. Please try again later.');
  const key = mailbox(details.email);
  const now = Date.now();
  const wait = clustered ? await deliveryWait(key, now, cooldown) : localWait(key, now);
  if (wait > 0) {
    const seconds = Math.ceil(wait / 1000);
    res.set('Retry-After', String(seconds));
    return fail(res, 429, 'Please wait ' + seconds + ' seconds before requesting another code.');
  }
  const id = random();
  // Replacing a challenge immediately retires the previous code for this browser.
  await flows.take(flowId(req));
  // Allow a fresh resend for a short time after the original code expires.
  const flow = { details, startedAt: now, attempts: 5, verifyUntil: now + duration, expires: now + 3 * duration };
  if (!publishableKey) {
    const otp = String(randomInt(1000000)).padStart(6, '0');
    try { await sendOtp(details.email, otp); }
    catch { return fail(res, 503, 'Could not send your code. Check the email address and try again later.'); }
    flow.hash = digest(id, otp);
  }
  await flows.put(id, flow);
  res.cookie(cookie, id, { ...options, maxAge: 3 * duration });
  res.json({ expiresIn: duration / 1000, retryAfter: cooldown / 1000, ...(publishableKey && { provider: 'clerk' }) });
}

// Gmail ignores periods. Match older addresses that predate the canonical index.
async function findMailbox(email) {
  const gmailKey = mailbox(email);
  const existing = await User.findOne({ gmailKey });
  if (existing) return existing;
  const pattern = new RegExp('^' + [...gmailKey].join('\\.?') + '@gmail\\.com$', 'i');
  return User.findOne({ email: pattern });
}

export function attachGmail(api, { wrap, limit, smallBody, signIn }) {
  async function finish(req, res, details) {
    const { mode, username, userCode, email } = details;
    res.locals.authProvider = 'otp';
    const existing = await findMailbox(email);
    if (mode === 'create') {
      if (existing) return fail(res, 409, 'Gmail already registered. Sign in to your existing account.');
      const account = await User.create({
        username, name: username, email, gmailKey: mailbox(email), emailVerifiedAt: new Date(),
        userCode, color: randomInt(6)
      });
      return signIn(req, res, account, 201);
    }
    if (mode === 'link') {
      if (existing && existing.username !== username) return fail(res, 409, 'This Gmail is already registered.');
      const token = random();
      await flows.put(token, { verified: true, details, expires: Date.now() + duration, attempts: 5 });
      res.cookie(cookie, token, { ...options, maxAge: duration });
      return res.status(202).json({ needsLegacyPassword: true });
    }
    if (!existing) return fail(res, 404, 'No Sandesh account found. Create an account or link an old one.');
    if (!existing.googleSubject && !existing.emailVerifiedAt) {
      return fail(res, 409, 'Choose Link old account to verify your previous Sandesh password.');
    }
    if (mode === 'reset') {
      const grant = await getBrowser(existing.id, details.browser);
      res.locals.wrappedRecovery = grant?.wrappedRecovery;
    }
    return signIn(req, res, existing);
  }

  api.get('/config', (_req, res) => res.json(publishableKey ? { emailOtp: true, clerkPublishableKey: publishableKey } : { emailOtp: mailReady() }));
  api.post('/auth/chat-code', limit(20), smallBody, wrap(async (req, res) => {
    const username = clean(req.body?.username);
    if (!validUsername(username)) return fail(res, 400, 'Use 3–20 letters, numbers or underscores.');
    if (await User.findOne({ username })) return fail(res, 409, 'That username is taken. Choose another.');
    const userCode = await nextCode();
    const reservation = random();
    await reservations.put(reservation, { username, userCode, expires: Date.now() + 15 * 60000 });
    res.json({ userCode, reservation });
  }));

  api.post('/auth/firebase', (_req, res) => fail(res, 410, 'Verify the code sent to your Gmail to continue.'));

  const sendLimit = limit(15);
  api.post('/auth/otp/send', sendLimit, smallBody, wrap(async (req, res) => {
    const { mode, reservation } = req.body || {};
    const email = clean(req.body?.email);
    const username = clean(req.body?.username);
    if (!gmail(email)) return fail(res, 400, 'Enter a valid @gmail.com address.');
    if (!['create', 'login', 'reset', 'link'].includes(mode) || req.body?.password !== undefined) {
      return fail(res, 400, 'Invalid sign-in request.');
    }
    const details = { mode, email };
    if (mode === 'reset') {
      if (typeof req.body.browser !== 'string' || !/^[a-f0-9]{64}$/.test(req.body.browser)) return fail(res, 400, 'Invalid browser.');
      details.browser = req.body.browser;
    }
    let held;
    if (mode === 'create') {
      held = await reservations.take(reservation);
      if (!held || held.username !== username) return fail(res, 410, 'Reserve a new chat code and try again.');
      Object.assign(details, { username, userCode: held.userCode });
    }
    if (mode === 'link') {
      if (!validUsername(username)) return fail(res, 400, 'Enter your old Sandesh username.');
      details.username = username;
    }
    try {
      await dispatch(req, res, details);
    } finally { if (held && (!res.headersSent || res.statusCode !== 200)) await reservations.put(reservation, held); }
  }));

  api.post('/auth/otp/resend', sendLimit, wrap(async (req, res) => {
    const id = flowId(req);
    const flow = await flows.take(id);
    if (!flow || flow.verified) return expired(res);
    await dispatch(req, res, flow.details);
    if (res.statusCode === 429) await flows.put(id, flow);
  }));

  api.post('/auth/otp/verify', limit(35), smallBody, wrap(async (req, res) => {
    const id = flowId(req);
    const flow = await flows.take(id);
    if (!flow || flow.verified) return expired(res);
    if (flow.verifyUntil <= Date.now()) {
      await flows.put(id, flow);
      return expired(res);
    }
    const otp = req.body?.otp;
    if (publishableKey) {
      let valid = false;
      try { valid = await consumeClerkSession(req.body?.clerkToken, flow.details.email, flow.startedAt); }
      catch { /* Never log tokens or provider errors containing user data. */ }
      if (flow.verifyUntil <= Date.now()) return expired(res);
      if (!valid) {
        return fail(res, 410, 'Could not confirm this Gmail address. Please request a new code.');
      }
    } else if (typeof otp !== 'string' || !/^\d{6}$/.test(otp) || !timingSafeEqual(Buffer.from(flow.hash, 'hex'), Buffer.from(digest(id, otp), 'hex'))) {
      if (--flow.attempts === 0) return expired(res);
      await flows.put(id, flow);
      return fail(res, 400, 'Incorrect code. ' + flow.attempts + ' attempts left.');
    }
    res.clearCookie(cookie, options);
    return finish(req, res, flow.details);
  }));

  api.post('/auth/otp/link', limit(10), smallBody, wrap(async (req, res) => {
    const id = flowId(req);
    const flow = await flows.take(id);
    if (!flow?.verified) return expired(res);
    const { username, email } = flow.details;
    const old = await User.findOne({ username }).select('+password');
    const password = req.body?.legacyPassword;
    if (!old?.password || old.googleSubject || old.emailVerifiedAt ||
        (gmail(old.email || '') && mailbox(old.email) !== mailbox(email)) ||
        typeof password !== 'string' || !password || Buffer.byteLength(password) > 72 ||
        !await bcrypt.compare(password, old.password)) {
      if (--flow.attempts === 0) return expired(res);
      await flows.put(id, flow);
      return fail(res, 403, 'Check your old Sandesh password and use your registered Gmail if applicable.');
    }
    if (flow.expires <= Date.now()) return expired(res);
    const result = await User.updateOne({
      _id: old.id, password: old.password, googleSubject: { $exists: false }
    }, { $set: { email, gmailKey: mailbox(email), emailVerifiedAt: new Date() }, $unset: { password: 1 } });
    if (!result.matchedCount) return expired(res);
    res.clearCookie(cookie, options);
    res.locals.authProvider = 'otp';
    await signIn(req, res, await User.findById(old.id));
  }));
}
