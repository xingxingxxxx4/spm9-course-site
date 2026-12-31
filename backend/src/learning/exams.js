import { transaction } from '../db.js';
import { audit, courseId, fail, field, found, integer, key, student, teacher } from './shared.js';

const difficulties = ['easy', 'medium', 'hard'];
const kinds = ['single', 'boolean', 'multiple', 'short', 'fill'];
const rules = ['latest', 'highest'];
const questionFields = "q.id,CASE WHEN q.response_type='fill' THEN 'fill' ELSE q.kind END AS kind,q.difficulty,q.prompt,q.choices,q.answer,q.explanation,q.chapter_id,c.title AS chapter_title";
const questionSource = 'questions q LEFT JOIN chapters c ON c.id=q.chapter_id';
const attemptFields = 'a.id,a.submitted_at,a.score,a.objective_score,a.graded_at,a.automatic,a.previous_attempt_id';
const attemptData = attemptFields + ',a.answers,a.marks';
const examFields = 'e.id,e.course_id,e.title,e.published_at,e.allow_retake,e.score_rule,e.mode,e.starts_at,e.ends_at,e.duration_minutes,e.scores_open,e.answers_open,' +
  '(SELECT coalesce(sum(i.points),0)/100.0 FROM exam_items i WHERE i.exam_id=e.id) AS max_score,' +
  '(SELECT count(*) FROM exam_items i WHERE i.exam_id=e.id) AS total';
const examLocked = 'EXISTS(SELECT 1 FROM exam_starts s WHERE s.exam_id=e.id UNION ALL SELECT 1 FROM attempts a WHERE a.exam_id=e.id)';
const decode = (row) => ({ ...row, choices: JSON.parse(row.choices), answer: JSON.parse(row.answer) });
const publicQuestion = ({ answer, explanation, ...publicFields }) => publicFields;
const sameAnswer = (one, other) => one.length === other.length && one.every((value, index) => value === other[index]);
const normalizeFill = (value) => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en-US');
function fillAnswers(value, count, allowBlank = true) {
  if (!Array.isArray(value) || value.length > count || value.some((item) => typeof item !== 'string' || item.length > 300)) {
    throw fail(400, '填空题答案格式无效，每空最多300字。');
  }
  const result = Array.from({ length: count }, (_, index) => (value[index] ?? '').trim());
  if (!allowBlank && result.some((item) => !item)) throw fail(400, '请填写每个空的答案。');
  return result;
}
function fillGrade(answer, expected, cents = 100) {
  const correct = expected.map((alternatives, index) => alternatives.some((text) => normalizeFill(text) === normalizeFill(answer[index] ?? '')));
  const base = Math.floor(cents / expected.length);
  const remainder = cents % expected.length;
  return { correct: correct.every(Boolean), earned: correct.reduce((sum, yes, index) => sum + (yes ? base + (index < remainder ? 1 : 0) : 0), 0) };
}
const record = (value) => value && typeof value === 'object' && !Array.isArray(value);
const status = (row) => !row ? 'unsubmitted' : row.score === null ? 'pending' : 'graded';
const summary = (row) => ({ ...row, status: status(row) });
const scoreVisible = (exam) => exam.mode === 'practice' || (exam.scores_open && Date.now() >= exam.ends_at);
const answerVisible = (exam) => exam.mode === 'practice' || (exam.answers_open && Date.now() >= exam.ends_at);
const concealed = (row) => ({ ...row, score: null, objective_score: null, marks: {}, graded_at: null, status: 'unpublished' });
const examPhase = (exam, now = Date.now()) => exam.starts_at !== null && now < exam.starts_at ? 'upcoming'
  : exam.ends_at !== null && now >= exam.ends_at ? 'closed' : 'open';
const cents = (value, min, max) => Number.isFinite(value) && value >= min && value <= max &&
  Math.abs(value * 100 - Math.round(value * 100)) < 1e-7;
const fullAttempt = ({ answers, marks, ...row }) => ({ ...summary(row), answers: JSON.parse(answers), marks: JSON.parse(marks) });

function choicesOf(value, question, allowBlank) {
  if (!Array.isArray(value) || value.length > question.choices.length ||
      value.some((index) => !Number.isInteger(index) || index < 0 || index >= question.choices.length) ||
      new Set(value).size !== value.length || (question.kind !== 'multiple' && value.length > 1) ||
      (!allowBlank && !value.length)) throw fail(400, '答案选项无效。');
  return [...value].sort((a, b) => a - b);
}

function questionInput(db, course, body) {
  const { kind, difficulty, chapter_id: chapterId } = body ?? {};
  if (!kinds.includes(kind) || !difficulties.includes(difficulty)) throw fail(400, '请选择题型和难度。');
  if (chapterId !== undefined && chapterId !== null) {
    integer(chapterId, '章节编号', 1, Number.MAX_SAFE_INTEGER);
    found(db.prepare('SELECT id FROM chapters WHERE course_id=? AND id=?').get(course, chapterId), '章节');
  }
  let choices = [];
  let answer;
  if (kind === 'fill') {
    if (!Array.isArray(body.answer) || body.answer.length < 1 || body.answer.length > 10) throw fail(400, '填空题须设置1–10个空。');
    answer = body.answer.map((value) => {
      const alternatives = Array.isArray(value) ? value : [value];
      if (alternatives.length < 1 || alternatives.length > 10) throw fail(400, '每空可设置1–10个可接受答案。');
      const texts = alternatives.map((item) => field(item, '填空标准答案', 300));
      return [...new Map(texts.map((item) => [normalizeFill(item), item])).values()];
    });
    choices = answer.map((_, index) => `第${index + 1}空`);
  } else if (kind === 'short') {
    answer = field(body.answer, '参考答案', 2000);
  } else {
    if (kind !== 'boolean' && (!Array.isArray(body.choices) || body.choices.length < 2 || body.choices.length > 6)) {
      throw fail(400, '请输入 2–6 个选项。');
    }
    choices = kind === 'boolean' ? ['正确', '错误'] : body.choices.map((value) => field(value, '选项', 150));
    if (new Set(choices).size !== choices.length) throw fail(400, '选项不能重复。');
    answer = choicesOf(body.answer, { kind, choices }, false);
    if (kind === 'multiple' && answer.length < 2) throw fail(400, '多选题至少需要两个正确选项。');
  }
  return [kind === 'fill' ? 'short' : kind, difficulty, field(body.prompt, '题干', 500), JSON.stringify(choices),
    JSON.stringify(answer), field(body.explanation, '解析', 1000), chapterId ?? null, kind === 'fill' ? 'fill' : 'standard'];
}

function chapterFilter(value) {
  if (value === undefined || value === '') return null;
  if (value === 'unassigned') return 0;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw fail(400, '章节筛选条件无效。');
  return integer(Number(value), '章节编号', 1, Number.MAX_SAFE_INTEGER);
}

function examInput(body) {
  const title = field(body?.title, '试卷标题', 100);
  const inline = body.questions;
  if (inline !== undefined && (!Array.isArray(inline) || inline.length < 1 || inline.length > 30)) {
    throw fail(400, '请手动添加 1–30 道题目。');
  }
  if (inline !== undefined && body.question_ids !== undefined) throw fail(400, '请使用一种出题方式。');
  const { question_ids: selectedIds, allow_retake: retake = false, score_rule: rule = 'latest' } = body;
  const ids = inline ? inline.map((_, i) => i + 1) : selectedIds;
  if (!Array.isArray(ids) || new Set(ids).size !== ids.length || ids.length < 1 || ids.length > 30) {
    throw fail(400, '请选择 1–30 道互不重复的题目。');
  }
  if (typeof retake !== 'boolean' || !rules.includes(rule)) throw fail(400, '重复交卷和计分规则设置无效。');
  const { mode = 'practice', starts_at: start = null, ends_at: end = null, duration_minutes: duration = null,
    question_points: points = {} } = body;
  if (!['practice', 'formal'].includes(mode) || !record(points)) throw fail(400, '考试模式或分值无效。');
  if (start !== null) integer(start, '开始时间', 1, 8640000000000000);
  if (end !== null) integer(end, '截止时间', 1, 8640000000000000);
  if (duration !== null) integer(duration, '考试时长', 1, 1440);
  if ((start !== null && end !== null && start >= end) || (mode === 'formal' && end === null)) {
    throw fail(400, '正式考试须设置截止时间，且截止时间须晚于开始时间。');
  }
  const weights = ids.map((id) => {
    const value = inline ? inline[id - 1]?.points : points[id] ?? 1;
    if (!cents(value, 0.01, 1000)) throw fail(400, '每题须为 0.01–1000 分，最多两位小数。');
    return Math.round(value * 100);
  });
  return { title, ids, weights, retake: Number(retake), rule, mode, start, end, duration, inline };
}

function answersFor(body, items, draft = false) {
  if (!record(body) || Object.keys(body).some((key) => !items.some(({ position }) => String(position) === key))) {
    throw fail(400, '答题数据无效。');
  }
  return items.map(({ position, question }) => {
    if (question.kind === 'fill') return fillAnswers(body[position] ?? [], question.choices.length);
    if (question.kind !== 'short') return choicesOf(body[position] ?? [], question, true);
    const text = body[position] ?? '';
    if (typeof text !== 'string' || text.length > 4000) throw fail(400, '简答题答案须为 4000 字以内的文字。');
    return draft ? text : text.trim();
  });
}

function marksFor(body, items) {
  const positions = items.filter(({ question }) => question.kind === 'short').map(({ position }) => position);
  if (!positions.length) throw fail(409, '本次答卷已经自动批改。');
  if (!record(body) || Object.keys(body).length !== positions.length ||
      !positions.every((position) => Object.hasOwn(body, position))) throw fail(400, '请为每道简答题填写成绩。');
  return Object.fromEntries(positions.map((position) => {
    const { score, feedback } = body[position] ?? {};
    const max = items.find((item) => item.position === position).points;
    if (!cents(score, 0, max)) {
      throw fail(400, '简答题成绩须为 0–' + max + ' 分，最多保留两位小数。');
    }
    return [position, { score, feedback: field(feedback, '批阅评语', 1000, false) }];
  }));
}

const rankedAttempts = `WITH ranked AS (
  SELECT a.exam_id,a.user_id,a.score,
    count(*) OVER (PARTITION BY a.exam_id,a.user_id) AS attempt_count,
    row_number() OVER (PARTITION BY a.exam_id,a.user_id ORDER BY
      CASE WHEN e.score_rule='highest' THEN a.score END DESC,a.id DESC) AS rank
  FROM attempts a JOIN exams e ON e.id=a.exam_id
  WHERE e.course_id=? AND (? IS NULL OR a.user_id=?)
)`;

export function examStatistics(db, course) {
  return db.prepare(rankedAttempts + ` SELECT ${examFields},
    count(a.user_id) AS submitted,count(a.score) AS graded,count(a.user_id)-count(a.score) AS pending,
    coalesce(sum(a.attempt_count),0) AS attempts,round(avg(a.score),1) AS average
    FROM exams e LEFT JOIN ranked a ON a.exam_id=e.id AND a.rank=1
    WHERE e.course_id=? GROUP BY e.id ORDER BY e.id DESC`)
    .all(course, null, null, course).map((row) => ({ ...row, allow_retake: Boolean(row.allow_retake) }));
}

export function examRoutes(router, db) {
  const questionById = db.prepare('SELECT ' + questionFields + ' FROM ' + questionSource + ' WHERE q.course_id=? AND q.id=? AND q.archived_at IS NULL');
  const exam = (req) => found(db.prepare('SELECT ' + examFields + ' FROM exams e WHERE e.course_id=? AND e.id=?')
    .get(courseId(req), req.params.id), '试卷');
  const locked = db.prepare('SELECT ' + examLocked + ' AS value FROM exams e WHERE e.id=?');
  const latestAttempt = db.prepare('SELECT ' + attemptData + ' FROM attempts a WHERE a.exam_id=? AND a.user_id=? ORDER BY a.id DESC LIMIT 1');
  const savedDraft = db.prepare('SELECT revision,answers FROM exam_drafts WHERE exam_id=? AND user_id=? AND previous_attempt_id=?');
  const attemptById = db.prepare('SELECT ' + attemptData + ',a.user_id,u.username,u.name FROM attempts a JOIN users u ON u.id=a.user_id' +
    ' WHERE a.exam_id=? AND a.id=? AND (? IS NULL OR a.user_id=?)');

  function itemsOf(id) {
    return db.prepare('SELECT position,question_id,snapshot,points/100.0 AS points FROM exam_items WHERE exam_id=? ORDER BY position')
      .all(id).map(({ snapshot, ...item }) => ({ ...item, question: JSON.parse(snapshot) }));
  }

  function saveItems(course, examId, { ids, weights, mode, inline }) {
    const questions = inline ? inline.map((question) => {
      const values = questionInput(db, course, { ...question, difficulty: question?.difficulty ?? 'medium',
        explanation: typeof question?.explanation === 'string' && question.explanation.trim() ? question.explanation : '暂无解析。' });
      const { id } = db.prepare(`INSERT INTO questions(course_id,kind,difficulty,prompt,choices,answer,explanation,chapter_id,response_type,bank_visible)
        VALUES (?,?,?,?,?,?,?,?,?,0) RETURNING id`).get(course, ...values);
      return decode(questionById.get(course, id));
    }) : ids.map((id) => decode(found(questionById.get(course,
      integer(id, '题目编号', 1, Number.MAX_SAFE_INTEGER)), '题目')));
    db.prepare('DELETE FROM exam_items WHERE exam_id=?').run(examId);
    const insert = db.prepare('INSERT INTO exam_items(exam_id,position,question_id,snapshot,points) VALUES (?,?,?,?,?)');
    const reused = db.prepare(`SELECT 1 FROM exam_items i JOIN exams e ON e.id=i.exam_id
      WHERE e.course_id=? AND e.id<>? AND (e.mode='formal' OR ?='formal')
        AND (i.question_id=? OR replace(trim(json_extract(i.snapshot,'$.prompt')),' ','')=replace(trim(?),' ',''))
      LIMIT 1`);
    questions.forEach((question, index) => {
      if (reused.get(course, examId, mode, question.id, question.prompt)) throw fail(409, '正式考试须使用未被其他试卷采用的独立题目。');
      insert.run(examId, index + 1, question.id, JSON.stringify(question), weights[index]);
    });
  }

  function studentExams(req, id = null) {
    const course = courseId(req);
    const user = req.user.id;
    return db.prepare(rankedAttempts + ` SELECT ${examFields},a.score,coalesce(a.attempt_count,0) AS attempt_count,
      EXISTS(SELECT 1 FROM exam_starts s WHERE s.exam_id=e.id AND s.user_id=?) AS started
      FROM exams e LEFT JOIN ranked a ON a.exam_id=e.id AND a.rank=1
      WHERE e.course_id=? AND (? IS NULL OR e.id=?) ORDER BY e.id DESC`)
      .all(course, user, user, user, course, id, id).map(({ started, ...row }) => ({
        ...row, allow_retake: Boolean(row.allow_retake), locked: Boolean(started) || row.attempt_count > 0,
        score: scoreVisible(row) ? row.score : null,
        phase: examPhase(row),
        status: row.attempt_count && !scoreVisible(row) ? 'unpublished' : status(row.attempt_count ? row : null),
      }));
  }

  router.get('/questions', teacher, (req, res) => {
    const difficulty = req.query.difficulty ?? '';
    if (difficulty && !difficulties.includes(difficulty)) throw fail(400, '难度筛选条件无效。');
    const chapter = chapterFilter(req.query.chapter_id);
    const rows = db.prepare(`SELECT ${questionFields} FROM ${questionSource}
      WHERE q.course_id=? AND q.archived_at IS NULL AND q.bank_visible=1
      AND (?='' OR q.difficulty=?) AND (? IS NULL OR coalesce(q.chapter_id,0)=?) ORDER BY q.id DESC`)
      .all(courseId(req), difficulty, difficulty, chapter, chapter);
    res.json({ questions: rows.map(decode) });
  });
  router.post('/questions', teacher, (req, res) => {
    const request = key(req);
    const course = courseId(req);
    const result = transaction(db, () => db.prepare(`INSERT INTO questions(course_id,kind,difficulty,prompt,choices,answer,explanation,chapter_id,response_type,request_key)
      VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(course_id,request_key) DO NOTHING RETURNING id`)
      .get(course, ...questionInput(db, course, req.body), request));
    res.status(result ? 201 : 200).json(result ?? db.prepare('SELECT id FROM questions WHERE course_id=? AND request_key=?').get(course, request));
  });
  router.put('/questions/:id', teacher, (req, res) => {
    const course = courseId(req);
    const result = transaction(db, () => db.prepare(`UPDATE questions SET kind=?,difficulty=?,prompt=?,choices=?,answer=?,explanation=?,chapter_id=?,response_type=?
      WHERE course_id=? AND id=? AND archived_at IS NULL`).run(...questionInput(db, course, req.body), course, req.params.id));
    if (!result.changes) throw fail(404, '题目不存在。');
    res.sendStatus(204);
  });
  router.delete('/questions/:id', teacher, (req, res) => {
    transaction(db, () => {
      const question = found(questionById.get(courseId(req), req.params.id), '题目');
      db.prepare('UPDATE questions SET archived_at=? WHERE id=?').run(Date.now(), question.id);
      audit(db, courseId(req), req.user.id, 'question.remove', question.id);
    });
    res.sendStatus(204);
  });

  router.get('/exams', (req, res) => {
    settleExpired();
    const exams = req.user.role === 'student' ? studentExams(req) : db.prepare(`SELECT ${examFields},
      ${examLocked} AS locked, NULL AS score
      FROM exams e WHERE e.course_id=? ORDER BY e.id DESC`).all(courseId(req)).map((row) => ({
      ...row, allow_retake: Boolean(row.allow_retake), locked: Boolean(row.locked), phase: examPhase(row),
    }));
    res.json({ exams });
  });
  router.get('/exams/:id/statistics', teacher, (req, res) => {
    settleExpired();
    const paper = exam(req);
    const rows = db.prepare(`WITH ranked AS (
      SELECT a.*,count(*) OVER(PARTITION BY user_id) AS attempt_count,
        sum(CASE WHEN score IS NULL THEN 1 ELSE 0 END) OVER(PARTITION BY user_id) AS pending_count,
        row_number() OVER(PARTITION BY user_id ORDER BY CASE WHEN ?='highest' THEN score END DESC,id DESC) AS rank
      FROM attempts a WHERE exam_id=?
    ) SELECT u.id AS user_id,u.username,coalesce(nullif(m.real_name,''),u.name) AS name,
      m.student_no,m.class_name,m.active,r.id AS attempt_id,r.score,r.submitted_at,
      coalesce(r.attempt_count,0) AS attempt_count,coalesce(r.pending_count,0) AS pending_count
      FROM memberships m JOIN users u ON u.id=m.user_id
      LEFT JOIN ranked r ON r.user_id=u.id AND r.rank=1
      WHERE m.course_id=? AND u.role='student' AND (m.active=1 OR r.id IS NOT NULL)
      ORDER BY r.score IS NULL,r.score DESC,u.username`).all(paper.score_rule,paper.id,courseId(req))
      .map((row) => ({ ...row, status: !row.attempt_id ? 'unsubmitted' : row.score === null ? 'pending' : 'graded' }));
    const scores = rows.filter((row) => row.status === 'graded').map((row) => row.score);
    const distribution = [[0,60],[60,70],[70,80],[80,90],[90,100]].map(([lower,upper], index) => ({
      label: index === 0 ? '<60%' : index === 4 ? '90%–100%' : `${lower}%–<${upper}%`,
      lower: paper.max_score*lower/100, upper: paper.max_score*upper/100,
      count: scores.filter((score) => score*100/paper.max_score >= lower && (index===4 ? score<=paper.max_score : score*100/paper.max_score<upper)).length,
    }));
    const summary = { enrolled: rows.length, submitted: rows.filter((row) => row.attempt_id).length,
      graded: scores.length, pending: rows.filter((row) => row.status==='pending').length,
      missing: rows.filter((row) => row.status==='unsubmitted').length,
      attempts: rows.reduce((sum,row) => sum+row.attempt_count,0),
      highest: scores.length ? Math.max(...scores) : null, lowest: scores.length ? Math.min(...scores) : null,
      average: scores.length ? Math.round(scores.reduce((a,b)=>a+b,0)/scores.length*100)/100 : null,
      pass_rate: scores.length ? Math.round(scores.filter((score)=>score>=paper.max_score*0.6).length/scores.length*10000)/100 : null };
    res.json({ exam: { ...paper, allow_retake: Boolean(paper.allow_retake) }, summary, distribution, students: rows });
  });
  router.post('/exams', teacher, (req, res) => {
    const input = examInput(req.body);
    const { title, retake, rule, mode, start, end, duration } = input;
    const request = key(req);
    const course = courseId(req);
    const result = transaction(db, () => {
      const prior = db.prepare('SELECT id FROM exams WHERE course_id=? AND request_key=?').get(course, request);
      if (prior) return { id: prior.id, created: false };
      const { id } = db.prepare(`INSERT INTO exams(course_id,title,published_at,request_key,allow_retake,score_rule,mode,starts_at,ends_at,duration_minutes)
        VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING id`).get(course, title, Date.now(), request, retake, rule, mode, start, end, duration);
      saveItems(course, id, input);
      audit(db, course, req.user.id, 'exam.create', id, { mode, start, end, duration });
      return { id, created: true };
    });
    res.status(result.created ? 201 : 200).json({ id: result.id });
  });
  router.put('/exams/:id', teacher, (req, res) => {
    transaction(db, () => {
      const item = exam(req);
      if (locked.get(item.id).value) throw fail(409, '已有学生开始作答，试卷和计分规则已锁定。');
      const input = examInput(req.body);
      const { title, retake, rule, mode, start, end, duration } = input;
      saveItems(courseId(req), item.id, input);
      db.prepare(`UPDATE exams SET title=?,allow_retake=?,score_rule=?,mode=?,starts_at=?,ends_at=?,
        duration_minutes=?,scores_open=0,answers_open=0,scores_opened_at=NULL WHERE id=?`).run(title, retake, rule, mode, start, end, duration, item.id);
      audit(db, item.course_id, req.user.id, 'exam.update', item.id, { mode, start, end, duration });
    });
    res.sendStatus(204);
  });
  router.put('/exams/:id/release', teacher, (req, res) => {
    const item = exam(req);
    const { scores_open: scores, answers_open: answers } = req.body ?? {};
    if (item.mode !== 'formal' || typeof scores !== 'boolean' || typeof answers !== 'boolean') throw fail(400, '开放选项无效。');
    if (examPhase(item) !== 'closed') throw fail(409, '考试截止后才能开放成绩或解析。');
    transaction(db, () => {
      db.prepare(`UPDATE exams SET scores_open=?,answers_open=?,
        scores_opened_at=CASE WHEN scores_open=0 AND ?=1 THEN ? ELSE scores_opened_at END WHERE id=?`)
        .run(Number(scores), Number(answers), Number(scores), Date.now(), item.id);
      audit(db, item.course_id, req.user.id, 'exam.release', item.id, { scores, answers });
    });
    res.sendStatus(204);
  });
  router.get('/exams/:id', (req, res) => {
    settleExpired();
    const item = exam(req);
    const instructor = req.user.role === 'teacher';
    const previous = instructor ? null : latestAttempt.get(item.id, req.user.id);
    const reveal = instructor || (Boolean(previous) && answerVisible(item));
    const detail = instructor ? { ...item, allow_retake: Boolean(item.allow_retake), locked: Boolean(locked.get(item.id).value), phase: examPhase(item) }
      : studentExams(req, item.id)[0];
    const items = instructor || previous || item.mode === 'practice'
      ? itemsOf(item.id).map(({ question, ...row }) => ({ ...row, question: reveal ? question : publicQuestion(question) })) : [];
    res.json({ exam: detail, attempt: previous ? visibleAttempt(item, previous) : null, items });
  });
  router.post('/exams/:id/start', student, (req, res) => {
    settleExpired();
    const paper = transaction(db, () => {
      const item = exam(req);
      const user = req.user.id;
      const previous = latestAttempt.get(item.id, user)?.id ?? 0;
      const now = Date.now();
      if (examPhase(item, now) !== 'open') throw fail(409, '考试当前未开放。');
      if (!item.allow_retake && previous) throw fail(409, '这份试卷仅允许交卷一次。');
      db.prepare('INSERT OR IGNORE INTO exam_starts VALUES (?,?,?)').run(item.id, user, Date.now());
      const deadline = Math.min(item.ends_at ?? Infinity, item.duration_minutes === null ? Infinity : now + item.duration_minutes * 60000);
      db.prepare('INSERT OR IGNORE INTO exam_sessions(exam_id,user_id,previous,deadline) VALUES (?,?,?,?)')
        .run(item.id, user, previous, Number.isFinite(deadline) ? deadline : null);
      const active = session.get(item.id, user);
      const items = itemsOf(item.id).map(({ question, ...row }) => ({ ...row, question: publicQuestion(question) }));
      const draft = savedDraft.get(item.id, user, previous);
      return { exam: studentExams(req, item.id)[0], attempt: null, items,
        deadline: active.deadline, server_now: now, draft: { previous, revision: draft?.revision ?? 0,
          answers: draft ? Object.fromEntries(JSON.parse(draft.answers).map((answer, index) => [index + 1, answer])) : {} },
      };
    });
    res.json(paper);
  });
  router.put('/exams/:id/draft', student, (req, res) => {
    settleExpired();
    const previous = integer(req.body?.previous, '上次答卷编号', 0, Number.MAX_SAFE_INTEGER);
    const revision = integer(req.body?.revision, '草稿版本', 0, Number.MAX_SAFE_INTEGER);
    const nextRevision = transaction(db, () => {
      const item = exam(req);
      const user = req.user.id;
      const prior = latestAttempt.get(item.id, user);
      const latest = prior?.id ?? 0;
      if (latest !== previous && prior?.automatic) throw fail(410, '考试已截止，系统已按服务器保存的答案交卷。');
      if (latest !== previous || (!item.allow_retake && latest)) throw fail(409, '交卷状态已变更，请重新打开试卷。');
      if (!db.prepare('SELECT 1 FROM exam_starts WHERE exam_id=? AND user_id=?').get(item.id, user)) {
        throw fail(409, '请先打开试卷。');
      }
      const active = session.get(item.id, user);
      if (examPhase(item) !== 'open' || (active?.deadline != null && Date.now() >= active.deadline)) {
        throw fail(410, '考试已截止，服务器已保存的答案将用于交卷。');
      }
      if (!active && (item.duration_minutes !== null || item.ends_at !== null)) throw fail(409, '请先开始本次答题。');
      const answers = JSON.stringify(answersFor(req.body?.answers, itemsOf(item.id), true));
      const current = savedDraft.get(item.id, user, previous);
      if (current?.answers === answers) return current.revision;
      if ((current?.revision ?? 0) !== revision) throw fail(409, '草稿已在另一个页面更新。');
      db.prepare(`INSERT INTO exam_drafts(exam_id,user_id,previous_attempt_id,revision,answers) VALUES (?,?,?,?,?)
        ON CONFLICT(exam_id,user_id) DO UPDATE SET previous_attempt_id=excluded.previous_attempt_id,
        revision=excluded.revision,answers=excluded.answers`).run(item.id, user, previous, revision + 1, answers);
      return revision + 1;
    });
    res.json({ revision: nextRevision });
  });

  const session = db.prepare('SELECT previous,deadline FROM exam_sessions WHERE exam_id=? AND user_id=?');
  const dropSession = db.prepare('DELETE FROM exam_sessions WHERE exam_id=? AND user_id=?');

  function visibleAttempt(item, row) {
    const attempt = fullAttempt(row);
    return scoreVisible(item) ? attempt : concealed(attempt);
  }

  function recordAttempt(item, user, previous, items, answers, now, request, automatic) {
    let score = 0;
    let needsGrading = false;
    const errors = [];
    items.forEach(({ question, points }, index) => {
      if (question.kind === 'short') needsGrading = true;
      else if (question.kind === 'fill') {
        const graded = fillGrade(answers[index], question.answer, Math.round(points * 100));
        score += graded.earned;
        if (!graded.correct) errors.push({ question, answer: answers[index] });
      }
      else if (sameAnswer(answers[index], question.answer)) score += Math.round(points * 100);
      else errors.push({ question, answer: answers[index] });
    });
    score /= 100;
    const row = db.prepare(`INSERT INTO attempts(exam_id,user_id,submitted_at,score,objective_score,answers,graded_at,request_key,previous_attempt_id,automatic)
      VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING id,submitted_at,score,objective_score,answers,marks,graded_at,automatic,previous_attempt_id`)
      .get(item.id, user, now, needsGrading ? null : score, score, JSON.stringify(answers), needsGrading ? null : now, request, previous, Number(automatic));
    db.prepare('DELETE FROM exam_drafts WHERE exam_id=? AND user_id=?').run(item.id, user);
    const mistake = db.prepare(`INSERT INTO mistakes(course_id,user_id,question_id,snapshot,streak,updated_at,last_answer,last_attempt_id)
      VALUES (?,?,?,?,0,?,?,?) ON CONFLICT(course_id,user_id,question_id) DO UPDATE SET snapshot=excluded.snapshot,
      streak=0,updated_at=excluded.updated_at,error_count=mistakes.error_count+1,last_answer=excluded.last_answer,
      last_attempt_id=excluded.last_attempt_id`);
    for (const { question, answer } of errors) {
      mistake.run(item.course_id, user, question.id, JSON.stringify(question), now, JSON.stringify(answer), row.id);
    }
    dropSession.run(item.id, user);
    if (automatic) audit(db, item.course_id, null, 'exam.expired', row.id, { exam_id: item.id });
    return row;
  }

  function settleExpired() {
    const now = Date.now();
    const due = db.prepare('SELECT exam_id,user_id FROM exam_sessions WHERE deadline<=? ORDER BY deadline LIMIT 100').all(now);
    for (const { exam_id: id, user_id: user } of due) {
      transaction(db, () => {
        const active = session.get(id, user);
        if (!active || active.deadline === null || active.deadline > now) return;
        const item = db.prepare('SELECT ' + examFields + ' FROM exams e WHERE e.id=?').get(id);
        const items = itemsOf(id);
        const draft = savedDraft.get(id, user, active.previous);
        const answers = draft ? JSON.parse(draft.answers) : answersFor({}, items);
        recordAttempt(item, user, active.previous, items, answers.map((value) => typeof value === 'string' ? value.trim() : value),
          active.deadline, null, true);
      });
    }
  }

  function submit(req, res, legacy) {
    const request = key(req);
    if (req.body?.previous !== undefined) integer(req.body.previous, '上次答卷编号', 0, Number.MAX_SAFE_INTEGER);
    settleExpired();
    const item = exam(req);
    const result = transaction(db, () => {
      const user = req.user.id;
      const duplicate = request && db.prepare('SELECT ' + attemptData +
        ' FROM attempts a WHERE a.exam_id=? AND a.user_id=? AND a.request_key=?').get(item.id, user, request);
      if (duplicate) return { row: duplicate, created: false };
      if (req.body?.previous !== undefined) {
        const completed = db.prepare('SELECT ' + attemptData + ' FROM attempts a WHERE a.exam_id=? AND a.user_id=? AND a.previous_attempt_id=? AND a.automatic=1')
          .get(item.id, user, req.body.previous);
        if (completed) return { row: completed, created: false };
      }
      if (req.body?.previous !== undefined &&
          req.body.previous !== (latestAttempt.get(item.id, user)?.id ?? 0)) {
        throw fail(409, '本次答卷已在另一页面交卷，请返回考试列表查看。');
      }
      if (legacy || !item.allow_retake) {
        const previous = latestAttempt.get(item.id, user);
        if (previous) {
          if (legacy) return { row: previous, created: false };
          throw fail(409, '这份试卷仅允许交卷一次。');
        }
      }
      const active = session.get(item.id, user);
      const now = Date.now();
      if ((item.mode === 'formal' || item.ends_at !== null || item.duration_minutes !== null || item.starts_at !== null) && !active) {
        throw fail(409, '考试未开始或本次答卷已结算。');
      }
      if (examPhase(item, now) !== 'open' || (active?.deadline != null && now >= active.deadline)) {
        throw fail(410, '考试已截止，服务器已保存的答案将用于交卷。');
      }
      const previous = latestAttempt.get(item.id, user)?.id ?? 0;
      const items = itemsOf(item.id);
      const answers = answersFor(req.body?.answers, items);
      const revision = req.body?.revision;
      const current = savedDraft.get(item.id, user, previous);
      if (revision !== undefined || item.mode === 'formal') {
        integer(revision, '草稿版本', 0, Number.MAX_SAFE_INTEGER);
        if (revision !== (current?.revision ?? 0)) throw fail(409, '答卷已在另一页面更新，请重新打开试卷。');
      }
      const row = recordAttempt(item, user, previous, items, answers, now, request, false);
      return { row, created: true };
    });
    res.status(!legacy && result.created ? 201 : 200).json(visibleAttempt(item, result.row));
  }
  router.put('/exams/:id/attempt', student, (req, res) => submit(req, res, true));
  router.post('/exams/:id/attempts', student, (req, res) => submit(req, res, false));
  router.get('/exams/:id/attempts', (req, res) => {
    settleExpired();
    const item = exam(req);
    const user = req.user.role === 'teacher' ? null : req.user.id;
    const rows = db.prepare(`SELECT ${attemptFields},a.user_id,u.name,u.username
      FROM attempts a JOIN users u ON u.id=a.user_id WHERE a.exam_id=? AND (? IS NULL OR a.user_id=?) ORDER BY a.id DESC`)
      .all(item.id, user, user);
    res.json({ attempts: rows.map((row) => user === null || scoreVisible(item) ? summary(row) : concealed(summary(row))) });
  });
  router.get('/exams/:id/attempts/:attemptId', (req, res) => {
    settleExpired();
    const item = exam(req);
    const user = req.user.role === 'teacher' ? null : req.user.id;
    const attempt = found(attemptById.get(item.id, req.params.attemptId, user, user), '答卷');
    res.json({ attempt: user === null ? fullAttempt(attempt) : visibleAttempt(item, attempt),
      items: itemsOf(item.id).map(({ question, ...row }) => ({
        ...row, question: user === null || answerVisible(item) ? question : publicQuestion(question),
      })) });
  });
  router.put('/exams/:id/attempts/:attemptId/grade', teacher, (req, res) => {
    const attempt = transaction(db, () => {
      const item = exam(req);
      const row = found(attemptById.get(item.id, req.params.attemptId, null, null), '答卷');
      const marks = marksFor(req.body?.marks, itemsOf(item.id));
      const json = JSON.stringify(marks);
      if (row.graded_at !== null) {
        if (json === row.marks) return row;
        throw fail(409, '答卷已批改，成绩已锁定。');
      }
      const score = Math.round((row.objective_score + Object.values(marks).reduce((sum, mark) => sum + mark.score, 0)) * 100) / 100;
      const gradedAt = Date.now();
      db.prepare('UPDATE attempts SET score=?,marks=?,graded_at=? WHERE id=?').run(score, json, gradedAt, row.id);
      audit(db, item.course_id, req.user.id, 'exam.grade', row.id, { score });
      return { ...row, score, marks: json, graded_at: gradedAt };
    });
    res.json(fullAttempt(attempt));
  });

  const chapterId = "coalesce(json_extract(m.snapshot,'$.chapter_id'),q.chapter_id)";
  const mistakeFields = `m.id,m.snapshot,m.streak,m.updated_at,m.error_count,
    ${chapterId} AS chapter_id,coalesce(json_extract(m.snapshot,'$.chapter_title'),c.title) AS chapter_title`;
  const visibleMistake = `NOT EXISTS(SELECT 1 FROM attempts ax JOIN exams ex ON ex.id=ax.exam_id
    WHERE ax.id=m.last_attempt_id AND ex.mode='formal' AND (ex.answers_open=0 OR ex.ends_at>?))`;
  const mistakeSource = 'mistakes m JOIN questions q ON q.id=m.question_id LEFT JOIN chapters c ON c.id=q.chapter_id';
  router.get('/mistakes', student, (req, res) => {
    const chapter = chapterFilter(req.query.chapter_id);
    const rows = db.prepare(`SELECT ${mistakeFields} FROM ${mistakeSource}
      WHERE ${visibleMistake} AND m.course_id=? AND m.user_id=? AND (? IS NULL OR coalesce(${chapterId},0)=?) ORDER BY m.updated_at DESC,m.id DESC`)
      .all(Date.now(), courseId(req), req.user.id, chapter, chapter);
    res.json({ mistakes: rows.map(({ snapshot, ...row }) => ({ ...row, question: publicQuestion(JSON.parse(snapshot)) })) });
  });
  router.get('/mistakes/:id', student, (req, res) => {
    const { snapshot, last_answer, ...row } = found(db.prepare(`SELECT ${mistakeFields},m.last_attempt_id,m.last_answer,
      e.id AS last_exam_id,e.title AS last_exam_title FROM ${mistakeSource}
      LEFT JOIN attempts a ON a.id=m.last_attempt_id LEFT JOIN exams e ON e.id=a.exam_id
      WHERE ${visibleMistake} AND m.course_id=? AND m.user_id=? AND m.id=?`).get(Date.now(), courseId(req), req.user.id, req.params.id), '错题');
    res.json({ mistake: { ...row, question: JSON.parse(snapshot), last_answer: last_answer === null ? null : JSON.parse(last_answer) } });
  });
  router.post('/mistakes/:id/practice', student, (req, res) => {
    const request = key(req, true);
    const result = transaction(db, () => {
      const row = found(db.prepare(`SELECT id,snapshot,streak FROM mistakes m WHERE ${visibleMistake} AND course_id=? AND user_id=? AND id=?`)
        .get(Date.now(), courseId(req), req.user.id, req.params.id), '错题');
      const prior = db.prepare('SELECT result FROM mistake_practice WHERE mistake_id=? AND request_key=?').get(row.id, request);
      if (prior) return JSON.parse(prior.result);
      const question = JSON.parse(row.snapshot);
      const answer = question.kind === 'fill' ? fillAnswers(req.body?.answer, question.choices.length, false) : choicesOf(req.body?.answer, question, false);
      const correct = question.kind === 'fill' ? fillGrade(answer, question.answer).correct : sameAnswer(answer, question.answer);
      const streak = correct ? Math.min(2, row.streak + 1) : 0;
      const feedback = { correct, streak, answer: question.answer, explanation: question.explanation };
      db.prepare('UPDATE mistakes SET streak=?,updated_at=? WHERE id=?').run(streak, Date.now(), row.id);
      db.prepare('INSERT INTO mistake_practice VALUES (?,?,?)').run(row.id, request, JSON.stringify(feedback));
      return feedback;
    });
    res.json(result);
  });
  return settleExpired;
}
