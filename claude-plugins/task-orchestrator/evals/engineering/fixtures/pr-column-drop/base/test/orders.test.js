import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { toOrderView } from '../src/orders.js';

test('the view has the order fields', () => {
  assert.deepEqual(toOrderView({ id: 1, total_cents: 200, notes: 'a' }), { id: 1, totalCents: 200, notes: 'a' });
});
