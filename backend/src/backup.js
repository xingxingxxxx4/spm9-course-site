import { backup, DatabaseSync } from 'node:sqlite';
import { closeSync, mkdirSync, openSync, statSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { databasePath } from './db.js';

if (!process.argv[2]) throw new Error('用法：npm run backup -- <新备份文件路径>');
statSync(databasePath);
const target = resolve(process.argv[2]);
mkdirSync(dirname(target), { recursive: true });
closeSync(openSync(target, 'wx', 0o600));
let db;
try {
  db = new DatabaseSync(databasePath, { readOnly: true, timeout: 5000 });
  await backup(db, target);
  console.log('已备份至 ' + target);
} catch (error) {
  unlinkSync(target);
  throw error;
} finally {
  db?.close();
}
