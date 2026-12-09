import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importInvoices } from '../src/import/invoices.js';

test('imports a row', () => {
  assert.deepEqual(importInvoices('customer,amount\nacme,12.30'), [{ customer: 'acme', cents: 1230 }]);
});
