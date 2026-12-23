// Separate, short-lived local setup utility. Never mount this on the Sandesh API.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { openSenderSetup } from './gmail-sender.js';

const { configured, save } = await openSenderSetup();
if (configured) throw new Error('Sender already configured. Use the terminal setup to replace it.');
const page = await readFile(new URL('./setup-mail.html', import.meta.url), 'utf8');
const secret = randomBytes(32).toString('hex');
let host, busy = false, done = false;
const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
  const finish = (status, message = '') => {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(message);
  };
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (done || req.headers.host !== host || req.url !== '/') return finish(404);
  if (req.method === 'GET') {
    const nonce = randomBytes(18).toString('base64');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; style-src 'nonce-" + nonce + "'; script-src 'nonce-" + nonce + "'"
    });
    return res.end(page.replaceAll('CSP_NONCE', nonce));
  }
  if (req.method !== 'POST' || req.headers.origin !== 'http://' + host ||
      req.headers['x-setup'] !== secret || req.headers['content-type'] !== 'application/json') return finish(403);
  if (busy) return finish(409, 'Verification is in progress.');
  if (!(Number(req.headers['content-length']) <= 1024)) return finish(413);
  busy = true;
  try {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { email, password } = JSON.parse(body);
    await save(email.trim().toLowerCase(), password.replace(/\s/g, ''));
    done = true;
    finish(200, 'Sender verified. Return to Sandesh and request your code.');
    console.log('Sender verified and saved. No email sent.');
    server.close();
  } catch {
    finish(400, 'Could not verify the sender. Check your address, connection and new Google App Password.');
  } finally { busy = false; }
});
server.listen(0, '127.0.0.1', () => {
  host = '127.0.0.1:' + server.address().port;
  console.log('Open this private link locally within 30 minutes. Do not share it.');
  console.log('http://' + host + '/#' + secret);
});
setTimeout(() => { done = true; server.close(); }, 30 * 60 * 1000).unref();
