import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { groups, selection, surface, wallStyle } from '../src/wallpaper.js';

test('every scene and thumbnail is a bundled WebP and all wallpaper IDs are unique', async () => {
  const items = Object.values(groups).flat();
  assert.equal(new Set(items.map(item => item.id)).size, items.length);
  for (const item of groups.Scenes) {
    for (const thumb of [true, false]) {
      const url = surface(item, thumb)['--wall-art'].match(/^url\("\/walls\/([a-z-]+\.webp)"\)$/);
      assert.ok(url);
      const file = await readFile(new URL('../public/walls/' + url[1], import.meta.url));
      assert.equal(file.toString('ascii', 8, 12), 'WEBP');
      if (thumb) assert.ok(file.length < 50000);
    }
  }
});

test('previous wallpaper choices map to new designs and keep user intensity', () => {
  const replacements = { doodle: 'chai', sunset: 'apricot', emerald: 'coast', midnight: 'moon',
    cyber: 'ink', jaipur: 'bloom', tide: 'silk' };
  for (const [wallpaper, id] of Object.entries(replacements)) {
    const item = selection({ wallpaper, wallStrength: 58 });
    assert.equal(item.id, id);
    assert.equal(item.strength, 58);
  }
  assert.equal(selection({ wallpaper: 'minimal' }).id, 'minimal');
  assert.equal(Object.keys(groups)[0], 'Doodles');
  assert.equal(selection({}).id, 'chai');
});

test('custom photos are local and invalid values fall back to the default', () => {
  const settings = { wallpaper: 'custom', customWallpaper: 'data:image/jpeg;base64,/9j/4AAQ' };
  assert.equal(selection(settings).photo, settings.customWallpaper);
  for (const customWallpaper of ['https://example.org/picture', 'data:image/svg+xml;base64,eA==',
    'data:image/jpeg;base64,AA==")', null]) {
    assert.deepEqual(wallStyle({ ...settings, customWallpaper }), wallStyle({}));
  }
});

test('gradients and solid colours have dedicated night palettes', () => {
  for (const item of groups.Gradients) {
    const style = surface(item);
    assert.notEqual(style['--wall-art'], style['--wall-dark-art']);
  }
  for (const item of groups.Solids.filter(item => item.id !== 'minimal')) {
    const style = surface(item);
    assert.notEqual(style['--wall-color'], style['--wall-dark-color']);
  }
});
test('doodles use local seamless line art with separate paper colours in dark mode', async () => {
  for (const item of groups.Doodles) {
    const style = wallStyle({ wallpaper: item.id, wallStrength: 25 });
    assert.equal(style['--wall-repeat'], 'repeat');
    assert.equal(style['--wall-alpha'], '25%');
    assert.notEqual(style['--wall-color'], style['--wall-dark-color']);
    assert.notEqual(style['--wall-size'], 'cover');
    assert.notEqual(style['--wall-size'], surface(item, true)['--wall-size']);
    const file = await readFile(new URL('../public/walls/' + item.id + '.svg', import.meta.url), 'utf8');
    assert.match(file, /viewBox="0 0 256 256"/);
    assert.doesNotMatch(file, /<image|<script|href=/);
  }
});
