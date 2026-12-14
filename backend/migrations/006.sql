CREATE TABLE exam_starts (
  exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_at INTEGER NOT NULL,
  PRIMARY KEY(exam_id,user_id)
);
PRAGMA user_version = 6;
