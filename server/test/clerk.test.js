import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { startEmailCode, finishEmailCode } from '../../client/src/clerkFlow.js';
import { useLocalStore } from '../src/models.js';
import { clerkEmail, verificationEmail, previewEmail } from '../src/verification-email.js';

test('Clerk and SMTP deliver one selectable code and use an inline or hosted logo', () => {
  const template = clerkEmail();
  const mail = verificationEmail('012345');
  assert.equal(mail.subject, template.subject);
  assert.match(mail.text, /012345/);
  assert.doesNotMatch(template.subject, /otp_code/);
  assert.match(template.markup, /{{otp_code}}/);
  for (const [html, value] of [[template.body, '{{otp_code}}'], [mail.html, '012345']]) {
    assert.equal(html.split(value).length, 2);
    assert.ok(html.includes('>' + value + '</td>'));
    assert.match(html, /5 minutes/);
    assert.doesNotMatch(html, /<script|<svg|http:\/\/|data:image|localhost/i);
  }
  assert.match(mail.html, /src="cid:sandesh-mark@local"/);
  assert.ok(template.body.includes('https://sandesh-chat-omega.vercel.app/sandesh-mail.svg'));
  assert.ok(template.body.includes('background-image:url('));
  assert.doesNotMatch(template.body, /<img\b/i);
  assert.ok(previewEmail().includes('/sandesh-mail.svg'));
  assert.match(previewEmail(true), /<img [^>]*width="45" height="45"/);
  const fallback = previewEmail('fallback');
  assert.match(fallback, /rgba\(0,121,120,0\./);
  assert.doesNotMatch(fallback, /<img|{{/);
  const rows = [...fallback.matchAll(/<tr height="1">(.*?)<\/tr>/g)];
  assert.equal(rows.length, 45);
  for (const [, row] of rows) {
    const columns = [...row.matchAll(/<td (?:width|colspan)="(\d+)"/g)];
    assert.equal(columns.reduce((sum, column) => sum + Number(column[1]), 0), 45);
  }
  assert.throws(() => verificationEmail('123456<script>'));
});

test('Clerk sends email codes for both new and returning addresses and retries without restarting', async () => {
  let sends = 0;
  let created = 0;
  const signIn = {
    async create(args) {
      created++;
      assert.deepEqual(args, { identifier: 'example@gmail.com', signUpIfMissing: true });
      return {};
    },
    emailCode: {
      async sendCode() { sends++; return {}; },
      async verifyCode({ code }) {
        return code === '123456' ? {} : { error: { errors: [{ code: 'form_code_incorrect' }] } };
      }
    },
    status: 'complete',
    async finalize({ navigate }) { await navigate({ session: { getToken: async () => 'test-proof' } }); }
  };
  await startEmailCode({}, signIn, 'example@gmail.com', false);
  await startEmailCode({}, signIn, 'example@gmail.com', true);
  assert.equal(created, 1);
  assert.equal(sends, 2);
  await assert.rejects(finishEmailCode(signIn, {}, '000000'), /incorrect/);
  assert.deepEqual(await finishEmailCode(signIn, {}, '123456'), { clerkToken: 'test-proof' });
  signIn.emailCode.verifyCode = async () => ({ error: { errors: [{ code: 'sign_up_if_missing_transfer' }] } });
  const signUp = {
    status: 'complete', finalize: signIn.finalize,
    async create(input) { assert.deepEqual(input, { transfer: true }); return {}; }
  };
  assert.deepEqual(await finishEmailCode(signIn, signUp, '123456'), { clerkToken: 'test-proof' });
});

test('OTP exchange checks the Clerk session and email before creating an account or signing in', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'sandesh-clerk-'));
  const path = join(dir, 'store.json');
  const issuer = 'https://test.clerk.accounts.dev';
  const origin = 'http://localhost:5173';
  const pk = 'pk_test_' + Buffer.from('test.clerk.accounts.dev$').toString('base64');
  Object.assign(process.env, {
    NODE_ENV: 'test', LOCAL_STORE_PATH: path, CLIENT_URL: origin,
    CLERK_PUBLISHABLE_KEY: pk, CLERK_SECRET_KEY: 'sk_test_fixture'
  });
  let email, status, revoked = 0;
  const client = {
    sessions: {
      async getSession(id) { return { id, status: 'active', userId: 'usr', createdAt: Date.now() }; },
      async revokeSession() { revoked++; }
    },
    users: {
      async getUser(id) {
        return { id, primaryEmailAddressId: 'a', emailAddresses: [{ id: 'a', emailAddress: email, verification: { status } }] };
      }
    }
  };
  t.mock.module('@clerk/backend', { exports: {
    createClerkClient: () => client,
    verifyToken: async (token, options) => {
      assert.ok(options.authorizedParties.includes(origin));
      if (token === 'invalid') throw new Error('Invalid test proof');
      return { iss: issuer, azp: origin, sub: 'usr', sid: 'session' };
    }
  } });
  useLocalStore();
  const { api } = await import('../src/routes.js');
  const server = express().use(api).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await unlink(path);
    await rmdir(dir);
  });
  const request = async (url, body, cookie = '') => {
    const r = await fetch('http://127.0.0.1:' + server.address().port + url, {
      method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body)
    });
    return { status: r.status, cookie: r.headers.getSetCookie().at(-1)?.split(';')[0], data: await r.json() };
  };
  assert.deepEqual((await request('/config')).data, { emailOtp: true, clerkPublishableKey: pk });
  for (const failure of ['invalid', 'unverified', 'mismatch', 'missing']) {
    email = failure + '@gmail.com';
    status = failure === 'unverified' ? 'unverified' : 'verified';
    const sent = await request('/auth/otp/send', { mode: 'login', email });
    if (failure === 'mismatch') email = 'other@gmail.com';
    const proof = failure === 'missing' ? { otp: '123456' } : { clerkToken: failure };
    assert.equal((await request('/auth/otp/verify', proof, sent.cookie)).status, 410);
  }
  assert.equal(revoked, 0);
  email = 'example@gmail.com';
  status = 'verified';
  const username = 'testperson';
  const { reservation, userCode } = (await request('/auth/chat-code', { username })).data;
  const sent = await request('/auth/otp/send', { mode: 'create', email, username, reservation });
  assert.equal(sent.data.provider, 'clerk');
  const proof = { clerkToken: 'test-proof' };
  const verified = await request('/auth/otp/verify', proof, sent.cookie);
  assert.equal(verified.status, 201);
  assert.equal(verified.data.user.userCode, userCode);
  assert.equal(verified.data.user.email, email);
  assert.equal(revoked, 1);
  assert.equal((await request('/auth/otp/verify', proof, sent.cookie)).status, 410);
  assert.equal((await request('/me', undefined, verified.cookie)).data._id, verified.data.user._id);
  const { saveBrowser } = await import('../src/auth.js');
  const browser = '11'.repeat(32);
  const wrappedRecovery = 'A'.repeat(132);
  await saveBrowser(verified.data.user._id, browser, '22'.repeat(32), wrappedRecovery);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 61000);
  const reset = await request('/auth/otp/send', { mode: 'reset', email, browser });
  assert.equal(reset.data.provider, 'clerk');
  assert.equal(reset.data.wrappedRecovery, undefined);
  const confirmed = await request('/auth/otp/verify', { clerkToken: 'fresh-reset-proof' }, reset.cookie);
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.data.user._id, verified.data.user._id);
  assert.equal(confirmed.data.wrappedRecovery, wrappedRecovery);
  assert.equal(revoked, 2);
  assert.equal((await request('/auth/otp/verify', proof, reset.cookie)).status, 410);
});
