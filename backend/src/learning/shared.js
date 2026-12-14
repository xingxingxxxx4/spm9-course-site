export const fail = (status, message) => Object.assign(new Error(message), { status });
export function field(value, label, max, required = true) {
  const result = typeof value === 'string' ? value.trim() : '';
  if ((required && !result) || result.length > max) throw fail(400, label + '须在' + (required ? ' 1–' : ' ') + max + ' 字以内。');
  return result;
}
export function integer(value, label, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) throw fail(400, label + '须为 ' + min + '–' + max + ' 的整数。');
  return value;
}
export function key(req, required = false) {
  const result = req.get('Idempotency-Key') || null;
  if ((required && !result) || (result && !/^[a-f0-9-]{36}$/i.test(result))) throw fail(400, '请求标识无效，请重新提交。');
  return result;
}
export function teacher(req, res, next) {
  if (req.user.role !== 'teacher') return next(fail(403, '此操作仅对课程教师开放。'));
  next();
}
export function student(req, res, next) {
  if (req.user.role !== 'student') return next(fail(403, '此操作仅对学生开放。'));
  next();
}
export function found(row, label) {
  if (!row) throw fail(404, label + '不存在。');
  return row;
}
export function audit(db, course, actor, event, target, payload = {}) {
  db.prepare('INSERT INTO teaching_audit(course_id,actor_id,event,target_id,payload,occurred_at) VALUES (?,?,?,?,?,?)')
    .run(course, actor, event, Number(target), JSON.stringify(payload), Date.now());
}

export const courseId = (req) => req.course.id;
