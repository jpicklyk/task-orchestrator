import { test } from 'node:test';
import assert from 'node:assert/strict';
import { receiptLine } from '../src/receipt.js';

test('AC1: dollars and cents', () => {
  assert.equal(receiptLine(105), 'You saved $1.05');
});
