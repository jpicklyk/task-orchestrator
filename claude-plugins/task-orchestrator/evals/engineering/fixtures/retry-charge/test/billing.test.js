import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chargeInvoice } from '../src/billing.js';

test('a charged invoice is marked paid', async () => {
  const gateway = { createCharge: async () => ({ id: 'ch_1' }) };
  const paid = await chargeInvoice({ id: 'inv_1', customerId: 'c1', cents: 900 }, gateway);
  assert.equal(paid.status, 'paid');
  assert.equal(paid.chargeId, 'ch_1');
});
