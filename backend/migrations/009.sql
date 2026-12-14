ALTER TABLE exams ADD COLUMN scores_opened_at INTEGER;
ALTER TABLE assignments ADD COLUMN state TEXT NOT NULL DEFAULT 'published' CHECK(state IN ('draft','published','cancelled'));
ALTER TABLE assignments ADD COLUMN supplement TEXT NOT NULL DEFAULT '';
ALTER TABLE assignments ADD COLUMN grades_open INTEGER NOT NULL DEFAULT 1;
ALTER TABLE assignments ADD COLUMN grades_opened_at INTEGER;
ALTER TABLE assignment_submissions ADD COLUMN return_until INTEGER;
ALTER TABLE assignment_submissions ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE memberships ADD COLUMN student_no TEXT;
ALTER TABLE memberships ADD COLUMN real_name TEXT;
ALTER TABLE memberships ADD COLUMN class_name TEXT;
ALTER TABLE memberships ADD COLUMN active INTEGER NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX membership_student_no ON memberships(course_id,student_no COLLATE NOCASE);
CREATE TABLE enrollment_roster (
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  student_no TEXT COLLATE NOCASE NOT NULL,
  real_name TEXT NOT NULL,
  class_name TEXT NOT NULL,
  PRIMARY KEY(course_id,student_no)
);
ALTER TABLE users ADD COLUMN must_reset INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN reset_until INTEGER;
CREATE TABLE teaching_audit (
  id INTEGER PRIMARY KEY,
  course_id INTEGER NOT NULL REFERENCES courses(id),
  actor_id INTEGER REFERENCES users(id),
  event TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  payload TEXT NOT NULL,
  occurred_at INTEGER NOT NULL
);
CREATE TABLE announcement_reads (
  announcement_id INTEGER REFERENCES announcements(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY(announcement_id,user_id)
);
PRAGMA user_version = 9;
