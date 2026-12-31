import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const databasePath = resolve(process.env.COURSE_DB || fileURLToPath(new URL('../data/course.sqlite', import.meta.url)));

export function openDatabase(path = databasePath) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, { timeout: 5000 });
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA synchronous = FULL');
    const { version } = db.prepare('SELECT sqlite_version() AS version').get();
    const [major, minor, patch] = version.split('.').map(Number);
    // https://sqlite.org/wal.html#the_wal_reset_bug
    const fixed = major > 3 || minor > 51 ||
      (minor === 51 && patch >= 3) || (minor === 50 && patch >= 7) || (minor === 44 && patch >= 6);
    const mode = fixed ? 'wal' : 'delete';
    const { journal_mode: actual } = db.prepare(fixed ? 'PRAGMA journal_mode = WAL' : 'PRAGMA journal_mode = DELETE').get();
    if (actual !== mode && path !== ':memory:') throw new Error('无法启用安全的 SQLite 日志模式，请关闭正在使用此数据库的进程后重试。');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function transaction(db, callback) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = callback();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function migrate(db) {
  transaction(db, () => {
    const version = db.prepare('PRAGMA user_version').get().user_version;
    const migrations = ['001.sql', '002.sql', '003.sql', '004.sql', '005.sql', '006.sql', '007.sql', '008.sql', '009.sql', '010.sql', '011.sql', '012.sql', '013.sql'];
    if (version > migrations.length) throw new Error('数据库版本高于当前程序支持的版本。');
    for (const [index, file] of migrations.entries()) {
      if (version <= index) db.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'));
    }
  });
}
