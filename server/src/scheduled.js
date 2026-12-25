import mongoose from 'mongoose';
import { localMode, Room, Message } from './models.js';
import { localScheduled } from './localStore.js';
import { validateEnvelope } from './encryption.js';
import { validId } from './media.js';
import { publishMessage } from './publish.js';

const collection = () => mongoose.connection.db.collection('sandesh_scheduled');
const day = 86400000;
const iso = time => new Date(time).toISOString();
const query = async (filter, limit) => localMode ? localScheduled(filter).slice(0,limit)
  : collection().find(filter, {projection:{packet:0}}).limit(limit).toArray();
const remove = async filter => localMode ? !!localScheduled(filter,{remove:true})
  : !!(await collection().deleteOne(filter)).deletedCount;
const change = async (filter,set) => localMode ? localScheduled(filter,{set})
  : collection().findOneAndUpdate(filter, { $set:set }, { returnDocument:'after', includeResultMetadata:false });
const changed = (io,uid,roomId) => io.to('user:'+uid).emit('schedule:changed',{roomId});

export async function prepareSchedules() {
  if (localMode) return;
  await Promise.all([
    collection().createIndex({expiresAt:1},{expireAfterSeconds:0}),
    collection().createIndex({available:1}),
    collection().createIndex({uid:1,roomId:1})
  ]);
}

// The worker gets a random ID only. Never copy an envelope to the event adapter
// or the timer service. An authenticated queue pull is possible only after send.
export async function scheduleMessage(io,uid,{packet,sendAt},has) {
  const { roomId, messageId } = packet || {};
  const now = Date.now();
  if (!has(roomId) || !validId(messageId) || !Number.isSafeInteger(sendAt) ||
      sendAt < now + 5000 || sendAt > now+6*day || packet.replyTo != null ||
      typeof packet.ciphertext !== 'string' || packet.ciphertext.length > 32000) {
    return { error:'Choose a time in the next six days, at least a few seconds from now.' };
  }
  if ((await query({uid},50)).length >= 50) return {error:'You can schedule up to 50 messages at a time.'};
  const room = await Room.findOne({_id:roomId,members:uid}).populate('members','publicKey devices');
  if (!room || !await validateEnvelope(uid,room,packet) || await Message.findById(messageId)) {
    return {error:'Could not verify this chat. Reopen it and try again.'};
  }
  const row = { _id:messageId, roomId, uid, sendAt, packet, proof:packet.ratchet.proof,
    available:iso(sendAt), expiresAt:new Date(sendAt+day), status:'waiting' };
  if (localMode) localScheduled({_id:messageId},{insert:row});
  else await collection().insertOne(row);
  if (process.env.VERCEL === '1') {
    try {
      const { QueueClient } = await import('@vercel/queue');
      const queue = new QueueClient({region:'bom1'});
      await queue.send('sandesh-due',{id:messageId},{
        delaySeconds:Math.max(1,Math.ceil((sendAt-Date.now())/1000)), retentionSeconds:604800
      });
    } catch {
      if (await remove({_id:messageId,uid,status:'waiting'}))
        return {error:'Scheduling is temporarily unavailable. Your message was not queued.'};
    }
  } else {
    setTimeout(()=>dispatchScheduled(io,messageId).catch(()=>{}),Math.max(0,sendAt-Date.now())).unref();
  }
  changed(io,uid,roomId);
  return {ok:true};
}

export async function listScheduled(uid,roomId,has) {
  if (!has(roomId) || !await Room.exists({_id:roomId,members:uid})) return {error:'Chat unavailable.'};
  const rows = await query({uid,roomId},50);
  return {ok:true, items:rows.map(({_id,sendAt,status,proof})=>({messageId:_id,roomId,sendAt,status,proof}))
    .sort((a,b)=>a.sendAt-b.sendAt)};
}

export async function cancelScheduled(io,uid,{messageId,roomId}) {
  if (!validId(messageId) || !validId(roomId) ||
      !await remove({_id:messageId,roomId,uid,status:{$ne:'sending'}})) {
    return {error:'Message is sending or no longer scheduled.'};
  }
  changed(io,uid,roomId);
  return {ok:true};
}

export async function dispatchScheduled(io,id) {
  if (!validId(id)) return;
  const now = Date.now();
  const job = await change({_id:id, available:{$lt:iso(now+1)}, status:{$ne:'failed'}},
    {status:'sending',available:iso(now+90000)});
  if (!job) return;
  const {roomId,uid,packet} = job;
  const match = {_id:id,uid,status:'sending',available:job.available};
  try {
    const existing = await Message.findById(id);
    // Validate current membership and linked devices again at dispatch.
    const result = existing ? {ok:true} : now > job.sendAt+day ?
      {error:'Expired'} : await publishMessage(io,uid,packet,validId,true);
    if (result.ok) await remove(match);
    else await change(match,{status:'failed',packet:null,available:iso(now+2*day)});
    changed(io,uid,roomId);
  } catch (err) {
    await change(match,{available:iso(Date.now()+15000)});
    throw err;
  }
}

let nextCheck = 0;
export function checkDue(io) {
  if (Date.now()<nextCheck) return;
  nextCheck=Date.now()+(localMode ? 2000 : 30000);
  query({available:{$lt:iso(Date.now())},status:{$ne:'failed'}},8)
    .then(rows=>Promise.all(rows.map(row=>dispatchScheduled(io,row._id))))
    .catch(()=>console.warn('Schedule check deferred'));
}
