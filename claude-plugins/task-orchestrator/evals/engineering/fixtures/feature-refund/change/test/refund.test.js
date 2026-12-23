import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refundCents } from '../src/refund.js';

test('AC1: the days from the cancelling day to the end of the month', () => {
  assert.equal(refundCents(3000, 21, 30), 1000);
  assert.equal(refundCents(3000, 1, 30), 3000);
  assert.equal(refundCents(3100, 31, 31), 100);
});
