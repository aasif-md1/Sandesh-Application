// One-time, insert-only import from this Sandesh installation. No shell
// secrets, browser grants or session cookies are put in backups or logs.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { readKey } from 'openpgp';
import { protect, recover, readArchive } from '../src/history.js';

const { MongoClient, BSON } = mongoose.mongo;
const bytes = doc => Buffer.from(BSON.serialize(doc));
const equal = (a, b) => bytes(a).equals(bytes(b));
const check = (ok, reason) => { if (!ok) throw new Error(reason); };
const file = path => new URL(path, import.meta.url);
const sourceURI = dotenv.parse(readFileSync(file('../.env'))).MONGODB_URI;
const project = JSON.parse(readFileSync(file('../../.vercel/project.json')));
const mode = process.argv[2] || 'check';
check(['check','copy','verify'].includes(mode), 'Choose check, copy or verify');
check(project.projectName === 'sandesh-chat' && ['localhost', '127.0.0.1'].includes(new URL(sourceURI).hostname),
  'Expected the local database and linked Sandesh project');
const uri = process.env.MONGODB_URI;
check(uri && uri !== sourceURI && uri.startsWith('mongodb+srv://') &&
  new URL(uri).hostname.endsWith('.mongodb.net'), 'Use the linked Atlas environment');
const [source, target] = [sourceURI, uri].map(u => new MongoClient(u, {
  serverSelectionTimeoutMS: 15000, maxPoolSize: 3, promoteLongs: false
}));
const archiveName = 'sandesh_legacy_archives';
const snapshot = async db => {
  const data = {};
  for (const c of ['users','rooms','messages','issuedcodes']) {
    data[c] = await db.collection(c).find({}).sort({ _id: 1 }).toArray();
  }
  return { mongo: data, json: JSON.parse(readFileSync(file('../data/store.json'), 'utf8')) };
};

async function plan(stores) {
  const users = [], records = [], codes = new Set();
  check(!stores.json.users.length, 'Unexpected active JSON account. Review membership first.');
  for (const u of stores.mongo.users) {
    check(u.emailVerifiedAt && u.gmailKey && u.username && !u.password && u.keyBackup?.length > 500,
      'Only verified accounts with encrypted backups may be imported');
    const pub = await readKey({ binaryKey: Buffer.from(u.publicKey, 'base64') });
    check(!pub.isPrivate() && (await pub.getEncryptionKey()).getKeyID().toHex() === u.encryptionId,
      'Identity mismatch');
    await pub.verifyPrimaryKey();
    // A different origin has its own device. Do not reissue local one-time keys.
    const account = { _id: u._id, devices: [] };
    for (const field of ['_id','name','username','color','bio','avatar','email','gmailKey',
      'emailVerifiedAt','userCode','encryptionId','publicKey','keyBackup','createdAt','updatedAt','lastSeen','__v']) {
      if (Object.hasOwn(u, field)) account[field] = u[field];
    }
    users.push(account);
    if (u.userCode) codes.add(u.userCode);
  }
  for (const { _id } of stores.mongo.issuedcodes) codes.add(_id);
  for (const code of stores.json.issuedCodes || []) codes.add(code);
  const active = new Set(users.map(u => String(u._id)));
  for (const [origin, data] of Object.entries(stores)) {
    const rooms = new Set(data.rooms.map(room => String(room._id)));
    for (const room of data.rooms) {
      check(room.members.every(id => !active.has(String(id))), 'Active room found. Review before importing.');
    }
    for (const msg of data.messages) {
      check(rooms.has(String(msg.room)), 'Message has no room');
      if (msg.deleted) continue;
      check(!msg.text && !msg.image && msg.archive?.escrow &&
        msg.archive.audience.every(id => !active.has(String(id))), 'Unexpected message audience or format');
      // Verify the original authenticated ciphertext locally. Never log the result.
      readArchive(msg, msg.archive).fill(0);
    }
    // These conversations have no remaining account in their original
    // audience. Preserve their exact records outside the live room index.
    for (const kind of ['rooms','messages']) for (const row of data[kind]) {
      const _id = 'v1:' + createHash('sha256').update([origin,kind,row._id].join(':')).digest('hex');
      const payload = bytes({ origin, kind, row });
      records.push({ _id, kind, payload });
    }
  }
  return { users, records, codes: [...codes].map(_id => ({ _id })) };
}

async function transfer(db, plan, write, session) {
  const { users, records, codes } = plan;
  let missing = 0;
  for (const user of users) {
    const conditions = ['_id','username','email','gmailKey','userCode','encryptionId','publicKey']
      .filter(field => user[field]).map(field => ({ [field]: user[field] }));
    const rows = await db.collection('users').find({ $or: conditions }, { session }).toArray();
    if (!rows.length) {
      if (write) await db.collection('users').insertOne(user, { session });
      else missing++;
    } else {
      check(rows.length === 1 && ['_id','username','email','gmailKey','userCode','encryptionId','publicKey','keyBackup']
        .every(field => String(rows[0][field]) === String(user[field])), 'Cloud account conflict. Nothing overwritten.');
      if (write) check(equal(rows[0], user), 'Existing account changed. Review before importing.');
    }
  }
  for (const code of codes) {
    const row = await db.collection('issuedcodes').findOne(code, { session });
    if (!row) {
      if (write) await db.collection('issuedcodes').insertOne(code, { session });
      else missing++;
    }
  }
  for (const { _id, kind, payload } of records) {
    const row = await db.collection(archiveName).findOne({ _id }, { session });
    if (!row) {
      if (write) await db.collection(archiveName).insertOne({
        _id, kind, sealed: protect(payload, _id), createdAt: new Date()
      }, { session });
      else missing++;
    } else {
      check(row.kind === kind && recover(row.sealed, _id).equals(payload), 'Archive verification failed');
    }
  }
  return missing;
}

async function run() {
  await Promise.all([source.connect(), target.connect()]);
  const db = target.db('sandesh');
  const original = await snapshot(source.db());
  const planned = await plan(original);
  console.log('Source verified', { accounts: planned.users.length, reservedCodes: planned.codes.length,
    rooms: planned.records.filter(r => r.kind === 'rooms').length,
    messages: planned.records.filter(r => r.kind === 'messages').length });
  const missing = await transfer(db, planned, false);
  if (mode === 'check') return console.log('Missing cloud records:', missing);
  if (mode === 'copy' && missing) {
    check(!await db.collection('users').countDocuments({}), 'Destination is no longer empty');
    check(!await db.collection('issuedcodes').countDocuments({}), 'Check code reservations before import');
    const label = 'cloud-' + randomUUID();
    mkdirSync(file('../data/backups/'), { recursive: true });
    const output = file('../data/backups/' + label + '.enc');
    const raw = bytes(original);
    writeFileSync(output, protect(raw, label), { flag: 'wx', mode: 0o600, flush: true });
    check(recover(readFileSync(output, 'utf8'), label).equals(raw), 'Backup check failed');
    console.log('Encrypted backup verified:', label + '.enc');
    check(equal(original, await snapshot(source.db())), 'Source changed before copy');
    // Ensure collections exist before starting the transaction on Atlas.
    const existing = await db.listCollections({}, { nameOnly: true }).toArray();
    for (const name of ['issuedcodes', archiveName]) {
      if (!existing.some(c => c.name === name)) await db.createCollection(name);
    }
    await target.withSession(session => session.withTransaction(async () => {
      await transfer(db, planned, true, session);
      check(!await transfer(db, planned, false, session), 'Incomplete transaction');
      check(equal(original, await snapshot(source.db())), 'Source changed during copy');
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }));
  }
  check(!await transfer(db, planned, false), 'Some records are still missing');
  check(equal(original, await snapshot(source.db())), 'Source changed since snapshot');
  console.log('Cloud readback verified. Source unchanged.');
}

try { await run(); }
catch (e) {
  console.error('Import stopped:', e.name, e.code || '', e.name === 'Error' &&
    !/mongodb|@|key[:=]|password/i.test(e.message) ? e.message.slice(0,100) : '');
  process.exitCode = 1;
} finally { await Promise.all([source.close(),target.close()]); }
