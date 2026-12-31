ALTER TABLE courses ADD COLUMN textbook TEXT NOT NULL DEFAULT '';
ALTER TABLE courses ADD COLUMN objectives TEXT NOT NULL DEFAULT '';
ALTER TABLE courses ADD COLUMN assessment TEXT NOT NULL DEFAULT '';
CREATE TABLE content_imports (
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  pack TEXT NOT NULL,
  imported_at INTEGER NOT NULL,
  summary TEXT NOT NULL,
  PRIMARY KEY(course_id,pack)
);
PRAGMA user_version = 10;
