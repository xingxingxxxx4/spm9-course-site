import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { databasePath, migrate, openDatabase, transaction } from './db.js';
import { validateMaterial } from './materials.js';

const lessons = [
  {
    title: '项目管理概述',
    starter: '项目围绕特定目标开展，有明确的起止时间和交付成果。',
    file: '1-项目管理概述.ppt',
    description: '区分项目和日常运营，理解软件项目管理面对的约束。',
    content: [
      '学习目标：用目标、交付成果与起止条件描述一个软件项目，说明项目管理在范围、进度、成本和质量上的作用。',
      '软件项目从需求出发，交付可以使用和验收的软件。日常运营可以不断重复，项目则要在约定的时间范围内完成具体交付。需求不明、变更频繁和技术不确定都会影响计划。',
      '案例：校园讲座系统本期必须支持报名与签到。如果临时加入短信通知，先评估它对范围、成本和测试的影响，再决定是否纳入本期交付。',
      '自查：列出这个案例中的两项交付成果，为每项写一句可以现场核对的验收条件。',
    ],
  },
  {
    title: '项目启动与项目确立',
    starter: '在项目启动时，先和主要干系人确认问题、目标及预期收益。',
    file: '2-项目初始--项目确立.ppt',
    description: '确定项目目标与边界，分析干系人并形成初始立项方案。',
    content: [
      '学习目标：将业务问题转化为可验收的目标，描述项目范围、主要干系人和启动时需要确认的事项。',
      '启动阶段需要确认为什么开展这个项目、交付什么、谁有权确认结果，以及团队有哪些约束。可行性分析可以从技术、经济和运行条件入手，再结合项目风险作出决策。',
      '案例：开发校园讲座系统之前，先与活动组织者确认签到规则，与学生核对报名流程，与学校管理方确认账号及数据接口。将共识记录在立项说明中。',
      '自查：为案例写一句项目目标，列出三个干系人和他们各自关心的问题。',
    ],
  },
  {
    title: '项目生命周期',
    starter: '项目生命周期描述项目从启动到收尾经历的阶段。',
    file: '3-项目初始-生存期.ppt',
    description: '比较预测型与增量交付，按需求、风险和反馈条件选择模型。',
    content: [
      '学习目标：解释软件生存期模型组织开发活动的方式，并根据项目条件选择适用模型。',
      '需求明确且验收边界稳定时，可以提前规划阶段和交付物。采用增量交付时，把功能划分为能验收的批次，每批完成设计、实现和测试，然后根据反馈继续推进。',
      '案例：校园讲座系统可以先交付活动发布和报名，再交付签到与统计。报名记录是签到的前置条件，因此需要先约定两部分的数据接口。',
      '自查：给案例安排两个增量，分别写出主要功能、依赖条件和验收方式。',
    ],
  },
];

const questions = [
  [0, 'single', '下列哪项最适合视为一个软件项目？',
    ['每周重复执行服务器巡检', '在学期前交付校园讲座报名与签到系统', '每天回复系统使用咨询'], [1],
    '项目有明确目标、生命周期和独特交付成果。巡检和咨询属于持续运营。'],
  [1, 'boolean', '项目启动时应明确主要干系人和验收责任人。',
    ['正确', '错误'], [0], '尽早确认各方职责和验收人，有助于统一项目目标及决策方式。'],
  [2, 'multiple', '下列哪些做法符合增量交付？',
    ['先交付可以使用的报名功能并验收', '每一个增量都开展功能测试', '把所有功能留到最后，期间不给用户任何可用成果'],
    [0, 1], '增量开发强调分批形成可用交付物，并在每个增量中检查结果。'],
  [2, 'short', '为校园讲座系统安排两个增量。说明它们之间的依赖，并为第二个增量写一条可验证的验收标准。',
    [], '先发布讲座和报名；再实现签到和统计。签到读取报名名单。验收示例：仅允许已报名学生签到，重复签到时人数只增加一次。',
    '答案应包含两个有边界的增量、明确的数据或功能依赖，以及一条能现场验证的验收标准。'],
];

async function importDemo(db, sourceDirectory) {
  const resources = await Promise.all(lessons.map(async (lesson) => {
    const bytes = readFileSync(resolve(sourceDirectory, lesson.file));
    if (!(await validateMaterial(lesson.file, bytes))) throw new Error('无法验证课件 ' + lesson.file);
    return bytes;
  }));
  return transaction(db, () => {
    if (!db.prepare('SELECT 1 FROM courses WHERE id=1').get()) throw new Error('请先初始化课程数据库。');
    const ids = [];
    const findChapter = db.prepare('SELECT id,content FROM chapters WHERE course_id=1 AND title=? ORDER BY id LIMIT 1');
    const addChapter = db.prepare('INSERT INTO chapters(course_id,title,description,content,position) VALUES (1,?,?,?,?) RETURNING id');
    const addMaterial = db.prepare("INSERT INTO materials(chapter_id,name,extension,data) VALUES (?,?,'ppt',?)");
    const importKey = 'e5a00000-0000-4000-8000-000000000001';
    const imported = db.prepare('SELECT 1 FROM assignments WHERE course_id=1 AND request_key=?').get(importKey);
    for (const [index, lesson] of lessons.entries()) {
      const chapter = findChapter.get(lesson.title) ?? addChapter.get(lesson.title, lesson.description, lesson.content.join('\n\n'), index + 1);
      if (!imported && (chapter.content === '' || chapter.content?.startsWith(lesson.starter))) {
        db.prepare('UPDATE chapters SET description=?,content=? WHERE id=?')
          .run(lesson.description, lesson.content.join('\n\n'), chapter.id);
      }
      if (!db.prepare('SELECT 1 FROM materials WHERE chapter_id=? AND name=?').get(chapter.id, lesson.file)) {
        addMaterial.run(chapter.id, lesson.file, resources[index]);
      }
      ids.push(chapter.id);
    }
    if (!imported) {
      db.prepare(`INSERT INTO assignments(course_id,title,instructions,deadline,max_score,request_key) VALUES (1,?,?,?,100,?)`).run(
        '专题作业 · 校园讲座系统立项说明',
        '拟写一份校园讲座报名与签到系统的立项说明。\n\n1. 明确项目目标、范围及至少两项可验收的成果（30 分）。\n2. 识别三类干系人并说明各自关注点（30 分）。\n3. 给出两个开发增量，写明前后依赖和验收方式（40 分）。\n\n可提交正文，或上传 PDF、DOC、DOCX、TXT。此作业用于课程演示。',
        Date.now() + 30 * 86400000, importKey,
      );
    }
    const examKey = 'e5a00000-0000-4000-8000-000000000002';
    if (!db.prepare('SELECT 1 FROM exams WHERE course_id=1 AND request_key=?').get(examKey)) {
      const exam = db.prepare("INSERT INTO exams(course_id,title,published_at,request_key,allow_retake,score_rule) VALUES (1,?,?,?,1,'highest') RETURNING id")
        .get('单元测验 · 项目启动与生存期', Date.now(), examKey);
      const addQuestion = db.prepare(`INSERT INTO questions(course_id,kind,difficulty,prompt,choices,answer,explanation,chapter_id)
        VALUES (1,?,?,?,?,?,?,?) RETURNING id`);
      for (const [index, [chapter, kind, prompt, choices, answer, explanation]] of questions.entries()) {
        const difficulty = kind === 'short' ? 'medium' : 'easy';
        const { id } = addQuestion.get(kind, difficulty, prompt, JSON.stringify(choices), JSON.stringify(answer), explanation, ids[chapter]);
        const snapshot = { id, kind, difficulty, prompt, choices, answer, explanation,
          chapter_id: ids[chapter], chapter_title: lessons[chapter].title };
        db.prepare('INSERT INTO exam_items(exam_id,position,question_id,snapshot) VALUES (?,?,?,?)').run(exam.id, index + 1, id, JSON.stringify(snapshot));
      }
    }
  });
}

const directory = process.argv[2] ?? fileURLToPath(new URL('../../../', import.meta.url));
const db = openDatabase();
try {
  migrate(db);
  await importDemo(db, directory);
  console.log('课程资料已导入：3 份课件、1 份专题作业、1 份混合试卷。');
  console.log(databasePath);
} finally {
  db.close();
}
