import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { seed } from '../src/init.js';

test('作业截止与批改锁定、固定试卷、错题状态与课程互动', async (t) => {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../migrations/001.sql', import.meta.url), 'utf8'));
  await seed(db);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 9);
  const server = createApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const root = 'http://127.0.0.1:' + server.address().port + '/api';
  const learning = '/courses/1/learning';
  async function hit(path, expected, { cookie, method = 'GET', body, key } = {}, raw = false) {
    const json = body !== undefined && !(body instanceof FormData);
    const response = await fetch(root + path, {
      method, body: json ? JSON.stringify(body) : body,
      headers: { ...(cookie && { Cookie: cookie }), ...(json && { 'Content-Type': 'application/json' }),
        ...(key && { 'Idempotency-Key': key }) },
    });
    assert.equal(response.status, expected, method + ' ' + path);
    return response.status === 204 ? undefined : raw ? response : response.json();
  }
  const post = (path, cookie, body, expected = 201, key = crypto.randomUUID()) =>
    hit(learning + path, expected, { cookie, method: 'POST', body, key });
  const put = (path, cookie, body, expected = 204) =>
    hit(learning + path, expected, { cookie, method: 'PUT', body });
  const get = (path, cookie, expected = 200, raw = false) => hit(learning + path, expected, { cookie }, raw);
  async function auth(register, body) {
    const response = await hit(register ? '/register' : '/login', register ? 201 : 200, { method: 'POST', body }, true);
    return response.headers.get('set-cookie').split(';')[0];
  }
  const teacher = await auth(false, { username: 'teacher', password: 'CourseTeacher2026!' });
  const first = await auth(true, { username: 'one', name: '学生甲', password: 'Password2026' });
  const second = await auth(true, { username: 'two', name: '学生乙', password: 'Password2026' });
  await get('/assignments', undefined, 401);
  assert.deepEqual((await get('/assignments', first)).assignments, []);
  assert.deepEqual((await get('/assignments', second)).assignments, []);

  const assignmentData = { title: '范围计划', instructions: '提交计划', deadline: Date.now() + 3_600_000, max_score: 100 };
  await post('/assignments', first, assignmentData, 403);
  const assignmentKey = crypto.randomUUID();
  const assignment = await post('/assignments', teacher, assignmentData, 201, assignmentKey);
  assert.deepEqual(await post('/assignments', teacher, assignmentData, 200, assignmentKey), assignment);
  const details = '/assignments/' + assignment.id;
  const sample = readFileSync(new URL('../fixtures/项目过程管理-示例讲义.pdf', import.meta.url));
  const file = new FormData();
  file.append('body', '');
  file.append('attachment', new Blob([sample]), '我的作业.pdf');
  await put(details + '/submission', first, {}, 400);
  await put(details + '/submission', first, file);
  await put(details + '/submission', first, { body: '补充文字，保留原附件。' });
  await put(details + '/submission', second, { body: '另一份计划。' });
  const own = (await get(details, first)).submissions;
  const other = (await get(details, second)).submissions;
  assert.equal(own.length, 1);
  assert.equal(other.length, 1);
  assert.notEqual(own[0].id, other[0].id);
  const submission = details + '/submissions/' + own[0].id;
  await get(submission + '/attachment', second, 404);
  const downloaded = await get(submission + '/attachment', teacher, 200, true);
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), sample);
  await put(submission + '/grade', second, { score: 99, feedback: '越权' }, 403);
  await put(submission + '/grade', teacher, { score: 101, feedback: '超分' }, 400);
  await put(submission + '/grade', teacher, { score: 90, feedback: '计划完整。', submitted_at: own[0].submitted_at });
  await put(details + '/submission', first, { body: '已锁定' }, 409);
  assert.equal((await get(details, first)).submissions[0].feedback, '计划完整。');
  assert.equal((await get(details, second)).submissions[0].score, null);
  db.prepare('UPDATE assignments SET deadline=? WHERE id=?').run(Date.now(), assignment.id);
  await put(details + '/submission', second, { body: '已截止' }, 409);

  const question = { kind: 'single', difficulty: 'easy', prompt: '原题', choices: ['甲', '乙'], answer: [0], explanation: '原解析' };
  await get('/questions', first, 403);
  await post('/questions', teacher, { ...question, answer: [] }, 400);
  const a = await post('/questions', teacher, question);
  const b = await post('/questions', teacher, { ...question, kind: 'boolean', difficulty: 'medium', prompt: '判断题', answer: [1] });
  const c = await post('/questions', teacher, { ...question, kind: 'multiple', difficulty: 'hard', prompt: '多选题',
    choices: ['甲', '乙', '丙'], answer: [0, 2] });
  assert.deepEqual((await get('/questions?difficulty=hard', teacher)).questions.map((item) => item.id), [c.id]);
  const paperFields = { title: '过程计划测验', question_ids: [a.id, b.id, c.id] };
  await post('/exams', teacher, { ...paperFields, question_ids: [a.id, a.id] }, 400);
  const test = await post('/exams', teacher, paperFields);
  const paper = '/exams/' + test.id;
  await put('/questions/' + a.id, teacher, { ...question, prompt: '新题', answer: [1], explanation: '新解析' });
  const initial = await get(paper, first);
  assert.equal(initial.items[0].question.prompt, '原题');
  assert.equal(initial.items[0].question.answer, undefined);
  assert.equal(initial.items[0].question.explanation, undefined);
  await put(paper + '/attempt', first, { answers: { 2: [1, 1] } }, 400);
  const result = await put(paper + '/attempt', first, { answers: { 1: [1], 3: [2, 0] } }, 200);
  assert.equal(result.score, 1);
  assert.deepEqual(result.answers, [[1], [], [0, 2]]);
  const again = await put(paper + '/attempt', first, { answers: { 1: [0], 2: [1] } }, 200);
  assert.deepEqual(again, result);
  assert.equal((await get(paper, first)).items[0].question.explanation, '原解析');
  assert.equal((await get(paper, second)).attempt, null);
  assert.equal((await get(paper, second)).items[0].question.answer, undefined);

  const wrong = (await get('/mistakes', first)).mistakes;
  assert.equal(wrong.length, 2);
  assert.deepEqual((await get('/mistakes', second)).mistakes, []);
  const mistake = wrong.find((item) => item.question.id === a.id);
  const practice = '/mistakes/' + mistake.id + '/practice';
  await post(practice, second, { answer: [0] }, 404);
  const practiceKey = crypto.randomUUID();
  assert.equal((await post(practice, first, { answer: [0] }, 200, practiceKey)).streak, 1);
  assert.equal((await post(practice, first, { answer: [0] }, 200, practiceKey)).streak, 1);
  assert.equal((await post(practice, first, { answer: [1] }, 200)).streak, 0);
  await post(practice, first, { answer: [0] }, 200);
  assert.equal((await post(practice, first, { answer: [0] }, 200)).streak, 2);
  assert.equal((await get(paper, first)).attempt.score, 1);
  const later = await post('/exams', teacher, { title: '复测', question_ids: [a.id] });
  await put('/exams/' + later.id + '/attempt', first, { answers: { 1: [0] } }, 200);
  const reset = (await get('/mistakes', first)).mistakes.find((item) => item.id === mistake.id);
  assert.equal(reset.streak, 0);
  assert.equal(reset.question.prompt, '新题');
  assert.equal((await post(practice, first, { answer: [1] }, 200)).streak, 1);

  await post('/announcements', first, { title: '公告', body: '教师发布' }, 403);
  await post('/announcements', teacher, { title: '公告', body: '请按时提交。' });
  assert.equal((await get('/announcements', second)).announcements.length, 1);
  const thread = await post('/posts', first, { title: '范围讨论', body: '如何划分范围？' });
  const threadPath = '/posts/' + thread.id;
  await post(threadPath + '/comments', teacher, { body: '先确认交付物。' });
  assert.equal((await get(threadPath + '/comments', second)).comments[0].role, 'teacher');
  await Promise.all([put(threadPath + '/like', second, { liked: true }), put(threadPath + '/like', second, { liked: true })]);
  assert.equal((await get('/posts', first)).posts[0].likes, 1);
  assert.equal((await get('/posts', first)).posts[0].liked, 0);
  await put(threadPath + '/like', second, { liked: false });
  assert.equal((await get('/posts', second)).posts[0].likes, 0);
  await get('/stats', first, 403);
  const stats = await get('/stats', teacher);
  assert.equal(stats.members, 2);
  assert.equal(stats.posts, 1);
  assert.equal(stats.assignments[0].submitted, 2);
  assert.equal(stats.assignments[0].average, 90);
  assert.equal(stats.exams.find((entry) => entry.id === test.id).average, 1);
});
