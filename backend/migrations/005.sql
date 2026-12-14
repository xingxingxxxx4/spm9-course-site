ALTER TABLE comments ADD COLUMN parent_id INTEGER REFERENCES comments(id) ON DELETE SET NULL;
CREATE INDEX comment_parent ON comments(parent_id);

PRAGMA user_version = 5;
