import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { cpus, platform, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { createApp } from '../src/app.js';
import { openDatabase, transaction } from '../src/db.js';
import { seed } from '../src/init.js';
import { runExamClock } from '../src/learning/exam-clock.js';
import { hashPassword } from '../src/security.js';

const sizes = process.argv.slice(2).map(Number);
const rounds = Number(process.env.COURSE_LOAD_ROUNDS ?? 4);
const gap = Number(process.env.COURSE_LOAD_INTERVAL_MS ?? 2300);
assert.ok(sizes.every((size) => Number.isInteger(size) && size >= 2 && size <= 100));
assert.ok(Number.isInteger(rounds) && rounds >= 3 && Number.isInteger(gap) && gap >= 0);
const password = 'Synthetic-Classroom-2026!';
const studentHash = await hashPassword(password);
const hash = (value) => createHash('sha256').update(value).digest('hex');
const learning = '/courses/1/learning';
const attachment = Buffer.alloc(5 * 1024 * 1024, 'A');
const attachmentHash = hash(attachment);
const boundary = 'course-load-' + randomUUID();
const upload = Buffer.concat([
  Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="attachment"; filename="test.txt"\r\nContent-Type: text/plain\r\n\r\n'),
  attachment,
  Buffer.from('\r\n--' + boundary + '--\r\n'),
]);

function percentile(times, quantile) {
  return Math.round([...times].sort((a, b) => a - b)[Math.ceil(times.length * quantile) - 1] ?? 0);
}

async function exercise(size) {
  const dir = mkdtempSync(join(tmpdir(), 'course-load-'));
  const path = join(dir, 'classroom.sqlite');
  const db = openDatabase(path);
  let server;
  let sampler;
  try {
    await seed(db, { password });
    const users = transaction(db, () => Array.from({ length: size }, (_, index) => {
      const username = 'classroom_' + index;
      const { id } = db.prepare("INSERT INTO users(username,name,password_hash,role) VALUES (?,?,?,'student') RETURNING id")
        .get(username, username, studentHash);
      db.prepare('INSERT INTO memberships(course_id,user_id) VALUES (1,?)').run(id);
      return { id, username, index, history: 0 };
    }));
    const groups = new Map();
    const failures = [];
    let expectedRejects = 0;
    const cpuStart = process.cpuUsage();
    const rssStart = process.memoryUsage().rss;
    let rssPeak = rssStart;
    let walPeak = 0;
    let dbPeak = 0;
    const started = performance.now();
    const app = createApp(db);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    runExamClock(server, app.locals.settleExpiredExams);
    const base = 'http://127.0.0.1:' + server.address().port + '/api';
    sampler = setInterval(() => {
      rssPeak = Math.max(rssPeak, process.memoryUsage().rss);
      walPeak = Math.max(walPeak, statSync(path + '-wal', { throwIfNoEntry: false })?.size ?? 0);
      dbPeak = Math.max(dbPeak, statSync(path, { throwIfNoEntry: false })?.size ?? 0);
    }, 100);

    async function request(group, route, { cookie, method, data, status = 200, expected = false, headers = {} } = {}) {
      const before = performance.now();
      let response;
      try {
        const binary = Buffer.isBuffer(data);
        response = await fetch(base + route, {
          method, signal: AbortSignal.timeout(30000),
          headers: {
            ...(cookie && { Cookie: cookie }),
            ...(data && !binary && { 'Content-Type': 'application/json' }),
            ...headers,
          },
          body: data && (binary ? data : JSON.stringify(data)),
        });
        const bytes = Buffer.from(await response.arrayBuffer());
        if ([status].flat().includes(response.status)) {
          if (expected) expectedRejects++;
          return { bytes, response, json: () => JSON.parse(bytes.toString()) };
        }
        failures.push({ group, status: response.status });
      } catch (error) {
        failures.push({ group, error: error.cause?.code ?? error.name });
      } finally {
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group).push(performance.now() - before);
      }
      throw new Error('请求组 ' + group + ' 出现非预期响应 ' + (response?.status ?? '网络异常'));
    }
    const get = (group, route, cookie) => request(group, learning + route, { cookie });
    const change = (group, route, cookie, method, data, status = 200) =>
      request(group, learning + route, { cookie, method, data, status });
    const login = async (username) => (await request('login', '/login', {
      method: 'POST', data: { username, password },
    })).response.headers.get('set-cookie').split(';')[0];
    const teacher = await login('teacher');
    const deadline = Date.now() + 300000;
    const quiz = (await change('teacher', '/questions', teacher, 'POST', {
      kind: 'boolean', difficulty: 'easy', prompt: '合成选择题', answer: [0], explanation: '合成解析',
    }, 201)).json();
    const essay = (await change('teacher', '/questions', teacher, 'POST', {
      kind: 'short', difficulty: 'easy', prompt: '合成简答题', answer: '合成答案', explanation: '合成解析',
    }, 201)).json();
    const exam = (await change('teacher', '/exams', teacher, 'POST', {
      title: '压测正式考试', mode: 'formal', ends_at: deadline, duration_minutes: 4,
      question_ids: [quiz.id, essay.id], question_points: { [quiz.id]: 2.5, [essay.id]: 3 },
    }, 201)).json();
    const assignment = (await change('teacher', '/assignments', teacher, 'POST', {
      title: '压测作业', instructions: '上传合成附件', deadline, max_score: 100, grades_open: false,
    }, 201)).json();
    const examPath = '/exams/' + exam.id;
    const assignmentPath = '/assignments/' + assignment.id;
    const settled = await Promise.allSettled(users.map(async (user) => {
      user.cookie = await login(user.username);
      const course = (await request('read', '/courses/1', { cookie: user.cookie })).json();
      const chapter = course.chapters.find((entry) => entry.materials.length);
      await Promise.all([
        get('read', '/todos', user.cookie),
        request('download', '/courses/1/chapters/' + chapter.id + '/materials/' + chapter.materials[0].id,
          { cookie: user.cookie }),
      ]);
      const state = (await change('start', examPath + '/start', user.cookie, 'POST')).json();
      assert.equal(state.items[0].question.answer, undefined);
      user.history = state.draft.previous;
      user.revision = state.draft.revision;
    }));
    if (settled.some((result) => result.status === 'rejected')) {
      throw new AggregateError(settled.filter((entry) => entry.status === 'rejected').map((entry) => entry.reason),
        '登录、初始化、课件读取存在非预期失败');
    }
    const body = (user) => ({ previous: user.history, revision: user.revision, answers: user.answers });
    for (let round = 0; round < rounds; round++) {
      await Promise.all([
        get('teacher', '/stats', teacher),
        ...users.map(async (user) => {
          await pause((user.index * 41) % 241);
          user.answers = { 1: [user.index % 2], 2: '学生 ' + user.index + ' 第 ' + round + ' 轮' };
          if (user.index % 7 === 0 && round === 1) {
            // The local edit accumulates while disconnected and is sent with the next update.
            return;
          }
          const save = (await change('save', examPath + '/draft', user.cookie, 'PUT', body(user))).json();
          if (round === rounds - 1 && user.index % 7 === 0) {
            const duplicate = (await change('save-retry', examPath + '/draft', user.cookie, 'PUT', body(user))).json();
            assert.equal(duplicate.revision, save.revision);
            await request('stale', learning + examPath + '/draft', {
              cookie: user.cookie, method: 'PUT', data: { ...body(user), answers: { 1: [1], 2: '陈旧答案' } },
              status: 409, expected: true,
            });
          }
          user.revision = save.revision;
        }),
      ]);
      if (round < rounds - 1) await pause(gap);
    }
    const expiry = Date.now() + 75;
    db.prepare('UPDATE exam_sessions SET deadline=? WHERE exam_id=? AND user_id%3=0').run(expiry, exam.id);
    const uploadCount = Math.min(size, 16);
    const mixed = [
      ...users.map(async (user) => {
        if (user.id % 3 === 0) await pause(90);
        const idempotency = randomUUID();
        const send = () => request('submit', learning + examPath + '/attempts', {
          cookie: user.cookie, method: 'POST', data: body(user), status: [200, 201],
          headers: { 'Idempotency-Key': idempotency },
        });
        const [first, second] = await Promise.all([send(), send()]);
        assert.equal(first.json().id, second.json().id);
        if (user.id % 3 === 0) assert.equal(first.json().automatic, 1);
      }),
      ...users.slice(0, uploadCount).map((user) => request('upload', learning + assignmentPath + '/submission', {
        cookie: user.cookie, method: 'PUT', data: upload, status: 204,
        headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary },
      })),
      get('teacher', '/grades/course.csv', teacher),
      get('teacher', '/stats', teacher),
    ];
    const mixedResult = await Promise.allSettled(mixed);
    if (mixedResult.some((entry) => entry.status === 'rejected')) {
      throw new AggregateError(mixedResult.filter((entry) => entry.status === 'rejected').map((entry) => entry.reason),
        '集中提交、文件上传或教师查询出现失败');
    }
    const attempts = db.prepare('SELECT id,user_id,answers,objective_score,automatic FROM attempts WHERE exam_id=?').all(exam.id);
    assert.equal(attempts.length, size);
    assert.equal(new Set(attempts.map((row) => row.user_id)).size, size);
    const usersById = new Map(users.map((user) => [user.id, user]));
    for (const item of attempts) {
      const user = usersById.get(item.user_id);
      assert.deepEqual(JSON.parse(item.answers), Object.values(user.answers));
      assert.equal(item.objective_score, user.index % 2 ? 0 : 2.5);
    }
    await Promise.all(attempts.map((item) => change('teacher-grade', examPath + '/attempts/' + item.id + '/grade',
      teacher, 'PUT', { marks: { 2: { score: 2.75, feedback: '合成测试' } } })));
    const scores = db.prepare('SELECT score,objective_score FROM attempts WHERE exam_id=?').all(exam.id);
    assert.ok(scores.every((row) => row.score === row.objective_score + 2.75));
    const submissions = db.prepare('SELECT id,user_id FROM assignment_submissions WHERE assignment_id=?').all(assignment.id);
    assert.equal(submissions.length, uploadCount);
    await Promise.all(submissions.map(async (row) => {
      const file = await get('verify-download', assignmentPath + '/submissions/' + row.id + '/attachment',
        usersById.get(row.user_id).cookie);
      assert.equal(hash(file.bytes), attachmentHash);
    }));
    const verification = {
      duplicates: attempts.length - new Set(attempts.map((row) => row.user_id)).size,
      autosubmitted: attempts.filter((row) => row.automatic).length,
      confirmedAnswersLost: 0, wrongScores: 0, mismatchedFiles: 0,
      verifiedFiles: submissions.length,
      integrity: db.prepare('PRAGMA quick_check').get().quick_check,
      foreignKeyProblems: db.prepare('PRAGMA foreign_key_check').all().length,
    };
    assert.equal(verification.integrity, 'ok');
    assert.equal(verification.foreignKeyProblems, 0);
    const mode = db.prepare('PRAGMA journal_mode').get().journal_mode;
    const checkpoint = mode === 'wal' ? db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() : null;
    if (checkpoint) assert.equal(checkpoint.busy, 0);
    const cpu = process.cpuUsage(cpuStart);
    const count = [...groups.values()].reduce((sum, items) => sum + items.length, 0);
    return { size, rounds, intervalMs: gap, durationMs: Math.round(performance.now() - started), mode,
      requests: count, expectedRejects, unexpectedFailures: failures, successRate: (count - expectedRejects - failures.length) / (count - expectedRejects),
      verification, rssStart, rssPeak, walPeak, dbPeak, checkpoint, cpuMs: Math.round((cpu.user + cpu.system) / 1000),
      latency: Object.fromEntries([...groups].map(([group, times]) => [group, {
        count: times.length, p50: percentile(times, 0.5), p95: percentile(times, 0.95), p99: percentile(times, 0.99),
      }])),
    };
  } finally {
    clearInterval(sampler);
    if (server) await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(JSON.stringify({ node: process.version, sqlite: process.versions.sqlite, os: platform(),
  cpu: cpus()[0]?.model, logicalCores: cpus().length, physicalMemoryBytes: totalmem() }));
for (const size of sizes.length ? sizes : [10, 30, 60, 80]) console.log(JSON.stringify(await exercise(size)));
