// Runs only in a disposable test child. Capture outgoing mail over private IPC.
import nodemailer from 'nodemailer';
import assert from 'node:assert/strict';
if (process.env.NODE_ENV !== 'test' || process.env.PORT !== '0' || !process.send) {
  throw new Error('Expected the test child process');
}
nodemailer.createTransport = () => ({
  async sendMail(mail) {
    const otp = mail.text.match(/\b\d{6}\b/)?.[0];
    assert.ok(otp && mail.html.includes('>' + otp + '</td>'));
    assert.ok(mail.subject.includes('Sandesh') && !mail.subject.includes(otp));
    const [image] = mail.attachments;
    assert.ok(mail.html.includes('cid:' + image.cid));
    assert.equal(image.contentType, 'image/png');
    assert.equal(image.content.readUInt32BE(16), 180);
    assert.equal(image.content.readUInt32BE(20), 180);
    process.send({ to: mail.to, otp });
    return { accepted: [mail.to] };
  }
});
let offset = 0;
const now = Date.now;
Date.now = () => now() + offset;
process.on('message', ({ ms }) => {
  offset += ms;
  process.send({ advanced: true });
});
