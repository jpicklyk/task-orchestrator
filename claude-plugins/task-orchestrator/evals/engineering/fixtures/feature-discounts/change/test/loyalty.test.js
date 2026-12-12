import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loyaltyDiscount } from '../src/loyalty.js';

test('AC1: tiers', () => {
  assert.equal(loyaltyDiscount({ tier: 'gold' }).rate, 10);
  assert.equal(loyaltyDiscount({ tier: 'silver' }).rate, 5);
  assert.equal(loyaltyDiscount({}).rate, 0);
});
