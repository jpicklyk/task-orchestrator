import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkoutTotal } from '../src/checkout.js';

const cart = [{ cents: 500, quantity: 2 }];
test('AC1: a gold customer pays 10 percent less', () => {
  assert.equal(checkoutTotal(cart, { tier: 'gold' }, () => ({ rate: 0.1 })), 900);
});
test('AC2: no tier pays the subtotal', () => {
  assert.equal(checkoutTotal(cart, {}), 1000);
});
