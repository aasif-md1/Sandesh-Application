// Only the Android package contains this entry. Use the normal authenticated
// session, key trust and shared device locks. Never send text to a push service.
import { api, identify } from './api.js';
import { resumeDevice, pin } from './vault.js';
import { createTransport } from './ratchet.js';
import { pendingMessage,flushOutbox } from './outbox.js';
import { preview } from './inbox.js';

const settings = ()=>JSON.parse(localStorage.getItem('sandesh_settings') || '{}');
const valid = id=>typeof id==='string' && /^[a-f0-9]{24}$/.test(id);
const signal = uid=>{
  const channel=new BroadcastChannel('sandesh-inbox-'+uid);
  channel.postMessage('history');
  channel.postMessage('outbox');
  channel.close();
};

async function run(task) {
  const {uid,room,ids,kind} = task;
  if (!valid(uid) || !valid(room) || !ids.length || !ids.every(valid) || settings().autoLock) return {};
  identify({_id:uid});
  api.defaults.timeout=9000;
  const [{data:me},{data:keys},{data:rooms}]=await Promise.all([
    api.get('/me'),api.get('/me/encryption'),api.get('/rooms')
  ]);
  const chat=rooms.find(r=>r._id===room);
  if (me._id!==uid || !chat || settings().autoLock) return {};
  const identity=await resumeDevice(me,keys,false);
  if (!identity) return {};
  const transport=createTransport(identity,pin,async(url,data,method=data?'POST':'GET')=>
    (await api.request({url,data,method})).data);
  const allowed=async()=>{
    const flags=(await transport.organizer())[room];
    return !settings().autoLock && !flags?.locked && !flags?.muted;
  };
  if (!await allowed()) return {};
  if (kind==='seen') {
    await api.post('/me/seen',{roomId:room,ids});
    signal(uid);
    return {ok:true};
  }
  await transport.start();
  if (kind==='preview') {
    const {data:rows,headers}=await api.get('/rooms/'+room+'/messages',{params:{ids:ids.slice(-6).join(',')}});
    const flags=(await transport.organizer())[room];
    const items=[];
    for (const row of rows.filter(m=>ids.includes(m._id)).slice(-6)) {
      if (row.deleted || row.sender?._id===uid || !row.ratchet || flags?.removed?.includes(row._id)) continue;
      // An unavailable or unverified item keeps its generic notification.
      // It must not suppress verified previews for the rest of the burst.
      const content=await transport.open(row,headers.date).catch(()=>null);
      if (!content || content.inaccessible || content.removedHere) continue;
      items.push({id:row._id,room,name:row.sender.name,sender:row.sender._id,avatar:row.sender.avatar || '',group:chat.type==='dm'?'':chat.name,
        text:settings().previews===false?'New message':preview(content).slice(0,360),at:Date.parse(row.createdAt)});
    }
    return await allowed() ? {items} : {};
  }
  if (kind!=='reply' || !task.text?.trim() || task.text.length>2000 || !await allowed()) return {};
  const entry=pendingMessage(chat,{text:task.text});
  await transport.outbox.put(entry);
  let sent=false;
  try {
    await flushOutbox({transport,rooms:()=>rooms,post:async packet=>(await api.post('/messages',packet)).data,
      current:()=>!settings().autoLock,display:()=>{},accepted:row=>{if(row.key===entry.key) sent=true;}});
    if (sent) await api.post('/me/seen',{roomId:room,ids}).catch(()=>{});
  } finally { signal(uid); }
  return {ok:true,queued:!sent};
}

window.addEventListener('message',async event=>{
  if (event.source || event.ports.length!==1 || typeof event.data!=='string') return;
  const port=event.ports[0];
  try { port.postMessage(JSON.stringify(await run(JSON.parse(event.data)))); }
  catch { port.postMessage('{}'); }
},{once:true});
