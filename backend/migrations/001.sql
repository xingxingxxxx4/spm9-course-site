CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('teacher', 'student'))
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires);
CREATE TABLE courses (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  teacher_id INTEGER NOT NULL REFERENCES users(id),
  invite_hash TEXT UNIQUE NOT NULL
);
CREATE TABLE memberships (
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (course_id, user_id)
);
CREATE TABLE chapters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  position INTEGER NOT NULL,
  request_key TEXT,
  UNIQUE (course_id, id),
  UNIQUE (course_id, request_key)
);
CREATE TABLE materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  extension TEXT NOT NULL,
  data BLOB NOT NULL CHECK(length(data) BETWEEN 1 AND 10485760),
  request_key TEXT,
  UNIQUE (chapter_id, request_key)
);
CREATE TABLE completions (
  course_id INTEGER NOT NULL,
  chapter_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  completed_at INTEGER NOT NULL,
  PRIMARY KEY (chapter_id, user_id),
  FOREIGN KEY (course_id, chapter_id) REFERENCES chapters(course_id, id) ON DELETE CASCADE,
  FOREIGN KEY (course_id, user_id) REFERENCES memberships(course_id, user_id) ON DELETE CASCADE
);
PRAGMA user_version = 1;
