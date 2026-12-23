// Upload only deployable code and public assets. Never include .env files,
// Git history, developer scripts, backups, test fixtures or local storage.
import { mkdir, readdir, copyFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
const out = '.sandesh-deploy/site';
const files = ['.vercel/project.json', 'vercel.json', 'package.json', 'package-lock.json',
  'api/live.mjs', 'client/index.html', 'client/vite.config.js'];
for (const dir of ['client', 'server']) files.push(dir + '/package.json', dir + '/package-lock.json');
async function walk(dir, pattern) {
  for (const file of await readdir(dir, { withFileTypes: true })) {
    if (file.name.startsWith('.') || file.isSymbolicLink()) throw Error('Unexpected entry in ' + dir);
    const path = join(dir, file.name);
    if (file.isDirectory()) await walk(path, pattern);
    else if (pattern.test(file.name)) files.push(path);
    else throw Error('Unexpected asset ' + path);
  }
}
await walk('client/src', /\.(jsx?|css)$/);
await walk('server/src', /\.js$/);
await walk('client/public', /\.(png|svg|ico|webp)$/);
const target = JSON.parse(await readFile('.vercel/project.json','utf8')).projectName;
if (target !== 'sandesh-chat') throw Error('Check Vercel project link before deploying.');
for (const path of files) {
  const dest = join(out, path);
  await mkdir(join(dest,'..'), { recursive:true });
  await copyFile(path, dest);
}
console.log('Staged', files.length, 'files for', target);
