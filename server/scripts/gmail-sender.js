import { readFile, writeFile } from 'node:fs/promises';
import dotenv from 'dotenv';
import nodemailer from 'nodemailer';

export async function openSenderSetup() {
  const path = new URL('../.env', import.meta.url);
  const contents = await readFile(path, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  const existing = dotenv.parse(contents);
  if (existing.SMTP_HOST && existing.SMTP_HOST !== 'smtp.gmail.com') {
    throw new Error('Another SMTP host is configured. Update server/.env directly.');
  }


  const configured = Boolean(existing.SMTP_USER || existing.SMTP_PASS || existing.SMTP_FROM);
  async function save(user, pass, replace = false) {
    if (configured && !replace) throw new Error('An email sender is already configured.');
    if (!/^[a-z0-9]+(?:\.[a-z0-9]+)*@gmail\.com$/.test(user) || user.length > 254 ||
        !/^[a-zA-Z0-9]{16}$/.test(pass)) throw new Error('Check your Gmail address and 16-character App Password.');
    const transport = nodemailer.createTransport({
      host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass },
      connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 15000
    });
    try { await transport.verify(); }
    catch { throw new Error('SMTP verification failed. Check connectivity, 2-Step Verification and the App Password. Nothing was saved.'); }
    finally { transport.close(); }

    const eol = contents.includes('\r\n') ? '\r\n' : '\n';
    const fields = { SMTP_HOST: 'smtp.gmail.com', SMTP_PORT: '465', SMTP_USER: user, SMTP_PASS: pass, SMTP_FROM: user };
    let next = contents;
    for (const [key, value] of Object.entries(fields)) {
      const row = key + '=' + value;
      const line = new RegExp('^[ \\t]*(?:export[ \\t]+)?' + key + '[ \\t]*=[^\\r\\n]*', 'gm');
      next = line.test(next) ? next.replace(line, row) : next + (next && !next.endsWith('\n') ? eol : '') + row + eol;
    }
    const parsed = dotenv.parse(next);
    if (Object.entries({ ...existing, ...fields }).some(([key, value]) => parsed[key] !== value)) {
      throw new Error('Check the format of server/.env. Nothing was saved.');
    }
    const current = await readFile(path, 'utf8').catch(error => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    if (current !== contents) throw new Error('Settings changed during setup. Please restart setup.');
    await writeFile(path, next, { mode: 0o600, flush: true });
  }
  return { configured, save };
}
