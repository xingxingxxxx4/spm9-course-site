import { constants, copyFileSync, mkdirSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { inspectBackup, verifyBackup } from './backup-integrity.js';

const [backupFile, destination] = process.argv.slice(2);
if (!backupFile) throw new Error('用法：npm run restore -- <备份文件> [新数据库文件]');
const source = resolve(backupFile);
const expected = await verifyBackup(source);
if (!destination) {
  console.log('备份校验通过。数据库版本 ' + expected.schemaVersion);
} else {
  const target = resolve(destination);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target, constants.COPYFILE_EXCL);
  try {
    const actual = await inspectBackup(target);
    if (actual.sha256 !== expected.sha256) throw new Error('恢复副本的校验和与备份不符。');
  } catch (error) {
    unlinkSync(target);
    throw error;
  }
  console.log('已校验并恢复至 ' + target);
}
