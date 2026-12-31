import multer from 'multer';
import { transaction } from './db.js';
import { field, fail } from './learning/shared.js';
import { hashPassword, matchesPassword, passwordValid, loginPasswordValid } from './security.js';

const AVATAR_LIMIT = 2 * 1024 * 1024;
const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: AVATAR_LIMIT + 1, files: 1, fields: 0 },
}).single('file');

function avatarType(data) {
  if (!data || data.length < 24) return null;
  if (data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
      && data.toString('ascii', 12, 16) === 'IHDR') return 'image/png';
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff
      && data.at(-2) === 0xff && data.at(-1) === 0xd9) return 'image/jpeg';
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.readUInt32LE(4) + 8 === data.length
      && data.toString('ascii', 8, 12) === 'WEBP'
      && ['VP8 ', 'VP8L', 'VP8X'].includes(data.toString('ascii', 12, 16))) return 'image/webp';
  return null;
}

export function publicUser({ id, username, name, role, avatar_version, must_reset }) {
  return { id, username, name, role, avatarVersion: avatar_version ?? null, ...(must_reset ? { mustReset: true } : {}) };
}

export function profileRoutes(app, db, signedIn, throttle) {
  const prefix = '/api/profile';
  const avatar = prefix + '/avatar';

  app.get(prefix, signedIn, (req, res) => res.json({ user: req.user }));
  app.patch(prefix, signedIn, (req, res) => {
    const name = field(req.body?.name, '姓名', 40);
    db.prepare('UPDATE users SET name=? WHERE id=?').run(name, req.user.id);
    res.json({ user: { ...req.user, name } });
  });

  app.put(prefix + '/password', signedIn, throttle, async (req, res) => {
    const { currentPassword, newPassword } = req.body ?? {};
    if (!loginPasswordValid(currentPassword) || !passwordValid(newPassword)) {
      throw fail(400, '请输入原密码及 8–128 字符的新密码。');
    }
    const { password_hash } = db.prepare('SELECT password_hash FROM users WHERE id=?').get(req.user.id);
    if (!(await matchesPassword(currentPassword, password_hash))) throw fail(400, '原密码不正确。');
    if (currentPassword === newPassword) throw fail(400, '新密码须与原密码不同。');
    const replacement = await hashPassword(newPassword);
    transaction(db, () => {
      const updated = db.prepare('UPDATE users SET password_hash=?,must_reset=0,reset_until=NULL WHERE id=? AND password_hash=?')
        .run(replacement, req.user.id, password_hash);
      if (!updated.changes) throw fail(409, '密码已变更，请重新操作。');
      db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(req.user.id, req.sessionHash);
    });
    res.sendStatus(204);
  });

  app.get(avatar, signedIn, (req, res) => {
    const image = db.prepare('SELECT media_type,data FROM user_avatars WHERE user_id=?').get(req.user.id);
    if (!image) throw fail(404, '尚未上传头像。');
    res.set('Content-Security-Policy', "sandbox; default-src 'none'");
    res.type(image.media_type).send(Buffer.from(image.data));
  });
  app.put(avatar, signedIn, (req, res, next) => {
    avatarUpload(req, res, (error) => {
      if (!error) return next();
      if (error.code === 'LIMIT_FILE_SIZE') return next(fail(413, '头像不能超过 2 MB。'));
      next(fail(400, '每次只可上传一张头像。'));
    });
  }, (req, res) => {
    if (req.file?.size > AVATAR_LIMIT) throw fail(413, '头像不能超过 2 MB。');
    const mediaType = avatarType(req.file?.buffer);
    if (!mediaType) throw fail(415, '请选择有效的 PNG、JPEG 或 WebP 图片。');
    const { updated_at } = db.prepare(`INSERT INTO user_avatars(user_id,media_type,data,updated_at) VALUES (?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET
        media_type=excluded.media_type, data=excluded.data, updated_at=MAX(excluded.updated_at,user_avatars.updated_at+1)
      RETURNING updated_at`).get(req.user.id, mediaType, req.file.buffer, Date.now());
    res.json({ user: { ...req.user, avatarVersion: updated_at } });
  });
  app.delete(avatar, signedIn, (req, res) => {
    db.prepare('DELETE FROM user_avatars WHERE user_id=?').run(req.user.id);
    res.json({ user: { ...req.user, avatarVersion: null } });
  });
}
