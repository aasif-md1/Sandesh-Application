import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';
import { act, createElement } from 'react';
import { fileURLToPath } from 'node:url';
import { del, get, setMany } from 'idb-keyval';
import { retireLegacyAccounts } from '../src/retireLegacyAccounts.js';

test('account retirement is scoped and runs once across concurrent tabs', async () => {
  const key = 'pk_test_' + Buffer.from('strong-glider-5918.clerk.accounts.dev$').toString('base64url');
  const old = ['sandesh:olm:old:device:message:42', 'sandesh:olm:old:device', 'sandesh:pin:old:peer',
    'sandesh:login:v1:example', 'sandesh:device-password:v1:old', 'sandesh:reset-key:v1:old',
    'sandesh:browser-id:v1', 'sandesh:unlock'];
  const keep = ['other:login:v1:example', 'sandesh:other', 'sandesh:login-extra'];
  await setMany([...old, ...keep].map(k => [k, 'before']));
  await retireLegacyAccounts('different-instance');
  for (const k of old) assert.equal(await get(k), 'before');
  await Promise.all([retireLegacyAccounts(key), retireLegacyAccounts(key)]);
  for (const k of old) assert.equal(await get(k), undefined);
  for (const k of keep) assert.equal(await get(k), 'before');
  await setMany(old.map(k => [k, 'new']));
  await retireLegacyAccounts(key);
  for (const k of old) assert.equal(await get(k), 'new');
  await Promise.all([...old, ...keep].map(k => del(k)));
});

// No real browser profile, provider session, mail, or external API calls.
test('sign in, request a reset, correct a pasted OTP and reopen the same identity', async t => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const { window } = dom;
  Object.assign(globalThis, { window, document: window.document, location: window.location,
    FormData: window.FormData, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = await import('react-dom/client');
  const vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    server: { middlewareMode: true, hmr: false, watch: null },
    configFile: false, optimizeDeps: { noDiscovery: true }, appType: 'custom',
    oxc: { jsx: { runtime: 'automatic' } }
  });
  const root = createRoot(document.getElementById('root'));
  t.after(async () => {
    await act(async () => root.unmount());
    await vite.close();
    window.close();
  });
  const load = file => vite.ssrLoadModule('/src/' + file);
  const { default: Auth } = await load('Auth.jsx');
  const { default: Encryption } = await load('Encryption.jsx');
  const { api } = await load('api.js');
  const { newRecoveryCode, makeIdentity, recoveryKey } = await load('crypto.js');
  const { clearTab, idleLimit } = await load('tabSession.js');
  const { passwordProof, unlockDevice, resumeDevice } = await load('vault.js');
  const me = { _id: 'abcd'.repeat(6), username: 'maya' };
  const code = newRecoveryCode();
  const record = { ...await makeIdentity(me._id, await recoveryKey(code)), tag: 'ab'.repeat(32), resumeTag: 'c3'.repeat(32) };
  const password = 'a local test passphrase';
  const replacement = 'another local passphrase';
  let grant, proof, reset, auth, unlocked;
  api.defaults.adapter = async config => {
    const body = JSON.parse(config.data || '{}');
    for (const privateValue of [code, password, replacement]) assert.ok(!JSON.stringify(body).includes(privateValue));
    switch (config.url) {
      case '/config': return { data: {} };
      case '/me/encryption': return { data: record };
      case '/me/browser': grant = body; return { data: {} };
      case '/auth/browser': proof = body; return { data: { user: me } };
      case '/auth/otp/send':
        reset = body;
        return { data: { expiresIn: 300, retryAfter: 60 } };
      case '/auth/otp/verify':
        if (body.otp !== '012345') throw { response: { status: 400, data: { message: 'Incorrect code' } } };
        return { data: { user: me, wrappedRecovery: grant.wrappedRecovery } };
      default: throw new Error('Unexpected request');
    }
  };
  const $ = selector => document.querySelector(selector);
  const click = selector => act(async () => $(selector).click());
  const fill = (selector, value) => act(async () => {
    const el = $(selector);
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  const submit = () => act(async () => {
    $('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  });
  const until = async check => {
    for (let n = 0; n < 150 && !check(); n++) await act(() => new Promise(resolve => setTimeout(resolve, 20)));
    assert.ok(check(), 'Timed out waiting for form state');
  };
  await unlockDevice(me, record, password, code);
  const ticket = 'sandesh:tab:v1';
  const first = window.sessionStorage.getItem(ticket);
  assert.ok(first);
  for (const value of [code, password, record.resumeTag]) assert.ok(!first.includes(value));
  assert.equal((await resumeDevice(me, record, true)).publicKey, record.publicKey);
  assert.equal(await resumeDevice(me, { ...record, resumeTag: 'd4'.repeat(32) }, true), null);
  assert.equal(window.sessionStorage.getItem(ticket), null);
  await assert.rejects(passwordProof(me.username, 'wrong test password'));
  await act(async () => root.render(createElement(Auth, { onAuth: (...args) => { auth = args; } })));
  await until(() => $('#username'));
  assert.equal($('#username').placeholder, 'Enter your username');
  assert.equal($('#username').parentElement.textContent.includes('@'), false);
  await fill('#username', ' @Maya ');
  assert.equal($('#username').value, 'maya');
  await fill('#password', password);
  await submit();
  await until(() => auth);
  assert.deepEqual(auth, [me, password]);
  assert.deepEqual(proof, await passwordProof(me.username, password));
  await click('.password-line button');
  await fill('#email', 'maya@gmail.com');
  await submit();
  await until(() => $('#otp'));
  assert.equal(reset.mode, 'reset');
  assert.equal(reset.browser, grant.browser);
  assert.equal($('.otp-resend button').disabled, true);
  await fill('#otp', '123');
  assert.equal($('.cta').disabled, true);
  await fill('#otp', '123456');
  await submit();
  assert.match($('[role=alert]').textContent, /Incorrect/);
  await act(async () => {
    const paste = new window.Event('paste', { bubbles: true, cancelable: true });
    paste.clipboardData = { getData: () => '012 345' };
    $('#otp').dispatchEvent(paste);
  });
  assert.equal($('#otp').value, '012345');
  assert.equal(document.querySelectorAll('.code-boxes .filled').length, 6);
  await submit();
  assert.equal(auth[1].reset, true);
  await act(async () => root.render(createElement(Encryption, { me, initialPassword: { current: auth[1] },
    onUnlock: identity => { unlocked = identity; } })));
  await until(() => $('input[name=devicePassword]'));
  assert.match($('.key-card').textContent, /Gmail verified/);
  await fill('input[name=devicePassword]', replacement);
  await fill('input[name=confirmation]', replacement);
  await submit();
  await until(() => unlocked);
  assert.equal(unlocked.publicKey, record.publicKey);
  await assert.rejects(passwordProof(me.username, password));
  assert.notEqual((await passwordProof(me.username, replacement)).token, proof.token);
  const next = window.sessionStorage.getItem(ticket);
  window.performance.getEntriesByType = () => [{ type: 'reload' }];
  unlocked = null;
  const reload = key => act(async () => root.render(createElement(Encryption, { key, me, autoLock: true,
    initialPassword: {}, onUnlock: identity => { unlocked = identity; } })));
  await reload(1);
  await until(() => unlocked);
  assert.equal(unlocked.publicKey, record.publicKey);
  clearTab();
  unlocked = null;
  await reload(2);
  await until(() => $('input[name=devicePassword]'));
  assert.equal(unlocked, null);
  window.sessionStorage.setItem(ticket, first);
  assert.equal(await resumeDevice(me, record, false), null, 'old password vault retired');
  window.sessionStorage.setItem(ticket, next);
  window.sessionStorage.setItem('sandesh:activity:v1', String(Date.now() - idleLimit));
  assert.equal(await resumeDevice(me, record, true), null, 'idle deadline survives reload');
});
