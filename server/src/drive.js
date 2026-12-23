import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

// Same Google web client on every device. Its ID is public, the OAuth secret
// stays in the server environment. Never persist Drive tokens in MongoDB.
const defaultId = '421108781-24vkue86cehm3geivq5qmu8mhapcjj0v.apps.googleusercontent.com';
const scope = 'https://www.googleapis.com/auth/drive.appdata';
const endpoint = 'https://oauth2.googleapis.com/token';

export function driveOAuth(env = process.env, send = fetch) {
  const clientId = env.GOOGLE_DRIVE_CLIENT_ID || defaultId;
  const secret = env.GOOGLE_DRIVE_CLIENT_SECRET?.trim();
  const origin = new URL(env.CLIENT_URL || 'http://localhost:5173').origin;
  const key = secret && hkdfSync('sha256', secret, clientId, 'sandesh-drive-grant-v1', 32);
  const binding = uid => Buffer.from(JSON.stringify([origin, uid, scope]));
  function seal(uid, token) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(binding(uid));
    return Buffer.concat([iv, cipher.update(token), cipher.final(), cipher.getAuthTag()]).toString('base64url');
  }
  function open(uid, grant) {
    const blob = Buffer.from(grant, 'base64url');
    const cipher = createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
    cipher.setAAD(binding(uid));
    cipher.setAuthTag(blob.subarray(-16));
    return Buffer.concat([cipher.update(blob.subarray(12, -16)), cipher.final()]).toString();
  }
  return {
    config: { clientId, offline: !!key },
    async authorize(uid, { code, grant } = {}) {
      if (!key || !uid || !!code === !!grant) throw new Error('Reconnect Drive');
      const fields = { client_id: clientId, client_secret: secret };
      if (code && typeof code === 'string' && code.length < 2048) {
        Object.assign(fields, { grant_type: 'authorization_code', code, redirect_uri: origin });
      } else if (grant && typeof grant === 'string' && grant.length < 8192) {
        Object.assign(fields, { grant_type: 'refresh_token', refresh_token: open(uid, grant) });
      } else throw new Error('Reconnect Drive');
      const response = await send(endpoint, { method: 'POST', redirect: 'error',
        body: new URLSearchParams(fields), signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw new Error('Reconnect Drive');
      const result = await response.json();
      if (!result.access_token || !Number.isFinite(result.expires_in) ||
        (result.scope && !result.scope.split(' ').includes(scope))) throw new Error('Drive permission missing');
      return { access: result.access_token, seconds: result.expires_in,
        grant: result.refresh_token ? seal(uid, result.refresh_token) : grant };
    }
  };
}

export function attachDrive(api, limit) {
  const service = driveOAuth();
  api.get('/me/drive', (_req, res) => res.json(service.config));
  api.post('/me/drive/token', limit(30), async (req, res) => {
    if (req.get('X-Requested-With') !== 'XMLHttpRequest') return res.sendStatus(403);
    try { res.json(await service.authorize(req.uid, req.body)); }
    catch { res.status(400).json({ message: 'Reconnect Google Drive to continue.' }); }
  });
}
