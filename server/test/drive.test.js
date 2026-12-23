import test from 'node:test';
import assert from 'node:assert/strict';
import { driveOAuth } from '../src/drive.js';
import { driveFiles, scope } from '../../client/src/drive.js';
import { brandTemplate } from '../src/email-brand.js';

test('offline Drive grants are sealed to one Sandesh user and OAuth project', async () => {
  let calls = 0;
  const service = driveOAuth({ GOOGLE_DRIVE_CLIENT_SECRET: 'private-example', CLIENT_URL: 'https://example.org' },
    async (url, { body }) => {
      calls++;
      assert.equal(url, 'https://oauth2.googleapis.com/token');
      if (calls === 1) assert.equal(body.get('redirect_uri'), 'https://example.org');
      else assert.equal(body.get('refresh_token'), 'example-refresh');
      return Response.json({ access_token: 'example-access', expires_in: 3600, scope,
        ...(calls === 1 && { refresh_token: 'example-refresh' }) });
    });
  const reply = await service.authorize('one', { code: 'example' });
  assert.ok(!JSON.stringify(reply).includes('example-refresh'));
  await assert.rejects(service.authorize('two', { grant: reply.grant }));
  await assert.rejects(service.authorize('one', { grant: 'x' + reply.grant }));
  assert.equal((await service.authorize('one', { grant: reply.grant })).grant, reply.grant);
  assert.equal(calls, 2);
  assert.equal(driveOAuth({}).config.offline, false);
  assert.ok(!JSON.stringify(service.config).includes('private-example'));
});

test('Drive calls use only the app data space and verify the account and upload result', async () => {
  const controller = new AbortController();
  const responses = [];
  const drive = driveFiles('test-grant', controller.signal, async (url, opts) => {
    const u = new URL(url);
    assert.equal(u.origin, 'https://www.googleapis.com');
    assert.equal(opts.credentials, 'omit');
    assert.equal(opts.headers.Authorization, 'Bearer test-grant');
    if (u.pathname.endsWith('/about')) return Response.json({ user: { emailAddress: 'maya@gmail.com' } });
    if (opts.method === 'POST') {
      assert.match(opts.headers['Content-Type'], /multipart\/related/);
      assert.ok((await opts.body.text()).includes('"parents":["appDataFolder"]'));
      return Response.json({ id: 'one', name: 'test.sandesh', size: '2', version: '1' });
    }
    assert.equal(u.searchParams.get('spaces'), 'appDataFolder');
    return Response.json(responses.shift());
  });
  await drive.verify('ma.ya@gmail.com');
  await assert.rejects(drive.verify('other@gmail.com'), /account/);
  responses.push({ files: [], nextPageToken: 'next' }, { files: [{ name: 'test.sandesh' }, { name: 'wrong.sandesh' }] });
  assert.equal((await drive.list('test')).length, 1);
  assert.equal((await drive.upload('test.sandesh', new Uint8Array(2))).id, 'one');
  await assert.rejects(drive.upload('test.sandesh', new Uint8Array(3)), /incomplete/);
  const expired = driveFiles('expired', controller.signal, async () => new Response(null, { status: 401 }));
  await assert.rejects(expired.list('test'), /reconnect/);
});

test('Drive diagnostic verifies an encrypted sample and cleans up only the file it created', async () => {
  let blob, deleted = 0, corrupt = false;
  const drive = driveFiles('test', new AbortController().signal, async (url, opts) => {
    const path = new URL(url).pathname;
    if (opts.method === 'POST') {
      assert.equal(path, '/upload/drive/v3/files');
      const raw = Buffer.from(await opts.body.arrayBuffer());
      assert.ok(!raw.includes('Sandesh test '));
      const meta = JSON.parse(raw.toString().split('\r\n')[3]);
      assert.match(meta.name, /^probe-[a-f0-9-]+\.tmp$/);
      assert.deepEqual(meta.parents, ['appDataFolder']);
      const mark = 'application/octet-stream\r\n\r\n';
      blob = raw.subarray(raw.indexOf(mark) + mark.length, raw.lastIndexOf('\r\n--'));
      return Response.json({ id: 'sample', name: meta.name, size: String(blob.length) });
    }
    assert.equal(path, '/drive/v3/files/sample');
    if (opts.method === 'DELETE') {
      deleted++;
      return new Response(null, { status: 204 });
    }
    if (corrupt) blob[blob.length - 1] ^= 1;
    return new Response(blob);
  });
  await drive.checkBackup();
  assert.equal(deleted, 1);
  corrupt = true;
  await assert.rejects(drive.checkBackup());
  assert.equal(deleted, 2);
});

test('email styling preserves provider fields and ignores protected templates', () => {
  const body = '<p>{{> app_logo}}</p><a href="{{magic_link}}">{{app.name}}</a>{{> footer}}';
  const template = { body, markup: body, slug: 'magic_link_sign_in', subject: 'Sign in',
    can_edit_body: true, required_variables: ['magic_link'] };
  const updated = brandTemplate(template);
  assert.match(updated.body, /Sandesh/);
  assert.ok(updated.body.includes('href="{{magic_link}}"') && updated.body.includes('{{> footer}}'));
  assert.equal(brandTemplate({ ...template, ...updated }), null);
  assert.equal(brandTemplate({ ...template, can_edit_body: false }), null);
});
