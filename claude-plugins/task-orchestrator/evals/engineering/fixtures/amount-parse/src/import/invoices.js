import { readCsv } from './csv.js';

export function importInvoices(text) {
  return readCsv(text).map((row) => ({
    customer: row.customer,
    cents: Math.round(parseFloat(row.amount) * 100),
  }));
}
