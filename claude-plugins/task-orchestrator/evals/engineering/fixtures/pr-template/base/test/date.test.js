import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isoDay } from '../src/date.js';

test('formats a day', () => {
  assert.equal(isoDay(new Date('2024-03-05T10:00:00Z')), '2024-03-05');
});
