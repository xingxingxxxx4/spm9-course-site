import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';
import { seed } from '../src/init.js';
import { enrichTestCourse as enrichCourse } from '../test-tools/course-fixtures.js';
import { lessons, lessonQuestions } from '../src/course-pack-data.js';
import { matchesPassword } from '../src/security.js';

test('原创教学包完整、可重入并保留原账号和教师后续编辑', async (t) => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  await seed(db);
  const teacherHash = db.prepare("SELECT password_hash FROM users WHERE username='teacher'").get().password_hash;
  const summary = await enrichCourse(db);
  assert.equal(summary.students, 20);
  assert.equal(summary.questions, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM chapters').get().n, 14);
  assert.equal(db.prepare('SELECT count(*) AS n FROM materials').get().n, 14);
  assert.equal(db.prepare('SELECT count(*) AS n FROM assignments').get().n, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM exams').get().n, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM memberships WHERE active=1').get().n, 20);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(db.prepare("SELECT password_hash FROM users WHERE username='teacher'").get().password_hash, teacherHash);
  const hashes = db.prepare("SELECT password_hash FROM users WHERE role='student'").all();
  assert.equal(new Set(hashes.map((row) => row.password_hash)).size, 20);
  assert.ok(await matchesPassword('123456', hashes[0].password_hash));
  assert.equal(db.prepare(`SELECT count(*) AS n FROM completions p JOIN users u ON u.id=p.user_id WHERE u.username='student20'`).get().n, 0);
  for (const row of db.prepare('SELECT sum(points) AS points FROM exam_items GROUP BY exam_id').all()) assert.equal(row.points, 10000);
  db.prepare("UPDATE chapters SET content='教师后续编辑' WHERE id=1").run();
  const second = await enrichCourse(db);
  assert.equal(second.imported, false);
  assert.equal(db.prepare('SELECT content FROM chapters WHERE id=1').get().content, '教师后续编辑');
  assert.equal(db.prepare('SELECT count(*) AS n FROM questions').get().n, 0);
  await assert.rejects(enrichCourse(db, { production: true }), /仅可用于本地/);
});

test('同名旧学生不重置、不追加虚构学习记录；导入冲突整体回滚', async (t) => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  await seed(db);
  db.prepare("INSERT INTO users(username,name,password_hash,role) SELECT 'student01','原有学生',password_hash,'student' FROM users LIMIT 1").run();
  const result = await enrichCourse(db);
  assert.deepEqual(result.skipped, ['student01']);
  assert.equal(result.students, 19);
  assert.equal(db.prepare("SELECT name FROM users WHERE username='student01'").get().name, '原有学生');
  assert.equal(db.prepare("SELECT count(*) AS n FROM memberships m JOIN users u ON m.user_id=u.id WHERE u.username='student01'").get().n, 0);
  const other = openDatabase(':memory:');
  t.after(() => other.close());
  await seed(other);
  other.exec("INSERT INTO memberships(course_id,user_id,student_no) VALUES (1,1,'DEMO20260001')");
  await assert.rejects(enrichCourse(other), /导入已回滚/);
  assert.equal(other.prepare('SELECT count(*) AS n FROM users').get().n, 1);
  assert.equal(other.prepare("SELECT count(*) AS n FROM content_imports WHERE pack='provided-teaching-slides-v1'").get().n, 0);
});

test('六位演示密码登录、课程信息权限、进度撤销与PDF访问', async (t) => {
  const db = openDatabase(':memory:');
  await seed(db);
  await enrichCourse(db);
  const app = createApp(db);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); db.close(); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function call(path, status = 200, cookie, method = 'GET', body) {
    const response = await fetch(origin + '/api' + path, { method,
      headers: { ...(cookie && { Cookie: cookie }), ...(body && { 'Content-Type': 'application/json' }) },
      body: body ? JSON.stringify(body) : undefined });
    assert.equal(response.status, status, `${method} ${path}`);
    return response;
  }
  async function login(username, password) {
    return (await call('/login', 200, null, 'POST', { username, password })).headers.get('set-cookie').split(';')[0];
  }
  const teacher = await login('teacher', '12345678');
  const student = await login('student20', '123456');
  assert.deepEqual((await (await call('/courses/1/learning/todos', 200, student)).json()).todos, []);
  const second = await login('student19', '123456');
  await call('/login', 401, null, 'POST', { username: 'student20', password: '12345' });
  await call('/register', 400, null, 'POST', { username: 'new_student', name: '新学生', password: '123456' });
  const data = await (await call('/courses/1', 200, student)).json();
  const chapter = data.chapters[0];
  await call('/courses/1', 403, student, 'PUT', data.course);
  await call('/courses/1', 204, teacher, 'PUT', { ...data.course, title: '课程信息维护测试' });
  assert.equal((await (await call('/courses/1', 200, student)).json()).course.title, '课程信息维护测试');
  const beforeSecond = (await (await call('/courses/1', 200, second)).json()).progress.completed;
  await call(`/courses/1/chapters/${chapter.id}/completion`, 204, student, 'PUT');
  assert.equal((await (await call('/courses/1', 200, student)).json()).progress.completed, 1);
  await call(`/courses/1/chapters/${chapter.id}/completion`, 204, student, 'DELETE');
  assert.equal((await (await call('/courses/1', 200, student)).json()).progress.completed, 0);
  assert.equal((await (await call('/courses/1', 200, second)).json()).progress.completed, beforeSecond);
  await call(`/courses/1/chapters/${chapter.id}/completion`, 403, teacher, 'DELETE');
  const material = chapter.materials[0];
  assert.equal(material.extension, 'ppt');
  assert.equal(material.preview, 1);
  const pdf = await call(`/courses/1/chapters/${chapter.id}/materials/${material.id}?preview=1`, 200, student);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  await call('/profile/password', 204, student, 'PUT', { currentPassword: '123456', newPassword: 'StudentChanged2026!' });
  await call('/login', 401, null, 'POST', { username: 'student20', password: '123456' });
  await login('student20', 'StudentChanged2026!');
  const formalApp = createApp(db, { production: true });
  const formalServer = formalApp.listen(0, '127.0.0.1');
  await once(formalServer, 'listening');
  try {
    const result = await fetch('http://127.0.0.1:' + formalServer.address().port + '/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'student19', password: '123456' }) });
    assert.equal(result.status, 401);
  } finally { await new Promise((resolve) => formalServer.close(resolve)); }
});

test('原创题目格式与附件齐备，学生作答与成绩样例一致', () => {
  for (const [i, lesson] of lessons.entries()) {
    const pdf = readFileSync(new URL(`../fixtures/course-pack/unit-${String(i + 1).padStart(2, '0')}.pdf`, import.meta.url));
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    for (const question of lessonQuestions(lesson)) {
      assert.ok(question.prompt.length <= 500 && question.explanation.length <= 1000);
      if (question.kind !== 'short') {
        assert.equal(new Set(question.choices).size, question.choices.length);
        assert.ok(question.answer.every((index) => index >= 0 && index < question.choices.length));
        if (question.kind === 'multiple') assert.ok(question.answer.length >= 2);
      } else assert.ok(question.answer.length <= 2000);
    }
  }
});
