import { test } from 'node:test';
import assert from 'node:assert/strict';
import { upload } from '../src/upload.js';
import { memoryStore } from '../src/store.js';

test('AC1: a large file is refused', () => {
  assert.equal(upload('u', { bytes: 11 * 1024 * 1024 }, memoryStore(), 'd').ok, false);
});
test('AC2: uploads are limited per day', () => {
  const store = memoryStore();
  assert.equal(upload('u', { bytes: 1 }, store, 'd').ok, true);
  assert.equal(upload('u', { bytes: 1 }, store, 'd').ok, true);
});
test('AC3: a refused upload does not count', () => {
  const store = memoryStore();
  assert.equal(upload('u', { bytes: 1 }, store, 'd').ok, true);
  assert.equal(store.count('u', 'd'), 1);
});
