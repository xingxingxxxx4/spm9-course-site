import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
export const digest = (value) => createHash('sha256').update(value).digest('hex');
export const passwordValid = (value) => typeof value === 'string' && value.length >= 8 && value.length <= 128;
export const usernameValid = (value) => typeof value === 'string' && /^[a-z0-9_]{3,32}$/.test(value);
const dummyHash = '0'.repeat(32) + ':' + '0'.repeat(128);

export async function hashPassword(value) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + (await derive(value, salt, 64)).toString('hex');
}

export async function matchesPassword(value, stored = dummyHash) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(await derive(value, salt, 64), Buffer.from(hash, 'hex'));
}
