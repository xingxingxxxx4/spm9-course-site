CREATE TABLE exam_drafts (
  exam_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  previous_attempt_id INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  answers TEXT NOT NULL,
  PRIMARY KEY (exam_id,user_id),
  FOREIGN KEY (exam_id,user_id) REFERENCES exam_starts(exam_id,user_id) ON DELETE CASCADE
);
PRAGMA user_version = 7;
