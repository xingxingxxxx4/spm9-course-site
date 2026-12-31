import multer from 'multer';
import { extname } from 'node:path';
import { setImmediate as yieldToRequests } from 'node:timers/promises';
import { transaction } from '../db.js';
import { ASSIGNMENT_FILE_LIMIT as FILE_LIMIT, mediaTypes, validateMaterial } from '../materials.js';
import { audit, courseId, fail, field, found, integer, key, student, teacher } from './shared.js';

const allowedAttachments = new Set(['pdf', 'doc', 'docx', 'txt']);

async function validateAttachment(filename, bytes) {
  const extension = extname(filename).slice(1).toLowerCase();
  if (!allowedAttachments.has(extension)) return null;
  if (extension !== 'txt') return validateMaterial(filename, bytes);
  const bom = bytes.subarray(0, 2).toString('hex');
  const encoding = { fffe: 'utf-16le', feff: 'utf-16be' }[bom] ?? 'utf-8';
  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    return text.trim() && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(text) ? extension : null;
  } catch {
    return null;
  }
}

export function assignmentStatistics(db, id, assignmentId = null) {
  return db.prepare(`WITH enrolled AS (
      SELECT m.user_id,m.active FROM memberships m JOIN users u ON u.id=m.user_id
      WHERE m.course_id=? AND u.role='student'
    )
    SELECT a.id,a.title,a.instructions,a.deadline,a.max_score,a.state,a.grades_open,count(s.id) AS submitted,
      (SELECT count(*) FROM enrolled WHERE active=1)
      - count(CASE WHEN s.user_id IN (SELECT user_id FROM enrolled WHERE active=1) THEN 1 END) AS missing,
      count(s.graded_at) AS graded,round(avg(s.score),1) AS average
    FROM assignments a LEFT JOIN assignment_submissions s ON s.assignment_id=a.id
      AND s.user_id IN (SELECT user_id FROM enrolled)
    WHERE a.course_id=? AND (? IS NULL OR a.id=?)
    GROUP BY a.id ORDER BY a.id DESC`).all(id, id, assignmentId, assignmentId);
}

export function assignmentRoutes(router, db) {
  let pendingFileWrite = Promise.resolve();
  const upload = multer({ storage: multer.memoryStorage(), defParamCharset: 'utf8',
    limits: { files: 1, fields: 1, fieldSize: 16000, fileSize: FILE_LIMIT + 1 } }).single('attachment');
  const assignment = (req) => found(db.prepare('SELECT * FROM assignments WHERE course_id=? AND id=?')
    .get(courseId(req), req.params.id), '作业');
  function studentAssignment(req) {
    const item = assignment(req);
    if (req.user.role === 'student' && item.state !== 'published') throw fail(404, '作业不存在。');
    return item;
  }
  const submissionFields = 's.id,s.body,s.filename,s.submitted_at,s.score,s.feedback,s.graded_at,s.return_until';
  router.get('/assignments', (req, res) => {
    const assignments = req.user.role === 'teacher'
      ? assignmentStatistics(db, courseId(req))
      : db.prepare(`SELECT a.id,a.title,a.instructions,a.deadline,a.max_score,
          s.id IS NOT NULL AS submitted,(a.grades_open=1 AND s.graded_at IS NOT NULL) AS graded
        FROM assignments a LEFT JOIN assignment_submissions s ON s.assignment_id=a.id AND s.user_id=?
        WHERE a.course_id=? AND a.state='published' ORDER BY a.id DESC`).all(req.user.id, courseId(req));
    res.json({ assignments, server_now: Date.now() });
  });
  router.post('/assignments', teacher, (req, res) => {
    const title = field(req.body?.title, '标题', 100);
    const instructions = field(req.body?.instructions, '作业要求', 3000);
    const deadline = integer(req.body?.deadline, '截止时间', 1, 8640000000000000);
    const max = integer(req.body?.max_score, '满分', 1, 1000);
    const request = key(req);
    const existing = db.prepare('SELECT id FROM assignments WHERE course_id=? AND request_key=?').get(courseId(req), request);
    if (existing) return res.json(existing);
    if (deadline <= Date.now()) throw fail(400, '截止时间必须晚于当前时间。');
    const state = req.body?.state ?? 'published';
    if (!['draft', 'published'].includes(state)) throw fail(400, '作业状态无效。');
    const open = req.body?.grades_open ?? true;
    if (typeof open !== 'boolean') throw fail(400, '成绩可见性无效。');
    const row = transaction(db, () => {
      const created = db.prepare(`INSERT INTO assignments(course_id,title,instructions,deadline,max_score,request_key,state,grades_open)
      VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(course_id,request_key) DO NOTHING RETURNING id`)
        .get(courseId(req), title, instructions, deadline, max, request, state, Number(open));
      if (created) audit(db, courseId(req), req.user.id, 'assignment.create', created.id, { state });
      return created;
    });
    res.status(row ? 201 : 200).json(row ?? db.prepare('SELECT id FROM assignments WHERE course_id=? AND request_key=?').get(courseId(req), request));
  });
  router.put('/assignments/:id', teacher, (req, res) => {
    transaction(db, () => {
      const item = assignment(req);
      const title = field(req.body?.title ?? item.title, '标题', 100);
      const instructions = field(req.body?.instructions ?? item.instructions, '作业要求', 3000);
      const deadline = integer(req.body?.deadline ?? item.deadline, '截止时间', 1, 8640000000000000);
      const max = integer(req.body?.max_score ?? item.max_score, '满分', 1, 1000);
      const supplement = field(req.body?.supplement ?? item.supplement, '补充说明', 3000, false);
      const state = req.body?.state ?? item.state;
      const open = req.body?.grades_open ?? Boolean(item.grades_open);
      if (!['draft', 'published', 'cancelled'].includes(state) || typeof open !== 'boolean') throw fail(400, '作业设置无效。');
      if (state === 'published' && (item.state !== state || deadline !== item.deadline) && deadline <= Date.now()) {
        throw fail(400, '新的截止时间必须晚于当前时间。');
      }
      const hasSubmissions = db.prepare('SELECT 1 FROM assignment_submissions WHERE assignment_id=? LIMIT 1').get(item.id);
      if (hasSubmissions && (title !== item.title || instructions !== item.instructions || max !== item.max_score ||
        deadline < item.deadline || state === 'draft')) throw fail(409, '已有提交，可延期、补充说明、取消或调整成绩公布。');
      db.prepare(`UPDATE assignments SET title=?,instructions=?,deadline=?,max_score=?,supplement=?,state=?,grades_open=?,
        grades_opened_at=CASE WHEN grades_open=0 AND ?=1 THEN ? ELSE grades_opened_at END WHERE id=?`)
        .run(title, instructions, deadline, max, supplement, state, Number(open), Number(open), Date.now(), item.id);
      audit(db, courseId(req), req.user.id, 'assignment.update', item.id, {
        previous: { deadline: item.deadline, state: item.state, grades_open: item.grades_open, supplement: item.supplement },
        next: { deadline, state, grades_open: open, supplement },
      });
    });
    res.sendStatus(204);
  });
  router.get('/assignments/:id', (req, res) => {
    const { request_key, course_id, ...item } = studentAssignment(req);
    const isTeacher = req.user.role === 'teacher';
    const submissions = isTeacher
      ? db.prepare(`SELECT ${submissionFields},u.name,u.username FROM assignment_submissions s
          JOIN users u ON u.id=s.user_id JOIN memberships m ON m.user_id=u.id AND m.course_id=?
          WHERE s.assignment_id=? AND u.role='student' ORDER BY s.submitted_at DESC,s.id`).all(courseId(req), item.id)
      : db.prepare(`SELECT ${submissionFields} FROM assignment_submissions s WHERE s.assignment_id=? AND s.user_id=?`)
        .all(item.id, req.user.id);
    const stats = isTeacher ? assignmentStatistics(db, courseId(req), item.id)[0] : undefined;
    res.json({ assignment: item, submissions: isTeacher || item.grades_open ? submissions : submissions.map((row) => ({
      ...row, submission_locked: row.graded_at !== null, score: null, feedback: null, graded_at: null,
    })), stats, server_now: Date.now() });
  });
  router.put('/assignments/:id/submission', student, (req, res, next) => {
    studentAssignment(req);
    upload(req, res, (error) => {
      if (error?.code === 'LIMIT_FILE_SIZE') return next(fail(413, '附件不能超过 10 MB。'));
      if (error instanceof multer.MulterError) return next(fail(400, '请提交一份正文和至多一个附件。'));
      next(error);
    });
  }, async (req, res) => {
    const body = field(req.body?.body, '提交内容', 3500, false);
    const file = req.file;
    const persist = async () => {
      let extension = null;
      const filename = file ? field(file.originalname, '文件名', 180) : null;
      if (file) {
        if (file.size > FILE_LIMIT) throw fail(413, '附件不能超过 10 MB。');
        if (/[\u0000-\u001f\u007f]/.test(filename)) throw fail(400, '文件名包含无效字符。');
        extension = await validateAttachment(filename, file.buffer);
        if (!extension) throw fail(415, '附件须为有效的 PDF、DOC、DOCX 或 TXT。');
      }
      if (res.destroyed) return;
      transaction(db, () => {
        const item = studentAssignment(req);
        if (!db.prepare('SELECT 1 FROM memberships WHERE course_id=? AND user_id=? AND active=1')
          .get(item.course_id, req.user.id) || !db.prepare('SELECT 1 FROM sessions WHERE token_hash=? AND expires>?')
          .get(req.sessionHash, Date.now())) throw fail(403, '课程访问权限或会话已变更。');
        const prior = db.prepare('SELECT filename,graded_at,submitted_at,return_until FROM assignment_submissions WHERE assignment_id=? AND user_id=?')
          .get(item.id, req.user.id);
        const now = Date.now();
        if (prior?.return_until != null) {
          if (now >= prior.return_until) throw fail(409, '退回修改期限已过。');
        } else {
          if (prior && prior.graded_at !== null) throw fail(409, '作业已批改，提交已锁定。');
          if (now >= item.deadline) throw fail(409, '已到截止时间，提交已关闭。');
        }
        if (!body && !file && !prior?.filename) throw fail(400, '请填写提交内容或上传附件。');
        const submittedAt = prior ? Math.max(now, prior.submitted_at + 1) : now;
        db.prepare(`INSERT INTO assignment_submissions(assignment_id,user_id,body,filename,extension,attachment,submitted_at)
          VALUES (?,?,?,?,?,?,?) ON CONFLICT(assignment_id,user_id) DO UPDATE SET body=excluded.body,
          filename=coalesce(excluded.filename,filename),extension=coalesce(excluded.extension,extension),
          attachment=coalesce(excluded.attachment,attachment),submitted_at=excluded.submitted_at,
          revision=revision+1,return_until=NULL,score=NULL,feedback=NULL,graded_at=NULL`)
          .run(item.id, req.user.id, body, filename, extension, file?.buffer ?? null, submittedAt);
      });
    };
    if (file) {
      // Yield between synchronous BLOB transactions so answer requests can be processed.
      const write = pendingFileWrite.then(() => yieldToRequests()).then(persist);
      pendingFileWrite = write.catch(() => {});
      await write;
    } else {
      await persist();
    }
    if (res.destroyed) return;
    res.sendStatus(204);
  });
  router.put('/assignments/:id/submissions/:submissionId/return', teacher, (req, res) => {
    const item = assignment(req);
    const deadline = integer(req.body?.return_until, '修改期限', Date.now() + 1, 8640000000000000);
    const version = integer(req.body?.submitted_at, '提交版本', 1, 8640000000000000);
    transaction(db, () => {
      if (item.state !== 'published') throw fail(409, '作业须处于发布状态。');
      const row = found(db.prepare('SELECT id,submitted_at,score FROM assignment_submissions WHERE id=? AND assignment_id=?')
        .get(req.params.submissionId, item.id), '提交');
      if (row.submitted_at !== version) throw fail(409, '学生已更新提交，请刷新作业。');
      db.prepare('UPDATE assignment_submissions SET return_until=?,score=NULL,feedback=NULL,graded_at=NULL WHERE id=?')
        .run(deadline, row.id);
      audit(db, courseId(req), req.user.id, 'assignment.return', row.id, { deadline, previous_score: row.score });
    });
    res.sendStatus(204);
  });
  router.put('/assignments/:id/submissions/:submissionId/grade', teacher, (req, res) => {
    const item = assignment(req);
    const score = integer(req.body?.score, '得分', 0, item.max_score);
    const feedback = field(req.body?.feedback, '评语', 1500);
    const submittedAt = req.body?.submitted_at === undefined ? null
      : integer(req.body.submitted_at, '提交版本', 1, 8640000000000000);
    transaction(db, () => {
      const row = found(db.prepare(`SELECT id,score,submitted_at,revision,return_until FROM assignment_submissions
        WHERE id=? AND assignment_id=?`).get(req.params.submissionId, item.id), '提交');
      if (item.state !== 'published' || row.return_until > Date.now() ||
        (submittedAt === null ? row.revision > 1 : row.submitted_at !== submittedAt)) {
        throw fail(409, '当前提交版本无法评分，请刷新作业并核对。');
      }
      db.prepare('UPDATE assignment_submissions SET score=?,feedback=?,graded_at=?,return_until=NULL WHERE id=?')
        .run(score, feedback, Date.now(), row.id);
      audit(db, courseId(req), req.user.id, 'assignment.grade', row.id, { previous_score: row.score, score });
    });
    res.sendStatus(204);
  });
  router.get('/assignments/:id/submissions/:submissionId/attachment', (req, res) => {
    const item = assignment(req);
    const teacherOwnsCourse = req.user.role === 'teacher';
    if (!teacherOwnsCourse && item.state !== 'published') throw fail(404, '附件不存在。');
    const row = db.prepare(`SELECT filename,extension,attachment FROM assignment_submissions
      WHERE id=? AND assignment_id=? AND attachment IS NOT NULL AND (?=1 OR user_id=?)`)
      .get(req.params.submissionId, item.id, Number(teacherOwnsCourse), req.user.id);
    found(row, '附件');
    const mediaType = row.extension === 'txt' ? 'text/plain' : mediaTypes[row.extension];
    res.set('Content-Security-Policy', "sandbox; default-src 'none'");
    res.attachment(row.filename).type(mediaType).send(Buffer.from(row.attachment));
  });
}
