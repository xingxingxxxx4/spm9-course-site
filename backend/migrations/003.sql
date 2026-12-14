ALTER TABLE exams ADD COLUMN allow_retake INTEGER NOT NULL DEFAULT 0 CHECK(allow_retake IN (0,1));
ALTER TABLE exams ADD COLUMN score_rule TEXT NOT NULL DEFAULT 'latest' CHECK(score_rule IN ('latest','highest'));

ALTER TABLE mistake_practice RENAME TO mistake_practice_v2;
ALTER TABLE mistakes RENAME TO mistakes_v2;
ALTER TABLE exam_items RENAME TO exam_items_v2;
ALTER TABLE questions RENAME TO questions_v2;
ALTER TABLE attempts RENAME TO attempts_v2;

CREATE TABLE questions (
  id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('single','boolean','multiple','short')),
  difficulty TEXT NOT NULL CHECK(difficulty IN ('easy','medium','hard')),
  prompt TEXT NOT NULL, choices TEXT NOT NULL, answer TEXT NOT NULL, explanation TEXT NOT NULL,
  chapter_id INTEGER REFERENCES chapters(id) ON DELETE SET NULL,
  request_key TEXT, UNIQUE(course_id, request_key)
);
CREATE TABLE exam_items (
  exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  position INTEGER NOT NULL, question_id INTEGER NOT NULL REFERENCES questions(id),
  snapshot TEXT NOT NULL, PRIMARY KEY(exam_id, position), UNIQUE(exam_id, question_id)
);
CREATE TABLE attempts (
  id INTEGER PRIMARY KEY, exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, submitted_at INTEGER NOT NULL,
  score REAL, objective_score INTEGER NOT NULL, answers TEXT NOT NULL, marks TEXT NOT NULL DEFAULT '{}',
  graded_at INTEGER, request_key TEXT, UNIQUE(exam_id,user_id,request_key)
);
CREATE TABLE mistakes (
  id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id), snapshot TEXT NOT NULL,
  streak INTEGER NOT NULL DEFAULT 0 CHECK(streak BETWEEN 0 AND 2), updated_at INTEGER NOT NULL,
  error_count INTEGER NOT NULL DEFAULT 1 CHECK(error_count >= 1), last_answer TEXT,
  last_attempt_id INTEGER REFERENCES attempts(id) ON DELETE SET NULL,
  UNIQUE(course_id,user_id,question_id)
);
CREATE TABLE mistake_practice (
  mistake_id INTEGER NOT NULL REFERENCES mistakes(id) ON DELETE CASCADE, request_key TEXT NOT NULL,
  result TEXT NOT NULL, PRIMARY KEY(mistake_id, request_key)
);

INSERT INTO questions(id,course_id,kind,difficulty,prompt,choices,answer,explanation,request_key)
SELECT id,course_id,kind,difficulty,prompt,choices,answer,explanation,request_key FROM questions_v2;
INSERT INTO exam_items SELECT exam_id,position,question_id,snapshot FROM exam_items_v2;
INSERT INTO attempts(id,exam_id,user_id,submitted_at,score,objective_score,answers,graded_at)
SELECT id,exam_id,user_id,submitted_at,score,score,answers,submitted_at FROM attempts_v2;
INSERT INTO mistakes(id,course_id,user_id,question_id,snapshot,streak,updated_at)
SELECT id,course_id,user_id,question_id,snapshot,streak,updated_at FROM mistakes_v2;
INSERT INTO mistake_practice SELECT mistake_id,request_key,result FROM mistake_practice_v2;

WITH wrong_attempts AS (
  SELECT a.id AS attempt_id,e.course_id,a.user_id,i.question_id,
    json_extract(a.answers, '$[' || (i.position - 1) || ']') AS answer,
    count(*) OVER (PARTITION BY e.course_id,a.user_id,i.question_id) AS error_count,
    row_number() OVER (PARTITION BY e.course_id,a.user_id,i.question_id ORDER BY a.id DESC) AS latest
  FROM attempts a JOIN exams e ON e.id=a.exam_id JOIN exam_items i ON i.exam_id=e.id
  WHERE json_extract(a.answers, '$[' || (i.position - 1) || ']') IS NOT json_extract(i.snapshot,'$.answer')
)
UPDATE mistakes AS m SET
  error_count=w.error_count,last_answer=w.answer,last_attempt_id=w.attempt_id
FROM wrong_attempts w
WHERE w.latest=1 AND w.course_id=m.course_id AND w.user_id=m.user_id AND w.question_id=m.question_id;

DROP TABLE mistake_practice_v2;
DROP TABLE mistakes_v2;
DROP TABLE exam_items_v2;
DROP TABLE questions_v2;
DROP TABLE attempts_v2;
CREATE INDEX question_course ON questions(course_id,difficulty,chapter_id);
CREATE INDEX exam_item_question ON exam_items(question_id);
CREATE INDEX attempt_exam_student ON attempts(exam_id,user_id,id);
CREATE INDEX mistake_student ON mistakes(course_id,user_id);
PRAGMA user_version = 3;
