// All durable writes precede the corresponding network action. Once sealed,
// a retry uses the saved packet and ID, including after a lost server ACK.
export async function flushOutbox({transport,rooms,post,current,display,accepted}) {
  const storage = transport.outbox;
  return storage.run(async()=>{
    const rows = await storage.list();
    const blocked = new Set();
    let retry = false;
    for (const row of rows) {
      if (!current()) break;
      if (blocked.has(row.room)) continue;
      if (row.failed) { blocked.add(row.room); continue; }
      const room = rooms().find(r=>r._id===row.room);
      if (!room) { retry=true; continue; }
      try {
        if (!row.packet) {
          // No silent expansion of the audience while queued offline.
          if (row.members !== memberList(room)) throw new Error('Members changed. Check this chat before sending.');
          const packet = await transport.seal(room,{text:row.text,image:row.image,voice:row.voice,replyTo:row.quote?._id || null},{reaction:!!row.reaction});
          row.packet=packet;
          row.id=packet.messageId;
          await storage.put(row);
        }
        if (!current()) break;
        display(row);
        const ack=await post(row.packet);
        if (!ack?.ok || !ack.createdAt) throw new Error('No confirmation');
        if (row.reaction) await transport.saveOwnReaction(row.packet,row.text,ack.createdAt);
        await storage.remove(row.key);
        if (current()) accepted(row,ack);
      } catch (e) {
        const code=e.response?.status;
        const permanent = [400,403,404,409,413,422].includes(code) ||
          /^(Safety number|Members changed|This browser|Missing device|Invalid message)/.test(e.message);
        const message = permanent ? e.response?.data?.error || e.response?.data?.message || e.message :
          code===429 ? 'Sending paused · retrying soon' : code===401 ? 'Sign in to resume sending' :
          e.name==='QuotaExceededError' ? 'Storage full · free space to retry' :
          'Waiting to send · will retry';
        if (permanent && row.reaction) {
          await storage.remove(row.key);
          if (current()) display({...row,failed:true,reason:message});
          continue;
        } else if (permanent) {
          row.failed=true; row.reason=message;
          await storage.put(row);
        } else retry=true;
        if (current()) display({...row,reason:message});
        blocked.add(row.room);
      }
    }
    return retry;
  });
}

export const memberList = room=>room.members.map(m=>m._id).sort().join(',');

export function pendingMessage(room,draft,quote=null,key=crypto.randomUUID()) {
  return {key,room:room._id,members:memberList(room),text:draft.text?.trim() || '',
    image:draft.image || null,voice:draft.voice || null, ...(draft.reaction && {reaction:true}),
    quote:quote && {_id:quote._id,sender:{_id:quote.sender._id,name:quote.sender.name},text:quote.text?.slice(0,160) || (quote.voice ? 'Voice message' : 'Photo')},
    createdAt:new Date().toISOString()};
}
