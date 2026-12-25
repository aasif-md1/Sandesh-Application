import { QueueClient } from '@vercel/queue';
import { io } from './server.js';
import { dispatchScheduled } from './scheduled.js';

const queue = new QueueClient({ region:'bom1' });
export default queue.handleNodeCallback(async ({id}) => {
  await dispatchScheduled(io, id);
});
