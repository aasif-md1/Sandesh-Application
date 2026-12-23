import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, readdir, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import { recover, readArchive, deliverArchive } from '../src/history.js';
import { makeIdentity, unlockIdentity, newRecoveryCode, recoveryKey, openArchive } from '../../client/src/crypto.js';
import { User, Message, Room, useLocalStore } from '../src/models.js';

test('History migration preserves content, resumes and seals to enrolled members', async t => {
  const mongo = process.env.TEST_MONGO === '1';
  const dir = await mkdtemp(join(tmpdir(), 'sandesh-migrate-'));
  const file = join(dir, 'store.json');
  process.env.HISTORY_KEY = randomBytes(32).toString('base64');
  process.env.LOCAL_STORE_PATH = file;
  const db = mongo && await MongoMemoryServer.create();
  const uri = mongo ? db.getUri() : '';
  t.after(async () => {
    if (db) { await mongoose.disconnect(); await db.stop(); }
    for (const name of await readdir(join(dir, 'backups'))) await unlink(join(dir, 'backups', name));
    await rmdir(join(dir, 'backups'));
    if (!mongo) await unlink(file);
    await rmdir(dir);
  });
  const id = () => mongo ? new mongoose.Types.ObjectId() : randomBytes(12).toString('hex');
  const user = { _id: id(), username: 'test' };
  const second = { _id: id(), username: 'two' };
  const room = { _id: id(), members: [user._id, second._id], last: { text: 'private preview' } };
  const message = { _id: id(), room: room._id, sender: user._id, text: 'पुरानी chat', image: 'data:image/png;base64,YQ==', createdAt: new Date().toISOString() };
  const reply = { ...message, _id: id(), text: 'reply content', replyTo: message._id };
  const seed = { users: [user, second], rooms: [room], messages: [message, reply, { ...message, _id: id(), deleted: true, text: '', image: null }] };
  if (db) {
    await mongoose.connect(uri);
    for (const [name, docs] of Object.entries(seed)) await mongoose.connection.db.collection(name).insertMany(docs);
  } else await writeFile(file, JSON.stringify(seed));

  const run = () => promisify(execFile)(process.execPath, ['src/migrate.js', '--apply', ...(!db ? ['--local'] : [])],
    { windowsHide: true, env: { ...process.env, NODE_ENV: 'test', MONGODB_URI: uri } });
  await run();
  await run();
  const backups = await readdir(join(dir, 'backups'));
  assert.equal(backups.length, 1);
  const encrypted = await readFile(join(dir, 'backups', backups[0]), 'utf8');
  assert.ok(recover(encrypted, backups[0].slice(0, -4)).toString().includes('पुरानी chat'));
  if (!db) useLocalStore();
  const data = await Message.findById(String(reply._id)).lean();
  assert.equal(data.text, undefined);
  assert.equal(data.image, undefined);
  assert.equal(String(data.replyTo?._id || data.replyTo), String(message._id));
  assert.equal(new Date(data.createdAt).toISOString(), reply.createdAt);
  assert.deepEqual(JSON.parse(readArchive(data, data.archive)), { text: reply.text, image: reply.image });
  assert.equal((await Room.findById(room._id)).last.text, 'Encrypted message');
  const uid = String(user._id);
  const recovery = await recoveryKey(newRecoveryCode());
  const bundle = await makeIdentity(uid, recovery);
  await User.updateOne({ _id: user._id }, { $set: { publicKey: bundle.publicKey } });
  const identity = await unlockIdentity(uid, bundle, recovery);
  const sent = await deliverArchive({ ...data }, uid);
  assert.equal(sent.archive.escrow, undefined);
  const row = JSON.parse(JSON.stringify({ ...sent, sender: user, replyTo: { _id: message._id } }));
  assert.deepEqual(await openArchive(identity, row), { text: reply.text, image: reply.image });
  assert.ok((await Message.findById(reply._id).lean()).archive.escrow);
  assert.equal((await deliverArchive({ ...data }, String(id()))).archive, undefined);
  const otherId = String(second._id);
  const otherKey = await recoveryKey(newRecoveryCode());
  const otherBundle = await makeIdentity(otherId, otherKey);
  const other = await unlockIdentity(otherId, otherBundle, otherKey);
  await User.updateOne({ _id: second._id }, { $set: { publicKey: otherBundle.publicKey } });
  const sealed = await deliverArchive({ ...data }, otherId);
  const archived = await Message.findById(reply._id).lean();
  assert.equal(archived.archive.escrow, undefined);
  assert.equal(archived.archive.wrapped, sealed.archive.wrapped);
  for (const who of [identity, other]) {
    assert.deepEqual(await openArchive(who, { ...row, archive: sealed.archive }), { text: reply.text, image: reply.image });
  }
  await assert.rejects(openArchive(other, { ...row, room: String(id()), archive: sealed.archive }));
});
