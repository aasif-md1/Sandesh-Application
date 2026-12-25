import { getVercelOidcToken } from '@vercel/oidc';
import { Session, localMode } from './models.js';

const project = 'sandesh-chat-kxlp3x';
const audience = '//iam.googleapis.com/projects/1015988243063/locations/global/workloadIdentityPools/sandesh-production/providers/vercel';
const service = 'sandesh-push@' + project + '.iam.gserviceaccount.com';
let access, refreshing;
async function post(url, body, token) {
  const reply = await fetch(url, {
    method: 'POST', signal: AbortSignal.timeout(5500), redirect: 'error',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify(body)
  });
  const data = await reply.json();
  if (!reply.ok) {
    const reason = data.error?.details?.find(d => d.errorCode)?.errorCode;
    throw Object.assign(new Error('Push unavailable'), { status: reply.status, reason, host: new URL(url).hostname });
  }
  return data;
}

// Only the configured production workload can mint this short-lived access token.
async function exchange() {
  const sts = await post('https://sts.googleapis.com/v1/token', {
    audience, grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
    requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
    subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt',
    scope: 'https://www.googleapis.com/auth/cloud-platform',
    subjectToken: await getVercelOidcToken()
  });
  access = await post('https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/' + service + ':generateAccessToken',
    { scope: ['https://www.googleapis.com/auth/firebase.messaging'], lifetime: '1800s' }, sts.access_token);
  return access.accessToken;
}

async function bearer() {
  if (access && Date.parse(access.expireTime) > Date.now() + 90000) return access.accessToken;
  return refreshing ??= exchange().finally(() => { refreshing = null; });
}

// Deployment smoke test. FCM validates authentication and the payload only.
export async function validatePush() {
  await post('https://fcm.googleapis.com/v1/projects/' + project + '/messages:send', {
    validate_only: true, message: { topic: 'sandesh-readiness', data: { event: 'inbox' } }
  }, await bearer());
}

// No conversation identifiers, sender names or message data leave Sandesh.
// A collapsed wake-up is enough: each phone drains its own authenticated inbox.
export async function wakePhones(recipients, targets) {
  if (localMode || process.env.VERCEL_ENV !== 'production' || !recipients.length) return;
  const sessions = await Session.find({
    uid: { $in: recipients }, expiresAt: { $gt: new Date() }, pushToken: { $exists: true }
  }).select('uid phoneCurve +pushToken').lean();
  const phones = [...new Set(sessions.filter(s => targets.includes(s.uid + ':' + s.phoneCurve)).map(s => s.pushToken))];
  if (!phones.length) return;
  const auth = await bearer();
  while (phones.length) await Promise.all(phones.splice(0, 8).map(async token => {
    try {
      await post('https://fcm.googleapis.com/v1/projects/' + project + '/messages:send', {
        message: { token, data: { event: 'inbox' }, android: { priority: 'HIGH', collapse_key: 'inbox', ttl: '86400s' } }
      }, auth);
    } catch (err) {
      if (err.reason === 'UNREGISTERED') await Session.updateMany({ pushToken: token }, { $unset: { pushToken: 1 } });
      else console.warn('Push delivery unavailable', err.status || 'network');
    }
  }));
}
