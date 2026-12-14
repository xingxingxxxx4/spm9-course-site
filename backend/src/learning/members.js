import { randomBytes } from 'node:crypto';
import { transaction } from '../db.js';
import { hashPassword } from '../security.js';
import { audit, courseId, fail, field, found, teacher } from './shared.js';

export function memberRoutes(router, db) {
  const member = (req) => found(db.prepare(`SELECT m.* FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.course_id=? AND m.user_id=? AND u.role='student'`).get(courseId(req), req.params.memberId), '课程成员');

  router.post('/members/roster', teacher, (req, res) => {
    const rows = req.body?.students;
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 500) throw fail(400, '每次可导入 1–500 条名单。');
    const students = rows.map((row) => [
      field(row?.student_no, '学号', 40), field(row?.real_name, '真实姓名', 40), field(row?.class_name, '班级', 80),
    ]);
    transaction(db, () => {
      const unique = new Set();
      const insert = db.prepare(`INSERT INTO enrollment_roster(course_id,student_no,real_name,class_name) VALUES (?,?,?,?)
        ON CONFLICT(course_id,student_no) DO UPDATE SET real_name=excluded.real_name,class_name=excluded.class_name`);
      for (const student of students) {
        const number = student[0].toUpperCase();
        if (unique.has(number)) throw fail(400, '名单包含重复学号。');
        unique.add(number);
        insert.run(courseId(req), ...student);
      }
      audit(db, courseId(req), req.user.id, 'member.roster_import', courseId(req), { count: students.length });
    });
    res.status(201).json({ imported: students.length });
  });

  router.get('/members', teacher, (req, res) => {
    res.json({ members: db.prepare(`SELECT m.user_id,m.student_no,m.real_name,m.class_name,m.active,u.username,u.name
      FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.course_id=? AND u.role='student'
      ORDER BY m.active,u.username`).all(courseId(req)) });
  });
  router.put('/members/:memberId', teacher, (req, res) => {
    transaction(db, () => {
      const item = member(req);
      const number = field(req.body?.student_no, '学号', 40);
      const name = field(req.body?.real_name, '真实姓名', 40);
      const className = field(req.body?.class_name, '班级', 80);
      const active = req.body?.active;
      if (typeof active !== 'boolean') throw fail(400, '成员状态无效。');
      if (db.prepare(`SELECT 1 FROM memberships WHERE course_id=? AND user_id<>? AND student_no=? COLLATE NOCASE`)
        .get(item.course_id, item.user_id, number)) throw fail(409, '本课程已有该学号。');
      db.prepare('UPDATE memberships SET student_no=?,real_name=?,class_name=?,active=? WHERE course_id=? AND user_id=?')
        .run(number, name, className, Number(active), item.course_id, item.user_id);
      audit(db, item.course_id, req.user.id, 'member.update', item.user_id, { active });
    });
    res.sendStatus(204);
  });
  router.post('/members/:memberId/reset-password', teacher, async (req, res) => {
    member(req);
    const password = randomBytes(18).toString('base64url');
    const hash = await hashPassword(password);
    const expires = Date.now() + 30 * 60000;
    transaction(db, () => {
      const item = member(req);
      const managedElsewhere = db.prepare(`SELECT 1 FROM memberships m JOIN courses c ON c.id=m.course_id
        WHERE m.user_id=? AND c.teacher_id<>? LIMIT 1`).get(item.user_id, req.user.id);
      if (managedElsewhere) throw fail(409, '此账号另有其他教师管理的课程，请联系账号管理人员。');
      db.prepare('UPDATE users SET password_hash=?,must_reset=1,reset_until=? WHERE id=?').run(hash, expires, item.user_id);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(item.user_id);
      audit(db, item.course_id, req.user.id, 'member.password_reset', item.user_id);
    });
    res.json({ temporary_password: password, expires_at: expires });
  });
}
