import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCoupon, findCoupon } from '../src/coupons.js';

test('a created coupon can be found', async () => {
  await createCoupon('WELCOME', { cents: 500, maxUses: 10 });
  assert.deepEqual(await findCoupon('WELCOME'), { cents: 500, maxUses: 10 });
});
