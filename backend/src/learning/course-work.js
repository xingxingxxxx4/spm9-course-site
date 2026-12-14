import { audit, courseId, fail, student, teacher } from './shared.js';

const exportFields = ['学号', '真实姓名', '班级', '账号', '考核类型', '名称', '满分', '实际成绩', '提交状态',
  '批改状态', '公布状态', '提交时间（ISO 8601）', '考试次数', '最终采用成绩'];

const assignments = `SELECT m.student_no,m.real_name,m.class_name,u.username,'作业' AS kind,a.title,a.max_score,
  s.score,s.submitted_at,s.graded_at,a.grades_open AS open,NULL AS attempts
  FROM memberships m JOIN users u ON u.id=m.user_id JOIN assignments a ON a.course_id=m.course_id
  LEFT JOIN assignment_submissions s ON s.assignment_id=a.id AND s.user_id=m.user_id
  WHERE m.course_id=? AND a.state<>'draft' AND u.role='student' AND (m.active=1 OR s.id IS NOT NULL)
  AND (? IS NULL OR a.id=?) ORDER BY a.id,u.username`;

const exams = `WITH ranked AS (
  SELECT a.*,row_number() OVER (PARTITION BY a.exam_id,a.user_id ORDER BY
    CASE WHEN e.score_rule='highest' THEN a.score END DESC,a.id DESC) AS rank,
    count(*) OVER (PARTITION BY a.exam_id,a.user_id) AS attempts
  FROM attempts a JOIN exams e ON e.id=a.exam_id WHERE e.course_id=?
) SELECT m.student_no,m.real_name,m.class_name,u.username,'考试' AS kind,e.title,
  (SELECT sum(i.points)/100.0 FROM exam_items i WHERE i.exam_id=e.id) AS max_score,
  a.score,a.submitted_at,a.graded_at,(e.mode='practice' OR (e.scores_open=1 AND e.ends_at<=?)) AS open,
  coalesce(a.attempts,0) AS attempts
  FROM memberships m JOIN users u ON u.id=m.user_id JOIN exams e ON e.course_id=m.course_id
  LEFT JOIN ranked a ON a.exam_id=e.id AND a.user_id=m.user_id AND a.rank=1
  WHERE m.course_id=? AND u.role='student' AND (m.active=1 OR a.id IS NOT NULL)
  AND (? IS NULL OR e.id=?) ORDER BY e.id,u.username`;

function csvCell(value) {
  let cell = String(value ?? '');
  if (typeof value === 'string' && (/^[\s\u0000-\u001f]*[=+@\-＝＋＠－]/u.test(cell) || /^[\t\r\n]/u.test(cell))) cell = "'" + cell;
  return '"' + cell.replaceAll('"', '""') + '"';
}

function exportRow(row) {
  const submitted = row.submitted_at !== null;
  return [row.student_no, row.real_name, row.class_name, row.username, row.kind, row.title, row.max_score,
    row.score, submitted ? '已提交' : '未提交', submitted ? row.graded_at === null ? '待批改' : '已批改' : '',
    row.open ? '已公布' : '未公布', submitted ? new Date(row.submitted_at).toISOString() : '', row.attempts, row.score];
}

export function courseWorkRoutes(router, db, settleExpired) {
  router.get('/grades/:type.csv', teacher, (req, res) => {
    const course = courseId(req);
    const type = req.params.type;
    const id = req.query.id === undefined ? null : Number(req.query.id);
    if (!['assignments', 'exams', 'course'].includes(type) || (id !== null &&
      (!Number.isSafeInteger(id) || id < 1 || type === 'course'))) throw fail(400, '导出范围无效。');
    if (id !== null && !db.prepare(type === 'exams' ? 'SELECT 1 FROM exams WHERE course_id=? AND id=?'
      : "SELECT 1 FROM assignments WHERE course_id=? AND id=? AND state<>'draft'").get(course, id)) {
      throw fail(404, '此课程没有可导出的记录。');
    }
    settleExpired();
    const rows = [
      ...(type === 'exams' ? [] : db.prepare(assignments).all(course, id, id)),
      ...(type === 'assignments' ? [] : db.prepare(exams).all(course, Date.now(), course, id, id)),
    ];
    audit(db, course, req.user.id, 'grades.export', id ?? course, { type });
    res.attachment(type + '-grades.csv').type('text/csv').send(
      '\uFEFF' + [exportFields, ...rows.map(exportRow)].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n',
    );
  });

  router.get('/todos', student, (req, res) => {
    const course = courseId(req);
    const user = req.user.id;
    const now = Date.now();
    const soon = now + 86400000;
    const recent = now - 7 * 86400000;
    settleExpired();
    const todos = db.prepare(`SELECT 'chapters' AS section,c.id,c.title,'待完成章节' AS label,NULL AS due
      FROM chapters c LEFT JOIN completions p ON p.chapter_id=c.id AND p.user_id=? WHERE c.course_id=? AND p.user_id IS NULL
      UNION ALL
      SELECT 'assignments',a.id,a.title,CASE WHEN s.return_until IS NOT NULL THEN '退回修改'
        WHEN a.deadline<=? THEN '作业即将截止' ELSE '作业待提交' END,coalesce(s.return_until,a.deadline)
      FROM assignments a LEFT JOIN assignment_submissions s ON s.assignment_id=a.id AND s.user_id=?
      WHERE a.course_id=? AND a.state='published' AND ((s.id IS NULL AND a.deadline>?) OR s.return_until>?)
      UNION ALL
      SELECT 'assignments',a.id,a.title,'新成绩及教师反馈',NULL FROM assignments a
      JOIN assignment_submissions s ON s.assignment_id=a.id AND s.user_id=?
      WHERE a.course_id=? AND a.state='published' AND a.grades_open=1 AND s.graded_at IS NOT NULL
        AND max(s.graded_at,coalesce(a.grades_opened_at,0))>=?
      UNION ALL
      SELECT 'exams',e.id,e.title,CASE WHEN e.starts_at>? THEN '考试即将开始' ELSE '考试进行中' END,e.ends_at
      FROM exams e WHERE e.course_id=? AND (e.ends_at IS NULL OR e.ends_at>?)
        AND (e.starts_at IS NULL OR e.starts_at<=?)
        AND NOT EXISTS(SELECT 1 FROM attempts a WHERE a.exam_id=e.id AND a.user_id=? AND e.allow_retake=0)
      UNION ALL
      SELECT 'exams',e.id,e.title,'考试成绩已公布',NULL FROM exams e
      WHERE e.course_id=? AND (e.mode='practice' OR (e.scores_open=1 AND e.ends_at<=?))
        AND EXISTS(SELECT 1 FROM attempts a WHERE a.exam_id=e.id AND a.user_id=? AND a.graded_at IS NOT NULL
          AND max(a.graded_at,coalesce(e.scores_opened_at,0))>=?)
      UNION ALL
      SELECT 'announcements',a.id,a.title,'未读公告',NULL FROM announcements a
      LEFT JOIN announcement_reads r ON r.announcement_id=a.id AND r.user_id=? WHERE a.course_id=? AND r.user_id IS NULL
      UNION ALL
      SELECT 'mistakes',m.id,json_extract(m.snapshot,'$.prompt'),'错题待巩固',NULL FROM mistakes m
      WHERE m.course_id=? AND m.user_id=? AND m.streak<2 AND NOT EXISTS(
        SELECT 1 FROM attempts a JOIN exams e ON e.id=a.exam_id WHERE a.id=m.last_attempt_id
          AND e.mode='formal' AND (e.answers_open=0 OR e.ends_at>?))
      ORDER BY due DESC LIMIT 100`)
      .all(user, course, soon, user, course, now, now, user, course, recent, now, course, now, soon, user,
        course, now, user, recent, user, course, course, user, now);
    res.json({ todos });
  });
}
