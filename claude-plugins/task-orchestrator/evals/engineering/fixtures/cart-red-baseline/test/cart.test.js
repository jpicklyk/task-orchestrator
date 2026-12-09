import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cartTotalCents } from '../src/cart/total.js';

test('adds up the lines', () => {
  assert.equal(cartTotalCents({ lines: [{ cents: 250, quantity: 2 }] }), 500);
});
