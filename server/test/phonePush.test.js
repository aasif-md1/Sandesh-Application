import test from 'node:test';
import assert from 'node:assert/strict';

test('normal sends register pending push work before returning the message ACK', {timeout:5000}, async t=>{
  const sender='a'.repeat(24), receiver='b'.repeat(24);
  const members=[sender,receiver].map(_id=>({_id,devices:[{curve:'phone'}]}));
  const {promise,resolve}=Promise.withResolvers();
  const background=[];
  const wake=t.mock.fn(()=>promise);
  const old=process.env.VERCEL_ENV;
  process.env.VERCEL_ENV='production';
  t.after(()=>{
    resolve();
    if (old===undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV=old;
  });
  t.mock.module('../src/models.js',{exports:{
    Room:{findOne:()=>({populate:async()=>({members})}),updateOne:async()=>({matchedCount:1})},
    Message:{create:async()=>({createdAt:new Date()})}
  }});
  t.mock.module('../src/encryption.js',{exports:{validateEnvelope:async()=>true}});
  t.mock.module('../src/push.js',{exports:{wakePhones:wake}});
  t.mock.module('@vercel/functions',{exports:{waitUntil:job=>background.push(job)}});
  const {publishMessage}=await import('../src/publish.js');
  const io={to:()=>({emit(){}})};
  const packet={roomId:'c'.repeat(24),messageId:'d'.repeat(24),ciphertext:'fixture'};
  const ack=await publishMessage(io,sender,packet);
  assert.equal(ack.ok,true);
  assert.equal(background.length,1);
  assert.deepEqual(wake.mock.calls[0].arguments,[[receiver],[sender+':phone',receiver+':phone']]);
  resolve('finished');
  assert.equal(await background[0],'finished');
});
