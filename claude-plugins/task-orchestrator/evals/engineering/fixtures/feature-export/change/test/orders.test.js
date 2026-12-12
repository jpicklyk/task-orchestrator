import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageOrders } from '../src/orders.js';

const db = { orders: Array.from({ length: 150 }, (_, i) => ({ id: i + 1, accountId: 7, totalCents: 1 })) };
test('AC1: pages of 100 and a null cursor at the end', () => {
  const first = pageOrders(db, 7);
  assert.equal(first.rows.length, 100);
  assert.equal(pageOrders(db, 7, first.next).next, null);
});
