import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import dotenv from 'dotenv';
import nodemailer from 'nodemailer';
import { verificationEmail } from './verification-email.js';

function createMailer(env) {
  const user = env.SMTP_USER?.trim();
  const host = env.SMTP_HOST?.trim() || 'smtp.gmail.com';
  const port = Number(env.SMTP_PORT || 465);
  const pass = host === 'smtp.gmail.com' ? env.SMTP_PASS?.replace(/\s/g, '') : env.SMTP_PASS;
  const sender = env.SMTP_FROM?.trim() || user;
  if (!user || !pass || !sender || ![465, 587].includes(port)) return null;
  const transport = nodemailer.createTransport({
    host, port, secure: port === 465, requireTLS: true,
    auth: { user, pass }, tls: { minVersion: 'TLSv1.2' },
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 15000,
    disableFileAccess: true, disableUrlAccess: true
  });
  return { transport, sender };
}

let mailer = createMailer(process.env);
let retryAt = 0;
export function mailReady() {
  // Pick up first-time local setup without restarting the API or losing chat code reservations.
  if (!mailer && process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test' && Date.now() >= retryAt) {
    retryAt = Date.now() + 1000;
    try {
      const local = dotenv.parse(readFileSync(new URL('../.env', import.meta.url)));
      if (local.SMTP_HOST === 'smtp.gmail.com') mailer = createMailer(local);
    } catch { /* Local mail settings are optional until setup finishes. */ }
  }
  return Boolean(mailer);
}

export async function sendOtp(email, otp) {
  if (!mailReady()) throw new Error('Email delivery is not configured.');
  const { transport, sender } = mailer;
  const result = await transport.sendMail({
    from: { name: 'Sandesh', address: sender }, to: email, ...verificationEmail(otp),
    attachments: [{
      filename: 'sandesh.png', contentType: 'image/png', contentDisposition: 'inline',
      cid: 'sandesh-mark@local',
      content: await readFile(new URL('../../client/public/apple-touch-icon.png', import.meta.url))
    }]
  });
  if (!result.accepted?.length) throw new Error('Delivery rejected');
}
