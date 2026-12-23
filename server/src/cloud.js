import mongoose from 'mongoose';
import { createHash } from 'node:crypto';

export const clustered = process.env.VERCEL === '1' || process.env.SANDESH_CLUSTER === '1';
export const state = () => mongoose.connection.db.collection('sandesh_ephemeral');
const digest = value => createHash('sha256').update(value).digest('hex');

// Short-lived values must work across cold starts. Atomically taking a
// challenge prevents a second worker from consuming the same OTP.
export function ephemeral(namespace) {
  const cache = new Map();
  const key = id => namespace + ':' + digest(id);
  if (!clustered) setInterval(() => {
    for (const [id, item] of cache) if (item.expires <= Date.now()) cache.delete(id);
  }, 60000).unref();
  return {
    async put(id, value) {
      if (!clustered) return cache.set(id, value);
      await state().insertOne({ _id: key(id), value, expiresAt: new Date(value.expires) });
    },
    async take(id) {
      if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) return;
      if (clustered) {
        const row = await state().findOneAndDelete({ _id: key(id), expiresAt: { $gt: new Date(Date.now()) } });
        return row?.value;
      }
      const item = cache.get(id);
      cache.delete(id);
      if (item?.expires > Date.now()) return item;
    }
  };
}

// One atomic update checks the delivery cooldown and quota on every worker.
export async function deliveryWait(mailbox, now, cooldown) {
  const key = 'mail:' + digest(mailbox);
  const expiresAt = new Date(now + 900000);
  const active = { $gt: ['$expiresAt', new Date(now)] };
  const allowed = { $and: [{ $lt: ['$sent', 5] }, { $lte: ['$next', now] }] };
  const old = await state().findOneAndUpdate({ _id: key }, [{ $set: {
    expiresAt: { $cond: [active, '$expiresAt', expiresAt] },
    sent: { $cond: [active, { $cond: [allowed, { $add: ['$sent', 1] }, '$sent'] }, 1] },
    next: { $cond: [{ $or: [{ $not: [active] }, allowed] }, now + cooldown, '$next'] }
  } }], { upsert: true, returnDocument: 'before' });
  if (!old || old.expiresAt.getTime() <= now) return 0;
  return Math.max(0, (old.sent >= 5 ? old.expiresAt.getTime() : old.next) - now);
}

let storeIndex = 0;
export function rateStore() {
  const prefix = 'rate:' + storeIndex++ + ':';
  const id = ip => prefix + digest(ip);
  let windowMs;
  return {
    prefix,
    init(options) { windowMs = options.windowMs; },
    async increment(ip) {
      const now = Date.now();
      const active = { $gt: ['$expiresAt', new Date(now)] };
      const row = await state().findOneAndUpdate({ _id: id(ip) }, [{ $set: {
        expiresAt: { $cond: [active, '$expiresAt', new Date(now + windowMs)] },
        hits: { $cond: [active, { $add: ['$hits', 1] }, 1] }
      } }], { upsert: true, returnDocument: 'after' });
      return { totalHits: row.hits, resetTime: row.expiresAt };
    },
    async decrement(ip) { await state().updateOne({ _id: id(ip), hits: { $gt: 0 } }, { $inc: { hits: -1 } }); },
    async resetKey(ip) { await state().deleteOne({ _id: id(ip) }); }
  };
}
