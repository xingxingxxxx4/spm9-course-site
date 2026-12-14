import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { migrate } from '../src/db.js';
import { seed } from '../src/init.js';

test('固定试卷的混合评分、重复交卷、统计和错题复习', async (t) => {
  const db = new DatabaseSync(':memory:');
  await seed(db);
  const server = createApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((done) => server.close(done));
    db.close();
  });
  const root = 'http://127.0.0.1:' + server.address().port + '/api';
  async function request(path, code, { user, method = 'GET', body, key } = {}) {
    const response = await fetch(root + path, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...(user && { Cookie: user }), ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(key && { 'Idempotency-Key': key }) },
    });
    assert.equal(response.status, code, method + ' ' + path);
    if (path === '/login' || path === '/register') return response.headers.get('set-cookie').split(';')[0];
    return code === 204 ? null : response.json();
  }
  const teacher = await request('/login', 200, { method: 'POST', body: { username: 'teacher', password: 'CourseTeacher2026!' } });
  const first = await request('/register', 201, { method: 'POST', body: { username: 'first', name: '甲', password: 'Password2026' } });
  const second = await request('/register', 201, { method: 'POST', body: { username: 'second', name: '乙', password: 'Password2026' } });
  const learning = '/courses/1/learning';
  const get = (path, user, code = 200) => request(learning + path, code, { user });
  const post = (path, body, user = teacher, code = 201, key = crypto.randomUUID()) =>
    request(learning + path, code, { user, method: 'POST', body, key });
  const put = (path, body, user = teacher, code = 204) => request(learning + path, code, { user, method: 'PUT', body });
  const objective = await post('/questions', {
    chapter_id: 1, kind: 'single', difficulty: 'easy', prompt: '项目交付物是什么？',
    choices: ['符合验收标准的成果', '工作时间'], answer: [0], explanation: '交付物以可核验的成果为准。',
  });
  const short = await post('/questions', {
    chapter_id: 2, kind: 'short', difficulty: 'medium', prompt: '简述确定范围的步骤。',
    answer: '确定边界、成果及验收标准。', explanation: '明确边界能让团队统一预期。',
  });
  assert.deepEqual((await get('/questions?chapter_id=1', teacher)).questions.map(({ id }) => id), [objective.id]);

  const fields = { title: '阶段测验', question_ids: [objective.id, short.id], allow_retake: true, score_rule: 'highest' };
  const highest = '/exams/' + (await post('/exams', fields)).id;
  const latest = '/exams/' + (await post('/exams', { ...fields, title: '按最新计分', score_rule: 'latest' })).id;
  const onceOnly = '/exams/' + (await post('/exams', { title: '一次性测验', question_ids: [objective.id] })).id;
  await put(highest, { ...fields, title: '编辑后的试卷' });
  const before = await get(highest, first);
  assert.equal(before.exam.title, '编辑后的试卷');
  assert.equal(before.exam.status, 'unsubmitted');
  assert.equal(before.items[1].question.answer, undefined);
  assert.equal(before.items[1].question.explanation, undefined);
  assert.equal((await get('/stats', teacher)).exams.find(({ id }) => highest === '/exams/' + id).average, null);
  await request(learning + highest + '/start', 401, { method: 'POST' });
  await post(highest + '/start', {}, teacher, 403);
  const started = await post(highest + '/start', {}, first, 200);
  assert.equal(started.exam.locked, true);
  assert.equal(started.items[1].question.answer, undefined);
  assert.deepEqual(started.draft, { previous: 0, revision: 0, answers: {} });
  const draft = { previous: 0, revision: 0, answers: { 1: [0], 2: ' 仍在编辑 ' } };
  await put(highest + '/draft', draft, teacher, 403);
  await put(highest + '/draft', draft, second, 409);
  assert.deepEqual(await put(highest + '/draft', draft, first, 200), { revision: 1 });
  assert.deepEqual(await put(highest + '/draft', draft, first, 200), { revision: 1 });
  await put(highest + '/draft', { ...draft, answers: { 1: [1] } }, first, 409);
  assert.deepEqual((await post(highest + '/start', {}, second, 200)).draft.answers, {});
  assert.deepEqual((await post(highest + '/start', {}, first, 200)).draft.answers, draft.answers);
  assert.deepEqual((await get(highest + '/attempts', teacher)).attempts, []);
  await put(highest, fields, teacher, 409);
  await post(highest + '/attempts', { answers: { 2: [0] } }, first, 400);
  await post(highest + '/attempts', { answers: { 1: [0] } }, teacher, 403);

  const submit = (paper, user, answers, code = 201, key) => post(paper + '/attempts', { answers }, user, code, key);
  const grade = (paper, attempt, score, code = 200) => put(
    paper + '/attempts/' + attempt.id + '/grade', { marks: { 2: { score, feedback: '按要点评分。' } } }, teacher, code,
  );
  const resultPath = (paper, attempt) => paper + '/attempts/' + attempt.id;
  const firstKey = crypto.randomUUID();
  const firstAnswer = await submit(highest, first, { 1: [0], 2: '明确范围和验收标准' }, 201, firstKey);
  await put(highest + '/draft', draft, first, 409);
  assert.deepEqual((await post(highest + '/start', {}, first, 200)).draft,
    { previous: firstAnswer.id, revision: 0, answers: {} });
  assert.deepEqual([firstAnswer.objective_score, firstAnswer.status, firstAnswer.score], [1, 'pending', null]);
  assert.deepEqual(await submit(highest, first, {}, 200, firstKey), firstAnswer);
  await put(highest, fields, teacher, 409);
  await get(resultPath(highest, firstAnswer), second, 404);
  await put(resultPath(highest, firstAnswer) + '/grade', { marks: { 2: { score: 1 } } }, first, 403);
  await grade(highest, firstAnswer, 1.1, 400);
  assert.equal((await grade(highest, firstAnswer, 0.85)).score, 1.85);
  assert.equal((await grade(highest, firstAnswer, 0.85)).score, 1.85);
  await grade(highest, firstAnswer, 1, 409);

  assert.equal((await post(highest + '/start', {}, first, 200)).items[1].question.answer, undefined);
  const wrong = await submit(highest, first, { 1: [1], 2: '一份简答' });
  const blank = await submit(highest, first, {});
  assert.deepEqual(blank.answers, [[], '']);
  assert.equal((await get(highest, first)).exam.score, 1.85);
  assert.equal((await get(highest, first)).attempt.id, blank.id);
  const participantTwo = await submit(highest, second, { 1: [0], 2: '目标' });
  assert.deepEqual((await get(highest + '/attempts', first)).attempts.map(({ id }) => id),
    [blank.id, wrong.id, firstAnswer.id]);
  assert.equal((await get(highest + '/attempts', teacher)).attempts[0].name, '乙');
  const history = await get(resultPath(highest, firstAnswer), first);
  assert.deepEqual(history.attempt.answers, [[0], '明确范围和验收标准']);
  assert.equal(history.items[1].question.answer, '确定边界、成果及验收标准。');
  assert.equal(history.attempt.marks[2].score, 0.85);

  const latestFirst = await submit(latest, first, { 1: [0], 2: '步骤' });
  await grade(latest, latestFirst, 1);
  const latestSecond = await submit(latest, first, { 1: [0], 2: '另一次答卷' });
  assert.equal((await get(latest, first)).exam.status, 'pending');
  const statsFor = async (paper) => (await get('/stats', teacher)).exams.find(({ id }) => '/exams/' + id === paper);
  const bestStats = await statsFor(highest);
  assert.deepEqual([bestStats.submitted, bestStats.graded, bestStats.pending, bestStats.attempts, bestStats.average], [2, 1, 1, 4, 1.9]);
  const newestStats = await statsFor(latest);
  assert.deepEqual([newestStats.submitted, newestStats.graded, newestStats.pending, newestStats.attempts, newestStats.average],
    [1, 0, 1, 2, null]);
  await grade(latest, latestSecond, 0.25);
  await grade(highest, participantTwo, 0.4);
  assert.equal((await get(latest, first)).exam.score, 1.25);
  assert.equal((await statsFor(latest)).average, 1.3);
  assert.equal((await statsFor(highest)).average, 1.6);

  const mistakes = (await get('/mistakes?chapter_id=1', first)).mistakes;
  assert.equal(mistakes.length, 1);
  const mistakePath = '/mistakes/' + mistakes[0].id;
  assert.equal(mistakes[0].error_count, 2);
  assert.equal(mistakes[0].question.answer, undefined);
  assert.deepEqual((await get('/mistakes?chapter_id=2', first)).mistakes, []);
  await get(mistakePath, second, 404);
  const mistake = (await get(mistakePath, first)).mistake;
  assert.equal(mistake.last_attempt_id, blank.id);
  assert.equal(mistake.last_exam_title, '编辑后的试卷');
  assert.deepEqual(mistake.last_answer, []);
  assert.deepEqual(mistake.question.answer, [0]);
  const practice = (answer) => post(mistakePath + '/practice', { answer }, first, 200);
  assert.equal((await practice([0])).streak, 1);
  assert.equal((await practice([0])).streak, 2);
  assert.equal((await get(resultPath(highest, firstAnswer), first)).attempt.score, 1.85);
  await submit(onceOnly, first, {});
  await post(onceOnly + '/start', {}, first, 409);
  await submit(onceOnly, first, { 1: [0] }, 409);
  const reset = (await get(mistakePath, first)).mistake;
  assert.deepEqual([reset.streak, reset.error_count], [0, 3]);
  assert.equal((await get(onceOnly + '/attempts', first)).attempts.length, 1);

  await request('/courses/1/chapters/1', 204, { user: teacher, method: 'DELETE' });
  assert.equal((await get('/questions?chapter_id=unassigned', teacher)).questions[0].id, objective.id);
  assert.equal((await get(mistakePath, first)).mistake.chapter_title, '项目管理概述');
});

test('迁移保留旧答卷和练习状态并恢复累计错误次数', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys=ON');
  for (const file of ['001.sql', '002.sql']) {
    db.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'));
  }
  db.exec(`INSERT INTO users VALUES (1,'teaching','教师','hash','teacher'),(2,'studying','学生','hash','student');
    INSERT INTO courses VALUES (1,'课程','概述',1,'hash');
    INSERT INTO questions VALUES (1,1,'single','easy','旧题','["甲","乙"]','[0]','旧解析',NULL);
    INSERT INTO exams VALUES (1,1,'旧卷甲',10,NULL),(2,1,'旧卷乙',20,NULL),(3,1,'旧卷丙',30,NULL);
    INSERT INTO attempts VALUES (1,1,2,11,0,'[[1]]'),(2,2,2,21,0,'[[]]'),(3,3,2,31,1,'[[0]]');`);
  const snapshot = JSON.stringify({ id: 1, kind: 'single', answer: [0], choices: ['甲', '乙'], explanation: '旧解析' });
  const item = db.prepare('INSERT INTO exam_items VALUES (?,1,1,?)');
  for (const exam of [1, 2, 3]) item.run(exam, snapshot);
  db.prepare('INSERT INTO mistakes VALUES (1,1,2,1,?,2,50)').run(snapshot);
  db.exec(`INSERT INTO mistake_practice VALUES (1,'previous','{"correct":true,"streak":2}');`);
  migrate(db);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  const mistake = db.prepare('SELECT streak,error_count,last_answer,last_attempt_id FROM mistakes WHERE id=1').get();
  assert.deepEqual({ ...mistake }, { streak: 2, error_count: 2, last_answer: '[]', last_attempt_id: 2 });
  assert.equal(db.prepare("SELECT result FROM mistake_practice WHERE request_key='previous'").get().result, '{"correct":true,"streak":2}');
  const attempt = db.prepare('SELECT score,objective_score,graded_at FROM attempts WHERE id=3').get();
  assert.deepEqual({ ...attempt }, { score: 1, objective_score: 1, graded_at: 31 });
});

test('迁移执行一部分后失败会回滚数据库版本与已执行变更', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const file of ['001.sql', '002.sql', '003.sql', '004.sql', '005.sql']) {
    db.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'));
  }
  // Let migration 006 succeed and force migration 007 to stop on a schema conflict.
  db.exec('CREATE TABLE exam_drafts (fixture INTEGER)');
  assert.throws(() => migrate(db), /exam_drafts/);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 5);
  assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name='exam_starts'").get(), undefined);
  db.exec('DROP TABLE exam_drafts');
  migrate(db);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 9);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
