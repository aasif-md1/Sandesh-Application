import { runChatTests } from './suite.js';
process.env.TEST_MONGO = '1';
await import('./migration.test.js');
runChatTests(true);
