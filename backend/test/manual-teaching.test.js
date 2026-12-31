import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';
import { seed } from '../src/init.js';
import { enrichTestCourse as enrichCourse } from '../test-tools/course-fixtures.js';

test('教师直接编写四种题型、发布修改、客观判分与主观批阅，不依赖题库', async (t) => {
  const db = openDatabase(':memory:');
  await seed(db);
  await enrichCourse(db);
  const server = createApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); db.close(); });
  const base = 'http://127.0.0.1:' + server.address().port + '/api';
  async function call(path, status, cookie, method = 'GET', body, headers = {}) {
    const res = await fetch(base + path, { method, headers: { ...headers,
      ...(cookie && { Cookie: cookie }), ...(body && { 'Content-Type': 'application/json' }) },
      body: body ? JSON.stringify(body) : undefined });
    assert.equal(res.status, status, `${method} ${path}: ${await (res.ok ? Promise.resolve('') : res.clone().text())}`);
    return res;
  }
  const login = async (username, password) => (await call('/login', 200, null, 'POST', { username, password })).headers.get('set-cookie').split(';')[0];
  const teacher = await login('teacher', '12345678');
  const student = await login('student01', '123456');
  const learning = '/courses/1/learning';
  const questions = [
    { kind: 'single', prompt: '单选验收题', choices: ['甲', '乙'], answer: [1], points: 10 },
    { kind: 'multiple', prompt: '多选验收题', choices: ['甲', '乙', '丙'], answer: [0, 2], points: 20 },
    { kind: 'boolean', prompt: '判断验收题', answer: [0], points: 10 },
    { kind: 'short', prompt: '简答验收题', answer: '写出目标、负责人和验收标准。', points: 60 },
  ];
  const body = { title: '教师手动编写的试卷', questions, mode: 'practice' };
  assert.deepEqual((await (await call(learning + '/questions', 200, teacher)).json()).questions, []);
  await call(learning + '/exams', 403, student, 'POST', body);
  await call(learning + '/exams', 400, teacher, 'POST', { ...body, questions: [questions[0], { ...questions[1], answer: [0] }] });
  assert.equal(db.prepare('SELECT count(*) AS n FROM exams').get().n, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM questions').get().n, 0);
  const headers = { 'Idempotency-Key': 'aa550000-0000-4000-8000-000000000001' };
  const paper = await (await call(learning + '/exams', 201, teacher, 'POST', body, headers)).json();
  await call(learning + '/exams', 200, teacher, 'POST', body, headers);
  assert.equal(db.prepare('SELECT count(*) AS n FROM questions').get().n, 4);
  const examPath = learning + '/exams/' + paper.id;
  await call(examPath, 204, teacher, 'PUT', { ...body, title: '修改后的手动试卷' });
  const detail = await (await call(examPath, 200, teacher)).json();
  assert.equal(detail.exam.max_score, 100);
  assert.deepEqual(detail.items.map((item) => item.question.kind), ['single', 'multiple', 'boolean', 'short']);
  assert.equal((await (await call(learning + '/questions', 200, teacher)).json()).questions.length, 0);
  await call(examPath + '/start', 200, student, 'POST');
  const attempt = await (await call(examPath + '/attempts', 201, student, 'POST', {
    previous: 0, revision: 0, answers: { 1: [0], 2: [0, 2], 3: [0], 4: '目标、负责人和验收标准。' },
  })).json();
  assert.equal(attempt.objective_score, 30);
  assert.equal(attempt.score, null);
  await call(examPath + '/attempts/' + attempt.id + '/grade', 200, teacher, 'PUT', {
    marks: { 4: { score: 55, feedback: '要点完整。' } },
  });
  const graded = await (await call(examPath + '/attempts/' + attempt.id, 200, student)).json();
  assert.equal(graded.attempt.score, 85);
  const questionId = detail.items[0].question.id;
  await call(learning + '/questions/' + questionId, 403, student, 'DELETE');
  await call(learning + '/questions/' + questionId, 204, teacher, 'DELETE');
  assert.equal(db.prepare('SELECT count(*) AS n FROM exam_items WHERE exam_id=?').get(paper.id).n, 4);
  assert.equal((await (await call(learning + '/mistakes', 200, student)).json()).mistakes.length, 1);
  assert.equal((await (await call(examPath + '/attempts/' + attempt.id, 200, student)).json()).attempt.score, 85);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('清理旧预置考核，保留教师自行创建的作业和复用题目的试卷', async (t) => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  await seed(db);
  db.exec(`INSERT INTO questions(id,course_id,kind,difficulty,prompt,choices,answer,explanation,request_key) VALUES
    (1,1,'single','easy','旧预置题','["甲","乙"]','[0]','解析','c0050000-0003-4000-8000-000000000001'),
    (2,1,'single','easy','复用的旧预置题','["甲","乙"]','[0]','解析','c0050000-0003-4000-8000-000000000002');
    INSERT INTO exams(id,course_id,title,published_at,request_key) VALUES
    (1,1,'预置试卷',1,'c0050000-0005-4000-8000-000000000001'),(2,1,'教师手动试卷',1,NULL);
    INSERT INTO exam_items(exam_id,position,question_id,snapshot) VALUES (1,1,1,'{}'),(2,1,2,'{}');
    INSERT INTO assignments(course_id,title,instructions,deadline,max_score,request_key) VALUES
    (1,'预置作业','要求',100,100,'c0050000-0004-4000-8000-000000000001'),(1,'教师手动作业','要求',100,100,NULL);`);
  db.exec(`INSERT INTO content_imports VALUES (1,'spm5-original-v1',86401000,'{}');
    INSERT INTO users(id,username,name,password_hash,role) VALUES (2,'student01','保留账号','hash','student');
    INSERT INTO memberships(course_id,user_id,student_no) VALUES (1,2,'DEMO20260001');
    INSERT INTO completions VALUES (1,1,2,1000),(1,2,2,2000);`);
  await enrichCourse(db);
  assert.equal(db.prepare('SELECT title FROM exams').get().title, '教师手动试卷');
  assert.equal(db.prepare('SELECT title FROM assignments').get().title, '教师手动作业');
  assert.equal(db.prepare('SELECT id FROM questions WHERE id=1').get(), undefined);
  assert.ok(db.prepare('SELECT archived_at FROM questions WHERE id=2').get().archived_at);
  assert.deepEqual(db.prepare('SELECT completed_at FROM completions').all().map((row) => row.completed_at), [2000]);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
