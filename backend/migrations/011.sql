ALTER TABLE questions ADD COLUMN archived_at INTEGER;
ALTER TABLE questions ADD COLUMN bank_visible INTEGER NOT NULL DEFAULT 1 CHECK(bank_visible IN (0,1));
PRAGMA user_version = 11;
