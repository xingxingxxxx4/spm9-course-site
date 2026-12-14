ALTER TABLE chapters ADD COLUMN content TEXT NOT NULL DEFAULT '';

CREATE TABLE user_avatars (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL CHECK (media_type IN ('image/png', 'image/jpeg', 'image/webp')),
  data BLOB NOT NULL CHECK (length(data) BETWEEN 1 AND 2097152),
  updated_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO memberships(course_id,user_id)
SELECT c.id,u.id FROM courses c CROSS JOIN users u
WHERE c.id=1 AND u.role='student';

PRAGMA user_version = 4;
