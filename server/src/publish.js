import { Room, Message } from './models.js';
import { validateEnvelope } from './encryption.js';
import { validId } from './media.js';
import { wakePhones } from './push.js';
import { waitUntil } from '@vercel/functions';

// A replay can only confirm the same user's identical signed submission.
// Keep this separate from the original socket path which rejects duplicates.
export async function submitPacket(io,uid,packet) {
  const {roomId,messageId,ratchet} = packet || {};
  const reaction=packet?.reaction===true;
  if (reaction && (!validId(packet.replyTo) || typeof packet.ciphertext!=='string' || packet.ciphertext.length>512))
    return {error:'Invalid reaction.'};
  if (!validId(roomId) || !validId(messageId) || typeof ratchet?.proof !== 'string' || !ratchet.proof)
    return {error:'Invalid encrypted message.'};
  const previous = async () => {
    const row = await Message.findById(messageId);
    if (!row) return null;
    if (String(row.room)!==roomId || String(row.sender)!==uid || row.deleted || !!row.reaction!==reaction ||
        row.ratchet?.proof!==ratchet.proof || !await Room.exists({_id:roomId,members:uid}))
      return {error:'This message has been changed or removed.'};
    return {ok:true,createdAt:row.createdAt,duplicate:true};
  };
  const accepted = await previous();
  if (accepted) return accepted;
  if (reaction) { packet={...packet}; delete packet.reaction; }
  try { return await publishMessage(io,uid,packet,validId,false,reaction); }
  catch (error) {
    if (error.code!==11000) throw error;
    return await previous() || {error:'Could not confirm this message.'};
  }
}

export async function publishMessage(io, uid, payload, has = validId, scheduled = false, reaction = false) {
  const { roomId, messageId, ciphertext, replyTo } = payload;
  if (!has(roomId) || !validId(messageId) || typeof ciphertext !== 'string') {
    return { error: 'An encrypted message is required.' };
  }
  const room = await Room.findOne({ _id: roomId, members: uid }).populate('members', 'publicKey devices');
  if (!room || !await validateEnvelope(uid, room, payload)) {
    return { error: 'Could not verify the message or recipients. Refresh the chat and try again.' };
  }
  if (replyTo != null) {
    const reply = await Message.findById(replyTo);
    const joined = room.joinedAt?.get(uid);
    if (!reply || reply.deleted || reply.reaction || String(reply.room) !== roomId ||
        (reaction && room.members.some(m => new Date(room.joinedAt?.get(String(m._id)) || 0) > new Date(reply.createdAt))) ||
        (joined && new Date(reply.createdAt) < new Date(joined))) {
      return { error: 'Original message unavailable.' };
    }
  }
  if (!has(roomId)) return { error: 'Chat unavailable.' };
  // Freeze the addressed devices. A later link gets history only through
  // an approved device-to-device transfer.
  const pending = room.members.flatMap(m => m.devices.map(d => m._id + ':' + d.curve));
  // Reuse the authenticated delivery queue. Reactions do not bump the chat,
  // increment unread counts, send notifications, or mark the original read.
  if (reaction) {
    const event=await Message.create({_id:messageId,room:roomId,sender:uid,replyTo,
      reaction:true,ratchet:payload.ratchet,ciphertext,pending});
    io.to('room:'+roomId).emit('message:available',{roomId,messageId});
    return {ok:true,createdAt:event.createdAt};
  }
  const others = room.members.map(m => String(m._id)).filter(id => id !== uid);
  const m = await Message.create({ pending, _id: messageId, room: roomId, sender: uid, ciphertext,
    ...(others.length && { waitingFor: others, unseenBy: [...others] }),
    ratchet: payload.ratchet, replyTo: replyTo || undefined });
  const last = { messageId, text: 'Encrypted message', at: m.createdAt, by: uid };
  const members = room.members.map(m => String(m._id));
  // Sending is not a read event. An inline reply or a scheduled send can
  // race with incoming messages the user hasn't seen. Only the explicit
  // room read or notification seen handler should advance the read cursor.
  const result = await Room.updateOne({ _id: roomId, members: { $all: members, $size: members.length } },
    { $set: { last } });
  if (!result.matchedCount) {
    await Message.deleteMany({ _id: m.id, room: roomId });
    return { error: 'Chat unavailable.' };
  }
  // The cross-worker adapter persists broadcasts briefly. Never put a
  // message envelope there. Each browser pulls its authenticated queue.
  io.to('room:' + roomId).emit('message:available', { roomId, messageId });
  const wake = wakePhones(others, pending).catch(e => console.warn('Phone wake unavailable', e.status || 'network'));
  if (scheduled) await wake;
  // A normal HTTP send returns its ACK immediately. Keep the invocation alive
  // until the Firebase request finishes, including a cold token exchange.
  else if (process.env.VERCEL_ENV === 'production') waitUntil(wake);
  return { ok: true, createdAt: m.createdAt };
}
