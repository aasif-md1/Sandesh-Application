import { createHash } from 'node:crypto';
import { sealCode, openCode, wrapRecovery, recoverHere } from '../../client/src/vault.js';
import { historySync } from '../../client/src/sync.js';
import { firstUnread, parseContact, selectChats, updateFlags, toggleStar, parts, preview } from '../../client/src/inbox.js';
import { signature, newRecoveryCode, makeIdentity, unlockIdentity, recoveryKey } from '../../client/src/crypto.js';
import { uploadDrive, restoreDrive } from '../../client/src/drive.js';
import { createBackup, restoreBackup } from '../../client/src/backup.js';
import { createTransport } from '../../client/src/ratchet.js';
import { flushOutbox, pendingMessage } from '../../client/src/outbox.js';
import { readFile, writeFile } from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdtemp, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { io } from 'socket.io-client';
import { MongoMemoryServer, MongoMemoryReplSet } from 'mongodb-memory-server-core';
import sharp from 'sharp';

export function runChatTests(mongo) {
  test(mongo ? 'Disposable MongoDB' : 'Isolated JSON store', { timeout: 120000 }, async t => {
    const temp = await mkdtemp(join(tmpdir(), 'sandesh-'));
    const file = join(temp, 'store.json');
    const cluster = mongo && process.env.SANDESH_CLUSTER === '1';
    const db = mongo && (cluster ? await MongoMemoryReplSet.create({ replSet: { count: 1 } }) : await MongoMemoryServer.create());
    const oldId = new mongoose.Types.ObjectId();
    const oldPassword = 'legacy-test-only-pass';
    const legacy = {
      _id: oldId, name: 'Existing', username: 'existing', userCode: '123123', email: 'existing@gmail.com',
      password: await bcrypt.hash(oldPassword, 4), publicKey: 'preserved-key', keyBackup: 'preserved-backup'
    };
    const connection = db && await mongoose.createConnection(db.getUri()).asPromise();
    if (db) await connection.collection('users').insertOne(legacy);
    else await writeFile(file, JSON.stringify({ users: [legacy], rooms: [], messages: [] }));
    const launch = () => spawn(process.execPath, ['--import', './test/mailbox.js', 'src/server.js'], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
      env: { ...process.env, NODE_ENV: 'test', PORT: '0', STORE: mongo ? 'mongo' : 'local',
        MONGODB_URI: db ? db.getUri() : '', LOCAL_STORE_PATH: file,
        CLERK_PUBLISHABLE_KEY: '', CLERK_SECRET_KEY: '', OTP_HMAC_KEY: 'test-only-generated-mail',
        FIREBASE_PROJECT_ID: 'demo-sandesh', FIREBASE_APP_ID: 'unused', FIREBASE_API_KEY: 'unused',
        SMTP_USER: 'sender@example.com', SMTP_PASS: 'test-only', SMTP_PORT: '465',
        CLIENT_URL: 'http://localhost:5173' }
    });
    const child = launch();
    const otherWorker = cluster ? launch() : null;
    const sockets = [];
    t.after(async () => {
      sockets.forEach(s => s.disconnect());
      for (const worker of [child, otherWorker]) if (worker && worker.exitCode === null) {
        const done = once(worker, 'exit');
        worker.kill();
        await done;
      }
      if (db) { await connection.close(); await db.stop(); }
      else {
        // The test child can exit between the local store's write and rename.
        for (const path of [file, file + '.tmp']) {
          await unlink(path).catch(error => {
            if (error.code !== 'ENOENT') throw error;
          });
        }
      }
      await rmdir(temp);
    });
    const listening = worker => new Promise((resolve, reject) => {
      worker.once('exit', () => reject(new Error('Server exited')));
      worker.stdout.on('data', chunk => {
        const found = chunk.toString().match(/listening on (\d+)/);
        if (found) resolve(found[1]);
      });
    });
    const [port, otherPort] = await Promise.all([listening(child), otherWorker && listening(otherWorker)]);
    const url = 'http://127.0.0.1:' + port;
    const otherURL = otherPort ? 'http://127.0.0.1:' + otherPort : url;
    async function request(path, user, body, method = body ? 'POST' : 'GET', headers = {}) {
      const base = path === '/auth/otp/verify' ? otherURL : url;
      const r = await fetch(base + '/api' + path, { method, body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', 'X-Sandesh': '1', Cookie: user?.cookie || '', ...headers } });
      const cookies = r.headers.getSetCookie();
      const result = r.headers.get('content-type')?.includes('json') ? await r.json() : null;
      return { status: r.status, result, cookie: cookies.at(-1) };
    }
    const cookieOf = response => ({ cookie: response.cookie.split(';')[0] });
    async function advance(ms) {
      for (const worker of [child, otherWorker].filter(Boolean)) {
        const ack = once(worker, 'message');
        worker.send({ ms });
        assert.equal((await ack)[0].advanced, true);
      }
    }
    async function sendCode(body, browser = null, resend = false) {
      const received = once(child, 'message');
      const response = await request(resend ? '/auth/otp/resend' : '/auth/otp/send', browser, body);
      assert.equal(response.status, 200);
      assert.equal(response.result.expiresIn, 300);
      assert.equal(response.result.otp, undefined);
      const [mail] = await received;
      assert.equal(mail.to, body.email);
      assert.match(mail.otp, /^\d{6}$/);
      assert.match(response.cookie, /HttpOnly/);
      const source = cookieOf(response);
      return { otp: mail.otp, source, verify: (otp = mail.otp) => request('/auth/otp/verify', source, { otp }) };
    }
    async function register(username) {
      const check = await request('/auth/chat-code', null, { username });
      assert.equal(check.status, 200);
      assert.match(check.result.userCode, /^\d{8}$/);
      const sent = await sendCode({ mode: 'create', username, email: username + '@gmail.com', reservation: check.result.reservation });
      assert.equal((await request('/me', sent.source)).status, 401);
      const r = await sent.verify();
      assert.equal(r.status, 201);
      assert.equal(r.result.user.userCode, check.result.userCode);
      assert.equal(r.result.user.email, username + '@gmail.com');
      assert.equal(r.result.user.emailVerified, true);
      assert.equal((await sent.verify()).status, 410);
      assert.match(r.cookie, /HttpOnly/);
      assert.match(r.cookie, /SameSite=Strict/i);
      assert.equal(r.result.token, undefined);
      return { ...r.result.user, ...cookieOf(r) };
    }
    async function connect(user, base = url) {
      const s = io(base, { auth: { uid: user._id }, transports: ['websocket'], extraHeaders: { Cookie: user.cookie }, reconnection: false });
      sockets.push(s);
      const [presence] = await Promise.race([once(s, 'presence:list'), once(s, 'connect_error').then(([e]) => Promise.reject(e))]);
      return { s, presence };
    }
    const send = (s, event, payload) => s.timeout(4000).emitWithAck(event, payload);
    const alice = await register('alice');
    const bob = await register('bob');
    const chris = await register('chris');
    const known = new Map();
    const pin = (owner, peer, fingerprint) => {
      const key = owner + ':' + peer;
      if (!known.has(key)) known.set(key, fingerprint);
      assert.equal(known.get(key), fingerprint);
    };
    const keys = new Map();
    const transports = new Map();
    const stores = new Map();
    const deliveryAuth = new Map();
    async function link(user, data = new Map()) {
      const engine = createTransport(keys.get(user._id), pin, async (path, body, method) => {
        if (path === '/me/delivery' && body.pull) deliveryAuth.set(body.curve,{curve:body.curve,token:body.token});
        const { status, result } = await request(path, user, body, method);
        if (status >= 400) throw new Error(path + ' ' + status + ' ' + result?.message);
        return result;
      }, {
        get: key => structuredClone(data.get(key)),
        setMany: entries => {
          if (data.blockWrites) throw new Error('Simulated storage full');
          entries.forEach(([k, v]) => data.set(k, structuredClone(v)));
        },
        del: key => data.delete(key),
        lock: (_, run) => run()
      });
      await engine.start();
      return engine;
    }
    const encryptFor = (sender, room, draft) => transports.get(sender).seal(room, draft);
    const announcement = async (socket, user) => {
      const [{ roomId, messageId, ...rest }] = await once(socket, 'message:available');
      assert.deepEqual(rest, {});
      const page = await request('/rooms/' + roomId + '/messages', user);
      return [page.result.find(row => row._id === messageId)];
    };
    const readAs = (user, message) => transports.get(user).open(message);
    await t.test('enroll once, restore with recovery key and reject a different key', async () => {
      for (const account of [alice, bob, chris]) {
        const code = newRecoveryCode();
        const key = await recoveryKey(code);
        assert.equal(key.extractable, false);
        const bundle = await makeIdentity(account._id, key);
        assert.equal((await request('/me/encryption', account, bundle)).status, 201);
        assert.equal((await request('/me/encryption', account, bundle)).status, 409);
        const saved = (await request('/me/encryption', account)).result;
        assert.equal(saved.publicKey, bundle.publicKey);
        assert.match(saved.resumeTag, /^[a-f0-9]{64}$/);
        assert.notEqual(saved.resumeTag, saved.tag);
        assert.equal((await request('/me/encryption', account)).result.resumeTag, saved.resumeTag);
        assert.ok(!JSON.stringify(saved).includes(code));
        await assert.rejects(unlockIdentity(account._id, saved, await recoveryKey(newRecoveryCode())));
        keys.set(account._id, await unlockIdentity(account._id, saved, await recoveryKey(code)));
        stores.set(account, new Map());
        transports.set(account, await link(account, stores.get(account)));
      }
    });
    const a = (await connect(alice)).s;
    const { s: b, presence } = await connect(bob, otherURL);

    await t.test('session, origin and disabled direct login', async () => {
      assert.deepEqual(presence, []);
      assert.equal((await request('/rooms')).status, 401);
      assert.equal((await request('/me', alice)).result.username, 'alice');
      assert.equal((await request('/auth/google', null, { email: alice.email })).status, 401);
      const driveClient = await request('/drive/client');
      assert.deepEqual(Object.keys(driveClient.result), ['clientId']);
      assert.match(driveClient.result.clientId, /\.apps\.googleusercontent\.com$/);
      const config = await request('/config');
      assert.deepEqual(config.result, { emailOtp: true });
      assert.equal((await request('/auth/firebase', null, { mode: 'login' })).status, 410);
      assert.equal((await request('/auth/login', null, { login: alice.email, password: 'old' })).status, 410);
      assert.equal((await request('/auth/register', null, { email: alice.email })).status, 410);
      assert.equal((await request('/me', alice, { name: 'change' }, 'PATCH', { Origin: 'https://example.org' })).status, 403);
      assert.equal((await request('/me', alice, { avatar: 'https://example.org/avatar' }, 'PATCH')).status, 400);
    });
    let dm, room;
    await t.test('direct chat requires both identifiers, codes stay private', async () => {
      assert.equal((await request('/dm/' + bob._id, alice, {})).status, 404);
      assert.equal((await request('/dm/connect', alice, { username: 'bob', code: 'wrong' })).status, 403);
      const params = { username: 'bob', code: bob.userCode };
      dm = (await request('/dm/connect', alice, params)).result;
      assert.equal(dm.members.length, 2);
      assert.ok(dm.members.every(m => m.publicKey && !m.keyBackup && !m.userCode && !m.password && !m.email));
      assert.equal((await request('/dm/connect', alice, params)).result._id, dm._id);
      const rotated = await request('/me/regenerate-code', bob, {});
      assert.notEqual(rotated.result.userCode, bob.userCode);
      const issued = db ? (await connection.collection('issuedcodes').find({}).toArray()).map(row => row._id)
        : JSON.parse(await readFile(file, 'utf8')).issuedCodes;
      for (const code of [bob.userCode, rotated.result.userCode]) assert.ok(issued.includes(code));
      assert.equal((await request('/dm/connect', alice, params)).status, 403);
    });
    await t.test('hidden activity stays out of presence lists and public profiles', async () => {
      assert.equal((await request('/me/activity', alice, { hidden: 'yes' }, 'PATCH')).status, 400);
      assert.equal((await request('/me/activity', alice, { hidden: true }, 'PATCH')).status, 200);
      assert.equal((await request('/me', alice)).result.hideActivity, true);
      const viewer = await connect(bob, otherURL);
      assert.ok(!viewer.presence.includes(alice._id));
      assert.ok(!(await send(viewer.s, 'live:sync', { ids: [] })).online.includes(alice._id));
      viewer.s.disconnect();
      const profile = (await request('/rooms', bob)).result[0].members.find(m => m._id === alice._id);
      assert.equal(profile.lastSeen, undefined);
      assert.equal(profile.hideActivity, undefined);
      assert.equal((await request('/me/activity', alice, { hidden: false }, 'PATCH')).status, 200);
    });
    await t.test('concurrent prekey claims, exhaustion and refill respect room membership', async () => {
      const path = '/rooms/' + dm._id;
      const bobDevice = transports.get(bob);
      const claim = user => request(path + '/prekeys', user, { curves: [bobDevice.device] });
      assert.equal((await request(path + '/devices', chris)).status, 403);
      assert.equal((await claim(chris)).status, 403);
      const [first, second] = await Promise.all([claim(alice), claim(alice)]);
      assert.equal(first.status, 200);
      assert.equal(second.status, 200);
      assert.notEqual(first.result[0].index, second.result[0].index);
      const refill = once(b, 'device:refill');
      for (let i = 2; i < 32; i++) assert.equal((await claim(alice)).result[0].index, i);
      assert.equal((await refill)[0], bobDevice.device);
      assert.equal((await claim(alice)).status, 409);
      await bobDevice.start();
      const fresh = (await claim(alice)).result[0];
      assert.equal(fresh.index, 0);
      assert.ok(fresh.keys.every(k => !first.result[0].keys.includes(k)));
    });
    await t.test('private membership, replies, deletion and preview', async () => {
      room = (await request('/rooms', alice, { type: 'private', name: 'Study' })).result;
      const path = '/rooms/' + room._id + '/messages';
      assert.equal((await request(path, chris)).status, 403);
      assert.equal((await request('/rooms/join', bob, { id: room._id })).status, 404);
      const solo = await encryptFor(alice, room, { text: 'Only one member' });
      const admitted = await request('/rooms/join', bob, { code: room.code });
      assert.equal(admitted.status, 200);
      assert.equal(admitted.result.code, undefined);
      assert.equal((await request('/rooms/' + room._id + '/rotate-invite', bob, {})).status, 403);
      const changed = await request('/rooms/' + room._id + '/rotate-invite', alice, {});
      assert.equal(changed.status, 200);
      assert.notEqual(changed.result.code, room.code);
      assert.equal((await request('/rooms/join', chris, { code: room.code })).status, 404);
      assert.ok((await send(a, 'message:send', solo)).error);
      room = (await request('/rooms', alice)).result.find(r => r._id === room._id);
      const received = announcement(b, bob);
      const outgoing = await encryptFor(alice, room, { text: 'Private text हिन्दी' });
      assert.ok((await send(a, 'message:send', { roomId: room._id, text: 'hello' })).error);
      assert.ok((await send(a, 'message:send', { ...outgoing, text: 'hello' })).error);
      assert.ok((await send(a, 'message:send', outgoing)).ok);
      const [msg] = await received;
      assert.equal(msg.sender.userCode, undefined);
      assert.equal(msg.sender.keyBackup, undefined);
      assert.equal(msg.sender.password, undefined);
      assert.equal(msg.text, undefined);
      assert.equal(msg.image, undefined);
      assert.ok(msg.ciphertext);
      assert.equal((await readAs(bob, msg)).text, 'Private text हिन्दी');
      assert.equal((await readAs(alice, msg)).text, 'Private text हिन्दी');
      assert.ok((await readAs(chris, msg)).inaccessible);
      assert.equal((await readAs(bob, (await request(path, bob)).result[0])).text, 'Private text हिन्दी');
      assert.equal((await request('/rooms', bob)).result.find(r => r._id === room._id).last.text, 'Encrypted message');
      if (!mongo) assert.ok(!(await readFile(file, 'utf8')).includes('Private text'));
      await assert.rejects(readAs(bob, { ...msg, room: dm._id }));
      await assert.rejects(readAs(bob, { ...msg, sender: dm.members.find(m => m._id === bob._id) }));
      const tampered = Buffer.from(msg.ciphertext, 'base64');
      tampered[tampered.length - 1] ^= 1;
      await assert.rejects(readAs(bob, { ...msg, ciphertext: tampered.toString('base64') }));
      assert.ok((await send(a, 'message:send', outgoing)).error);
      const crossRoom = await encryptFor(bob, dm, { replyTo: msg._id, text: 'reply' });
      assert.ok((await send(b, 'message:send', crossRoom)).error);
      assert.ok((await send(b, 'message:delete', { messageId: msg._id })).error);
      assert.ok((await send(a, 'message:delete', { messageId: msg._id })).ok);
      assert.equal((await request(path, bob)).result[0].ciphertext, null);
      assert.equal((await request('/rooms', bob)).result.find(r => r._id === room._id).last.text, 'Message deleted');
    });
    await t.test('photos, same-room reply and unread status', async () => {
      const roomId = dm._id;
      assert.ok((await send(b, 'message:send', { roomId, image: 'data:image/png;base64,YWJj' })).error);
      const buf = await sharp({ create: { width: 3, height: 3, channels: 3, background: 'green' } }).jpeg().toBuffer();
      const image = 'data:image/jpeg;base64,' + buf.toString('base64');
      const photo = announcement(a, alice);
      const packet = await encryptFor(bob, dm, { text: 'Encrypted caption', image });
      assert.ok((await send(b, 'message:send', packet)).ok);
      const [m] = await photo;
      assert.equal(m.image, undefined);
      assert.deepEqual(await readAs(alice, m), { text: 'Encrypted caption', image });
      assert.ok(!JSON.stringify(m).includes('Encrypted caption'));
      assert.equal((await request('/rooms', alice)).result.find(r => r._id === roomId).unread, 1);
      await send(a, 'read', { roomId });
      assert.equal((await request('/rooms', alice)).result.find(r => r._id === roomId).unread, 0);
      assert.ok((await send(a, 'message:send', await encryptFor(alice, dm, { replyTo: m._id, text: 'nice' }))).ok);
      const history = () => request('/rooms/' + roomId + '/messages', alice);
      const reply = (await history()).result.at(-1);
      assert.equal(reply.replyTo._id, m._id);
      assert.equal((await readAs(bob, reply)).text, 'nice');
      await assert.rejects(readAs(bob, { ...reply, replyTo: null }));
      await send(b, 'message:delete', { messageId: m._id });
      assert.equal((await history()).result.at(-1).replyTo.deleted, true);
    });
    await t.test('ratchet advances, handles reordered packets and keeps history device-local', async t => {
      const path = '/rooms/' + dm._id + '/messages';
      const first = await encryptFor(bob, dm, { text: 'one' });
      const second = await encryptFor(bob, dm, { text: 'two' });
      assert.equal(first.ratchet.boxes[0].type, 1);
      assert.notEqual(first.ratchet.boxes[0].body, second.ratchet.boxes[0].body);
      assert.ok((await send(b, 'message:send', { ...first, ratchet: undefined })).error);
      const modified = structuredClone(first);
      modified.ratchet.boxes[0].body = second.ratchet.boxes[0].body;
      assert.ok((await send(b, 'message:send', modified)).error);
      assert.ok((await send(b, 'message:send', first)).ok);
      assert.ok((await send(b, 'message:send', second)).ok);
      const messages = (await request(path, alice)).result;
      const one = messages.find(m => m._id === first.messageId);
      const two = messages.find(m => m._id === second.messageId);
      assert.equal((await readAs(alice, two)).text, 'two');
      assert.equal((await readAs(alice, one)).text, 'one');
      const resumed = await link(alice, stores.get(alice));
      assert.equal((await resumed.open(one)).text, 'one');
      await resumed.forget(one._id);
      await assert.rejects(resumed.open(one));
      const voice = { data: 'data:audio/ogg;base64,' + Buffer.from('OggS-sync-voice').toString('base64'), seconds: 5 };
      const jpg = await sharp({ create: { width: 9, height: 8, channels: 3, background: 'blue' } }).jpeg().toBuffer();
      const image = 'data:image/jpeg;base64,' + jpg.toString('base64');
      for (const draft of [{ voice }, { image, text: 'Photo to sync' }]) {
        assert.ok((await send(a, 'message:send', await resumed.seal(dm, draft))).ok);
      }
      const [voiceRow, photoRow] = (await request(path, alice)).result.slice(-2);
      await t.test('read indicators cannot clear queued content, only committed device receipts do', async () => {
        const bad = { curve: resumed.device, token: '0'.repeat(64), saved: [two._id] };
        assert.equal((await request('/me/delivery', alice, bad)).status, 403);
        assert.equal((await request('/me/delivery', chris, bad)).status, 403);
        await send(a, 'read', { roomId: dm._id });
        await resumed.receive();
        const rows = async () => (await request(path, alice)).result;
        assert.ok((await rows()).find(row => row._id === two._id).ciphertext);
        await transports.get(bob).receive();
        const page = await rows();
        const compact = page.find(row => row._id === two._id);
        assert.ok(compact.delivered);
        assert.equal(compact.ciphertext, undefined);
        assert.equal(compact.ratchet.boxes, undefined);
        assert.equal(compact.pending, undefined);
        const raw = db ? await connection.collection('messages').findOne({ _id: new mongoose.Types.ObjectId(two._id) })
          : JSON.parse(await readFile(file, 'utf8')).messages.find(row => row._id === two._id);
        for (const key of ['text', 'image', 'ciphertext', 'pending', 'archive']) assert.equal(raw[key], undefined);
        assert.deepEqual(Object.keys(raw.ratchet).sort(), ['proof', 'v']);
        assert.equal((await resumed.open(compact)).text, 'two');
        await assert.rejects(resumed.open({ ...compact, room: room._id }));
        assert.ok(page.find(row => row._id === one._id).ciphertext, 'missing local copy stays queued');
        assert.ok(page.find(row => row._id === voiceRow._id).delivered);
        assert.ok(page.find(row => row._id === photoRow._id).delivered);
      });
      const receivedStore = new Map();
      const other = await link(alice, receivedStore);
      assert.ok((await other.open(two)).inaccessible);
      await t.test('only approved linked devices can transfer history, retry safely and still receive new messages', async t => {
        const { s: target, presence: peers } = await connect(alice, otherURL);
        assert.ok(peers.includes(bob._id));
        const identity = keys.get(alice._id);
        const states = {};
        function watch(name) {
          return state => { states[name] = state; };
        }
        async function waitFor(name, state) {
          for (let i = 0; i < 400 && states[name]?.state !== state; i++) await new Promise(r => setTimeout(r, 15));
          assert.equal(states[name]?.state, state, JSON.stringify(states[name]));
        }
        assert.equal(other.needsHistory, true);
        assert.equal(resumed.needsHistory, false);
        const source = historySync(identity, resumed, a, watch('source'), () => {});
        // The receiver must reject any altered packet before committing it.
        let damage = true;
        const receiver = {
          connected: true,
          on(event, listener) {
            if (event === 'sync:receive') {
              this.receive = (packet, ack) => {
                if (damage) {
                  const buf = Buffer.from(packet.blob, 'base64');
                  buf[buf.length - 1] ^= 1;
                  packet.blob = buf.toString('base64');
                }
                listener(packet, ack);
              };
              target.on(event, this.receive);
            } else target.on(event, listener);
          },
          off(event, listener) { target.off(event, event === 'sync:receive' ? this.receive : listener); },
          emit: target.emit.bind(target),
          timeout: target.timeout.bind(target)
        };
        const dest = historySync(identity, other, receiver, watch('dest'), () => {});
        await waitFor('source', 'approve');
        await source.approve('wrong');
        assert.ok(states.source.mismatch);
        assert.ok((await other.open(two)).inaccessible);
        const code = states.dest.code;
        dest.dismiss();
        await waitFor('source', undefined);
        await dest.request();
        await waitFor('source', 'approve');
        assert.notEqual(states.dest.code, code);
        assert.ok((await send(b, 'sync:request', { curve: other.device })).error);
        await t.test('changed history ciphertext cannot populate the new device', async () => {
          await source.approve(states.dest.code);
          await waitFor('dest', 'failed');
          assert.ok((await other.open(two)).inaccessible);
          assert.equal([...receivedStore.keys()].some(k => k.includes(':message:')), false);
          damage = false;
        });
        await dest.request();
        await waitFor('source', 'approve');
        const packets = [];
        const observe = (name, data) => {
          if (name === 'sync:chunk') packets.push(structuredClone(data));
        };
        a.onAnyOutgoing(observe);
        await source.approve(states.dest.code);
        await waitFor('dest', 'done');
        assert.ok(states.dest.count >= 1);
        assert.ok(states.dest.skipped >= 1);
        assert.equal((await other.open(two)).text, 'two');
        await t.test('photos and voice notes survive reload with fresh local keys', async () => {
          const reopened = await link(alice, receivedStore);
          const synced = (await request(path, alice)).result;
          assert.equal((await reopened.open(synced.find(r => r._id === photoRow._id))).image, image);
          assert.deepEqual((await reopened.open(synced.find(r => r._id === voiceRow._id))).voice, voice);
          assert.equal((await reopened.open(synced.find(r => r._id === two._id))).text, 'two');
          assert.equal((await reopened.open(photoRow)).image, image);
          assert.deepEqual((await reopened.open(voiceRow)).voice, voice);
          assert.ok(!JSON.stringify(packets).includes('Photo to sync'));
          assert.ok(!JSON.stringify(packets).includes(voice.data));
          assert.ok(!JSON.stringify([...receivedStore.values()]).includes('Photo to sync'));
          assert.equal(reopened.device, other.device);
          assert.notEqual(reopened.device, resumed.device);
        });
        assert.ok(packets.length >= 4);
        assert.ok((await send(a, 'sync:chunk', packets[0])).error);
        await dest.request();
        await waitFor('source', 'approve');
        await source.approve(states.dest.code);
        await waitFor('dest', 'done');
        assert.equal(states.dest.count, 0);
        a.offAnyOutgoing(observe);
        source.dispose();
        dest.dispose();
        target.disconnect();
      });
      await t.test('encrypted offline backup restores delivered messages only for the original account', async () => {
        const owner = keys.get(alice._id);
        const backup = await createBackup(owner, resumed);
        assert.ok(backup.count >= 3);
        const file = new Blob([backup.data]);
        assert.ok(!Buffer.from(backup.data).includes('Photo to sync'));
        await other.forget(photoRow._id);
        const photo = (await request(path, alice)).result.find(row => row._id === photoRow._id);
        assert.ok((await other.open(photo)).inaccessible);
        await assert.rejects(restoreBackup(keys.get(bob._id), other, file));
        const altered = backup.data.slice();
        altered[altered.length - 1] ^= 1;
        await assert.rejects(restoreBackup(owner, other, new Blob([altered])));
        assert.equal((await restoreBackup(owner, other, file)).count, 1);
        assert.equal((await other.open(photo)).image, image);
        assert.equal((await restoreBackup(owner, other, file)).count, 0);
      });
      await t.test('Drive saves only encrypted batches, restores to another device and never replaces a good copy', async () => {
        const owner = keys.get(alice._id);
        const files = [];
        const drive = {
          list: async prefix => files.filter(file => file.name.startsWith(prefix)),
          upload: async (name, data) => {
            const file = { name, data, id: String(files.length), version: '1' };
            files.push(file);
            return file;
          },
          download: async file => new Blob([file.data])
        };
        assert.equal((await request('/me/drive')).status, 401);
        assert.equal((await request('/me/drive', alice)).status, 200);
        assert.equal((await request('/me/drive/token', alice, { code: 'fake' })).status, 403);
        const backup = await uploadDrive(owner, resumed, drive);
        assert.ok(backup.count >= 3);
        const saved = files.length;
        assert.ok(!files.some(f => f.name.includes(owner.uid) || Buffer.from(f.data).includes('Photo to sync')));
        assert.equal((await uploadDrive(owner, resumed, drive, backup.index)).count, 0);
        assert.equal((await uploadDrive(owner, resumed, drive)).count, 0);
        assert.equal(files.length, saved);
        await resumed.driveState(() => ({ grant: 'test-grant', index: backup.index }));
        assert.equal((await resumed.driveState()).grant, 'test-grant');
        assert.ok(!JSON.stringify([...stores.get(alice).values()]).includes('test-grant'));
        await other.forget(photoRow._id);
        await other.forget(voiceRow._id);
        await assert.rejects(restoreDrive(keys.get(bob._id), other, drive), /empty/);
        const damaged = { ...drive, download: async () => new Blob(['damaged']) };
        assert.equal((await restoreDrive(owner, other, damaged)).failed, saved);
        const restored = await restoreDrive(owner, other, drive);
        assert.equal(restored.count, 2);
        assert.equal((await restoreDrive(owner, other, drive)).count, 0);
        const fresh = await link(alice, receivedStore);
        const rows = (await request(path, alice)).result;
        assert.equal((await fresh.open(rows.find(r => r._id === photoRow._id))).image, image);
        assert.deepEqual((await fresh.open(rows.find(r => r._id === voiceRow._id))).voice, voice);
        await assert.rejects(uploadDrive(owner, resumed, { ...drive, list: async () => [], upload: async () => { throw Error('offline'); } }), /offline/);
        assert.equal(files.length, saved);
      });
      const multi = await encryptFor(bob, dm, { text: 'three' });
      assert.equal(multi.ratchet.boxes.length, 2);
      assert.ok((await send(b, 'message:send', multi)).ok);
      const three = (await request(path, alice)).result.at(-1);
      receivedStore.blockWrites = true;
      assert.ok(await other.receive() > 0);
      receivedStore.blockWrites = false;
      assert.equal((await resumed.open(three)).text, 'three');
      assert.equal((await request('/me/devices/' + encodeURIComponent(other.device), alice, undefined, 'DELETE')).status, 403);
      await t.test('offline browser blocks cleanup until its own save, concurrent ACKs are idempotent', async () => {
        const queue = async () => (await request(path, alice)).result.find(row => row._id === three._id);
        await Promise.all([resumed.receive(), transports.get(bob).receive()]);
        assert.ok((await queue()).ciphertext);
        await other.receive();
        const row = await queue();
        assert.equal(row.ciphertext, undefined);
        assert.equal(row.ratchet.boxes, undefined);
        assert.equal((await other.open(row)).text, 'three');
        await resumed.receive();
        assert.ok((await queue()).delivered);
      });
      const directory = (await request('/rooms/' + dm._id + '/devices', bob)).result;
      const published = directory.find(d => d.uid === alice._id).devices.find(d => d.curve === other.device);
      await resumed.unlink(other.device);
      assert.equal((await request('/me/devices', alice, published)).status, 400);
      await assert.rejects(other.start(), /unlinked/);
      const next = await encryptFor(bob, dm, { text: 'four' });
      assert.equal(next.ratchet.boxes.length, 1);
    });
    await t.test('voice notes stay inside the encrypted envelope, including on reload', async () => {
      const voice = { data: 'data:audio/ogg;base64,' + Buffer.from('OggS-test-voice-payload').toString('base64'), seconds: 19,
        wave: [4, 42, 86, 21, 70, 10] };
      const bad = [{ ...voice, seconds: 121 }, { ...voice, data: 'https://example.org/voice' },
        { ...voice, data: 'data:audio/mp4;base64,ZmFrZQ==' }];
      for (const item of bad) await assert.rejects(encryptFor(bob, dm, { voice: item }));
      await assert.rejects(encryptFor(bob, dm, { voice, image: 'data:image/jpeg;base64,/9j/' }));
      const packet = await encryptFor(bob, dm, { voice });
      assert.ok(!JSON.stringify(packet).includes(voice.data));
      assert.ok((await send(b, 'message:send', { ...packet, voice })).error);
      const inbound = announcement(a, alice);
      const sent = await send(b, 'message:send', packet);
      assert.ok(sent.ok);
      const [note] = await inbound;
      assert.equal(sent.createdAt, note.createdAt);
      assert.equal(note.wave, undefined);
      assert.equal(note.voice, undefined);
      const saved = await readAs(alice, note);
      assert.equal(preview(saved), 'Voice note');
      const inbox = (await request('/rooms', alice)).result;
      const local = await transports.get(alice).previews(inbox);
      assert.equal(inbox.find(r => r._id === dm._id).last.text, 'Encrypted message');
      assert.equal(local.find(r => r._id === dm._id).last.text, 'Voice note');
      const mismatch = await transports.get(alice).previews([{ _id: room._id, last: inbox.find(r => r._id === dm._id).last }]);
      assert.equal(mismatch[0].last.text, 'Encrypted message');
      assert.deepEqual(saved.voice, voice);
      assert.deepEqual(await readAs(bob, note), saved);
      const resumed = await link(alice, stores.get(alice));
      assert.deepEqual((await resumed.open(note)).voice, voice);
      await resumed.organizer(data => toggleStar(data, dm._id, note._id));
      await resumed.removeHere(dm._id,note._id,note.ratchet.proof);
      const afterDelete = await link(alice, stores.get(alice));
      const flags = (await afterDelete.organizer())[dm._id];
      assert.ok(flags.removed.includes(note._id));
      assert.ok(!flags.stars?.includes(note._id));
      const erased = await afterDelete.open(note);
      assert.ok(erased.removedHere && !erased.voice);
      assert.equal((await afterDelete.previews(inbox)).find(r=>r._id===dm._id).last.text,'');
      assert.deepEqual((await readAs(bob,note)).voice,voice);
      if (!mongo) assert.ok(!(await readFile(file, 'utf8')).includes(voice.data));
    });

    await t.test('shared contact details fill both fields and unread counts ignore own or deleted messages', () => {
      assert.deepEqual(parseContact('@Test_User #034415'), { username: 'test_user', code: '034415' });
      assert.equal(parseContact('https://example.org/@test_user #034415'), null);
      assert.equal(parseContact('test_user'), null);
      const rows = [{ _id: 'sent', sender: alice }, { _id: 'a', sender: bob },
        { _id: 'b', sender: alice }, { _id: 'c', sender: bob }, { _id: 'd', sender: bob, deleted: true }];
      assert.equal(firstUnread(rows, 0, alice._id), null);
      assert.equal(firstUnread(rows, 1, alice._id), 'c');
      assert.equal(firstUnread(rows, 2, alice._id), 'a');
    });
    await t.test('room wallpapers persist encrypted, stay separate and reset to the default', async () => {
      const device = transports.get(alice);
      const wall = { wallpaper: 'sunset', wallStrength: 63 };
      await device.wallpaper(dm._id, wall);
      const reopened = await link(alice, stores.get(alice));
      assert.deepEqual(await reopened.wallpaper(dm._id), wall);
      assert.equal(await reopened.wallpaper(room._id), null);
      assert.equal(await transports.get(bob).wallpaper(dm._id), null);
      assert.ok(!JSON.stringify([...stores.get(alice).values()]).includes('sunset'));
      await device.wallpaper(dm._id, null);
      assert.equal(await reopened.wallpaper(dm._id), null);
    });
    await t.test('local chat organization survives reload and stays private to each account', async () => {
      const device = transports.get(alice);
      const prefs = await device.organizer(data => {
        updateFlags(data, dm._id, { pinned: true, unread: true, muted: true });
        toggleStar(data, dm._id, 'test-star');
      });
      const reopened = await link(alice, stores.get(alice));
      assert.deepEqual(await reopened.organizer(), prefs);
      assert.deepEqual(await transports.get(bob).organizer(), {});
      assert.ok(!JSON.stringify([...stores.get(alice).values()]).includes('test-star'));
      const rooms = [room, dm].map(r => ({ ...r, unread: 0 }));
      const list = (filter = 'all', archived = false) => selectChats(rooms, prefs, r => ({ title: r.name }), filter, '', archived);
      assert.equal(list()[0]._id, dm._id);
      assert.equal(list('groups').length, 1);
      assert.equal(list('unread').length, 1);
      updateFlags(prefs, dm._id, { archived: true });
      assert.equal(list('direct').length, 0);
      assert.equal(list('all', true)[0]._id, dm._id);
      assert.equal(prefs[dm._id].pinned, undefined);
      toggleStar(prefs, dm._id, 'test-star');
      assert.equal(prefs[dm._id].stars, undefined);
      assert.ok(prefs[dm._id].muted);
      const text = 'hi https://example.org/map. javascript:alert(1) https://user:pw@example.org/';
      assert.deepEqual(parts(text).filter(p => p.href).map(p => p.href), ['https://example.org/map']);
      assert.equal(parts(text).map(p => p.text).join(''), text);
    });
    await t.test('editing preserves the message ID and protects the original until an edit succeeds', async () => {
      const sender = transports.get(bob);
      const original = await sender.seal(dm,{text:'Meet at four'});
      const incoming = announcement(a,alice);
      assert.ok((await send(b,'message:send',original)).ok);
      const [first] = await incoming;
      assert.equal((await readAs(alice,first)).text,'Meet at four');
      await sender.receive();
      await transports.get(alice).receive();
      const packet = await sender.seal(dm,{text:'Meet at five'},{editId:first._id});
      const edit = {packet, previous:first.ratchet.proof};
      assert.ok((await send(a,'message:edit',edit)).error);
      assert.equal((await sender.open(first)).text,'Meet at four');
      const update = announcement(a,alice);
      const ack = await send(b,'message:edit',edit);
      assert.ok(ack.ok,ack.error);
      const [row] = await update;
      assert.equal(row.createdAt,first.createdAt);
      assert.equal(row._id,first._id);
      assert.equal(row.editedAt,ack.editedAt);
      const oldAck = { ...deliveryAuth.get(transports.get(alice).device), saved:[first._id] };
      assert.equal((await request('/me/delivery',alice,oldAck)).status,200);
      const pending = await request('/me/delivery',alice,{...oldAck,saved:[],pull:true});
      assert.ok(pending.result.rows.some(m=>m._id===first._id && m.ratchet.proof===packet.ratchet.proof));
      assert.equal((await readAs(alice,row)).text,'Meet at five');
      assert.equal((await sender.open(row)).text,'Meet at five');
      assert.ok((await send(b,'message:edit',edit)).error);
      await sender.receive();
      await transports.get(alice).receive();
      const page = await request('/rooms/'+dm._id+'/messages',alice);
      assert.equal(page.result.find(m=>m._id===first._id).delivered,true);
      assert.equal((await readAs(alice,page.result.find(m=>m._id===first._id))).text,'Meet at five');
    });
    await t.test('a full length text round-trips once and can be deleted locally by the sender', async () => {
      const text = 'संदेश '.repeat(333) + 'OK';
      assert.equal(text.length,2000);
      const packet = await encryptFor(bob,dm,{text});
      const inbound = announcement(a,alice);
      const ack = await send(b,'message:send',packet);
      assert.ok(ack.ok);
      const [row] = await inbound;
      assert.equal(row.createdAt,ack.createdAt);
      const sender = transports.get(bob);
      const extra=await encryptFor(bob,dm,{text:'second item'});
      const both = [{_id:packet.messageId,localProof:packet.ratchet.proof},{_id:extra.messageId,localProof:extra.ratchet.proof}];
      await assert.rejects(sender.removeHere(dm._id,[both[0],{...both[1],localProof:'wrong'}]));
      assert.equal((await sender.open(row)).text,text);
      await sender.removeHere(dm._id,both);
      assert.ok((await sender.organizer())[dm._id].removed.includes(extra.messageId));
      assert.equal((await sender.open(row)).removedHere,true);
      assert.equal((await readAs(alice,row)).text,text);
    });
    await t.test('large media queues page without losing older messages', async () => {
      const raw = Buffer.alloc(1200000);
      raw.write('OggS');
      const voice = { data: 'data:audio/ogg;base64,' + raw.toString('base64'), seconds: 105 };
      const ids = [];
      for (let i = 0; i < 2; i++) {
        const packet = await encryptFor(bob, dm, { voice });
        ids.push(packet.messageId);
        assert.ok((await send(b, 'message:send', packet)).ok);
      }
      const sender = transports.get(bob);
      const found = [];
      for await (const page of sender.historyRows(() => true)) {
        assert.ok(Buffer.byteLength(JSON.stringify(page)) < 4000000);
        found.push(...page.filter(row => ids.includes(row._id)).map(row => row._id));
      }
      assert.deepEqual(found.sort(), [...ids].sort());
      await sender.receive();
      await transports.get(alice).receive();
      const page = (await request('/rooms/' + dm._id + '/messages', bob)).result;
      for (const id of ids) {
        const row = page.find(m => m._id === id);
        assert.equal(row.ciphertext, undefined);
        assert.equal((await sender.open(row)).voice.data.length, voice.data.length);
      }
    });

    await t.test('new public room members cannot decrypt earlier encrypted messages', async () => {
      const group = (await request('/rooms', alice, { type: 'public', name: 'Book club' })).result;
      const packet = await encryptFor(alice, group, { text: 'Before joining' });
      assert.ok((await send(a, 'message:send', packet)).ok);
      const joined = (await request('/rooms/join', chris, { id: group._id })).result;
      const path = '/rooms/' + group._id + '/messages';
      assert.equal(joined.last, undefined);
      assert.equal(joined.unread, 0);
      assert.deepEqual((await request(path, chris)).result, []);
      const old = (await request(path, alice)).result[0];
      assert.ok((await readAs(chris, old)).inaccessible);
      const c = (await connect(chris)).s;
      const earlyReply = await encryptFor(chris, joined, { text: 'Earlier', replyTo: old._id });
      assert.ok((await send(c, 'message:send', earlyReply)).error);
      assert.ok((await send(a, 'message:send', await encryptFor(alice, joined, { text: 'After joining' }))).ok);
      assert.equal((await readAs(chris, (await request(path, chris)).result.at(-1))).text, 'After joining');
      // Several pages accumulate while the receiver is offline.
      for (let i = 0; i < 10; i++) {
        const pkt = await encryptFor(chris, joined, { text: 'Queued group message ' + i });
        assert.ok((await send(c, 'message:send', pkt)).ok);
      }
      await transports.get(chris).receive();
      assert.ok((await request(path, alice)).result.at(-1).ciphertext);
      const reconnected = await link(alice, stores.get(alice));
      await reconnected.receive();
      const queued = (await request(path, alice)).result.slice(-10);
      assert.equal(queued.length, 10);
      for (const row of queued) {
        assert.ok(row.delivered);
        assert.equal(row.ciphertext, undefined);
        assert.match((await reconnected.open(row)).text, /^Queued group message/);
      }
      const stale = await encryptFor(alice, joined, { text: 'Stale roster' });
      await request('/rooms/' + group._id + '/leave', chris, undefined, 'DELETE');
      assert.ok((await send(a, 'message:send', stale)).error);
      c.disconnect();
    });

    await t.test('Message yourself is private, unique, encrypted and restorable on linked devices', async () => {
      const open = () => request('/dm/self', chris, {});
      const [first, second] = await Promise.all([open(), open()]);
      assert.equal(first.status, 200);
      const notes = first.result;
      assert.equal(notes._id, second.result._id);
      assert.equal(notes.type, 'dm');
      assert.deepEqual(notes.members.map(m => m._id), [chris._id]);
      assert.equal(notes.code, undefined);
      const path = '/rooms/' + notes._id + '/messages';
      assert.equal((await request('/rooms', alice)).result.some(r => r._id === notes._id), false);
      assert.equal((await request('/rooms/join', alice, { id: notes._id })).status, 404);
      const device = transports.get(chris);
      const { s } = await connect(chris);
      async function save(text) {
        const packet = await encryptFor(chris, notes, { text });
        assert.ok(!JSON.stringify(packet).includes(text));
        const result = await send(s, 'message:send', packet);
        assert.ok(result.ok, result.error);
        await device.receive();
        return packet.messageId;
      }
      const get = async id => (await request(path, chris)).result.find(row => row._id === id);
      const id = await save('Personal train booking');
      assert.equal((await get(id)).receipt, undefined);
      assert.equal((await get(id)).ciphertext, undefined);
      assert.equal((await device.open(await get(id))).text, 'Personal train booking');
      const identity = keys.get(chris._id);
      const backup = await createBackup(identity, device);
      const linked = await link(chris);
      await restoreBackup(identity, linked, new Blob([backup.data]));
      assert.equal((await linked.open(await get(id))).text, 'Personal train booking');
      const next = await save('Pick up tea on the way');
      await linked.receive();
      const row = await get(next);
      assert.equal(row.ciphertext, undefined);
      assert.equal((await linked.open(row)).text, 'Pick up tea on the way');
      assert.equal((await open()).result.unread, 0);
      s.disconnect();
    });

    await t.test('author-only receipts require a saved copy and a separate visible-message confirmation', async () => {
      const direct = (await request('/dm/connect', alice, { username: chris.username, code: chris.userCode })).result;
      const roomId = direct._id;
      const packet = await encryptFor(alice, direct, { text: 'Receipt test' });
      const ids = [packet.messageId];
      const page = async user => (await request('/rooms/' + roomId + '/messages', user)).result.at(-1);
      assert.ok((await send(a, 'message:send', packet)).ok);
      assert.equal((await page(alice)).receipt, 'sent');
      const incoming = await page(chris);
      assert.equal(incoming.receipt, undefined);
      assert.equal(incoming.canConfirmView, true);
      for (const field of ['pending', 'unseenBy', 'waitingFor']) assert.equal(incoming[field], undefined);
      assert.ok((await send(b, 'message:viewed', { roomId, ids })).error);
      // The recipient reconnects on a different worker without opening this chat.
      const before = await connect(alice);
      assert.ok(!before.presence.includes(chris._id));
      before.s.disconnect();
      const c = (await connect(chris, otherURL)).s;
      await send(c, 'read', { roomId });
      await transports.get(alice).receive();
      assert.equal((await page(alice)).receipt, 'sent');
      const status = socket => send(socket, 'live:sync', { roomId, ids, curve: transports.get(chris).device });
      const queued = await status(c);
      assert.equal(queued.pending, true);
      assert.deepEqual(queued.receipts, []);
      assert.deepEqual((await status(b)).receipts, []);
      const events = [];
      a.on('message:receipts', batch => events.push(...batch.filter(x => x.roomId === roomId)));
      // Receipt from a locked Android phone must not delete the encrypted inbox.
      const background = (user, body = {}) => request('/me/background', user, body);
      assert.equal((await background(chris)).status, 403);
      await transports.get(chris).bindPhone();
      const pending = (await background(chris)).result.rows;
      const item = pending.find(row => row.id === packet.messageId);
      assert.equal(item.ciphertext, packet.ciphertext);
      assert.equal(item.contact,undefined);
      const alerts=await background(chris,{includeSender:true});
      const contact=alerts.result.rows.find(row=>row.id===packet.messageId).contact;
      assert.equal(contact.sender,alice._id);
      assert.equal(contact.name,incoming.sender.name);
      assert.equal(contact.avatar,incoming.sender.avatar || '');
      assert.deepEqual(Object.keys(contact).sort(),['at','avatar','group','name','sender']);
      assert.equal((await page(alice)).receipt, 'sent');
      const receipt = { received: [{ id: item.id, ticket: item.ticket }] };
      assert.equal((await background(bob, receipt)).status, 403);
      assert.equal((await background(chris, { received: [{ id: item.id, ticket: '0'.repeat(64) }] })).status, 403);
      assert.equal((await page(alice)).receipt, 'sent');
      assert.equal((await background(chris, receipt)).status, 200);
      assert.equal((await background(chris, receipt)).status, 200);
      assert.equal((await page(alice)).receipt, 'delivered');
      assert.equal((await page(chris)).ciphertext, packet.ciphertext);
      const probe = await request('/me/live', alice, { roomId, ids });
      assert.equal(probe.result.receipts[0].receipt, 'delivered');
      assert.deepEqual((await request('/me/live', bob, { roomId, ids })).result.receipts, []);
      await transports.get(chris).receive();
      const delivered = await page(alice);
      assert.equal(delivered.receipt, 'delivered');
      assert.ok(delivered.ciphertext, 'another linked device is still offline');
      const recovered = await status(a);
      assert.deepEqual(recovered.receipts, [{ roomId, messageId: ids[0], receipt: 'delivered' }]);
      assert.ok(recovered.online.includes(chris._id));
      await request('/me/activity', chris, { hidden: true }, 'PATCH');
      await send(c, 'message:viewed', { roomId, ids });
      assert.equal((await page(alice)).receipt, 'delivered');
      await request('/me/activity', chris, { hidden: false }, 'PATCH');
      await send(c, 'message:viewed', { roomId, ids });
      await send(c, 'message:viewed', { roomId, ids });
      assert.equal((await page(alice)).receipt, 'read');
      assert.equal((await page(chris)).canConfirmView, undefined);
      await send(a, 'read', { roomId });
      assert.deepEqual(events, ['delivered','read'].map(receipt => ({ messageId: ids[0], roomId, receipt })));
      c.disconnect();
    });

    await t.test('group receipts use the original audience, without exposing partial read activity', async () => {
      const group = (await request('/rooms', alice, { type: 'private', name: 'Planning' })).result;
      for (const user of [bob, chris]) {
        assert.equal((await request('/rooms/join', user, { code: group.code })).status, 200);
      }
      const roomId = group._id;
      const roster = (await request('/rooms', alice)).result.find(r => r._id === roomId);
      const c = (await connect(chris)).s;
      const packet = await encryptFor(alice, roster, { text: 'Group receipt test' });
      const ids = [packet.messageId];
      const status = async () => (await request('/rooms/' + roomId + '/messages', alice)).result[0].receipt;
      assert.ok((await send(a, 'message:send', packet)).ok);
      await transports.get(bob).receive();
      await send(b, 'message:viewed', { roomId, ids });
      assert.equal(await status(), 'sent');
      await transports.get(chris).receive();
      assert.equal(await status(), 'delivered');
      await send(c, 'message:viewed', { roomId: dm._id, ids });
      assert.equal(await status(), 'delivered');
      await send(c, 'message:viewed', { roomId, ids });
      assert.equal(await status(), 'read');
      assert.ok((await send(a, 'message:delete', { messageId: packet.messageId })).ok);
      assert.equal(await status(), undefined);
      c.disconnect();
    });

    await t.test('encrypted outbox survives a restart, missed ACK and a second queued reply', async () => {
      const sender=transports.get(bob), disk=stores.get(bob);
      const first=pendingMessage(dm,{text:'durable private message'});
      const second=pendingMessage(dm,{text:'second after restart'});
      await sender.outbox.put(first);
      await sender.outbox.put(second);
      assert.ok(!JSON.stringify([...disk]).includes(first.text));
      const options={rooms:()=>[dm],display:()=>{},current:()=>true,accepted:()=>{}};
      let firstId, tries=0;
      const post=async packet=>{
        const res=await request('/messages',bob,packet);
        assert.equal(res.status,200);
        if (++tries===1) {
          firstId=packet.messageId;
          throw new Error('Browser closed before ACK');
        }
        if (tries===2) assert.equal(res.result.duplicate,true);
        return res.result;
      };
      assert.equal(await flushOutbox({...options,transport:sender,post}),true);
      const reopened=await link(bob,disk);
      const queue=await reopened.outbox.list();
      assert.equal(queue.length,2);
      assert.equal(queue[0].packet.messageId,firstId);
      assert.equal(queue[1].packet,undefined);
      assert.equal((await request('/messages',alice,queue[0].packet)).status,409);
      assert.equal(await flushOutbox({...options,transport:reopened,post}),false);
      assert.equal(tries,3);
      assert.equal((await reopened.outbox.list()).length,0);
      const path='/rooms/'+dm._id+'/messages';
      const page=(await request(path,alice)).result;
      assert.equal(page.filter(m=>m._id===firstId).length,1);
      const subset=await request(path+'?ids='+firstId,alice);
      assert.deepEqual(subset.result.map(m=>m._id),[firstId]);
      assert.equal((await request(path+'?ids='+firstId,chris)).status,403);
      assert.equal((await request(path+'?ids=invalid',alice)).status,400);
      assert.equal((await readAs(alice,page.at(-2))).text,first.text);
      assert.equal((await readAs(alice,page.at(-1))).text,second.text);
      await transports.get(alice).receive();
      await reopened.receive();
      const seen={roomId:dm._id,ids:[firstId]};
      assert.equal((await request('/me/seen',chris,seen)).status,403);
      assert.equal((await request('/me/seen',bob,seen)).status,404);
      assert.equal((await request('/me/seen',alice,seen)).status,200);
      const status=(await request(path,bob)).result;
      assert.equal(status.at(-2).receipt,'read');
      assert.equal(status.at(-1).receipt,'delivered');
    });
    await t.test('encrypted reactions attach to one message, replace, persist and undo without extra chats or unread indicators', async () => {
      const room=dm._id, path='/rooms/'+room+'/messages';
      const page=async user=>(await request(path,user)).result;
      const first=await page(alice), target=first.at(-1);
      const metadata=async user=>(await request('/rooms',user)).result.find(r=>r._id===room);
      const before=await metadata(bob);
      const ar=transports.get(alice),br=transports.get(bob);
      const value=async transport=>(await transport.reactions(room,[target._id]))[target._id]?.[alice._id]?.emoji;
      const post=async packet=>{
        assert.ok(packet.reaction);
        assert.equal(packet.text,undefined);
        assert.equal(packet.replyTo,target._id);
        assert.equal((await request('/messages',chris,packet)).status!==200,true);
        const r=await request('/messages',alice,packet);
        assert.equal(r.status,200);
        return r.result;
      };
      for(const text of ['❤️','👩🏽‍💻','🇮🇳','remove']) {
        await ar.outbox.put(pendingMessage(dm,{text,reaction:true},target));
        await flushOutbox({transport:ar,rooms:()=>[dm],current:()=>true,display:()=>{},accepted:()=>{},post});
        assert.equal((await ar.outbox.list()).length,0);
        assert.equal(await value(ar),text==='remove'?null:text);
        const events=[];
        await br.receive((row,content)=>{if(row.reaction) events.push(content);});
        assert.deepEqual(events,[{reaction:true}]);
        await ar.receive();
        assert.equal(await value(br),await value(ar));
        assert.equal(await value(await link(bob,stores.get(bob))),await value(ar));
        const after=await metadata(bob);
        assert.equal(after.unread,before.unread);
        assert.deepEqual(after.last,before.last);
        assert.deepEqual((await page(bob)).map(m=>m._id),first.map(m=>m._id));
      }
      const reply=await ar.seal(dm,{text:'❤️',replyTo:target._id});
      assert.ok((await request('/messages',alice,reply)).result.ok);
      const last=(await page(bob)).at(-1);
      assert.equal(last.replyTo._id,target._id);
      assert.equal((await br.open(last)).text,'❤️');
      await ar.receive(); await br.receive();
    });
    await t.test('a notification reply leaves newer incoming messages unread', async () => {
      const send = async (user,text) => {
        const packet = await transports.get(user).seal(dm,{text});
        assert.equal((await request('/messages',user,packet)).status,200);
        return packet.messageId;
      };
      const unread = async () => (await request('/rooms',alice)).result.find(r=>r._id===dm._id).unread;
      const seen = async id => assert.equal((await request('/me/seen',alice,{roomId:dm._id,ids:[id]})).status,200);
      const first = await send(bob,'Original notification');
      const next = await send(bob,'Arrived during reply');
      await send(alice,'Inline reply');
      await seen(first);
      assert.equal(await unread(),1);
      await seen(next);
      assert.equal(await unread(),0);
      await transports.get(alice).receive();
      await transports.get(bob).receive();
    });
    await t.test('encrypted scheduling stays private, allows cancellation and delivers once after ordinary messages', async () => {
      const sender = transports.get(bob);
      const roomId = dm._id;
      const packet = await sender.seal(dm,{text:'Only at the chosen time'},{scheduled:true});
      const another = await sender.seal(dm,{text:'Cancel this'},{scheduled:true});
      const sendAt = Date.now()+6800;
      const entry = {packet,sendAt};
      assert.ok((await send(b,'message:schedule',{packet,sendAt:Date.now()-1})).error);
      assert.ok((await send(b,'message:schedule',entry)).ok);
      assert.ok((await send(b,'message:schedule',{packet:another,sendAt})).ok);
      const scheduled = await send(b,'schedule:list',{roomId});
      assert.equal(scheduled.items.length,2);
      const item = scheduled.items.find(m=>m.messageId===packet.messageId);
      assert.equal(await sender.scheduledText(item),'Only at the chosen time');
      assert.equal(item.packet,undefined);
      assert.deepEqual((await send(a,'schedule:list',{roomId})).items,[]);
      const cancel={roomId,messageId:another.messageId};
      assert.ok((await send(a,'schedule:cancel',cancel)).error);
      assert.ok((await send(b,'schedule:cancel',cancel)).ok);
      const inbox=async()=> (await request('/rooms/'+roomId+'/messages',alice)).result;
      assert.equal((await inbox()).some(m=>m._id===packet.messageId),false);
      const immediate = await sender.seal(dm,{text:'This comes first'});
      assert.ok((await send(b,'message:send',immediate)).ok);
      await transports.get(alice).receive();
      await new Promise(resolve=>setTimeout(resolve, Math.max(0,sendAt-Date.now()+550)));
      const after = await inbox();
      const matches = after.filter(m=>m._id===packet.messageId);
      assert.equal(matches.length,1);
      assert.ok(Date.parse(matches[0].createdAt)>=sendAt);
      assert.equal(after.some(m=>m._id===another.messageId),false);
      assert.equal((await readAs(alice,matches[0])).text,'Only at the chosen time');
    });
    await t.test('Gmail OTP binds a browser, enforces attempts and rejects expired or superseded codes', async () => {
      const login = email => ({ mode: 'login', email });
      assert.equal((await request('/auth/otp/send', null, login('user@other.org'))).status, 400);
      assert.equal((await request('/auth/otp/send', null, login('user@gmail.com.example'))).status, 400);
      assert.equal((await request('/auth/chat-code', null, { username: 'Alice' })).status, 409);
      assert.equal((await request('/auth/otp/send', null, { mode: 'create', username: 'eve', email: 'eve@gmail.com' })).status, 410);
      const first = await sendCode(login('testmail@gmail.com'));
      assert.equal((await request('/auth/otp/verify', null, { otp: first.otp })).status, 410);
      assert.equal((await request('/auth/otp/resend', first.source, {})).status, 429);
      assert.equal((await request('/auth/otp/send', null, login('test.mail@gmail.com'))).status, 429);
      await advance(61000);
      const second = await sendCode(login('testmail@gmail.com'), first.source, true);
      assert.equal((await first.verify()).status, 410);
      const wrong = second.otp === '123456' ? '654321' : '123456';
      for (let i = 0; i < 5; i++) assert.equal((await second.verify(wrong)).status, i === 4 ? 410 : 400);
      assert.equal((await second.verify()).status, 410);
      const third = await sendCode(login('expires@gmail.com'));
      await advance(301000);
      assert.equal((await third.verify()).status, 410);
      const renewed = await sendCode(login('expires@gmail.com'), third.source, true);
      assert.equal((await renewed.verify()).status, 404); // Valid new code, unknown account.
    });
    await t.test('legacy linking verifies both credentials, preserves identity and removes the password hash', async () => {
      const sent = await sendCode({ mode: 'link', email: legacy.email, username: legacy.username });
      const pending = await sent.verify();
      assert.equal(pending.status, 202);
      const browser = cookieOf(pending);
      const link = legacyPassword => request('/auth/otp/link', browser, { legacyPassword });
      assert.equal((await link('wrong')).status, 403);
      const session = await link(oldPassword);
      assert.equal(session.status, 200);
      assert.equal(session.result.user._id, String(oldId));
      assert.equal(session.result.user.username, 'existing');
      assert.equal((await link(oldPassword)).status, 410);
      const encryption = (await request('/me/encryption', cookieOf(session))).result;
      assert.equal(encryption.publicKey, legacy.publicKey);
      assert.equal(encryption.backup, legacy.keyBackup);
      const users = db ? await connection.collection('users').find({}).toArray()
        : JSON.parse(await readFile(file, 'utf8')).users;
      assert.ok(users.every(user => !('password' in user)));
    });
    await t.test('device password protects a per-user recovery key and detects changes', async () => {
      const password = 'a unique local passphrase';
      const code = newRecoveryCode();
      const sealed = await sealCode(alice._id, 'key1', code, password);
      assert.deepEqual(Object.keys(sealed).sort(), ['ciphertext', 'iv', 'salt']);
      assert.equal(await openCode(alice._id, 'key1', sealed, password), code);
      await assert.rejects(openCode(alice._id, 'key1', sealed, 'wrong password'));
      await assert.rejects(openCode(bob._id, 'key1', sealed, password));
      await assert.rejects(openCode(alice._id, 'key2', sealed, password));
      new Uint8Array(sealed.ciphertext)[0] ^= 1;
      await assert.rejects(openCode(alice._id, 'key1', sealed, password));
    });
    const browser = 'ab'.repeat(32);
    const credential = { username: 'chris', browser, token: '12'.repeat(32) };
    const browserLogin = (changes = {}) => request('/auth/browser', null, { ...credential, ...changes });
    await t.test('browser login and Gmail reset need the correct device and rotate credentials', async () => {
      await advance(16 * 60000); // Begin a new rate-limit window after the OTP abuse tests.
      const code = newRecoveryCode();
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      const wrappedRecovery = await wrapRecovery(chris._id, code, key);
      await assert.rejects(recoverHere(alice._id, wrappedRecovery, key));
      const enroll = async (session, change = {}) => {
        const { tag } = (await request('/me/encryption', session)).result;
        const loginHash = createHash('sha256').update(credential.token).digest('hex');
        const authorization = await signature(keys.get(chris._id).key,
          ['sandesh-manage-v2', chris._id, tag, 'browser-login', browser, [loginHash, wrappedRecovery]]);
        return request('/me/browser', session, { browser, loginHash, wrappedRecovery, authorization, ...change });
      };
      assert.equal((await enroll(chris, { browser: 'bc'.repeat(32) })).status, 403);
      assert.equal((await enroll(chris)).status, 204);
      assert.equal((await browserLogin({ username: 'alice' })).status, 401);
      assert.equal((await browserLogin({ password: 'unexpected' })).status, 401);
      assert.equal((await browserLogin({ token: '23'.repeat(32) })).status, 401);
      const signedIn = await browserLogin();
      assert.equal(signedIn.status, 200);
      assert.equal(signedIn.result.wrappedRecovery, undefined);
      assert.equal((await request('/me/encryption', cookieOf(signedIn))).result.refreshLogin, false);
      await advance(61000);
      const reset = { mode: 'reset', email: 'chris@gmail.com', browser };
      const other = await (await sendCode({ ...reset, browser: 'bc'.repeat(32) })).verify();
      assert.equal(other.status, 200);
      assert.equal(other.result.wrappedRecovery, undefined);
      await advance(61000);
      const challenge = await sendCode(reset);
      assert.equal((await challenge.verify('invalid')).result.wrappedRecovery, undefined);
      const verified = await challenge.verify();
      assert.equal(verified.status, 200);
      assert.equal(await recoverHere(chris._id, verified.result.wrappedRecovery, key), code);
      assert.equal((await challenge.verify()).status, 410);
      const old = credential.token;
      credential.token = '34'.repeat(32);
      assert.equal((await enroll(cookieOf(verified))).status, 204);
      assert.equal((await browserLogin({ token: old })).status, 401);
      assert.equal((await browserLogin()).status, 200);
    });
    await t.test('sign out everywhere revokes Gmail sessions and browser sign-in', async () => {
      await advance(61000);
      const second = await (await sendCode({ mode: 'login', email: 'ch.ris@gmail.com' })).verify();
      assert.equal(second.status, 200);
      assert.equal(second.result.user._id, chris._id);
      assert.equal((await request('/me/sign-out-all', chris, {})).status, 204);
      assert.equal((await request('/me', chris)).status, 401);
      assert.equal((await request('/me/encryption', chris)).status, 401);
      assert.equal((await request('/me', cookieOf(second))).status, 401);
      assert.equal((await browserLogin()).status, 401);
    });
    await t.test('leave revokes room access and logout revokes the session', async () => {
      const afterLeave = await encryptFor(alice, room, { text: 'left' });
      assert.equal((await request('/rooms/' + room._id + '/leave', alice, undefined, 'DELETE')).status, 200);
      assert.ok((await send(a, 'message:send', afterLeave)).error);
      const promoted = (await request('/rooms', bob)).result.find(r => r._id === room._id);
      assert.equal(promoted.admin, bob._id);
      assert.ok(promoted.code && promoted.code !== room.code);
      assert.equal((await request('/rooms/join', alice, { code: room.code })).status, 404);
      assert.equal((await request('/rooms/' + room._id + '/leave', bob, undefined, 'DELETE')).status, 200);
      const closed = once(b, 'disconnect');
      assert.equal((await request('/auth/logout', bob, {})).status, 204);
      await closed;
      assert.equal((await request('/me', bob)).status, 401);
    });
  });
}
