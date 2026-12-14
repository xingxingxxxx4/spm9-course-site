import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { seed } from '../src/init.js';
import { runExamClock } from '../src/learning/exam-clock.js';
import { openDatabase } from '../src/db.js';

const learning = '/courses/1/learning';
const account = { username: 'student', name: '昵称', password: 'StudentPassword2026!' };

async function boot(t, production = false, db = new DatabaseSync(':memory:')) {
  const teacher = { username: 'teacher', password: 'TestInstructor2026!', invite: 'TEST-COURSE-2026', production };
  await seed(db, teacher);
  const app = createApp(db, { production });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await new Promise((resolve) => server.close(() => { db.close(); resolve(); }));
  };
  t.after(stop);
  const root = 'http://127.0.0.1:' + server.address().port + '/api';
  async function request(path, status, cookie, method, data) {
    const multipart = data instanceof FormData;
    const response = await fetch(root + path, {
      method: method ?? 'GET',
      headers: { ...(cookie && { Cookie: cookie }), ...(data && !multipart && { 'Content-Type': 'application/json' }) },
      body: data && (multipart ? data : JSON.stringify(data)),
    });
    assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(data?.mode));
    return response;
  }
  const json = async (...args) => (await request(...args)).json();
  const cookie = async (path, status, data) => (await request(path, status, null, 'POST', data))
    .headers.get('set-cookie').split(';')[0];
  const instructor = await cookie('/login', 200, teacher);
  return { db, app, request, json, cookie, instructor, invite: teacher.invite, stop };
}

test('正式考试截止结算采用最近已接受的版本，分值、答卷与公布权限独立', async (t) => {
  const { db, app, request, json, cookie, instructor } = await boot(t);
  const student = await cookie('/register', 201, account);
  const objective = await json(learning + '/questions', 201, instructor, 'POST', {
    kind: 'boolean', difficulty: 'easy', prompt: '正式客观题', answer: [0], explanation: '客观解析',
  });
  const short = await json(learning + '/questions', 201, instructor, 'POST', {
    kind: 'short', difficulty: 'easy', prompt: '正式简答题', answer: '参考解法', explanation: '主观解析',
  });
  const data = {
    title: '正式测试', mode: 'formal', starts_at: Date.now() + 60000, ends_at: Date.now() + 3600000,
    duration_minutes: 10, allow_retake: true, question_ids: [objective.id, short.id],
    question_points: { [objective.id]: 2.75, [short.id]: 3.5 },
  };
  const exam = await json(learning + '/exams', 201, instructor, 'POST', data);
  const path = learning + '/exams/' + exam.id;
  await request(learning + '/exams', 409, instructor, 'POST', { title: '练习', question_ids: [objective.id] });
  assert.equal((await json(path, 200, student)).items.length, 0);
  await request(path + '/start', 409, student, 'POST');
  db.prepare('UPDATE exams SET starts_at=? WHERE id=?').run(Date.now() - 1000, exam.id);
  const start = await json(path + '/start', 200, student, 'POST');
  const resumed = await json(path + '/start', 200, student, 'POST');
  assert.equal(start.deadline, resumed.deadline);
  assert.equal(start.exam.max_score, 6.25);
  assert.equal(start.items[0].question.answer, undefined);
  await json(path + '/draft', 200, student, 'PUT', { previous: 0, revision: 0, answers: { 1: [0], 2: '保留的文本' } });
  await request(path + '/draft', 409, student, 'PUT', { previous: 0, revision: 0, answers: { 1: [1] } });
  await request(path + '/attempts', 409, student, 'POST', { previous: 0, revision: 0, answers: { 1: [1] } });
  db.prepare('UPDATE exam_sessions SET deadline=? WHERE exam_id=?').run(Date.now() - 1, exam.id);
  await Promise.all([
    Promise.resolve().then(() => app.locals.settleExpiredExams()),
    request(path + '/draft', 410, student, 'PUT', { previous: 0, revision: 1, answers: { 1: [1] } }),
  ]);
  const submission = { previous: 0, revision: 1, answers: { 1: [1], 2: '过期答案' } };
  const retries = await Promise.all(Array.from({ length: 3 }, () => json(path + '/attempts', 200, student, 'POST', submission)));
  assert.equal(new Set(retries.map((row) => row.id)).size, 1);
  const attempt = path + '/attempts/' + retries[0].id;
  const privateResult = await json(attempt, 200, student);
  assert.deepEqual(privateResult.attempt.answers, [[0], '保留的文本']);
  assert.equal(privateResult.attempt.status, 'unpublished');
  assert.equal(privateResult.attempt.objective_score, null);
  assert.equal(privateResult.items[1].question.explanation, undefined);
  const original = await json(attempt, 200, instructor);
  assert.equal(original.attempt.objective_score, 2.75);
  assert.equal(original.attempt.status, 'pending');
  await request(attempt + '/grade', 400, instructor, 'PUT', { marks: { 2: { score: 3.51 } } });
  const marked = await json(attempt + '/grade', 200, instructor, 'PUT', { marks: { 2: { score: 3.5 } } });
  assert.equal(marked.score, 6.25);
  await request(path + '/release', 409, instructor, 'PUT', { scores_open: true, answers_open: true });
  db.prepare('UPDATE exams SET ends_at=? WHERE id=?').run(Date.now() - 1, exam.id);
  await request(path + '/release', 204, instructor, 'PUT', { scores_open: true, answers_open: false });
  const published = await json(attempt, 200, student);
  assert.equal(published.attempt.score, 6.25);
  assert.equal(published.items[0].question.answer, undefined);
  await request(path + '/release', 204, instructor, 'PUT', { scores_open: false, answers_open: true });
  const explained = await json(attempt, 200, student);
  assert.equal(explained.attempt.score, null);
  assert.deepEqual(explained.items[0].question.answer, [0]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM attempts').get().n, 1);
});

test('作业草稿、版本保护、退回、公布、成绩导出与真实待办', async (t) => {
  const { request, json, cookie, instructor } = await boot(t);
  const student = await cookie('/register', 201, account);
  await cookie('/register', 201, { ...account, username: 'missing' });
  const deadline = Date.now() + 3600000;
  const { id } = await json(learning + '/assignments', 201, instructor, 'POST', {
    title: '=课程,作业', instructions: '交验收清单', deadline, max_score: 10, state: 'draft', grades_open: false,
  });
  const path = learning + '/assignments/' + id;
  await request(path, 404, student);
  await request(path, 204, instructor, 'PUT', { state: 'published' });
  const announcement = await json(learning + '/announcements', 201, instructor, 'POST', { title: '课堂提醒', body: '准备验收。' });
  let todos = (await json(learning + '/todos', 200, student)).todos;
  assert.ok(todos.some((row) => row.section === 'assignments' && row.id === id && row.label === '作业即将截止'));
  assert.ok(todos.some((row) => row.section === 'announcements' && row.id === announcement.id));
  await request(learning + '/announcements/' + announcement.id + '/read', 204, student, 'PUT');
  await request(path + '/submission', 204, student, 'PUT', { body: '首次提交' });
  const first = (await json(path, 200, instructor)).submissions[0];
  const sub = path + '/submissions/' + first.id;
  await request(path, 409, instructor, 'PUT', { max_score: 20 });
  await request(path, 204, instructor, 'PUT', { deadline: deadline + 1000, supplement: '可加图' });
  await request(sub + '/grade', 204, instructor, 'PUT', { score: 0, feedback: '请补交', submitted_at: first.submitted_at });
  assert.equal((await json(path, 200, student)).submissions[0].score, null);
  await request(sub + '/return', 204, instructor, 'PUT', { submitted_at: first.submitted_at, return_until: deadline });
  await request(path + '/submission', 204, student, 'PUT', { body: '修订提交' });
  await request(sub + '/grade', 409, instructor, 'PUT', { score: 0, feedback: '版本已过期', submitted_at: first.submitted_at });
  const latest = (await json(path, 200, instructor)).submissions[0];
  await request(sub + '/grade', 204, instructor, 'PUT', { score: 0, feedback: '实得零分', submitted_at: latest.submitted_at });
  await request(path, 204, instructor, 'PUT', { grades_open: true });
  assert.equal((await json(path, 200, student)).submissions[0].score, 0);
  todos = (await json(learning + '/todos', 200, student)).todos;
  assert.ok(todos.some((row) => row.section === 'assignments' && row.id === id && row.label === '新成绩及教师反馈'));
  assert.ok(!todos.some((row) => row.section === 'announcements'));
  await request(learning + '/grades/course.csv', 403, student);
  const exportResponse = await request(learning + '/grades/course.csv', 200, instructor);
  const bytes = Buffer.from(await exportResponse.arrayBuffer());
  assert.equal(bytes.subarray(0, 3).toString('hex'), 'efbbbf');
  const csv = bytes.toString('utf8');
  assert.match(csv, /"'=课程,作业"/);
  assert.match(csv, /"10","0","已提交","已批改"/);
  assert.match(csv, /"10","","未提交",""/);
});

test('生产名单核验、课程内学号唯一、停用与一次性密码重置', async (t) => {
  const { request, json, cookie, instructor, invite, db } = await boot(t, true);
  assert.equal(db.prepare('SELECT count(*) AS n FROM chapters').get().n, 0);
  const identity = { student_no: 'SPM01', real_name: '学生姓名', class_name: '九班' };
  await request(learning + '/members/roster', 201, instructor, 'POST', { students: [identity] });
  await request('/register', 403, null, 'POST', { ...account, ...identity, real_name: '错误姓名', invite });
  const student = await cookie('/register', 201, { ...account, ...identity, invite });
  assert.deepEqual((await json('/courses', 200, student)).courses, []);
  await request('/register', 409, null, 'POST', { ...account, ...identity, username: 'same_number', invite });
  const { members } = await json(learning + '/members', 200, instructor);
  const path = learning + '/members/' + members[0].user_id;
  await request(path, 204, instructor, 'PUT', { ...identity, active: true });
  assert.equal((await json('/courses', 200, student)).courses.length, 1);
  await request(path + '/reset-password', 403, student, 'POST');
  const reset = await json(path + '/reset-password', 200, instructor, 'POST');
  await request('/courses', 401, student);
  await request('/login', 401, null, 'POST', account);
  const credentials = { username: account.username, password: reset.temporary_password };
  const temporary = await cookie('/login', 200, credentials);
  await request('/login', 401, null, 'POST', credentials);
  await request('/courses', 403, temporary);
  await request('/profile/password', 204, temporary, 'PUT', {
    currentPassword: reset.temporary_password, newPassword: 'MyNewPassword2026!',
  });
  assert.equal((await json('/courses', 200, temporary)).courses.length, 1);
  await request(path, 204, instructor, 'PUT', { ...identity, active: false });
  await request(learning + '/todos', 403, temporary);
  assert.equal(db.prepare('SELECT count(*) AS n FROM memberships').get().n, 1);
});

test('重启服务时主动处理落盘的到期答卷，错题在解析开放前保密', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'course-restart-'));
  const database = join(dir, 'restart.sqlite');
  const { db, request, json, cookie, instructor, stop } = await boot(t, false, openDatabase(database));
  let second;
  let reopened;
  t.after(async () => {
    await stop();
    if (second) await new Promise((resolve) => second.close(resolve));
    reopened?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const student = await cookie('/register', 201, account);
  const question = await json(learning + '/questions', 201, instructor, 'POST', {
    kind: 'boolean', difficulty: 'easy', prompt: '重启后正式结算', answer: [0], explanation: '待开放的解析',
  });
  const { id } = await json(learning + '/exams', 201, instructor, 'POST', {
    title: '重启验证', mode: 'formal', ends_at: Date.now() + 3600000, question_ids: [question.id],
  });
  const path = learning + '/exams/' + id;
  await request(path + '/start', 200, student, 'POST');
  await request(path + '/draft', 200, student, 'PUT', { previous: 0, revision: 0, answers: { 1: [1] } });
  db.prepare('UPDATE exam_sessions SET deadline=? WHERE exam_id=?').run(Date.now() - 1, id);
  assert.equal(db.prepare('SELECT count(*) AS n FROM attempts').get().n, 0);
  await stop();

  reopened = openDatabase(database);
  const app = createApp(reopened);
  second = app.listen(0, '127.0.0.1');
  await once(second, 'listening');
  runExamClock(second, app.locals.settleExpiredExams);
  const root = 'http://127.0.0.1:' + second.address().port + '/api';
  const attempt = reopened.prepare('SELECT score,automatic FROM attempts WHERE exam_id=?').get(id);
  assert.equal(attempt.score, 0);
  assert.equal(attempt.automatic, 1);
  const mistake = reopened.prepare('SELECT id FROM mistakes WHERE question_id=?').get(question.id);
  const entry = root + learning + '/mistakes/' + mistake.id;
  const headers = { Cookie: student };
  assert.equal((await fetch(entry, { headers })).status, 404);
  assert.equal((await fetch(entry + '/practice', { headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() }, method: 'POST' })).status, 404);
  reopened.prepare('UPDATE exams SET ends_at=? WHERE id=?').run(Date.now() - 1, id);
  const release = await fetch(root + path + '/release', {
    headers: { Cookie: instructor, 'Content-Type': 'application/json' }, method: 'PUT',
    body: JSON.stringify({ answers_open: true, scores_open: false }),
  });
  assert.equal(release.status, 204);
  const opened = await fetch(entry, { headers });
  assert.equal(opened.status, 200);
  assert.equal((await opened.json()).mistake.question.explanation, '待开放的解析');
});

test('课程权限矩阵区分本人、同课学生、外课账号、非本课教师和停用成员', async (t) => {
  const { db, request, json, cookie, instructor } = await boot(t);
  const owner = await cookie('/register', 201, account);
  const peer = await cookie('/register', 201, { ...account, username: 'peer' });
  const stranger = await cookie('/register', 201, { ...account, username: 'stranger' });
  const outsiderTeacher = db.prepare("INSERT INTO users(username,name,password_hash,role) SELECT 'other_teacher','其他教师',password_hash,role FROM users WHERE username='teacher' RETURNING id").get();
  const outsider = await cookie('/login', 200, { username: 'other_teacher', password: 'TestInstructor2026!' });
  db.prepare("INSERT INTO courses(title,description,teacher_id,invite_hash) VALUES ('其他课','隔离课程',?,'test-other-invite')")
    .run(outsiderTeacher.id);
  const studentId = db.prepare('SELECT id FROM users WHERE username=?').get(account.username).id;
  db.prepare("DELETE FROM memberships WHERE user_id=(SELECT id FROM users WHERE username='stranger')").run();
  const { id } = await json(learning + '/assignments', 201, instructor, 'POST', {
    title: '鉴权作业', instructions: '只用合成附件', deadline: Date.now() + 60000, max_score: 10,
  });
  const assignment = learning + '/assignments/' + id;
  const sample = new FormData();
  sample.set('attachment', new Blob(['隔离附件测试'], { type: 'text/plain' }), '附件.txt');
  await request(assignment + '/submission', 204, owner, 'PUT', sample);
  const item = (await json(assignment, 200, owner)).submissions[0];
  const file = assignment + '/submissions/' + item.id + '/attachment';
  assert.equal(await (await request(file, 200, owner)).text(), '隔离附件测试');
  assert.equal(await (await request(file, 200, instructor)).text(), '隔离附件测试');
  for (const [session, expected] of [[null, 401], [peer, 404], [stranger, 403], [outsider, 403]]) {
    await request(file, expected, session);
  }
  await request(learning + '/grades/course.csv', 403, outsider);
  await request(learning + '/grades/course.csv', 403, peer);
  await request(learning + '/members/' + studentId + '/reset-password', 403, outsider, 'POST');
  db.prepare('INSERT INTO memberships(course_id,user_id) VALUES (2,?)').run(studentId);
  await request(learning + '/members/' + studentId + '/reset-password', 409, instructor, 'POST');
  db.prepare('UPDATE memberships SET active=0 WHERE course_id=1 AND user_id=?').run(studentId);
  await request(file, 403, owner);
  await request(assignment + '/submission', 403, owner, 'PUT', { body: '停用后提交' });
});

test('同一账号受限时，同一来源的其他学生仍可登录', async (t) => {
  const { request, cookie } = await boot(t);
  await cookie('/register', 201, account);
  for (let index = 0; index < 10; index++) {
    await request('/login', 401, null, 'POST', { ...account, password: 'WrongPassword2026' });
  }
  const limited = await request('/login', 429, null, 'POST', account);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  await cookie('/login', 200, { username: 'teacher', password: 'TestInstructor2026!' });
});

test('在线备份和校验恢复保留账号、进度、课件、附件、头像、答卷和成绩', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'course-restore-'));
  const source = join(dir, 'original.sqlite');
  const backup = join(dir, 'backup.sqlite');
  const restored = join(dir, 'isolated', 'restored.sqlite');
  const { db, request, json, cookie, instructor, stop } = await boot(t, false, openDatabase(source));
  let reopened;
  let server;
  t.after(async () => {
    await stop();
    if (server) await new Promise((resolve) => server.close(resolve));
    reopened?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const student = await cookie('/register', 201, account);
  const course = await json('/courses/1', 200, student);
  const chapter = course.chapters.find((row) => row.materials.length);
  const material = '/courses/1/chapters/' + chapter.id + '/materials/' + chapter.materials[0].id;
  const originalMaterial = Buffer.from(await (await request(material, 200, student)).arrayBuffer());
  await request('/courses/1/chapters/' + chapter.id + '/completion', 204, student, 'PUT');
  const avatar = new FormData();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH1sAAAAASUVORK5CYII=', 'base64');
  avatar.set('file', new Blob([png], { type: 'image/png' }), 'synthetic.png');
  await request('/profile/avatar', 200, student, 'PUT', avatar);
  const { id } = await json(learning + '/assignments', 201, instructor, 'POST', {
    title: '恢复作业', instructions: '提交附件', deadline: Date.now() + 60000, max_score: 10,
  });
  const assignment = learning + '/assignments/' + id;
  const attachment = new FormData();
  attachment.set('attachment', new Blob(['恢复副本的附件'], { type: 'text/plain' }), 'sample.txt');
  await request(assignment + '/submission', 204, student, 'PUT', attachment);
  const submission = (await json(assignment, 200, instructor)).submissions[0];
  await request(assignment + '/submissions/' + submission.id + '/grade', 204, instructor, 'PUT',
    { submitted_at: submission.submitted_at, score: 9, feedback: '恢复批改记录' });
  const { id: question } = await json(learning + '/questions', 201, instructor, 'POST', {
    kind: 'boolean', difficulty: 'easy', prompt: '恢复考试', answer: [0], explanation: '示例解析',
  });
  const { id: exam } = await json(learning + '/exams', 201, instructor, 'POST', { title: '恢复测验', question_ids: [question] });
  const examPath = learning + '/exams/' + exam;
  await request(examPath + '/start', 200, student, 'POST');
  const { id: attempt } = await json(examPath + '/attempts', 201, student, 'POST', { previous: 0, revision: 0, answers: { 1: [0] } });
  assert.equal(db.prepare('SELECT score FROM attempts WHERE id=?').get(attempt).score, 1);

  function command(script, args) {
    return spawnSync(process.execPath, [fileURLToPath(new URL('../src/' + script + '.js', import.meta.url)), ...args], {
      env: { ...process.env, COURSE_DB: source }, encoding: 'utf8', timeout: 15000,
    });
  }
  const created = command('backup', [backup]);
  assert.equal(created.status, 0, created.stderr);
  const recovered = command('restore', [backup, restored]);
  assert.equal(recovered.status, 0, recovered.stderr);
  assert.notEqual(command('restore', [backup, restored]).status, 0, '恢复不得覆盖已有文件');
  const manifest = JSON.parse(readFileSync(backup + '.manifest.json', 'utf8'));
  writeFileSync(backup + '.manifest.json', JSON.stringify({ ...manifest, sha256: '0'.repeat(64) }));
  assert.notEqual(command('restore', [backup, join(dir, 'bad.sqlite')]).status, 0);

  reopened = openDatabase(restored);
  server = createApp(reopened).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/api';
  const signIn = await fetch(base + '/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(account),
  });
  assert.equal(signIn.status, 200);
  const headers = { Cookie: signIn.headers.get('set-cookie').split(';')[0] };
  const read = async (path) => {
    const response = await fetch(base + path, { headers });
    assert.equal(response.status, 200, path);
    return response;
  };
  const progress = (await (await read('/courses/1')).json()).progress;
  assert.equal(progress.completed, 1);
  assert.deepEqual(Buffer.from(await (await read(material)).arrayBuffer()), originalMaterial);
  assert.deepEqual(Buffer.from(await (await read('/profile/avatar')).arrayBuffer()), png);
  const details = await (await read(assignment)).json();
  assert.equal(details.submissions[0].score, 9);
  assert.equal(details.submissions[0].feedback, '恢复批改记录');
  assert.equal(await (await read(assignment + '/submissions/' + submission.id + '/attachment')).text(), '恢复副本的附件');
  const result = await (await read(examPath + '/attempts/' + attempt)).json();
  assert.equal(result.attempt.score, 1);
  assert.deepEqual(result.attempt.answers, [[0]]);
});
