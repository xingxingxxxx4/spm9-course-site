import { createApp } from './app.js';
import { runExamClock } from './learning/exam-clock.js';
import { digest, LOCAL_DEMO_PASSWORD, matchesPassword } from './security.js';
import { migrate, openDatabase } from './db.js';

const production = process.env.NODE_ENV === 'production';
const origins = process.env.COURSE_ORIGIN?.split(',').map((value) => value.trim());
if (production && (!origins?.length || origins.some((value) => !value.startsWith('https://')) || !process.env.COURSE_DB)) {
  throw new Error('正式环境需要配置本站 HTTPS 源 COURSE_ORIGIN 和数据库路径 COURSE_DB。');
}
const db = openDatabase();
migrate(db);
if (production) {
  const teachers = db.prepare(`SELECT u.password_hash,c.invite_hash FROM courses c JOIN users u ON u.id=c.teacher_id`).all();
  for (const teacher of teachers) {
    if (teacher.invite_hash === digest('PROCESS-2026') ||
        await matchesPassword(LOCAL_DEMO_PASSWORD, teacher.password_hash) ||
        await matchesPassword('CourseTeacher2026!', teacher.password_hash)) {
      db.close();
      throw new Error('正式环境禁止使用演示凭据，请独立初始化课程。');
    }
  }
}
const host = process.env.COURSE_HOST || '127.0.0.1';
const port = Number(process.env.COURSE_PORT || 3100);
const app = createApp(db, { production, origins });
const server = app.listen(port, host, () => {
  console.log('课程 API 正在监听 http://' + host + ':' + port);
});
runExamClock(server, app.locals.settleExpiredExams);
server.requestTimeout = 60_000;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => db.close()));
}
