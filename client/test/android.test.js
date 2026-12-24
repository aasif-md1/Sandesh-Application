import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { fileURLToPath } from 'node:url';

test('Android routes handle Back in order and document exports send the complete file', async t => {
  const { window } = new JSDOM('<div id="root"></div>', { url: 'https://example.invalid/' });
  Object.assign(globalThis, { window, document: window.document, MutationObserver: window.MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: true });
  process.env.VITE_SANDESH_ANDROID = '1';
  const { createRoot } = await import('react-dom/client');
  const vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)), configFile: false,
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
  syncPhoneAlerts('user', { a: { muted: true }, b: { muted: false, draft: 'private' } });
  assert.deepEqual(JSON.parse(sent.at(-1).slice(7)), { type: 'profile', user: 'user', muted: ['a'] });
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
});
