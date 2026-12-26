import {pickedMessages,forwardedContent,runSelection,canEraseAll,starBatch,togglePicked} from '../src/selection.js';
import {arrivals, queueForRoom, visibleHistory} from '../src/chatFlow.js';
import {selectChats} from '../src/inbox.js';
import {lockDelay} from '../src/tabSession.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { newerReceipt, useViewReceipts } from '../src/receipts.js';
import { monitorConnection } from '../src/live.js';
import { cropBox, aspectBox } from '../src/photoEdits.js';
import { voiceGesture, voiceRelease, wave } from '../src/voiceGesture.js';
import { messageGesture } from '../src/messageGesture.js';
import { coalesce, historyEdges, nextCursor, readHistory } from '../src/historyLoading.js';

test('overlapping recent and older responses keep the earliest unseen page even with hidden messages', () => {
  let rows = [];
  const merge = (ids, before, more) => {
    const page = ids.map(_id=>({_id}));
    const edges = historyEdges(rows, page, before, more);
    const entries = new Map([...rows,...page].map(row=>[row._id,row]));
    for (const [id,needsEarlier] of edges) entries.get(id).needsEarlier = needsEarlier;
    rows = [...entries.values()].sort((a,b)=>a._id-b._id);
  };
  merge([5,6], null, true);
  merge([3,4], nextCursor(rows), true);
  rows[0].removedHere = true;
  merge([6,7], null, true);
  assert.equal(nextCursor(rows)._id, 3);
  merge([1,2], nextCursor(rows), false);
  merge([5,6,7], null, true);
  assert.equal(nextCursor(rows), undefined);
  merge([10,11], null, true);
  assert.equal(nextCursor(rows)._id,10);
  merge([7,8,9], nextCursor(rows), true);
  assert.equal(nextCursor(rows),undefined);
});

test('history request bursts use one trailing refresh and never double-fetch an older page', async () => {
  const reads=new Map();
  let calls=0;
  const run=async()=>{ calls++; await Promise.resolve(); };
  await Promise.all(Array.from({length:8},()=>coalesce(reads,'recent',run)));
  assert.equal(calls,2);
  await Promise.all(Array.from({length:8},()=>coalesce(reads,'earlier',run,false)));
  assert.equal(calls,3);
  assert.equal(reads.size,0);
});

test('history reads recover from transient service errors but never retry denied requests', async () => {
  let calls=0;
  const testRead = status=>readHistory({get:async()=>{
    if (++calls===1) throw Object.assign(new Error('failed'),{isAxiosError:true,response:{status}});
    return 'ok';
  }},'/rooms',{},new AbortController().signal);
  assert.equal(await testRead(503),'ok');
  calls=0;
  await assert.rejects(testRead(403));
  assert.equal(calls,1);
});

test('out-of-order notifications never downgrade a receipt', () => {
  assert.equal(newerReceipt('read', 'delivered'), 'read');
  assert.equal(newerReceipt('delivered', 'sent'), 'delivered');
  assert.equal(newerReceipt('sent', 'read'), 'read');
  assert.equal(newerReceipt('read', undefined), 'read');
});

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
test('only focused, visible message bubbles confirm a view, once per chat', async t => {
  const { window } = new JSDOM('<div id="root"></div><div id="list"><div data-confirm-view="one"></div></div>', { pretendToBeVisual: true });
  const { document } = window;
  Object.assign(globalThis, { window, document, MutationObserver: window.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true });
  const box = { current: document.querySelector('#list') };
  const bubble = box.current.firstChild;
  let focused = false;
  document.hasFocus = () => focused;
  document.elementFromPoint = () => bubble;
  box.current.getBoundingClientRect = () => ({ top: 0, bottom: 200, height: 200 });
  bubble.getBoundingClientRect = () => ({ left: 5, width: 80, top: 10, bottom: 70, height: 60 });
  globalThis.IntersectionObserver = window.IntersectionObserver = class {
    constructor(cb) { this.notify = cb; }
    observe(target) { this.notify([{ target, isIntersecting: true }]); }
    unobserve() {}
    disconnect() {}
  };
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.getElementById('root'));
  t.after(async () => {
    await act(async () => root.unmount());
    window.close();
    for (const k of ['window','document','MutationObserver','IntersectionObserver','IS_REACT_ACT_ENVIRONMENT']) delete globalThis[k];
  });
  const calls = [];
  const socket = { connected: true, auth: { uid: 'u' }, timeout: () => ({
    emitWithAck: async (...args) => { calls.push(args); return { ok: true }; }
  }) };
  function Thread({ off }) {
    useViewReceipts({ box, roomId: 'r', uid: 'u', msgs: [{}], off, socket });
    return null;
  }
  await act(async () => root.render(createElement(Thread)));
  await delay(530);
  assert.equal(calls.length, 0);
  focused = true;
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  document.body.append(dialog);
  window.dispatchEvent(new window.Event('focus'));
  await delay(530);
  assert.equal(calls.length, 0);
  dialog.remove();
  await delay(530);
  assert.deepEqual(calls, [['message:viewed', { roomId: 'r', ids: ['one'] }]]);
  await act(async () => root.render(createElement(Thread)));
  await delay(530);
  assert.equal(calls.length, 1);
});

test('hold opens options without zooming, dragging cancels hold, swipe still replies', async t => {
  const { window } = new JSDOM('<div data-actions><button><img></button></div>');
  const { document } = window;
  Object.assign(globalThis, { window, document });
  Object.defineProperty(document, 'hidden', { value: false });
  t.after(() => { window.close(); delete globalThis.window; delete globalThis.document; });
  const actions = [];
  const handlers = messageGesture(() => actions.push('menu'), () => actions.push('reply'));
  const touch = (x,y) => ({ currentTarget: document.querySelector('div'), target: document.querySelector('img'),
    touches: [{ clientX: x, clientY: y }] });
  handlers.onTouchStart(touch(90, 40));
  await delay(510);
  handlers.onTouchEnd(touch(90,40));
  handlers.onClickCapture({ ...touch(90,40), preventDefault: () => actions.push('no-zoom'), stopPropagation() {} });
  handlers.onTouchStart(touch(90,40));
  handlers.onTouchMove(touch(95,110));
  handlers.onTouchEnd(touch(95,110));
  handlers.onTouchStart(touch(90,40));
  handlers.onTouchMove(touch(165,42));
  handlers.onTouchEnd(touch(165,42));
  await delay(500);
  assert.deepEqual(actions, ['menu', 'no-zoom', 'reply']);
});

test('envelope opens only for a new read confirmation', async t => {
  const { window } = new JSDOM('<div id="root"></div>');
  const { document } = window;
  Object.assign(globalThis, { window, document, IS_REACT_ACT_ENVIRONMENT: true });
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
  const { Receipt } = await vite.ssrLoadModule('/src/Receipt.jsx');
  const show = (stage, key = 'live') => act(async () =>
    root.render(createElement(Receipt, { stage, key, group: true })));
  const opening = () => document.querySelector('.receipt.opening .flap');
  const icon = () => document.querySelector('svg path').getAttribute('d');

  await show('sent');
  const body = document.querySelector('.envelope-body');
  const flap = document.querySelector('.flap');
  const outline = icon();
  assert.equal(body.getAttribute('fill'), 'none');
  assert.equal(flap.getAttribute('fill'), 'none');
  await show('delivered');
  const closed = icon();
  assert.equal(closed, outline);
  assert.equal(document.querySelectorAll('svg path').length, 2);
  assert.equal(body.getAttribute('fill'), 'currentColor');
  assert.equal(flap.getAttribute('fill'), 'currentColor');
  assert.equal(document.querySelector('svg').getAttribute('aria-label'), 'Delivered to everyone');
  assert.ok(!opening());
  await show('read');
  assert.equal(document.querySelector('svg').getAttribute('aria-label'), 'Read by everyone');
  assert.ok(opening());
  const opened = icon();
  assert.ok(opening() === flap);
  assert.ok(document.querySelector('.letter'));
  assert.equal(opened, closed);
  // React uses the WebKit event name on DOMs without AnimationEvent (JSDOM).
  await act(async () => {
    const event = window.AnimationEvent ? 'animationend' : 'webkitAnimationEnd';
    opening().dispatchEvent(new window.Event(event, { bubbles: true }));
  });
  await show('read');
  assert.ok(!opening());
  assert.equal(icon(), opened);
  await show('read', 'historical');
  assert.ok(!opening());
  assert.equal(icon(), opened);
  await show('sent', 'fast');
  await show('read', 'fast');
  assert.ok(opening());
  await show('saved', 'personal');
  assert.equal(document.querySelector('svg').getAttribute('aria-label'), 'Saved to your chat');
  assert.ok(!opening());
});

test('crop stays inside the source image and matches the requested output ratio', () => {
  const square = aspectBox(1200, 600, 1);
  assert.deepEqual(square, {x:.25, y:0, w:.5, h:1});
  assert.deepEqual(cropBox(square,'move',1,-1), {x:.5,y:0,w:.5,h:1});
  for (const handle of ['tl','tr','br','bl']) {
    const box = cropBox(square,handle,-3,3);
    assert.ok(box.x >= 0 && box.y >= 0 && box.w > 0 && box.h > 0);
    assert.ok(box.x + box.w <= 1 && box.y + box.h <= 1);
  }
});

test('offline clears presence, reconnect repairs missed delivery and ignores a stale response', async t => {
  const { window } = new JSDOM('', { pretendToBeVisual:true });
  Object.assign(globalThis, {window,document:window.document});
  let finish, clears = 0;
  const results = [];
  const events = {};
  const socket = {
    auth:{uid:'alice'}, connected:true,
    on:(event,fn) => { events[event] = fn; },
    off:event => { delete events[event]; },
    connect() { this.connected = true; events.connect(); },
    disconnect() { this.connected = false; events.disconnect(); },
    timeout:() => ({emitWithAck:(event,data) => {
      assert.equal(event,'live:sync');
      assert.deepEqual(data.ids,['msg']);
      return new Promise(resolve => { finish = resolve; });
    }}),
  };
  const dispose = monitorConnection({ socket, uid:'alice', snapshot:()=>({ids:['msg']}),
    apply:result=>results.push(result), offline:()=>clears++ });
  t.after(() => { dispose();window.close(); });
  window.dispatchEvent(new window.Event('pageshow'));
  await delay(200);
  const old = finish;
  window.dispatchEvent(new window.Event('offline'));
  assert.equal(clears,1);
  assert.equal(socket.connected,false);
  window.dispatchEvent(new window.Event('online'));
  assert.equal(socket.connected,true);
  window.dispatchEvent(new window.Event('pageshow'));
  await delay(200);
  old({online:[],receipts:[]});
  finish({online:['bob'],receipts:[{messageId:'msg',receipt:'delivered'}]});
  await delay(0);
  assert.equal(results.length,1);
  assert.equal(results[0].receipts[0].receipt,'delivered');
  dispose();
  assert.deepEqual(events,{});
});

test('a stalled live socket falls back to the authenticated status probe', async t => {
  const { window } = new JSDOM('', { pretendToBeVisual:true });
  Object.assign(globalThis, {window,document:window.document});
  const socket = { auth:{ uid:'alice' }, connected:true, on(){}, off(){},
    timeout:()=>({emitWithAck:async()=>{throw new Error('timeout');}}) };
  const results = [];
  const dispose = monitorConnection({ socket, uid:'alice', snapshot:()=>({ids:['msg'],presenceVersion:3}),
    probe:async payload=>({online:[],receipts:payload.ids,pending:true}),
    apply:(result,version)=>results.push([result,version]) });
  t.after(()=>{dispose();window.close();});
  window.dispatchEvent(new window.Event('pageshow'));
  await delay(200);
  assert.deepEqual(results,[[{online:[],receipts:['msg'],pending:true},3]]);
});

test('voice pointer gestures distinguish release, lock, cancel and brief taps', () => {
  assert.equal(voiceGesture(-6,-9), 'hold');
  assert.equal(voiceGesture(-80,-25), 'cancel');
  assert.equal(voiceGesture(-12,-80), 'lock');
  assert.equal(voiceGesture(-120,-82), 'cancel');
  assert.equal(voiceGesture(4,-105), 'lock');
  assert.equal(voiceRelease('lock', 1300), 'ignore');
  assert.equal(voiceRelease('cancel', 1300), 'ignore');
  assert.equal(voiceRelease('hold', 449), 'discard');
  assert.equal(voiceRelease('hold', 450), 'send');
});

test('voice meter keeps a bounded waveform for the encrypted player', () => {
  assert.deepEqual(wave(), []);
  assert.deepEqual(wave([0,3,11,45,50,90,105,-7],4), [3,45,90,100]);
  assert.equal(wave(Array(1200).fill(5)).length,36);
  assert.deepEqual(wave(Array(8192).fill(5)),[]);
});

test('new message counter ignores earlier pages, receipts, deletions and own echoes', () => {
  const row = (n,who='friend') => ({_id:String(n),createdAt:'2026-12-01T00:00:0'+n,sender:{_id:who}});
  const old = row(3), latest=row(6);
  const list = [row(2),old,row(4,'me'),{...row(5),deleted:true},latest];
  assert.deepEqual(arrivals(list,null,'me'),[]);
  assert.deepEqual(arrivals(list,old,'me'),[latest]);
  assert.deepEqual(arrivals(list,latest,'me'),[]);
  assert.deepEqual(arrivals(list.slice(2),old,'me'),[latest]);
});
test('local deletion removes quote previews, locked chat content stays out of inbox search', () => {
  const rows = [{_id:'1',text:'personal'}, {_id:'2',replyTo:{_id:'1',sender:{name:'test'}}}];
  assert.deepEqual(visibleHistory(rows,['1']),[{_id:'2',replyTo:{_id:'1',deleted:true}}]);
  const find = p => selectChats([{_id:'room',last:{messageId:'1',text:'personal'}}],{room:p},()=>({title:'K'}),'all','personal',false);
  assert.equal(find({locked:true}).length,0);
  assert.equal(find({removed:['1']}).length,0);
  assert.equal(find({}).length,1);
});
test('message queue preserves send order with independent progress across chats', async () => {
  const q=new Map(), order=[];
  let done;
  const first=queueForRoom(q,'a',async()=>{await new Promise(r=>{done=r});order.push(1)});
  const second=queueForRoom(q,'a',()=>order.push(2));
  await queueForRoom(q,'b',()=>order.push('b'));
  assert.deepEqual(order,['b']);
  done();
  await Promise.all([first,second]);
  assert.deepEqual(order,['b',1,2]);
  assert.equal(q.size,0);
});
test('immediate and configurable app locks preserve legacy 5 minute policy', () => {
  assert.deepEqual(['immediate',1,3,5,true].map(lockDelay),[0,60000,180000,300000,300000]);
});

test('mixed selection keeps chat order, excludes deleted content and strips original identities',()=>{
  const rows = ['me','friend','me'].map((_id,i)=>({_id:String(i),sender:{_id},text:'sample '+i,replyTo:'old'}));
  const selected = pickedMessages(rows,new Set(['2','0','1']));
  assert.deepEqual(selected,rows);
  assert.equal(canEraseAll(rows,'me'),false);
  assert.equal(canEraseAll(pickedMessages(rows,new Set(['2','0'])),'me'),true);
  const quote = {...rows[0],text:'',voice:{seconds:3},localProof:'private'};
  assert.deepEqual(forwardedContent(quote),{text:'',image:null,voice:quote.voice});
  assert.deepEqual(pickedMessages([{...quote,deleted:true}],new Set(['0'])),[]);
  assert.equal(togglePicked(new Set(['0']),'0').size,0);
});
test('bulk stars preserve existing stars and ignore local tombstones',()=>{
  const data={r:{stars:['a'],removed:['c'],muted:true}};
  starBatch(data,'r',['a','b','c'],false);
  assert.deepEqual(data.r.stars,['a','b']);
  starBatch(data,'r',['a','b'],true);
  assert.deepEqual(data.r,{removed:['c'],muted:true});
});
test('uncertain forward and stop never send later messages or repeat successes',async()=>{
  const sent=[],completed=[];
  const count=await runSelection([1,2,3],async id=>{sent.push(id);if(id===2) throw Error();return true;},id=>completed.push(id),()=>true);
  assert.equal(count,1);
  assert.deepEqual(sent,[1,2]);
  assert.deepEqual(completed,[1]);
  assert.equal(await runSelection([1,2,3],async()=>true,()=>{},id=>id!==2),1);
});

test('locked chats only appear in the private section, including archived conversations',()=>{
  const rooms=['one','two','three'].map(_id=>({_id,unread:1,type:'dm'}));
  const prefs={one:{locked:true},two:{locked:true,archived:true},three:{}};
  const list=(filter,query,archive,locked)=>selectChats(rooms,prefs,r=>({title:r._id}),filter,query,archive,true,locked).map(r=>r._id);
  assert.deepEqual(list('all','',false),['three']);
  assert.deepEqual(list('unread','',false),['three']);
  assert.deepEqual(list('all','one',false),[]);
  assert.deepEqual(list('all','',true),[]);
  assert.deepEqual(list('all','',false,true),['one','two']);
  assert.deepEqual(list('direct','two',false,true),['two']);
  prefs.two.locked=false;
  assert.deepEqual(list('all','',true),['two']);
});
test('double tap likes once, skips controls, cancelled taps and synthetic double clicks',t=>{
  const {window}=new JSDOM('<div data-actions><span>text</span><button class="reaction-chip"></button></div>');
  globalThis.window=window;
  t.after(()=>{window.close(); delete globalThis.window;});
  const currentTarget=window.document.querySelector('div');
  const event={currentTarget,target:currentTarget.firstChild,touches:[{clientX:60,clientY:30}]};
  let likes=0;
  const gesture=messageGesture(()=>{},null,undefined,()=>likes++);
  function tap(e) { gesture.onTouchStart(e); gesture.onTouchEnd(e); }
  tap(event);
  gesture.onTouchCancel(event);
  tap(event);
  assert.equal(likes,0);
  tap(event);
  gesture.onDoubleClick(event);
  assert.equal(likes,1);
  delete currentTarget.handledTouch;
  gesture.onDoubleClick({...event,target:currentTarget.lastChild});
  assert.equal(likes,1);
  gesture.onDoubleClick(event);
  assert.equal(likes,2);
});
test('every selectable emoji is one reaction, including flags and mixed skin tones',async()=>{
  const {isReaction}=await import('../src/reactions.js');
  const {default:data}=await import('emojibase-data/en/compact.json',{with:{type:'json'}});
  const options=data.filter(x=>x.group!=null && x.group!==2).flatMap(x=>[x,...(x.skins||[])]);
  assert.ok(options.length>3900);
  for (const option of options) assert.ok(isReaction(option.unicode),option.label);
  for (const invalid of ['ok','aa👍','👍👍','❤️ ','','❤️\n',null,1,{},'a'.repeat(500)]) assert.equal(isReaction(invalid),false);
});
