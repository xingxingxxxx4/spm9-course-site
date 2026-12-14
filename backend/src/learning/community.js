import { transaction } from '../db.js';
import { assignmentStatistics } from './assignments.js';
import { examStatistics } from './exams.js';
import { courseId, fail, field, found, integer, key, teacher } from './shared.js';

const PAGE_SIZE = 30;

function before(req) {
  const value = req.query.before;
  if (value === undefined) return Number.MAX_SAFE_INTEGER;
  if (typeof value !== 'string' || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw fail(400, '分页参数无效。');
  return Number(value);
}

export function communityRoutes(router, db) {
  const post = (req) => found(db.prepare('SELECT id,user_id FROM posts WHERE course_id=? AND id=?')
    .get(courseId(req), req.params.id), '帖子');
  function requireAuthorOrTeacher(req, item) {
    if (req.user.role !== 'teacher' && req.user.id !== item.user_id) {
      throw fail(403, '仅作者或课程教师可删除此内容。');
    }
  }

  router.get('/announcements', (req, res) => {
    const announcements = db.prepare(`SELECT a.id,a.title,a.body,a.created_at,r.user_id IS NOT NULL AS read FROM announcements a
      LEFT JOIN announcement_reads r ON r.announcement_id=a.id AND r.user_id=?
      WHERE a.course_id=? AND a.id<? ORDER BY a.id DESC LIMIT ?`)
      .all(req.user.id, courseId(req), before(req), PAGE_SIZE);
    res.json({ announcements, next: announcements.length === PAGE_SIZE ? announcements.at(-1).id : null });
  });
  router.get('/announcements/:id', (req, res) => {
    const announcement = found(db.prepare('SELECT id,title,body,created_at FROM announcements WHERE course_id=? AND id=?')
      .get(courseId(req), req.params.id), '公告');
    const read = db.prepare('SELECT 1 FROM announcement_reads WHERE announcement_id=? AND user_id=?').get(announcement.id, req.user.id);
    res.json({ announcement: { ...announcement, read: Boolean(read) } });
  });
  router.put('/announcements/:id/read', (req, res) => {
    const item = found(db.prepare('SELECT id FROM announcements WHERE course_id=? AND id=?')
      .get(courseId(req), req.params.id), '公告');
    db.prepare('INSERT OR IGNORE INTO announcement_reads VALUES (?,?)').run(item.id, req.user.id);
    res.sendStatus(204);
  });
  router.post('/announcements', teacher, (req, res) => {
    const request = key(req);
    const result = db.prepare(`INSERT INTO announcements(course_id,title,body,created_at,request_key)
      VALUES (?,?,?,?,?) ON CONFLICT(course_id,request_key) DO NOTHING RETURNING id`)
      .get(courseId(req), field(req.body?.title, '标题', 100), field(req.body?.body, '公告内容', 3000), Date.now(), request);
    res.status(result ? 201 : 200).json(result ?? db.prepare('SELECT id FROM announcements WHERE course_id=? AND request_key=?').get(courseId(req), request));
  });
  router.put('/announcements/:id', teacher, (req, res) => {
    const title = field(req.body?.title, '标题', 100);
    const body = field(req.body?.body, '公告内容', 3000);
    const result = db.prepare('UPDATE announcements SET title=?,body=? WHERE course_id=? AND id=?')
      .run(title, body, courseId(req), req.params.id);
    if (!result.changes) throw fail(404, '公告不存在。');
    res.sendStatus(204);
  });
  router.delete('/announcements/:id', teacher, (req, res) => {
    const result = db.prepare('DELETE FROM announcements WHERE course_id=? AND id=?')
      .run(courseId(req), req.params.id);
    if (!result.changes) throw fail(404, '公告不存在。');
    res.sendStatus(204);
  });
  router.get('/posts', (req, res) => {
    const posts = db.prepare(`SELECT p.id,p.title,p.body,p.created_at,u.name,u.role,
      (SELECT count(*) FROM comments c WHERE c.post_id=p.id) AS comments,
      (SELECT count(*) FROM post_likes l WHERE l.post_id=p.id) AS likes,
      EXISTS(SELECT 1 FROM post_likes l WHERE l.post_id=p.id AND l.user_id=?) AS liked,
      (p.user_id=? OR ?='teacher') AS can_manage
      FROM posts p JOIN users u ON u.id=p.user_id WHERE p.course_id=? AND p.id<? ORDER BY p.id DESC LIMIT ?`)
      .all(req.user.id, req.user.id, req.user.role, courseId(req), before(req), PAGE_SIZE);
    res.json({ posts, next: posts.length === PAGE_SIZE ? posts.at(-1).id : null });
  });
  router.post('/posts', (req, res) => {
    const request = key(req);
    const result = db.prepare(`INSERT INTO posts(course_id,user_id,title,body,created_at,request_key)
      VALUES (?,?,?,?,?,?) ON CONFLICT(course_id,user_id,request_key) DO NOTHING RETURNING id`)
      .get(courseId(req), req.user.id, field(req.body?.title, '标题', 100), field(req.body?.body, '帖子内容', 3000), Date.now(), request);
    res.status(result ? 201 : 200).json(result ?? db.prepare('SELECT id FROM posts WHERE course_id=? AND user_id=? AND request_key=?')
      .get(courseId(req), req.user.id, request));
  });
  router.delete('/posts/:id', (req, res) => {
    const item = post(req);
    requireAuthorOrTeacher(req, item);
    db.prepare('DELETE FROM posts WHERE id=? AND course_id=?').run(item.id, courseId(req));
    res.sendStatus(204);
  });
  router.get('/posts/:id/comments', (req, res) => {
    const item = post(req);
    const comments = db.prepare(`SELECT c.id,c.body,c.created_at,c.parent_id,u.name,u.role,
      reply_to.name AS reply_to,(c.user_id=? OR ?='teacher') AS can_manage
      FROM comments c JOIN users u ON u.id=c.user_id
      LEFT JOIN comments parent ON parent.id=c.parent_id AND parent.post_id=c.post_id
      LEFT JOIN users reply_to ON reply_to.id=parent.user_id
      WHERE c.post_id=? AND c.id<? ORDER BY c.id DESC LIMIT ?`)
      .all(req.user.id, req.user.role, item.id, before(req), PAGE_SIZE);
    const total = db.prepare('SELECT count(*) AS count FROM comments WHERE post_id=?').get(item.id).count;
    res.json({ comments, total, next: comments.length === PAGE_SIZE ? comments.at(-1).id : null });
  });
  router.post('/posts/:id/comments', (req, res) => {
    const request = key(req);
    const body = field(req.body?.body, '评论内容', 1500);
    const parent = req.body?.parent_id == null ? null : integer(req.body.parent_id, '回复对象', 1, Number.MAX_SAFE_INTEGER);
    const { row, status } = transaction(db, () => {
      const item = post(req);
      const previous = request && db.prepare('SELECT id FROM comments WHERE post_id=? AND user_id=? AND request_key=?')
        .get(item.id, req.user.id, request);
      if (previous) return { row: previous, status: 200 };
      if (parent !== null) found(db.prepare('SELECT id FROM comments WHERE id=? AND post_id=?').get(parent, item.id), '回复对象');
      const row = db.prepare(`INSERT INTO comments(post_id,user_id,body,created_at,request_key,parent_id)
        VALUES (?,?,?,?,?,?) RETURNING id`).get(item.id, req.user.id, body, Date.now(), request, parent);
      return { row, status: 201 };
    });
    res.status(status).json(row);
  });
  router.delete('/posts/:id/comments/:commentId', (req, res) => {
    const item = post(req);
    const comment = found(db.prepare('SELECT id,user_id FROM comments WHERE id=? AND post_id=?')
      .get(req.params.commentId, item.id), '评论');
    requireAuthorOrTeacher(req, comment);
    db.prepare('DELETE FROM comments WHERE id=? AND post_id=?').run(comment.id, item.id);
    res.sendStatus(204);
  });
  router.put('/posts/:id/like', (req, res) => {
    const item = post(req);
    if (typeof req.body?.liked !== 'boolean') throw fail(400, '点赞状态无效。');
    if (req.body.liked) db.prepare('INSERT OR IGNORE INTO post_likes VALUES (?,?)').run(item.id, req.user.id);
    else db.prepare('DELETE FROM post_likes WHERE post_id=? AND user_id=?').run(item.id, req.user.id);
    res.sendStatus(204);
  });
  router.get('/stats', teacher, (req, res) => {
    const id = courseId(req);
    const members = db.prepare('SELECT count(*) AS count FROM memberships WHERE course_id=? AND active=1').get(id).count;
    const chapters = db.prepare(`SELECT c.id,c.title,count(m.user_id) AS completed FROM chapters c
      LEFT JOIN completions p ON p.chapter_id=c.id
      LEFT JOIN memberships m ON m.course_id=c.course_id AND m.user_id=p.user_id AND m.active=1 WHERE c.course_id=? GROUP BY c.id ORDER BY c.position,c.id`).all(id);
    const assignments = assignmentStatistics(db, id);
    const exams = examStatistics(db, id);
    const posts = db.prepare('SELECT count(*) AS count FROM posts WHERE course_id=?').get(id).count;
    res.json({ members, chapters, assignments, exams, posts });
  });
}
