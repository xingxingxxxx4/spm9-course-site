import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { databasePath, migrate, openDatabase, transaction } from './db.js';
import { digest, hashPassword, LOCAL_DEMO_PASSWORD, passwordValid, usernameValid } from './security.js';

export async function seed(db, config = {}) {
  migrate(db);
  if (db.prepare('SELECT id FROM courses WHERE id = 1').get()) return false;
  const username = config.username ?? 'teacher';
  const password = config.password ?? LOCAL_DEMO_PASSWORD;
  const invite = config.invite ?? 'PROCESS-2026';
  if (!usernameValid(username) || !passwordValid(password) || !/^[A-Z0-9-]{6,64}$/.test(invite)) {
    throw new Error('初始化账号、密码或邀请码格式不正确。');
  }
  const passwordHash = await hashPassword(password);
  const pdf = readFileSync(new URL('../fixtures/项目过程管理-示例讲义.pdf', import.meta.url));
  return transaction(db, () => {
    if (db.prepare('SELECT id FROM courses WHERE id = 1').get()) return false;
    const teacher = db.prepare("INSERT INTO users(username,name,password_hash,role) VALUES (?, ?, ?, 'teacher')")
      .run(username, '课程教师', passwordHash).lastInsertRowid;
    db.prepare('INSERT INTO courses(id,title,description,teacher_id,invite_hash) VALUES (1, ?, ?, ?, ?)').run(
      '项目过程管理', '从启动、规划到跟踪与收尾，掌握软件项目的过程管理方法。', teacher, digest(invite),
    );
    if (config.production) return true;
    const chapter = db.prepare('INSERT INTO chapters(course_id,title,description,position,content) VALUES (1, ?, ?, ?, ?)');
    const first = chapter.run('项目管理概述', '认识项目、项目过程及过程管理的目标。', 1, [
      '项目围绕特定目标开展，有明确的起止时间和交付成果。规划工作时，可以先写出需要交付什么、由谁验收，以及怎样判断成果符合要求。',
      '过程管理关注工作如何推进。以开发课程网站为例，小组需要确定需求、安排负责人、检查阶段结果，并在发现问题后调整计划。',
      '练习：为一个校园活动报名系统写出三项可验收的交付成果，并为每项成果写一句验收标准。',
    ].join('\n\n')).lastInsertRowid;
    chapter.run('项目启动与项目确立', '明确项目目标、范围与项目干系人。', 2, [
      '在项目启动时，先和主要干系人确认问题、目标及预期收益。课程网站的主要干系人包括学生、授课教师和开发小组，他们分别关注学习效率、教学管理和可交付性。',
      '范围应明确本期要交付的内容。可以用工作分解结构把课件、作业、考试等功能拆成能独立验收的工作包，并为每个工作包分配负责人。',
      '练习：假如小组只能先交付一个可演示版本，请列出三项必需功能，说明它们之间的依赖关系。',
    ].join('\n\n'));
    chapter.run('项目生命周期', '了解阶段划分及不同生命周期模型的适用场景。', 3, [
      '项目生命周期描述项目从启动到收尾经历的阶段。选择开发模型时，要考虑需求是否稳定、模块是否可以独立交付，以及团队能多快获得反馈。',
      '增量开发把系统分阶段交付。课程网站可以先完成账号、章节和课件，再加入作业与考试。考试产出的判分结果能继续支撑错题收录和复习。',
      '练习：为课程网站拟定三个增量，并为每个增量写出一条可以在演示现场验证的标准。',
    ].join('\n\n'));
    db.prepare("INSERT INTO materials(chapter_id,name,extension,data) VALUES (?, ?, 'pdf', ?)")
      .run(first, '项目过程管理-示例讲义.pdf', pdf);
    return true;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = {
    production: process.env.NODE_ENV === 'production',
    username: process.env.COURSE_TEACHER,
    password: process.env.COURSE_TEACHER_PASSWORD,
    invite: process.env.COURSE_INVITE,
  };
  if (process.env.NODE_ENV === 'production' && (!config.password || config.password.length < 12 ||
      config.password === 'CourseTeacher2026!' || !config.invite || config.invite === 'PROCESS-2026' ||
      config.invite.length < 12)) {
    throw new Error('正式环境初始化需要自定义教师密码与邀请码，长度至少为 12。');
  }
  const db = openDatabase();
  try {
    const created = await seed(db, config);
    console.log(created ? '课程初始化完成。' : '课程已初始化。');
    console.log(databasePath);
  } finally {
    db.close();
  }
}
