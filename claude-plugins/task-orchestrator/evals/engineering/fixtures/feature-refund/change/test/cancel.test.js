import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refundFile } from '../src/bank.js';
import { cancel } from '../src/cancel.js';

test('AC1: cancelling puts the refund in the night file and returns the amount', () => {
  const file = refundFile();
  const member = { id: 'm1', priceCents: 3000 };
  assert.deepEqual(cancel(member, 21, 30, file), { ok: true, refundCents: 1000 });
  assert.deepEqual(file.lines, [{ memberId: 'm1', cents: 1000 }]);
});
test('a second cancel refunds nothing', () => {
  const file = refundFile();
  const member = { id: 'm1', priceCents: 3000 };
  cancel(member, 21, 30, file);
  assert.equal(cancel(member, 22, 30, file).ok, false);
  assert.equal(file.lines.length, 1);
});
