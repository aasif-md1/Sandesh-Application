import { openSenderSetup } from './gmail-sender.js';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

async function setup() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Run npm run setup:mail in an interactive terminal.');
  const { configured, save } = await openSenderSetup();

  let hidden = false;
  const output = new Writable({
    write(data, _, done) {
      if (!hidden) process.stdout.write(data);
      done();
    }
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  let user, pass;
  try {
    console.log('Use a dedicated Gmail sender with 2-Step Verification enabled.');
    console.log('Create an app password for Sandesh at https://myaccount.google.com/apppasswords');
    user = (await rl.question('Sender Gmail address: ')).trim().toLowerCase();
    if (!/^[a-z0-9]+(?:\.[a-z0-9]+)*@gmail\.com$/.test(user)) throw new Error('Enter a Gmail address.');
    process.stdout.write('Google App Password (hidden, never your Google login password): ');
    hidden = true;
    pass = (await rl.question('')).replace(/\s/g, '');
    hidden = false;
    console.log();
    if (!/^[a-zA-Z0-9]{16}$/.test(pass)) throw new Error('Expected a 16-character Google App Password.');
    if (configured) {
      const answer = await rl.question('Replace the existing SMTP settings in server/.env? [y/N] ');
      if (!/^y(es)?$/i.test(answer.trim())) return;
    }
  } finally {
    rl.close();
    process.stdin.pause();
    process.stdin.unref?.();
  }
  await save(user, pass, configured);
  console.log('SMTP verified and saved to server/.env. No email was sent. First-time local setup activates automatically.');
}
// Finish only after the terminal has flushed the last status line.
setup().then(
  () => process.stdout.write('', () => process.exit(0)),
  error => process.stderr.write(error.message + '\n', () => process.exit(1))
);
