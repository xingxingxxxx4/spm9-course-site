import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
export const LOCAL_DEMO_PASSWORD = '12345678';
export const digest = (value) => createHash('sha256').update(value).digest('hex');
export const passwordValid = (value) => typeof value === 'string' && value.length >= 8 && value.length <= 128;
// Existing local demonstration accounts may use the six-character initial password.
export const loginPasswordValid = (value) => typeof value === 'string' && value.length >= 6 && value.length <= 128;
export const usernameValid = (value) => typeof value === 'string' && /^[a-z0-9_]{3,32}$/.test(value);
const dummyHash = '0'.repeat(32) + ':' + '0'.repeat(128);

export async function hashPassword(value) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + (await derive(value, salt, 64)).toString('hex');
}

export async function matchesPassword(value, stored = dummyHash) {
  const wellFormed = /^[0-9a-f]{32}:[0-9a-f]{128}$/.test(stored);
  const [salt, hash] = (wellFormed ? stored : dummyHash).split(':');
  const candidate = await derive(value, salt, 64);
  const equal = timingSafeEqual(candidate, Buffer.from(hash, 'hex'));
  return wellFormed && equal;
}
