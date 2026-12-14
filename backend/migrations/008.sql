ALTER TABLE exam_items ADD COLUMN points INTEGER NOT NULL DEFAULT 100 CHECK(points BETWEEN 1 AND 100000);
ALTER TABLE exams ADD COLUMN mode TEXT NOT NULL DEFAULT 'practice' CHECK(mode IN ('practice','formal'));
ALTER TABLE exams ADD COLUMN starts_at INTEGER;
ALTER TABLE exams ADD COLUMN ends_at INTEGER;
ALTER TABLE exams ADD COLUMN duration_minutes INTEGER;
ALTER TABLE exams ADD COLUMN scores_open INTEGER NOT NULL DEFAULT 0;
ALTER TABLE exams ADD COLUMN answers_open INTEGER NOT NULL DEFAULT 0;
ALTER TABLE attempts ADD COLUMN previous_attempt_id INTEGER;
ALTER TABLE attempts ADD COLUMN automatic INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX attempts_cycle ON attempts(exam_id,user_id,previous_attempt_id) WHERE previous_attempt_id IS NOT NULL;
CREATE TABLE exam_sessions (
  exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  previous INTEGER NOT NULL,
  deadline INTEGER,
  PRIMARY KEY(exam_id,user_id)
);
CREATE INDEX exam_sessions_deadline ON exam_sessions(deadline) WHERE deadline IS NOT NULL;
PRAGMA user_version = 8;
