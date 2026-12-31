import express from 'express';
import multer from 'multer';
import { randomBytes } from 'node:crypto';
import { transaction } from './db.js';
import { digest, hashPassword, matchesPassword, passwordValid, loginPasswordValid, usernameValid } from './security.js';
import { field, audit } from './learning/shared.js';
import { profileRoutes, publicUser } from './profile.js';
import { FILE_LIMIT, mediaTypes, validateMaterial } from './materials.js';
import { assignmentRoutes } from './learning/assignments.js';
import { examRoutes } from './learning/exams.js';
import { courseWorkRoutes } from './learning/course-work.js';
import { memberRoutes } from './learning/members.js';
import { communityRoutes } from './learning/community.js';

const SESSION_AGE = 7 * 86400 * 1000;
const text = (value) => typeof value === 'string' ? value.trim() : '';
const fail = (status, message) => Object.assign(new Error(message), { status });

function requestKey(req) {
  const key = req.get('Idempotency-Key');
  if (key && !/^[a-f\d-]{36}$/i.test(key)) throw fail(400, '请求标识格式不正确。');
  return key || null;
}

export function createApp(db, { webRoot, production = false, origins = ['http://127.0.0.1:5173',
  'http://localhost:5173', 'http://127.0.0.1:4173', 'http://localhost:4173'] } = {}) {
  const app = express();
  const cookie = production ? '__Host-course_session' : 'process_course_dev_session';
  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: production, path: '/' };
  const upload = multer({
    storage: multer.memoryStorage(),
    defParamCharset: 'utf8',
    limits: { fileSize: FILE_LIMIT + 1, files: 1, fields: 0 },
  }).single('file');
  const attempts = new Map();
  let lastSweep = 0;

  app.disable('x-powered-by');
  if (production) app.set('trust proxy', 'loopback');
  app.use('/api', (req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer' });
    const origin = req.get('Origin');
    if (!['GET', 'HEAD'].includes(req.method) &&
        ((origin && !origins.includes(origin)) || req.get('Sec-Fetch-Site') === 'cross-site')) {
      return next(fail(403, '请从本站页面提交请求。'));
    }
    const token = req.headers.cookie?.split(';').map((part) => part.trim())
      .find((part) => part.startsWith(cookie + '='))?.slice(cookie.length + 1);
    if (token && /^[a-f0-9]{64}$/.test(token)) {
      req.sessionHash = digest(token);
      const user = db.prepare(`SELECT u.id,u.username,u.name,u.role,u.must_reset,a.updated_at AS avatar_version
        FROM sessions s JOIN users u ON u.id=s.user_id LEFT JOIN user_avatars a ON a.user_id=u.id
        WHERE s.token_hash=? AND s.expires>? AND (u.must_reset=0 OR u.reset_until>?)`).get(req.sessionHash, Date.now(), Date.now());
      if (user) req.user = publicUser(user);
    }
    if (req.user?.mustReset && !['/session', '/logout', '/profile/password'].includes(req.path)) {
      return next(fail(403, '请先修改临时密码。'));
    }
    next();
  });
  app.use('/api', express.json({ limit: '1mb' }));

  function recordAttempt(key, limit, now) {
    const entry = attempts.get(key);
    const window = entry?.until > now ? entry : { count: 0, until: now + 60_000 };
    if (window.count >= limit) return Math.max(1, Math.ceil((window.until - now) / 1000));
    window.count++;
    attempts.set(key, window);
    return 0;
  }

  function throttle(req, res, next) {
    const now = Date.now();
    if (now - lastSweep > 60_000) {
      for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
      lastSweep = now;
    }
    const loginRequest = req.path === '/api/login';
    const username = loginRequest ? text(req.body?.username).toLowerCase() : '';
    const sourceWait = recordAttempt(req.path + ':' + req.ip, loginRequest ? 160 : 40, now);
    const accountWait = !sourceWait && usernameValid(username) ? recordAttempt('login:' + username, 10, now) : 0;
    const retryAfter = sourceWait || accountWait;
    if (retryAfter) {
      res.set('Retry-After', String(retryAfter));
      return next(fail(429, '请求过多，请稍后再试。'));
    }
    next();
  }

  function login(req, res, user, status = 200) {
    db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
    if (req.sessionHash) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(req.sessionHash);
    const token = randomBytes(32).toString('hex');
    db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(digest(token), user.id, Date.now() + SESSION_AGE);
    res.cookie(cookie, token, { ...cookieOptions, maxAge: SESSION_AGE }).status(status).json({ user: publicUser(user) });
  }

  function signedIn(req, res, next) {
    if (!req.user) return next(fail(401, '登录已失效，请重新登录。'));
    next();
  }

  function student(req, res, next) {
    if (req.user.role !== 'student') return next(fail(403, '此操作仅对学生开放。'));
    next();
  }

  function courseAccess(req, res, next) {
    const course = db.prepare('SELECT id,title,description,teacher_id,textbook,objectives,assessment FROM courses WHERE id=?').get(req.params.courseId);
    if (!course) return next(fail(404, '课程不存在。'));
    const allowed = req.user.role === 'teacher' ? course.teacher_id === req.user.id
      : db.prepare('SELECT 1 FROM memberships WHERE course_id=? AND user_id=? AND active=1').get(course.id, req.user.id);
    if (!allowed) return next(fail(403, '你没有访问此课程的权限，请先加入课程。'));
    req.course = course;
    next();
  }

  function instructor(req, res, next) {
    if (req.user.role !== 'teacher') return next(fail(403, '仅课程教师可以执行此操作。'));
    courseAccess(req, res, next);
  }

  function chapterAccess(req, res, next) {
    req.chapter = db.prepare('SELECT id FROM chapters WHERE id=? AND course_id=?')
      .get(req.params.chapterId, req.course.id);
    if (!req.chapter) return next(fail(404, '章节不存在。'));
    next();
  }

  function chapterFields(body) {
    const title = text(body?.title);
    const description = text(body?.description);
    const content = body?.content === undefined ? undefined : text(body.content);
    const position = body?.position;
    if (!title || title.length > 100 || description.length > 1000 ||
        !Number.isInteger(position) || position < 1 || position > 9999) {
      throw fail(400, '请输入 1–100 字的章节标题、最多 1000 字的简介和 1–9999 的排序。');
    }
    if (content?.length > 6000) throw fail(400, '章节正文不能超过 6000 字。');
    return [title, description, position, content];
  }

  app.get('/api/health', (req, res) => {
    const ready = db.prepare('SELECT 1 FROM courses WHERE id=1').get();
    res.status(ready ? 200 : 503).json({ status: ready ? 'ok' : 'initialization_required' });
  });
  app.get('/api/session', (req, res) => res.json({ user: req.user ?? null, inviteRequired: production }));
  app.post('/api/register', throttle, async (req, res) => {
    const username = text(req.body?.username).toLowerCase();
    const name = text(req.body?.name);
    const password = req.body?.password;
    if (!usernameValid(username) || !name || name.length > 40 || !passwordValid(password)) {
      throw fail(400, '请检查账号格式、姓名和密码长度。');
    }
    const invite = text(req.body?.invite).toUpperCase();
    const studentNo = text(req.body?.student_no);
    const realName = text(req.body?.real_name);
    const className = text(req.body?.class_name);
    if (production && (!studentNo || studentNo.length > 40 || !realName || realName.length > 40 ||
      !className || className.length > 80)) throw fail(400, '请输入学号、真实姓名和班级。');
    const passwordHash = await hashPassword(password);
    const result = transaction(db, () => {
      const course = production
        ? db.prepare('SELECT id FROM courses WHERE invite_hash=?').get(digest(invite))
        : db.prepare('SELECT id FROM courses WHERE id=1').get();
      if (production && !course) throw fail(400, '请输入有效的课程邀请码。');
      if (!course) throw fail(503, '课程正在准备，暂时无法注册。');
      if (production) {
        const rosterPresent = db.prepare('SELECT 1 FROM enrollment_roster WHERE course_id=? LIMIT 1').get(course.id);
        const rosterMatch = db.prepare(`SELECT 1 FROM enrollment_roster WHERE course_id=? AND student_no=?
          AND real_name=? AND class_name=?`).get(course.id, studentNo, realName, className);
        if (rosterPresent && !rosterMatch) throw fail(403, '学生资料与课程名单不符，请联系教师。');
        if (db.prepare('SELECT 1 FROM memberships WHERE course_id=? AND student_no=? COLLATE NOCASE')
          .get(course.id, studentNo)) throw fail(409, '该学号已有课程记录，请联系教师。');
      }
      const user = db.prepare(`INSERT INTO users(username,name,password_hash,role)
        VALUES (?,?,?,'student') ON CONFLICT(username) DO NOTHING RETURNING id,username,name,role`)
        .get(username, name, passwordHash);
      if (!user) throw fail(409, '该账号已注册，请登录或使用其他账号。');
      db.prepare(`INSERT INTO memberships(course_id,user_id,active,student_no,real_name,class_name) VALUES (?,?,?,?,?,?)`)
        .run(course.id, user.id, production ? 0 : 1, production ? studentNo : null, production ? realName : null, production ? className : null);
      return user;
    });
    login(req, res, result, 201);
  });
  app.post('/api/login', throttle, async (req, res) => {
    const username = text(req.body?.username).toLowerCase();
    const password = req.body?.password;
    if (!usernameValid(username) || !(production ? passwordValid(password) : loginPasswordValid(password))) throw fail(401, '账号或密码不正确。');
    const user = db.prepare('SELECT id,password_hash FROM users WHERE username=?').get(username);
    const matches = await matchesPassword(password, user?.password_hash);
    if (!user || !matches) throw fail(401, '账号或密码不正确。');
    const current = db.prepare(`SELECT u.*,a.updated_at AS avatar_version FROM users u
      LEFT JOIN user_avatars a ON a.user_id=u.id WHERE u.id=?`).get(user.id);
    if (!current || current.password_hash !== user.password_hash) throw fail(401, '账号或密码不正确。');
    if (current.must_reset) {
      const consumed = db.prepare('UPDATE users SET must_reset=2 WHERE id=? AND must_reset=1 AND reset_until>?')
        .run(current.id, Date.now());
      if (!consumed.changes) throw fail(401, '临时密码已使用或过期，请联系课程教师。');
    }
    login(req, res, current);
  });
  app.post('/api/logout', (req, res) => {
    if (req.sessionHash) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(req.sessionHash);
    res.clearCookie(cookie, cookieOptions).sendStatus(204);
  });
  profileRoutes(app, db, signedIn, throttle);
  app.get('/api/courses', signedIn, (req, res) => {
    const filter = req.user.role === 'teacher' ? 'teacher_id=?'
      : 'id IN (SELECT course_id FROM memberships WHERE user_id=? AND active=1)';
    res.json({ courses: db.prepare('SELECT id,title,description FROM courses WHERE ' + filter + ' ORDER BY id').all(req.user.id) });
  });
  app.post('/api/courses/join', signedIn, student, throttle, (req, res) => {
    const invite = text(req.body?.invite).toUpperCase();
    const course = /^[A-Z0-9-]{6,64}$/.test(invite) &&
      db.prepare('SELECT id FROM courses WHERE invite_hash=?').get(digest(invite));
    if (!course) throw fail(400, '邀请码无效，请核对后重试。');
    db.prepare('INSERT OR IGNORE INTO memberships(course_id,user_id,active) VALUES (?,?,?)')
      .run(course.id, req.user.id, production ? 0 : 1);
    const { active } = db.prepare('SELECT active FROM memberships WHERE course_id=? AND user_id=?').get(course.id, req.user.id);
    res.json({ id: course.id, pending: !active });
  });

  const base = '/api/courses/:courseId';
  const chapters = base + '/chapters';
  const chapter = chapters + '/:chapterId';
  const materials = chapter + '/materials';
  const file = materials + '/:materialId';

  app.get(base, signedIn, courseAccess, (req, res) => {
    const { id, title, description, textbook, objectives, assessment } = req.course;
    const rows = db.prepare(`SELECT c.id,c.title,c.description,c.content,c.position,p.completed_at IS NOT NULL AS completed
      FROM chapters c LEFT JOIN completions p ON p.chapter_id=c.id AND p.user_id=?
      WHERE c.course_id=? ORDER BY c.position,c.id`).all(req.user.id, id);
    const byChapter = new Map(rows.map((row) => [row.id, []]));
    const files = db.prepare(`SELECT m.id,m.chapter_id,m.name,m.extension,length(m.data) AS size, m.preview_data IS NOT NULL AS preview
      FROM materials m JOIN chapters c ON c.id=m.chapter_id WHERE c.course_id=? ORDER BY m.id`).all(id);
    for (const { chapter_id, ...material } of files) byChapter.get(chapter_id).push(material);
    const completed = rows.filter((row) => row.completed).length;
    res.json({ course: { id, title, description, textbook, objectives, assessment }, progress: { completed, total: rows.length },
      chapters: rows.map((row) => ({ ...row, completed: Boolean(row.completed), materials: byChapter.get(row.id) })),
    });
  });

  app.put(base, signedIn, instructor, (req, res) => {
    const values = [field(req.body?.title, '课程名称', 100), field(req.body?.description, '课程简介', 2000),
      field(req.body?.textbook, '参考教材', 300, false), field(req.body?.objectives, '学习目标', 3000, false),
      field(req.body?.assessment, '学习安排与考核说明', 3000, false)];
    transaction(db, () => {
      db.prepare('UPDATE courses SET title=?,description=?,textbook=?,objectives=?,assessment=? WHERE id=?')
        .run(...values, req.course.id);
      audit(db, req.course.id, req.user.id, 'course.update', req.course.id);
    });
    res.sendStatus(204);
  });

  app.post(chapters, signedIn, instructor, (req, res) => {
    const key = requestKey(req);
    const [title, description, position, content = ''] = chapterFields(req.body);
    const result = db.prepare(`INSERT INTO chapters(course_id,title,description,position,content,request_key)
      VALUES (?,?,?,?,?,?) ON CONFLICT(course_id,request_key) DO NOTHING RETURNING id`)
      .get(req.course.id, title, description, position, content, key);
    const row = result ?? db.prepare('SELECT id FROM chapters WHERE course_id=? AND request_key=?').get(req.course.id, key);
    res.status(result ? 201 : 200).json(row);
  });
  app.put(chapter, signedIn, instructor, chapterAccess, (req, res) => {
    const [title, description, position, content] = chapterFields(req.body);
    db.prepare('UPDATE chapters SET title=?,description=?,position=?,content=COALESCE(?,content) WHERE id=?')
      .run(title, description, position, content ?? null, req.chapter.id);
    res.sendStatus(204);
  });
  app.delete(chapter, signedIn, instructor, chapterAccess, (req, res) => {
    db.prepare('DELETE FROM chapters WHERE id=?').run(req.chapter.id);
    res.sendStatus(204);
  });
  app.put(chapter + '/completion', signedIn, student, courseAccess, chapterAccess, (req, res) => {
    db.prepare('INSERT OR IGNORE INTO completions VALUES (?,?,?,?)')
      .run(req.course.id, req.chapter.id, req.user.id, Date.now());
    res.sendStatus(204);
  });
  app.delete(chapter + '/completion', signedIn, student, courseAccess, chapterAccess, (req, res) => {
    db.prepare('DELETE FROM completions WHERE course_id=? AND chapter_id=? AND user_id=?')
      .run(req.course.id, req.chapter.id, req.user.id);
    res.sendStatus(204);
  });
  app.post(materials, signedIn, instructor, chapterAccess, upload, async (req, res) => {
    const key = requestKey(req);
    const name = text(req.file?.originalname);
    if (!name || name.length > 180 || /[\u0000-\u001f\u007f]/.test(name)) throw fail(400, '请选择有效的课件文件。');
    if (req.file.size > FILE_LIMIT) throw fail(413, '单个课件不能超过 50 MB。');
    const extension = await validateMaterial(name, req.file.buffer);
    if (!extension) throw fail(415, '文件内容与格式不匹配。支持 PDF、PPT、PPTX、DOC、DOCX。');
    const result = db.prepare(`INSERT INTO materials(chapter_id,name,extension,data,request_key)
      VALUES (?,?,?,?,?) ON CONFLICT(chapter_id,request_key) DO NOTHING RETURNING id`)
      .get(req.chapter.id, name, extension, req.file.buffer, key);
    const row = result ?? db.prepare('SELECT id FROM materials WHERE chapter_id=? AND request_key=?').get(req.chapter.id, key);
    res.status(result ? 201 : 200).json(row);
  });
  app.get(file, signedIn, courseAccess, chapterAccess, (req, res) => {
    const material = db.prepare('SELECT name,extension,data,preview_data FROM materials WHERE id=? AND chapter_id=?')
      .get(req.params.materialId, req.chapter.id);
    if (!material) throw fail(404, '课件不存在或已被移除。');
    const preview = req.query.preview === '1';
    if (preview && material.extension !== 'pdf' && !material.preview_data) throw fail(415, '该课件尚未生成预览，请下载查看。');
    res.set('Content-Security-Policy', "sandbox; default-src 'none'");
    if (preview) res.set('Content-Disposition', 'inline');
    else res.attachment(material.name);
    res.type(preview ? 'application/pdf' : mediaTypes[material.extension])
      .send(Buffer.from(preview && material.preview_data ? material.preview_data : material.data));
  });
  app.delete(file, signedIn, instructor, chapterAccess, (req, res) => {
    db.prepare('DELETE FROM materials WHERE id=? AND chapter_id=?').run(req.params.materialId, req.chapter.id);
    res.sendStatus(204);
  });

  const learning = express.Router();
  memberRoutes(learning, db);
  assignmentRoutes(learning, db);
  app.locals.settleExpiredExams = examRoutes(learning, db);
  courseWorkRoutes(learning, db, app.locals.settleExpiredExams);
  communityRoutes(learning, db);
  app.use(base + '/learning', signedIn, courseAccess, learning);
  app.use('/api', (req, res) => res.status(404).json({ message: '接口不存在。' }));
  if (webRoot) app.use(express.static(webRoot));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ message: '单个课件不能超过 50 MB。' });
    if (error instanceof multer.MulterError) return res.status(400).json({ message: '每次只能上传一个课件。' });
    if (error.status >= 400 && error.status < 500) {
      const message = error.type ? '请求格式无效或内容过大。' : error.message;
      return res.status(error.status).json({ message });
    }
    if ([5, 6].includes(error.errcode & 0xff)) {
      return res.set('Retry-After', '1').status(503).json({ message: '课程服务正忙，请稍后重试。' });
    }
    console.error('API error', { method: req.method, code: error.code || error.name });
    res.status(500).json({ message: '服务器暂时无法处理此请求，请稍后重试。' });
  });
  return app;
}
