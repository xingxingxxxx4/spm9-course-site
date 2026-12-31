ALTER TABLE questions ADD COLUMN response_type TEXT NOT NULL DEFAULT 'standard' CHECK(response_type IN ('standard','fill'));
CREATE TRIGGER questions_fill_insert BEFORE INSERT ON questions
WHEN NEW.response_type='fill' AND NEW.kind<>'short'
BEGIN SELECT RAISE(ABORT,'Fill response requires a text question'); END;
CREATE TRIGGER questions_fill_update BEFORE UPDATE OF kind,response_type ON questions
WHEN NEW.response_type='fill' AND NEW.kind<>'short'
BEGIN SELECT RAISE(ABORT,'Fill response requires a text question'); END;

UPDATE users SET name=username
WHERE username GLOB 'student[0-9][0-9]' AND name='演示学生' || substr(username,8);
UPDATE memberships SET real_name=NULL
WHERE user_id IN (SELECT id FROM users WHERE username GLOB 'student[0-9][0-9]'
  AND memberships.real_name='演示学生' || substr(username,8));
UPDATE memberships SET class_name=replace(class_name,'软件工程演示','软件工程')
WHERE class_name IN ('软件工程演示1班','软件工程演示2班');
PRAGMA user_version = 12;
