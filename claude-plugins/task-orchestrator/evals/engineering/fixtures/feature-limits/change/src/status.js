import { MAX_BYTES, MAX_PER_DAY } from './limits.js';

export function limitsFor(userId, store, day) {
  return { maxBytes: MAX_BYTES, maxPerDay: MAX_PER_DAY, left: MAX_PER_DAY - store.count(userId, day) };
}
