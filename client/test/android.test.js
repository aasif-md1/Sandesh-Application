import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { fileURLToPath } from 'node:url';

test('notification verification tolerates a slow phone only with a bounded API date and a valid signature', async () => {
  const { generateKey, createMessage, sign } = await import('openpgp');
  const { checkProof } = await import('../src/ratchet.js');
  const { bytes, to64 } = await import('../src/crypto.js');
  const { privateKey, publicKey } = await generateKey({
    type: 'curve25519', userIDs: [{ name: 'Local test' }], format: 'object', config: { v6Keys: true }
  });
  const data = ['notification test'];
  const date = new Date(Date.now() + 120000);
  const proof = to64(await sign({
    message: await createMessage({ binary: bytes(data) }), date, signingKeys: privateKey,
    detached: true, format: 'binary', config: { v6Keys: true }
  }));
  await assert.rejects(checkProof(publicKey, data, proof));
  await assert.rejects(checkProof(publicKey, data, proof, 'invalid'));
  await assert.rejects(checkProof(publicKey, data, proof, new Date(Date.now() + 600000).toUTCString()));
  await assert.rejects(checkProof(publicKey, ['altered'], proof, date.toUTCString()));
  await checkProof(publicKey, data, proof, date.toUTCString());
});

test('Android routes handle Back in order and document exports send the complete file', async t => {
  const { window } = new JSDOM('<div id="root"></div>', { url: 'https://example.invalid/', pretendToBeVisual:true });
  Object.assign(globalThis, { window, document: window.document, MutationObserver: window.MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: true });
  process.env.VITE_SANDESH_ANDROID = '1';
  const { createRoot } = await import('react-dom/client');
  const vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)), configFile: false, oxc: { jsx: { runtime: "automatic" } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }, appType: 'custom'
  });
  const root = createRoot(document.getElementById('root'));
  t.after(async () => {
    await act(async () => root.unmount());
    await vite.close();
    window.close();
    delete process.env.VITE_SANDESH_ANDROID;
  });
  const { usePhoneBack, usePhoneDock, saveFileToDevice, syncPhoneAlerts, changePhoneAlerts, openAlertSettings, notifyPhone } =
    await vite.ssrLoadModule('/src/mobile.js');
  const closed = [];
  function Layers({ count }) {
    usePhoneBack(50, count > 2 ? () => closed.push('photo') : null);
    usePhoneBack(30, count > 1 ? () => closed.push('panel') : null);
    usePhoneBack(10, count ? () => closed.push('chat') : null);
    return null;
  }
  for (const count of [3,2,1,0]) {
    await act(async () => root.render(createElement(Layers, { count })));
    assert.equal(window.sandeshBack(), count !== 0);
  }
  assert.deepEqual(closed, ['photo','panel','chat']);
  const sent = [];
  const port = { postMessage: value => sent.push(value) };
  window.dispatchEvent(new window.MessageEvent('message', { data: 'sandesh:android', ports: [port] }));
  // Keep the Android gesture area in sync across tab changes, hiding the
  // bottom bar inside a chat and leaving the authenticated shell entirely.
  let resize, disconnected = false;
  globalThis.ResizeObserver = class {
    constructor(callback) { resize = height => callback([{ contentRect: { height } }]); }
    observe() {}
    disconnect() { disconnected = true; }
  };
  t.after(() => { delete globalThis.ResizeObserver; });
  function Dock() {
    usePhoneDock({ current: { offsetHeight: 82 } });
    return null;
  }
  await act(async () => root.render(createElement(Dock)));
  resize(82);
  resize(0);
  resize(82);
  await act(async () => root.render(null));
  assert.equal(disconnected, true);
  assert.deepEqual(sent.filter(value => value.startsWith('dock:')), ['dock:on', 'dock:off', 'dock:on', 'dock:off']);
  const bytes = Buffer.alloc(50007, 93);
  const file = new Blob([bytes]);
  const name = 'Sandesh-2026-12-01.sandesh';
  const saved = saveFileToDevice(file, name);
  assert.equal(sent.at(-1), 'save:' + bytes.length + ':' + name);
  // Android updates permission state independently of the document picker.
  await port.onmessage({ data: 'alerts:blocked' });
  syncPhoneAlerts('user', { a: { muted: true }, b: { muted: false, draft: 'private' }, c: { locked:true } });
  assert.deepEqual(JSON.parse(sent.at(-1).slice(7)), { type: 'profile', user: 'user', muted: ['a','c'] });
  openAlertSettings();
  assert.equal(sent.at(-1), 'alerts:{"type":"settings"}');
  changePhoneAlerts(true);
  assert.equal(sent.at(-1), 'alerts:{"type":"enable"}');
  notifyPhone(['id']);
  assert.equal(sent.at(-1), 'alerts:{"type":"incoming","user":"user","ids":["id"]}');
  syncPhoneAlerts(null);
  notifyPhone(['late']);
  assert.equal(sent.at(-1), 'alerts:{"type":"logout"}');
  assert.equal(await saveFileToDevice(file, name), false);
  const chunks = [];
  for (let i = 0; i < 3; i++) {
    await port.onmessage({ data: 'read' });
    chunks.push(Buffer.from(sent.at(-1).slice(5), 'base64'));
  }
  assert.deepEqual(Buffer.concat(chunks), bytes);
  await port.onmessage({ data: 'saved' });
  assert.equal(await saved, true);
  const cancelled = saveFileToDevice(file, name);
  await port.onmessage({ data: 'cancel' });
  assert.equal(await cancelled, false);

  // Simulate only the native transport. A positive flag, cancelled request or
  // secret from a different lock must never unlock either scope.
  const pins = await vite.ssrLoadModule('/src/devicePins.js');
  const uid='bio-test', ac=new AbortController(), secrets=new Map();
  const signal=ac.signal;
  let outcome='normal';
  const scans=[];
  port.postMessage = value=>{
    assert.ok(value.startsWith('bio:'));
    const {op,kind,alias,id,secret}=JSON.parse(value.slice(4));
    if (op==='open') scans.push(kind);
    const key=kind+alias;
    let answer;
    if(op==='seal') {
      assert.equal(atob(secret).length,32);
      secrets.set(key,secret);
      answer='sealed:'+btoa('i'.repeat(12))+':'+btoa('c'.repeat(48));
    } else if(op==='delete') {
      secrets.delete(key);
      answer='deleted';
    } else answer=outcome==='normal' ? 'opened:'+secrets.get(key) : outcome;
    queueMicrotask(()=>port.onmessage({data:'bio:'+id+':'+answer}));
  };
  await pins.configurePin(uid,'app','setup',null,'395072');
  await pins.configurePin(uid,'chat','setup',null,'920537');
  await assert.rejects(pins.setFingerprint(uid,'app','920537',true,signal),/Incorrect/);
  assert.equal(secrets.size,0);
  await pins.setFingerprint(uid,'app','395072',true,signal);
  assert.equal(await pins.hasFingerprint(uid,'chat'),false);
  await pins.setFingerprint(uid,'chat','920537',true,signal);
  const ticket=await pins.protectResume(uid,{version:1});
  pins.dropPinKey();
  await pins.verifyFingerprint(uid,'chat',signal);
  for(outcome of ['cancel','true','opened:'+Array.from(secrets.values())[1]]) {
    await assert.rejects(pins.verifyFingerprint(uid,'app',signal));
    assert.equal(await pins.openResume(uid,ticket),null);
  }
  outcome='normal';
  await pins.verifyFingerprint(uid,'app',signal);
  assert.deepEqual(await pins.openResume(uid,ticket),{version:1});
  const {AppGate,PinDialog}=await vite.ssrLoadModule('/src/PinLock.jsx');
  const renderLock=key=>act(async()=>root.render(createElement(AppGate,{key,uid,onPolicy:()=>{},signOut:()=>{}},'Open inbox')));
  const waitFor=async check=>{
    for(let i=0;i<150 && !check();i++) await act(()=>new Promise(resolve=>setTimeout(resolve,20)));
    assert.ok(check(),'Expected lock state');
  };
  const $=selector=>document.querySelector(selector);
  const tap=label=>act(async()=>$('[aria-label="'+label+'"]').click());
  // Wait beyond the old delayed auto-prompt, including after foregrounding.
  const checkKeypad=async expected=>{
    await act(()=>new Promise(resolve=>setTimeout(resolve,500)));
    assert.deepEqual(scans,expected);
    assert.equal($('[aria-label="1"]').disabled,false);
  };
  scans.length=0;
  let hidden=true;
  Object.defineProperty(document,'hidden',{get:()=>hidden,configurable:true});
  pins.dropPinKey();
  outcome='cancel';
  await renderLock('app');
  await waitFor(()=>$('.biometric'));
  assert.equal(await pins.openResume(uid,ticket),null);
  hidden=false;
  await act(async()=>document.dispatchEvent(new window.Event('visibilitychange')));
  await checkKeypad([]);
  await tap('Use fingerprint');
  await waitFor(()=>$('[role=alert]'));
  assert.match($('[role=alert]').textContent,/PIN/);
  await checkKeypad(['app']);
  for (const n of '920537') await tap(n);
  await waitFor(()=>$('[role=alert]')?.textContent.includes('Incorrect'));
  assert.equal($('.unlock-dots .filled'),null);
  assert.equal(await pins.openResume(uid,ticket),null);
  for (const n of '395072') await tap(n);
  await waitFor(()=>$('.unlock.unlocked'));
  hidden=true;
  await act(async()=>document.dispatchEvent(new window.Event('visibilitychange')));
  await waitFor(()=>!$('.unlock.unlocked'));
  assert.equal(await pins.openResume(uid,ticket),null);
  hidden=false;
  await act(async()=>document.dispatchEvent(new window.Event('visibilitychange')));
  for (const n of '395072') await tap(n);
  await waitFor(()=>document.body.textContent.includes('Open inbox'));
  pins.dropPinKey();
  outcome='normal';
  await renderLock('finger');
  await waitFor(()=>$('.biometric'));
  await checkKeypad(['app']);
  await tap('Scan fingerprint');
  await waitFor(()=>document.body.textContent.includes('Open inbox'));
  assert.deepEqual(await pins.openResume(uid,ticket),{version:1});
  let opened=false;
  await act(async()=>root.render(createElement(PinDialog,{
    uid,kind:'chat',mode:'verify',allowBio:true,close:()=>{},done:()=>{opened=true;}
  })));
  await waitFor(()=>$('.biometric'));
  await checkKeypad(['app','app']);
  await tap('3');
  for (hidden of [true,false]) await act(async()=>document.dispatchEvent(new window.Event('visibilitychange')));
  assert.equal($('.unlock-dots .filled'),null);
  await checkKeypad(['app','app']);
  assert.equal(opened,false);
  await tap('Use fingerprint');
  await waitFor(()=>$('.unlock.unlocked'));
  assert.equal(opened,false);
  await waitFor(()=>opened);
  assert.deepEqual(scans,['app','app','chat']);
  await act(async()=>root.render(null));
  await pins.setFingerprint(uid,'chat','920537',false,signal);
  await assert.rejects(pins.verifyFingerprint(uid,'chat',signal));
  assert.equal(await pins.hasFingerprint(uid,'app'),true);
  await pins.configurePin(uid,'app','change','395072','503169');
  assert.equal(await pins.hasFingerprint(uid,'app'),false);
  assert.equal(secrets.size,0);
  await pins.verifyPin(uid,'chat','920537');

  const { api, startupRead } = await vite.ssrLoadModule('/src/api.js');
  let requests = 0;
  api.defaults.adapter = async () => {
    if (++requests === 1) throw Object.assign(new Error('network'), { isAxiosError: true });
    return { data: 'ready' };
  };
  assert.equal((await startupRead('/config')).data, 'ready');
  assert.equal(requests, 2);
  api.defaults.adapter = async () => {
    requests++;
    throw Object.assign(new Error('expired'), { isAxiosError: true, response: { status: 401 } });
  };
  await assert.rejects(startupRead('/me'), /expired/);
  assert.equal(requests, 3);

  const { SendControl }=await vite.ssrLoadModule('/src/SendControl.jsx');
  let sends=0, schedules=0;
  await act(async()=>root.render(createElement(SendControl,{
    input:{current:null},onSend:()=>sends++,onSchedule:()=>schedules++
  })));
  const button=document.querySelector('.send');
  const point=(type,x=0)=>button.dispatchEvent(new window.MouseEvent(type,{bubbles:true,clientX:x,button:0}));
  const release=()=>{ point('pointerup'); point('click'); };
  await act(async()=>{point('pointerdown');release();});
  assert.equal(sends,1);
  await act(async()=>{point('pointerdown');point('pointermove',44);release();});
  assert.equal(sends,1);
  await act(async()=>point('pointerdown'));
  await act(async()=>new Promise(resolve=>setTimeout(resolve,3050)));
  await act(async()=>release());
  assert.equal(schedules,1);
  assert.equal(sends,1);
});
