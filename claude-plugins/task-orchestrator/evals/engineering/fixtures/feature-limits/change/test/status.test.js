import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limitsFor } from '../src/status.js';
import { memoryStore } from '../src/store.js';

test('AC1: the limits and what is left', () => {
  assert.deepEqual(limitsFor('u', memoryStore(), 'd'), { maxBytes: 10485760, maxPerDay: 20, left: 20 });
});
