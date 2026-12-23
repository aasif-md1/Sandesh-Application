import { readFileSync } from 'node:fs';
import dotenv from 'dotenv';
import { brandTemplate } from '../src/email-brand.js';

const local = dotenv.parse(readFileSync(new URL('../.env.clerk', import.meta.url)));
const base = 'https://api.clerk.com/v1/templates/email';
const key = local.CLERK_SECRET_KEY;
const config = await (await fetch('https://sandesh-chat-omega.vercel.app/api/config')).json();
if (!key?.startsWith('sk_test_') || !local.CLERK_PUBLISHABLE_KEY || config.clerkPublishableKey !== local.CLERK_PUBLISHABLE_KEY) {
  throw new Error('Expected the Sandesh test instance.');
}
async function call(path = '', data) {
  const r = await fetch(base + path, { method: data ? 'PUT' : 'GET',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: data ? JSON.stringify(data) : undefined });
  const value = await r.json();
  if (!r.ok) throw new Error(path + ' ' + r.status + ' ' + value.errors?.[0]?.code);
  return value.data || value;
}
const catalog = await call();
const updates = catalog.map(t => [t, brandTemplate(t)]).filter(([t, patch]) => patch &&
  (t.body !== patch.body || t.markup !== patch.markup || t.subject !== patch.subject));
console.log({ total: catalog.length, editable: catalog.filter(t => t.can_edit_body).length, pending: updates.length });
if (process.argv.includes('--apply')) {
  for (const [t, patch] of updates) {
    const result = await call('/' + encodeURIComponent(t.slug), { ...patch, name: t.name, delivered_by_clerk: t.delivered_by_clerk });
    if (result.body !== patch.body || result.delivered_by_clerk !== t.delivered_by_clerk || result.enabled !== t.enabled ||
      result.flagged_as_suspicious) throw new Error('Verify ' + t.slug);
    console.log('Updated', t.slug);
    await new Promise(resolve => setTimeout(resolve, 350));
  }
}
const verified = process.argv.includes('--apply') ? await call() : catalog;
console.log({ branded: verified.filter(t => t.body.includes('https://sandesh-chat-omega.vercel.app/') &&
  t.body.includes('Sandesh')).length, flagged: verified.filter(t=>t.flagged_as_suspicious).length });
