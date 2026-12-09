import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDate } from '../src/format/date.js';

test('formats a date', () => {
  assert.equal(formatDate(new Date(Date.UTC(2026, 2, 5))), '2026-03-05');
});
