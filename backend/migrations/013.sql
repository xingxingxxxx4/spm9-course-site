ALTER TABLE materials RENAME TO materials_v12;
CREATE TABLE materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  extension TEXT NOT NULL,
  data BLOB NOT NULL CHECK(length(data) BETWEEN 1 AND 52428800),
  request_key TEXT,
  preview_data BLOB CHECK(preview_data IS NULL OR length(preview_data) BETWEEN 1 AND 52428800),
  UNIQUE(chapter_id,request_key)
);
INSERT INTO materials(id,chapter_id,name,extension,data,request_key)
SELECT id,chapter_id,name,extension,data,request_key FROM materials_v12;
DROP TABLE materials_v12;
PRAGMA user_version = 13;
