import assert from 'node:assert/strict';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { seed } from '../src/init.js';

test('作业附件、批改统计和课程互动权限', async (t) => {
  const db = new DatabaseSync(':memory:');
  await seed(db, { username: 'teacher', password: 'CourseTeacher2026!', invite: 'PROCESS-2026' });
  const server = createApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const root = 'http://127.0.0.1:' + server.address().port + '/api';
  async function hit(path, { method = 'GET', cookie, body, status = 200, raw = false } = {}) {
    const json = body !== undefined && !(body instanceof FormData);
    const response = await fetch(root + path, {
      method, body: json ? JSON.stringify(body) : body,
      headers: { ...(cookie && { Cookie: cookie }), ...(json && { 'Content-Type': 'application/json' }) },
    });
    assert.equal(response.status, status, method + ' ' + path);
    return raw ? response : status === 204 ? undefined : response.json();
  }
  const login = async (username, name) => {
    const response = await hit(name ? '/register' : '/login', {
      method: 'POST', status: name ? 201 : 200, raw: true,
      body: { username, name, password: 'CourseTeacher2026!' },
    });
    return response.headers.get('set-cookie').split(';')[0];
  };
  const teacher = await login('teacher');
  const first = await login('student_one', '学生甲');
  const second = await login('student_two', '学生乙');
  const learning = (path, cookie, options) => hit('/courses/1/learning' + path, { cookie, ...options });
  const post = (path, cookie, body, status = 201) => learning(path, cookie, { method: 'POST', body, status });
  const put = (path, cookie, body, status = 204) => learning(path, cookie, { method: 'PUT', body, status });
  const remove = (path, cookie, status = 204) => learning(path, cookie, { method: 'DELETE', status });
  const file = (filename, bytes) => {
    const data = new FormData();
    data.append('attachment', new Blob([bytes]), filename);
    return data;
  };

  const assignment = await post('/assignments', teacher, {
    title: '验收计划', instructions: '请提交验收条件。', deadline: Date.now() + 60_000, max_score: 100,
  });
  const path = '/assignments/' + assignment.id;
  const sample = Buffer.from('交付物、完成标准和责任人。', 'utf8');
  await put(path + '/submission', first, file('作业.txt', Uint8Array.of(0xff, 0x00, 0xe6)), 415);
  await put(path + '/submission', first, file('作业.pptx', sample), 415);
  await put(path + '/submission', first, file('作业.txt', Buffer.alloc(10 * 1024 * 1024 + 2, 'a')), 413);
  await put(path + '/submission', first, file('作业.txt', sample));
  const current = await learning(path, teacher);
  assert.ok(Number.isSafeInteger(current.server_now) && current.server_now < current.assignment.deadline);
  assert.ok(Number.isSafeInteger((await learning('/assignments', first)).server_now));
  assert.deepEqual([current.stats.submitted, current.stats.missing, current.stats.graded], [1, 1, 0]);
  assert.deepEqual((await learning(path, second)).submissions, []);
  assert.equal((await learning(path, first)).stats, undefined);
  const submitted = path + '/submissions/' + current.submissions[0].id;
  const download = await learning(submitted + '/attachment', first, { raw: true });
  assert.match(download.headers.get('content-type'), /^text\/plain\b/);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), sample);
  const oldVersion = current.submissions[0].submitted_at;
  await put(path + '/submission', first, { body: '补充验收方案。' });
  const revised = (await learning(path, teacher)).submissions[0];
  assert.ok(revised.submitted_at > oldVersion);
  await put(submitted + '/grade', teacher, { score: 0, feedback: '补充验收标准。', submitted_at: oldVersion }, 409);
  assert.equal((await learning(path, first)).submissions[0].score, null);
  await put(submitted + '/grade', teacher, { score: 0, feedback: '补充验收标准。', submitted_at: revised.submitted_at });
  const [graded] = (await learning('/stats', teacher)).assignments;
  assert.deepEqual([graded.submitted, graded.missing, graded.graded, graded.average], [1, 1, 1, 0]);

  const announcement = await post('/announcements', teacher, { title: '通知', body: '将举行项目验收。' });
  const announcementPath = '/announcements/' + announcement.id;
  await put(announcementPath, first, { title: '错误修改', body: '错误' }, 403);
  await put(announcementPath, teacher, { title: '验收通知', body: '请准备演示。' });
  assert.equal((await learning('/announcements', second)).announcements[0].title, '验收通知');
  await remove(announcementPath, second, 403);
  await remove(announcementPath, teacher);
  assert.deepEqual((await learning('/announcements', second)).announcements, []);

  const thread = await post('/posts', first, { title: '验收讨论', body: '谁负责验收？' });
  const otherThread = await post('/posts', second, { title: '进度讨论', body: '有哪些里程碑？' });
  const threadPath = '/posts/' + thread.id;
  const [mine, theirs] = (await learning('/posts', first)).posts.toSorted((a, b) => a.id - b.id);
  assert.deepEqual([mine.can_manage, theirs.can_manage], [1, 0]);
  const commentPath = threadPath + '/comments';
  const comment = await post(commentPath, first, { body: '导师确认。' });
  await post('/posts/' + otherThread.id + '/comments', second, { body: '错误回复', parent_id: comment.id }, 404);
  const reply = await post(commentPath, second, { body: '需要准备演示。', parent_id: comment.id });
  const nested = await post(commentPath, teacher, { body: '补充验收记录。', parent_id: reply.id });
  assert.deepEqual((await learning(commentPath, second)).comments.map(({ id, parent_id, reply_to, can_manage }) =>
    [id, parent_id, reply_to, can_manage]), [[nested.id, reply.id, '学生乙', 0], [reply.id, comment.id, '学生甲', 1], [comment.id, null, null, 0]]);
  await remove(commentPath + '/' + comment.id, second, 403);
  await remove(commentPath + '/' + comment.id, first);
  const remaining = await learning(commentPath, second);
  assert.equal(remaining.total, 2);
  assert.equal(remaining.comments.find((entry) => entry.id === reply.id).parent_id, null);
  await remove(commentPath + '/' + reply.id, teacher);
  assert.equal((await learning(commentPath, second)).comments[0].parent_id, null);
  await remove(threadPath, second, 403);
  await remove(threadPath, teacher);
  await learning(commentPath, first, { status: 404 });
  await remove('/posts/' + otherThread.id, second);
  assert.deepEqual((await learning('/posts', first)).posts, []);
});
