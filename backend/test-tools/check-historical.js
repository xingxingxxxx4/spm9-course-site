import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrate, openDatabase } from '../src/db.js';

const tables = [
  'users', 'courses', 'memberships', 'chapters', 'materials', 'completions', 'user_avatars',
  'assignments', 'assignment_submissions', 'questions', 'exams', 'exam_items', 'attempts',
  'mistakes', 'mistake_practice', 'exam_starts', 'exam_drafts', 'announcements', 'posts', 'comments', 'post_likes',
];
const identifier = (name) => '"' + name.replaceAll('"', '""') + '"';
assert.ok(process.argv.length > 2, '请传入已离线保存、完整且不再写入的历史备份文件。');

function rows(db, table, columns, order) {
  return db.prepare(`SELECT ${columns.map(identifier).join(',')} FROM ${identifier(table)}
    ORDER BY ${order.map(identifier).join(',')}`).all();
}

for (const source of process.argv.slice(2)) {
  const dir = mkdtempSync(join(tmpdir(), 'course-history-'));
  let before;
  let after;
  try {
    const copy = join(dir, 'snapshot.sqlite');
    copyFileSync(source, copy);
    before = new DatabaseSync(source, { readOnly: true });
    after = openDatabase(copy);
    const sourceVersion = before.prepare('PRAGMA user_version').get().user_version;
    migrate(after);
    migrate(after);
    const checked = {};
    for (const table of tables) {
      const fields = before.prepare('SELECT name,pk FROM pragma_table_info(?) ORDER BY cid').all(table);
      if (!fields.length) continue;
      const columns = fields.map((field) => field.name);
      const order = fields.filter((field) => field.pk).sort((a, b) => a.pk - b.pk).map((field) => field.name);
      const original = rows(before, table, columns, order);
      const current = rows(after, table, columns, order);
      assert.equal(current.length, original.length, table + ' 行数');
      for (let index = 0; index < original.length; index++) {
        // Hide historic names, credentials, answers and bytes even if a comparison fails.
        try { assert.deepEqual(current[index], original[index]); }
        catch { throw new Error(table + ' 第 ' + (index + 1) + ' 行的历史字段差异'); }
      }
      checked[table] = original.length;
    }
    assert.equal(after.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(after.prepare('PRAGMA foreign_key_check').all(), []);
    if (sourceVersion < 8) {
      assert.equal(after.prepare('SELECT count(*) AS n FROM exam_items WHERE points<>100').get().n, 0);
      assert.equal(after.prepare("SELECT count(*) AS n FROM exams WHERE mode<>'practice'").get().n, 0);
    }
    if (sourceVersion < 9) {
      assert.equal(after.prepare('SELECT count(*) AS n FROM memberships WHERE active<>1 OR student_no IS NOT NULL').get().n, 0);
      assert.equal(after.prepare("SELECT count(*) AS n FROM assignments WHERE grades_open<>1 OR state<>'published'").get().n, 0);
    }
    console.log(JSON.stringify({ file: basename(source), sourceVersion,
      targetVersion: after.prepare('PRAGMA user_version').get().user_version, checked,
      journal: after.prepare('PRAGMA journal_mode').get().journal_mode,
      busyTimeout: after.prepare('PRAGMA busy_timeout').get().timeout,
      synchronous: after.prepare('PRAGMA synchronous').get().synchronous,
      foreignKeys: after.prepare('PRAGMA foreign_keys').get().foreign_keys }));
  } finally {
    before?.close();
    after?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
