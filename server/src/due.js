import { QueueClient } from '@vercel/queue';
import { io } from './server.js';
import { dispatchScheduled } from './scheduled.js';

const queue = new QueueClient({ region:'bom1' });
const consume = queue.handleNodeCallback(async ({id}) => {
  await dispatchScheduled(io, id);
});

export default function due(req,res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow','POST');
    res.statusCode = 405;
    return res.end();
  }
  if (req.headers['ce-vqsqueuename'] !== 'sandesh-due') {
    res.statusCode = 400;
    return res.end();
  }
  return consume(req,res);
}
