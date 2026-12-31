import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { seed } from '../src/init.js';
import { migrate, openDatabase } from '../src/db.js';

async function fixture(t) {
  const db = openDatabase(':memory:'); await seed(db);
  const app = createApp(db); const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); db.close(); });
  const base = 'http://127.0.0.1:' + server.address().port + '/api';
  let counter = 1;
  async function call(path, expected, cookie, method = 'GET', body, idempotency = false) {
    const res = await fetch(base + path, { method, headers: { ...(cookie && { Cookie: cookie }),
      ...(body && { 'Content-Type': 'application/json' }), ...(idempotency && { 'Idempotency-Key': `ee550000-0000-4000-8000-${String(counter++).padStart(12, '0')}` }) }, body: body ? JSON.stringify(body) : undefined });
    assert.equal(res.status, expected, `${method} ${path}`); return res;
  }
  const teacher = (await call('/login', 200, null, 'POST', { username: 'teacher', password: '12345678' })).headers.get('set-cookie').split(';')[0];
  const student = (await call('/register', 201, null, 'POST', { username: 'fill_student', password: 'StudentPass2026!', name: '学生' })).headers.get('set-cookie').split(';')[0];
  return { db, app, call, teacher, student, base: '/courses/1/learning' };
}
const fillQuestion = { kind: 'fill', difficulty: 'medium', prompt: '____用于分解项目____。', answer: [['WBS', '工作分解结构'], ['范围']], points: 7.25 };

test('填空题多空、别名、空序、草稿、部分得分、重考和错题重练', async (t) => {
  const { db, call, teacher, student, base } = await fixture(t);
  const paper = await (await call(base + '/exams', 201, teacher, 'POST', { title: '填空题测试', allow_retake: true, score_rule: 'highest', questions: [fillQuestion] })).json();
  const path = base + '/exams/' + paper.id;
  const start = await (await call(path + '/start', 200, student, 'POST')).json();
  assert.equal(start.items[0].question.kind, 'fill');
  assert.equal(start.items[0].question.answer, undefined);
  assert.equal(start.items[0].question.choices.length, 2);
  await call(path + '/draft', 400, student, 'PUT', { previous: 0, revision: 0, answers: { 1: [0, 1] } });
  await call(path + '/draft', 200, student, 'PUT', { previous: 0, revision: 0, answers: { 1: [' ｗｂｓ ', '错误'] } });
  const reopened = await (await call(path + '/start', 200, student, 'POST')).json();
  assert.deepEqual(reopened.draft.answers[1], ['ｗｂｓ', '错误']);
  const first = await (await call(path + '/attempts', 201, student, 'POST', { previous: 0, revision: 1, answers: reopened.draft.answers })).json();
  assert.equal(first.objective_score, 3.63); assert.equal(first.score, 3.63);
  const mistake = (await (await call(base + '/mistakes', 200, student)).json()).mistakes[0];
  await call(base + '/mistakes/' + mistake.id + '/practice', 400, student, 'POST', { answer: ['WBS', ''] }, true);
  for (const streak of [1, 2]) {
    const practice = await (await call(base + '/mistakes/' + mistake.id + '/practice', 200, student, 'POST', { answer: ['工作分解结构', '范围'] }, true)).json();
    assert.equal(practice.correct, true); assert.equal(practice.streak, streak);
  }
  await call(path + '/start', 200, student, 'POST');
  const second = await (await call(path + '/attempts', 201, student, 'POST', { previous: first.id, revision: 0, answers: { 1: ['WBS', '范围'] } })).json();
  assert.equal(second.score, 7.25);
  await call(base + '/exams', 400, teacher, 'POST', { title: '非法填空', questions: [{ ...fillQuestion, answer: [['']] }] });
  assert.equal(db.prepare('SELECT count(*) AS n FROM exams').get().n, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('正式填空考试的自动交卷及成绩解析保密', async (t) => {
  const { db, call, teacher, student, base } = await fixture(t);
  const paper = await (await call(base + '/exams', 201, teacher, 'POST', { title: '正式填空考试', mode: 'formal', ends_at: Date.now() + 600000,
    questions: [{ ...fillQuestion, points: 10 }] })).json();
  const path = base + '/exams/' + paper.id;
  await call(path + '/start', 200, student, 'POST');
  await call(path + '/draft', 200, student, 'PUT', { previous: 0, revision: 0, answers: { 1: ['WBS', ''] } });
  db.prepare('UPDATE exams SET ends_at=? WHERE id=?').run(Date.now() - 1000, paper.id);
  db.prepare('UPDATE exam_sessions SET deadline=? WHERE exam_id=?').run(Date.now() - 1000, paper.id);
  const detail = await (await call(path, 200, student)).json();
  assert.equal(detail.attempt.status, 'unpublished'); assert.equal(detail.attempt.score, null);
  assert.equal(detail.items[0].question.answer, undefined);
  assert.equal((await (await call(base + '/mistakes', 200, student)).json()).mistakes.length, 0);
  const stored = db.prepare('SELECT score,automatic FROM attempts').get(); assert.equal(stored.score, 5); assert.equal(stored.automatic, 1);
  await call(path + '/release', 204, teacher, 'PUT', { scores_open: true, answers_open: true });
  const released = await (await call(path, 200, student)).json();
  assert.equal(released.attempt.score, 5); assert.deepEqual(released.items[0].question.answer, fillQuestion.answer);
});

test('迁移保留原课件并只替换旧的演示名称', () => {
  const db = new DatabaseSync(':memory:');
  try {
    for (let i = 1; i <= 11; i++) db.exec(readFileSync(new URL(`../migrations/${String(i).padStart(3, '0')}.sql`, import.meta.url), 'utf8'));
    db.exec(`INSERT INTO users(id,username,name,password_hash,role) VALUES (1,'teacher','教师','hash','teacher'),(2,'student01','演示学生01','hash','student'),(3,'student02','自定义姓名','hash','student');
      INSERT INTO courses(id,title,description,teacher_id,invite_hash) VALUES (1,'课程','介绍',1,'invite');
      INSERT INTO memberships(course_id,user_id,real_name,class_name) VALUES (1,2,'演示学生01','软件工程演示1班'),(1,3,'自定义姓名','原有班级');
      INSERT INTO chapters(id,course_id,title,description,position) VALUES (1,1,'章节','介绍',1);
      INSERT INTO materials(id,chapter_id,name,extension,data) VALUES (8,1,'原课件.pdf','pdf',X'01');`);
    migrate(db);
    assert.equal(db.prepare('SELECT name FROM users WHERE id=2').get().name, 'student01');
    assert.equal(db.prepare('SELECT name FROM users WHERE id=3').get().name, '自定义姓名');
    assert.equal(db.prepare('SELECT real_name FROM memberships WHERE user_id=2').get().real_name, null);
    assert.equal(db.prepare('SELECT name FROM materials WHERE id=8').get().name, '原课件.pdf');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { db.close(); }
});
