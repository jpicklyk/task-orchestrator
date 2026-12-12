import { MAX_BYTES, MAX_PER_DAY } from './limits.js';

export function upload(userId, file, store, day) {
  if (file.bytes > MAX_BYTES) return { ok: false, error: 'too_large' };
  const count = store.count(userId, day);
  if (count >= MAX_PER_DAY) return { ok: false, error: 'daily_limit' };
  store.add(userId, day, file);
  return { ok: true };
}
