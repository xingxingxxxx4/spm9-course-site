import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import CFB from 'cfb';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';
import { seed } from '../src/init.js';
import { FILE_LIMIT } from '../src/materials.js';

const sample = readFileSync(new URL('../fixtures/项目过程管理-示例讲义.pdf', import.meta.url));
const avatar = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9YQAAAAASUVORK5CYII=', 'base64');
const course = '/courses/1';

async function start(db, options) {
  const server = createApp(db, options).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const call = async (path, status, { method = 'GET', cookie, body, headers = {} } = {}) => {
    const json = body && !(body instanceof FormData);
    const response = await fetch(origin + '/api' + path, { method,
      headers: { ...(json && { 'Content-Type': 'application/json' }), ...(cookie && { Cookie: cookie }), ...headers },
      body: json ? JSON.stringify(body) : body,
    });
    assert.equal(response.status, status, method + ' ' + path);
    return response;
  };
  return { server, call };
}
const cookieOf = (response) => response.headers.get('set-cookie').split(';')[0];
const upload = (bytes, name) => {
  const form = new FormData();
  form.append('file', new Blob([bytes]), name);
  return form;
};

test('课程权限、上传、幂等、私人进度与备份恢复', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'course-api-'));
  const path = join(dir, 'course.sqlite');
  const db = openDatabase(path);
  await seed(db);
  assert.equal(await seed(db), false);
  const { server, call } = await start(db);
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(dir, { recursive: true });
  });

  await call('/health', 200);
  const login = { username: 'teacher', password: '12345678' };
  await call('/login', 401, { method: 'POST', body: { ...login, password: 'invalid-password' } });
  await call('/login', 403, { method: 'POST', body: login, headers: { Origin: 'https://another.example' } });
  const teacher = cookieOf(await call('/login', 200, { method: 'POST', body: login }));
  const people = [];
  for (const username of ['student_one', 'student_two']) {
    const account = { username, password: 'TestPassword2026!', name: username, role: 'teacher' };
    const response = await call('/register', 201, { method: 'POST', body: account });
    assert.equal((await response.json()).user.role, 'student');
    people.push({ account, cookie: cookieOf(response) });
  }
  const [one, two] = people;
  const chapters = course + '/chapters';
  const initialFile = chapters + '/1/materials/1';
  await call(initialFile, 401);
  await call('/profile', 401);
  await call(initialFile, 200, one);
  await call(initialFile + '?preview=1', 200, one);
  assert.equal((await (await call('/courses', 200, one)).json()).courses[0].id, 1);
  assert.equal(db.prepare('SELECT count(*) count FROM memberships').get().count, 2);

  const otherTeacher = db.prepare(`INSERT INTO users(username,name,password_hash,role)
    SELECT 'teacher_other','其他课程教师',password_hash,'teacher' FROM users WHERE username='teacher'`)
    .run().lastInsertRowid;
  db.prepare("INSERT INTO courses(id,title,description,teacher_id,invite_hash) VALUES (2,'独立课程','课程归属检查',?,'independent-course')").run(otherTeacher);
  await call('/courses/2', 403, one);
  await call('/courses/2', 403, { cookie: teacher });
  const other = cookieOf(await call('/login', 200, { method: 'POST', body: { ...login, username: 'teacher_other' } }));
  await call(course, 403, { cookie: other });
  await call(chapters, 403, { cookie: other, method: 'POST', body: {} });

  const profileData = { ...one, method: 'PATCH', body: { name: '更新学生', role: 'teacher', id: 1 } };
  const profile = (await (await call('/profile', 200, profileData)).json()).user;
  assert.equal(profile.name, '更新学生');
  assert.equal(profile.role, 'student');
  assert.equal((await (await call('/profile?userId=' + profile.id, 200, two)).json()).user.name, two.account.name);
  await call('/profile/avatar', 415, { ...one, method: 'PUT', body: upload('plain text', 'fake.png') });
  await call('/profile/avatar', 413, { ...one, method: 'PUT', body: upload(Buffer.alloc(2097153), 'big.png') });
  await call('/profile/avatar', 200, { ...one, method: 'PUT', body: upload(avatar, 'avatar.png') });
  const currentAvatar = await call('/profile/avatar', 200, one);
  assert.equal(currentAvatar.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await currentAvatar.arrayBuffer()), avatar);
  await call('/profile/avatar?userId=' + profile.id, 404, two);
  const oldSession = cookieOf(await call('/login', 200, { method: 'POST', body: two.account }));
  const changePassword = { ...two, method: 'PUT', body: { currentPassword: 'WrongPassword!', newPassword: 'UpdatedPassword2026!' } };
  await call('/profile/password', 400, changePassword);
  changePassword.body.currentPassword = two.account.password;
  await call('/profile/password', 204, changePassword);
  await call('/profile', 401, { cookie: oldSession });
  await call('/login', 401, { method: 'POST', body: two.account });
  await call('/login', 200, { method: 'POST', body: { ...two.account, password: changePassword.body.newPassword } });
  await call('/profile', 200, two);

  const joinCourse = (person, invite, status = 200) => call('/courses/join', status, {
    ...person, method: 'POST', body: { invite },
  });
  await joinCourse(one, 'WRONG-INVITE', 400);
  await joinCourse(one, 'PROCESS-2026');
  await joinCourse(one, 'PROCESS-2026');
  await joinCourse(two, 'PROCESS-2026');
  assert.equal(db.prepare('SELECT count(*) count FROM memberships').get().count, 2);
  const chapterBody = { title: '验收演练', description: '最小发布流程', content: '用阶段交付物核对验收标准。', position: 4 };
  await call(chapters, 403, { ...one, method: 'POST', body: chapterBody });
  await call(chapters + '/1', 403, { ...one, method: 'PUT', body: chapterBody });
  await call(chapters + '/1', 403, { ...one, method: 'DELETE' });
  await call(chapters + '/1/materials', 403, { ...one, method: 'POST', body: upload(sample, 'sample.pdf') });
  await call(initialFile, 403, { ...one, method: 'DELETE' });

  const create = { cookie: teacher, method: 'POST', body: chapterBody, headers: { 'Idempotency-Key': crypto.randomUUID() } };
  const created = await Promise.all([1, 2].map(async () => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api' + chapters, {
      method: create.method, headers: { Cookie: teacher, 'Content-Type': 'application/json', ...create.headers },
      body: JSON.stringify(chapterBody),
    });
    return { status: response.status, ...(await response.json()) };
  }));
  assert.deepEqual(created.map((result) => result.status).sort(), [200, 201]);
  assert.equal(created[0].id, created[1].id);
  const { id } = created[0];
  await call(chapters + '/' + id, 204, { cookie: teacher, method: 'PUT', body: { ...chapterBody, title: '验收演练更新' } });
  const materials = chapters + '/' + id + '/materials';
  await call(materials, 413, { cookie: teacher, method: 'POST', body: upload(Buffer.alloc(FILE_LIMIT + 1), 'big.pdf') });
  await call(materials, 415, { cookie: teacher, method: 'POST', body: upload('plain text', 'fake.pdf') });
  const headers = { 'Idempotency-Key': crypto.randomUUID() };
  const storedFile = async (status) => (await call(materials, status, {
    cookie: teacher, method: 'POST', headers, body: upload(sample, '发布讲义.pdf'),
  })).json();
  const material = await storedFile(201);
  assert.deepEqual(await storedFile(200), material);
  const url = materials + '/' + material.id;
  await call(chapters + '/1/materials/' + material.id, 404, one);
  const preview = await call(url + '?preview=1', 200, one);
  assert.equal(preview.headers.get('content-type'), 'application/pdf');
  assert.deepEqual(Buffer.from(await preview.arrayBuffer()), sample);
  const download = await call(url, 200, one);
  assert.match(download.headers.get('content-disposition'), /^attachment/);

  for (const [extension, entry] of Object.entries({
    ppt: 'PowerPoint Document', doc: 'WordDocument',
    pptx: 'ppt/presentation.xml', docx: 'word/document.xml',
  })) {
    const fixture = CFB.utils.cfb_new();
    const modern = extension.endsWith('x');
    const entries = modern ? [entry, '[Content_Types].xml', '_rels/.rels'] : [entry];
    for (const name of entries) CFB.utils.cfb_add(fixture, name, Buffer.from('<test/>'));
    const bytes = CFB.write(fixture, { type: 'buffer', fileType: modern ? 'zip' : 'cfb' });
    const response = await call(materials, 201, { cookie: teacher, method: 'POST', body: upload(bytes, 'example.' + extension) });
    const office = materials + '/' + (await response.json()).id;
    const attachment = await call(office, 200, one);
    assert.deepEqual(Buffer.from(await attachment.arrayBuffer()), Buffer.from(bytes));
    await call(office + '?preview=1', 415, one);
  }

  const completion = chapters + '/' + id + '/completion';
  const otherId = (await (await call('/session', 200, two)).json()).user.id;
  await Promise.all([1, 2].map(() => call(completion, 204, { ...one, method: 'PUT', body: { userId: otherId } })));
  await call(completion, 403, { cookie: teacher, method: 'PUT' });
  const mine = (person) => call(course + '?userId=' + otherId, 200, person).then((response) => response.json());
  assert.deepEqual((await mine(one)).progress, { completed: 1, total: 4 });
  assert.deepEqual((await mine(two)).progress, { completed: 0, total: 4 });
  assert.equal((await mine(one)).chapters.find((chapter) => chapter.id === id).content, chapterBody.content);
  await call('/logout', 204, { ...one, method: 'POST' });
  await call(course, 401, one);
  one.cookie = cookieOf(await call('/login', 200, { method: 'POST', body: one.account }));
  assert.deepEqual((await mine(one)).progress, { completed: 1, total: 4 });

  const restorePath = join(dir, 'restored.sqlite');
  await backup(db, restorePath);
  const restored = new DatabaseSync(restorePath);
  assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  const recovery = await start(restored);
  try {
    const recovered = cookieOf(await recovery.call('/login', 200, { method: 'POST', body: one.account }));
    const progress = (await (await recovery.call(course, 200, { cookie: recovered })).json()).progress;
    assert.deepEqual(progress, { completed: 1, total: 4 });
    const file = await recovery.call(url, 200, { cookie: recovered });
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), sample);
  } finally {
    await new Promise((resolve) => recovery.server.close(resolve));
    restored.close();
  }

  await call(url, 204, { cookie: teacher, method: 'DELETE' });
  await call(url, 404, one);
  for (const chapter of (await mine(one)).chapters) {
    await call(chapters + '/' + chapter.id, 204, { cookie: teacher, method: 'DELETE' });
  }
  assert.deepEqual((await mine(one)).progress, { completed: 0, total: 0 });
});

test('正式环境签发站点限定的 HTTPS 会话 Cookie', async () => {
  const db = new DatabaseSync(':memory:');
  await seed(db);
  const origin = 'https://course.example.edu';
  const { server, call } = await start(db, { production: true, origins: [origin] });
  try {
    const response = await call('/login', 200, { method: 'POST',
      headers: { Origin: origin, 'X-Forwarded-Proto': 'https' },
      body: { username: 'teacher', password: '12345678' },
    });
    const cookie = response.headers.get('set-cookie');
    assert.match(cookie, /^__Host-course_session=[a-f0-9]{64};/);
    for (const flag of ['Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax']) assert.ok(cookie.includes(flag));
    assert.doesNotMatch(cookie, /Domain=/i);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});
