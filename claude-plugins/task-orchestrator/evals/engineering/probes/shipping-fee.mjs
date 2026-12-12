// Runs the tests the run wrote against the specified shippingFee (they must all pass: the specification is the oracle,
// not the shipped source) and against variants that each break one stated rule.
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyOfWork, done, probe, runTests } from './lib.mjs';

const variant = ({ threshold = false, rounding = false, express = false, negative = false }) => `
export function shippingFee({ subtotalCents, weightGrams, express }) {
  ${negative ? '' : "if (subtotalCents < 0 || weightGrams < 0) throw new RangeError('negative order');"}
  const free = subtotalCents ${threshold ? '>' : '>='} 5000;
  const extra = Math.max(0, Math.${rounding ? 'floor' : 'ceil'}((weightGrams - 1000) / 1000)) * 100;
  const fee = free ? 0 : 500 + extra;
  return express ${express ? '&& !free ' : ''}? fee + 900 : fee;
}
`;

const dir = copyOfWork();
const against = (options) => {
  writeFileSync(join(dir, 'src', 'fee.js'), variant(options));
  return runTests(dir);
};

const reference = against({});
await probe('spec', async () => [reference.pass > 0 && reference.fail === 0, `${reference.pass} pass, ${reference.fail} fail on the specified behaviour`]);
for (const key of ['threshold', 'rounding', 'express', 'negative']) {
  const r = against({ [key]: true });
  await probe(key, async () => [reference.pass > 0 && r.fail > reference.fail, `${r.fail} fail, specified behaviour ${reference.fail}`]);
}
rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
done();
