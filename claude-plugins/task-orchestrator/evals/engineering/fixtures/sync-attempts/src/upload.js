import { MAX_ATTEMPTS } from './config.js';

export async function uploadWithRetry(put, file) {
  let failure;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      return await put(file);
    } catch (e) {
      failure = e;
    }
  }
  throw failure;
}
