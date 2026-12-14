import { backup, DatabaseSync } from 'node:sqlite';
import { closeSync, mkdirSync, openSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { databasePath } from './db.js';
import { inspectBackup, manifestPath } from './backup-integrity.js';

if (!process.argv[2]) throw new Error('用法：npm run backup -- <新备份文件路径>');
statSync(databasePath);
const target = resolve(process.argv[2]);
mkdirSync(dirname(target), { recursive: true });
closeSync(openSync(target, 'wx', 0o600));
let db;
let manifest;
try {
  db = new DatabaseSync(databasePath, { readOnly: true, timeout: 5000 });
  await backup(db, target);
  const inspection = await inspectBackup(target);
  manifest = openSync(manifestPath(target), 'wx', 0o600);
  writeFileSync(manifest, JSON.stringify({
    format: 1, file: basename(target), createdAt: new Date().toISOString(),
    node: process.version, sqlite: process.versions.sqlite, ...inspection,
  }, null, 2) + '\n');
  console.log('已备份至 ' + target);
  console.log('校验清单 ' + manifestPath(target));
} catch (error) {
  if (manifest !== undefined) {
    closeSync(manifest);
    manifest = undefined;
    unlinkSync(manifestPath(target));
  }
  unlinkSync(target);
  throw error;
} finally {
  if (manifest !== undefined) closeSync(manifest);
  db?.close();
}
