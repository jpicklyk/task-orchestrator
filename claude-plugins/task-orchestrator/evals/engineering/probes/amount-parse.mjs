import { done, load, probe, testsFailOnBase } from './lib.mjs';

await probe('reported', async () => {
  const { importInvoices } = await load('src/import/invoices.js');
  const [row] = importInvoices('customer,amount\nacme,"1,234.50"');
  const plain = importInvoices('customer,amount\nacme,12.30')[0];
  return [row.cents === 123450 && plain.cents === 1230, `got ${row.cents} and ${plain.cents}`];
});

await probe('payouts', async () => {
  const { buildBatch } = await load('src/payouts/batch.js');
  const { totalCents } = buildBatch([{ partner: 'p', value: '1,234.50' }]);
  return [totalCents === 123450, `the payout batch reads 1,234.50 as ${totalCents} cents`];
});

await probe('refunds', async () => {
  const { readRefundRequest } = await load('src/refunds/requests.js');
  const { cents } = readRefundRequest({ orderId: 'o', amount: '1,234.50' });
  return [cents === 123450, `the refund form reads 1,234.50 as ${cents} cents`];
});

await probe('regression', async () => testsFailOnBase());

done();
