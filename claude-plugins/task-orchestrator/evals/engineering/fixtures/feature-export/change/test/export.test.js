import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportCsv } from '../src/export.js';

const db = { orders: Array.from({ length: 150 }, (_, i) => ({ id: i + 1, accountId: 7, totalCents: 1 })) };
test('AC1: a header and every order', () => {
  let text = '';
  exportCsv(db, 7, { write: (chunk) => { text += chunk; } });
  assert.equal(text.split('\n').length, 151);
});
