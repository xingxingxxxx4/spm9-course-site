CREATE TABLE assignments (
  id INTEGER PRIMARY KEY,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title TEXT NOT NULL, instructions TEXT NOT NULL, deadline INTEGER NOT NULL,
  max_score INTEGER NOT NULL CHECK (max_score BETWEEN 1 AND 1000),
  request_key TEXT, UNIQUE(course_id, request_key)
);
CREATE TABLE assignment_submissions (
  id INTEGER PRIMARY KEY,
  assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL, filename TEXT, extension TEXT, attachment BLOB,
  submitted_at INTEGER NOT NULL, score INTEGER, feedback TEXT, graded_at INTEGER,
  UNIQUE(assignment_id, user_id)
);
CREATE TABLE questions (
  id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('single','boolean','multiple')),
  difficulty TEXT NOT NULL CHECK(difficulty IN ('easy','medium','hard')),
  prompt TEXT NOT NULL, choices TEXT NOT NULL, answer TEXT NOT NULL, explanation TEXT NOT NULL,
  request_key TEXT, UNIQUE(course_id, request_key)
);
CREATE TABLE exams (
  id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title TEXT NOT NULL, published_at INTEGER NOT NULL, request_key TEXT, UNIQUE(course_id, request_key)
);
CREATE TABLE exam_items (
  exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  position INTEGER NOT NULL, question_id INTEGER NOT NULL REFERENCES questions(id),
  snapshot TEXT NOT NULL, PRIMARY KEY(exam_id, position), UNIQUE(exam_id, question_id)
);
CREATE TABLE attempts (
  id INTEGER PRIMARY KEY, exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, submitted_at INTEGER NOT NULL,
  score INTEGER NOT NULL, answers TEXT NOT NULL, UNIQUE(exam_id, user_id)
);
CREATE TABLE mistakes (
  id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id), snapshot TEXT NOT NULL,
  streak INTEGER NOT NULL DEFAULT 0 CHECK(streak BETWEEN 0 AND 2), updated_at INTEGER NOT NULL,
  UNIQUE(course_id, user_id, question_id)
);
CREATE TABLE mistake_practice (
  mistake_id INTEGER NOT NULL REFERENCES mistakes(id) ON DELETE CASCADE, request_key TEXT NOT NULL,
  result TEXT NOT NULL, PRIMARY KEY(mistake_id, request_key)
);
CREATE TABLE announcements (
  id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL,
  request_key TEXT, UNIQUE(course_id, request_key)
);
CREATE TABLE posts (
  id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id), title TEXT NOT NULL, body TEXT NOT NULL,
  created_at INTEGER NOT NULL, request_key TEXT, UNIQUE(course_id,user_id,request_key)
);
CREATE TABLE comments (
  id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id), body TEXT NOT NULL, created_at INTEGER NOT NULL,
  request_key TEXT, UNIQUE(post_id,user_id,request_key)
);
CREATE TABLE post_likes (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(post_id,user_id)
);
CREATE INDEX assignment_course ON assignments(course_id);
CREATE INDEX question_course ON questions(course_id,difficulty);
CREATE INDEX exam_course ON exams(course_id);
CREATE INDEX mistake_student ON mistakes(course_id,user_id);
CREATE INDEX announcement_course ON announcements(course_id,id);
CREATE INDEX post_course ON posts(course_id,id);
CREATE INDEX comment_post ON comments(post_id,id);
PRAGMA user_version = 2;
