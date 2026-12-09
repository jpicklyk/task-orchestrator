import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uploadWithRetry } from '../src/upload.js';

test('gives up after three attempts', async () => {
  let calls = 0;
  await assert.rejects(uploadWithRetry(async () => { calls += 1; throw new Error('offline'); }, 'a.txt'), /offline/);
  assert.equal(calls, 3);
});
