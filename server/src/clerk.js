import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { createClerkClient, verifyToken } from '@clerk/backend';

const production = process.env.VERCEL === '1' || process.env.NODE_ENV === 'production';
const hostedTest = process.env.VERCEL === '1' && process.env.SANDESH_STAGE === 'testing' &&
  /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(process.env.CLIENT_URL || '');
if (!production && process.env.NODE_ENV !== 'test') {
  dotenv.config({ path: fileURLToPath(new URL('../.env.clerk', import.meta.url)) });
}
const secretKey = process.env.CLERK_SECRET_KEY;
export const publishableKey = process.env.CLERK_PUBLISHABLE_KEY || '';
if (Boolean(secretKey) !== Boolean(publishableKey) ||
    (publishableKey && (!/^pk_(test|live)_/.test(publishableKey) || !secretKey.startsWith('sk_' + publishableKey.split('_')[1] + '_'))) ||
    (production && !hostedTest && publishableKey.startsWith('pk_test_'))) {
  throw new Error('Check the Clerk keys for this environment.');
}
const client = publishableKey ? createClerkClient({ secretKey, publishableKey }) : null;
const issuer = 'https://' + Buffer.from(publishableKey.slice(8), 'base64').toString().replace(/\$$/, '');
const origins = [new URL(process.env.CLIENT_URL || 'http://localhost:5173').origin];
if (!production && origins[0] === 'http://localhost:5173') origins.push('http://127.0.0.1:5173');

// The browser proves OTP completion through a fresh Clerk session. Never trust
// an address, verification flag or user ID supplied by the browser at exchange.
export async function consumeClerkSession(token, email, startedAt) {
  if (!client || typeof token !== 'string' || !token || token.length > 12000) return false;
  const claims = await verifyToken(token, { secretKey, authorizedParties: origins });
  if (claims.iss !== issuer || !origins.includes(claims.azp) || claims.act || !claims.sub || !claims.sid) return false;
  const [session, user] = await Promise.all([
    client.sessions.getSession(claims.sid), client.users.getUser(claims.sub)
  ]);
  const primary = user.emailAddresses.find(item => item.id === user.primaryEmailAddressId);
  if (session.status !== 'active' || session.actor || session.userId !== user.id ||
      !Number.isFinite(session.createdAt) || session.createdAt < startedAt - 5000 ||
      user.banned || user.locked || primary?.verification?.status !== 'verified' ||
      primary.emailAddress.trim().toLowerCase() !== email) return false;
  // Sandesh owns the long-lived HttpOnly session. Retire the short Clerk session immediately.
  await client.sessions.revokeSession(session.id);
  return true;
}
