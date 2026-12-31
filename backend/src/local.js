import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { runExamClock } from './learning/exam-clock.js';
import { openDatabase } from './db.js';
import { seed } from './init.js';
import { enrichCourse } from './course-pack.js';

if (process.env.NODE_ENV === 'production') throw new Error('本地演示命令需要开发环境。');
const dist = new URL('../../frontend/dist/', import.meta.url);
if (!existsSync(new URL('index.html', dist))) throw new Error('请先在项目根目录运行 npm --prefix frontend run build。');

const host = '127.0.0.1';
const port = Number(process.env.COURSE_LOCAL_PORT || 5173);
const origin = 'http://' + host + ':' + port;
const db = openDatabase();
await seed(db, {
  username: process.env.COURSE_TEACHER,
  password: process.env.COURSE_TEACHER_PASSWORD,
  invite: process.env.COURSE_INVITE,
});
const pack = await enrichCourse(db);
if (pack.imported) console.log(`课程资料已准备：${pack.chapters}个章节，新增${pack.students}个学生账号。作业和考试由教师发布。`);
const app = createApp(db, { webRoot: fileURLToPath(dist), origins: [origin] });
const server = app.listen(port, host, () => {
  console.log('课程网站 ' + origin);
  if (process.platform === 'win32' && process.argv.includes('--open')) {
    execFile('rundll32.exe', ['url.dll,FileProtocolHandler', origin], { windowsHide: true }, (error) => {
      if (error) console.log('请在浏览器打开 ' + origin);
    });
  }
});
runExamClock(server, app.locals.settleExpiredExams);
server.requestTimeout = 60_000;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => db.close()));
}
