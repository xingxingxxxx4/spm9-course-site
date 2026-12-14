import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export const manifestPath = (path) => path + '.manifest.json';

export async function inspectBackup(path) {
  const db = new DatabaseSync(path, { readOnly: true, timeout: 5000 });
  let schemaVersion;
  try {
    const check = db.prepare('PRAGMA integrity_check').all();
    if (check.length !== 1 || check[0].integrity_check !== 'ok' ||
        db.prepare('PRAGMA foreign_key_check').get()) {
      throw new Error('备份数据库未通过完整性或外键校验。');
    }
    schemaVersion = db.prepare('PRAGMA user_version').get().user_version;
  } finally {
    db.close();
  }
  const sha256 = createHash('sha256');
  for await (const chunk of createReadStream(path)) sha256.update(chunk);
  return { schemaVersion, bytes: statSync(path).size, sha256: sha256.digest('hex') };
}

export async function verifyBackup(path) {
  const expected = JSON.parse(readFileSync(manifestPath(path), 'utf8'));
  const actual = await inspectBackup(path);
  if (expected?.format !== 1 || !Object.entries(actual).every(([key, value]) => expected[key] === value)) {
    throw new Error('备份与配套清单不符。');
  }
  return actual;
}
