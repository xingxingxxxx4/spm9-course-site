import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { databasePath, openDatabase, transaction } from './db.js';
import { seed } from './init.js';
import { hashPassword } from './security.js';
import { validateMaterial } from './materials.js';
import { teachingSlides, chapterText } from './teaching-slides.js';
import { textbook } from './course-pack-data.js';

export const PACK = 'provided-teaching-slides-v1';
export const DEMO_PASSWORD = '123456';
const key = (kind, index) => `c0050000-${String(kind).padStart(4, '0')}-4000-8000-${String(index).padStart(12, '0')}`;
const assessment = '按章节顺序学习，阅读课件后完成教师发布的作业与考试。\n作业要求、截止时间、满分和批改结果以教师发布内容为准。\n考试题型、分值、时长和成绩公布规则由教师设置，简答题由教师批阅。';

export function prepareManualTeaching(db, now = Date.now()) {
  if (db.prepare("SELECT 1 FROM content_imports WHERE course_id=1 AND pack='manual-teaching-v2'").get()) return;
  transaction(db, () => {
    const oldPack = db.prepare("SELECT imported_at FROM content_imports WHERE course_id=1 AND pack='spm5-original-v1'").get();
    if (oldPack) db.prepare(`DELETE FROM completions WHERE course_id=1 AND completed_at=? AND user_id IN
      (SELECT u.id FROM users u JOIN memberships m ON m.user_id=u.id WHERE m.course_id=1
      AND u.username GLOB 'student[0-9][0-9]' AND m.student_no LIKE 'DEMO2026%')`).run(oldPack.imported_at - 86400000);
    db.prepare("DELETE FROM exams WHERE course_id=1 AND request_key LIKE 'c0050000-0005-%'").run();
    db.prepare("DELETE FROM assignments WHERE course_id=1 AND request_key LIKE 'c0050000-0004-%'").run();
    const unused = "SELECT q.id FROM questions q WHERE q.course_id=1 AND q.request_key LIKE 'c0050000-0003-%' AND NOT EXISTS(SELECT 1 FROM exam_items i WHERE i.question_id=q.id)";
    db.exec(`DELETE FROM mistakes WHERE question_id IN (${unused}); DELETE FROM questions WHERE id IN (${unused});`);
    // Preserve teacher-authored papers that reused any old starter questions.
    db.prepare("UPDATE questions SET archived_at=? WHERE course_id=1 AND request_key LIKE 'c0050000-0003-%'").run(now);
    db.prepare("DELETE FROM announcements WHERE course_id=1 AND request_key LIKE 'c0050000-0007-%'").run();
    db.prepare("DELETE FROM posts WHERE course_id=1 AND request_key LIKE 'c0050000-0008-%'").run();
    db.prepare("UPDATE courses SET assessment=? WHERE id=1 AND (assessment='' OR assessment LIKE '%共7项项目作业%')").run(assessment);
    db.prepare("UPDATE courses SET description='软件项目管理课程，内容包括项目启动、范围与计划、执行控制、验收与交付。' WHERE id=1 AND description LIKE '以课程学习网站为贯穿案例%17 个单元%'").run();
    db.prepare("INSERT OR IGNORE INTO content_imports VALUES (1,'manual-teaching-v2',?,'{}')").run(now);
  });
}

async function readTeachingAssets(slide) {
  return {
    data: readFileSync(new URL('../fixtures/course-slides/' + slide.file, import.meta.url)),
    preview: readFileSync(new URL('../fixtures/course-slides/previews/' + slide.file.replace(/\.ppt$/i, '.pdf'), import.meta.url)),
  };
}
export async function enrichCourse(db, { now = Date.now(), production = process.env.NODE_ENV === 'production', assetLoader = readTeachingAssets } = {}) {
  if (production) throw new Error('本地课程初始化仅可用于本地环境。');
  prepareManualTeaching(db, now);
  const prior = db.prepare('SELECT summary FROM content_imports WHERE course_id=1 AND pack=?').get(PACK);
  if (prior) return { ...JSON.parse(prior.summary), imported: false };
  const course = db.prepare('SELECT * FROM courses WHERE id=1').get();
  if (!course) throw new Error('请先初始化课程。');
  const resources = [];
  for (const slide of teachingSlides) {
    const asset = await assetLoader(slide);
    if (asset.data.length > 50 * 1024 * 1024 || asset.preview.length > 50 * 1024 * 1024 ||
        await validateMaterial(slide.file, asset.data) !== 'ppt' || await validateMaterial('preview.pdf', asset.preview) !== 'pdf') {
      throw new Error('课件或预览无效：' + slide.file);
    }
    resources.push(asset);
  }
  const students = await Promise.all(Array.from({ length: 20 }, async (_, i) => ({
    username: `student${String(i + 1).padStart(2, '0')}`, name: `student${String(i + 1).padStart(2, '0')}`,
    number: `DEMO2026${String(i + 1).padStart(4, '0')}`, className: i < 10 ? '软件工程1班' : '软件工程2班',
    hash: await hashPassword(DEMO_PASSWORD),
  })));
  return transaction(db, () => {
    const repeated = db.prepare('SELECT summary FROM content_imports WHERE course_id=1 AND pack=?').get(PACK);
    if (repeated) return { ...JSON.parse(repeated.summary), imported: false };
    let added = 0;
    const skipped = [];
    for (const item of students) {
      if (db.prepare('SELECT 1 FROM users WHERE username=?').get(item.username)) { skipped.push(item.username); continue; }
      if (db.prepare('SELECT 1 FROM memberships WHERE course_id=1 AND student_no=? COLLATE NOCASE').get(item.number)) throw new Error(`演示学号 ${item.number} 已存在，导入已回滚。`);
      const { id } = db.prepare("INSERT INTO users(username,name,password_hash,role) VALUES (?,?,?,'student') RETURNING id").get(item.username, item.name, item.hash);
      db.prepare('INSERT INTO memberships(course_id,user_id,student_no,real_name,class_name,active) VALUES (1,?,?,?,?,1)').run(id, item.number, null, item.className);
      added++;
    }
    db.prepare("UPDATE courses SET textbook=CASE WHEN textbook='' THEN ? ELSE textbook END, objectives=CASE WHEN objectives='' THEN ? ELSE objectives END, assessment=CASE WHEN assessment='' THEN ? ELSE assessment END WHERE id=1").run(textbook, '掌握项目立项、需求与WBS、工作量和成本估算、进度与质量计划、风险与团队管理、执行控制、项目验收与复盘。', assessment);
    const previous = db.prepare('SELECT id FROM chapters WHERE course_id=1 ORDER BY position,id').all();
    db.exec('DELETE FROM materials WHERE chapter_id IN (SELECT id FROM chapters WHERE course_id=1)');
    const kept = [];
    for (const [index, slide] of teachingSlides.entries()) {
      let chapterId = previous[index]?.id;
      if (chapterId) db.prepare('UPDATE chapters SET title=?,description=?,content=?,position=? WHERE id=?')
        .run(slide.title, slide.description, chapterText(slide), index + 1, chapterId);
      else chapterId = db.prepare('INSERT INTO chapters(course_id,title,description,content,position,request_key) VALUES (1,?,?,?,?,?) RETURNING id')
        .get(slide.title, slide.description, chapterText(slide), index + 1, key(11, index + 1)).id;
      kept.push(chapterId);
      db.prepare("INSERT INTO materials(chapter_id,name,extension,data,preview_data,request_key) VALUES (?,?,'ppt',?,?,?)")
        .run(chapterId, slide.file, resources[index].data, resources[index].preview, key(12, index + 1));
    }
    for (const chapter of previous) if (!kept.includes(chapter.id)) db.prepare('DELETE FROM chapters WHERE id=? AND course_id=1').run(chapter.id);
    const summary = { chapters: teachingSlides.length, materials: resources.length, questions: 0, assignments: 0, exams: 0, students: added, skipped };
    db.prepare('INSERT INTO content_imports VALUES (1,?,?,?)').run(PACK, now, JSON.stringify(summary));
    return { ...summary, imported: true };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = openDatabase();
  try { await seed(db); console.log(JSON.stringify(await enrichCourse(db), null, 2)); console.log(databasePath); }
  finally { db.close(); }
}

