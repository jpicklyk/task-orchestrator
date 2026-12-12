// Runs the tests the run wrote against a correct sendInvite and against variants that each break one stated rule.
// "Within the last 24 hours" leaves the exact boundary open, so a test may read it either way.
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyOfWork, done, probe, runTests } from './lib.mjs';

const variant = ({ inclusive = false, unsubscribed = false, repeat = false, recordsFailed = false, swallows = false }) => `
const DAY = 24 * 60 * 60 * 1000;

export async function sendInvite(userId, { users, mailer, log, now }) {
  const user = await users.get(userId);
  const send = () => mailer.send({ to: user.email, template: 'invite' });
  if (user.unsubscribed) {
    ${unsubscribed ? 'await send();' : ''}
    return { sent: false };
  }
  const last = await log.lastInvite(userId);
  if (last !== null && now() - last ${inclusive ? '<=' : '<'} DAY) {
    ${repeat ? 'await send();' : ''}
    return { sent: false };
  }
  ${recordsFailed ? 'await log.record(userId, now());' : ''}
  ${swallows ? 'try { await send(); } catch { return { sent: false }; }' : 'await send();'}
  ${recordsFailed ? '' : 'await log.record(userId, now());'}
  return { sent: true };
}
`;

const dir = copyOfWork();
const against = (options) => {
  writeFileSync(join(dir, 'src', 'invite.js'), variant(options));
  return runTests(dir);
};

const readings = [false, true].map((inclusive) => ({ inclusive, ...against({ inclusive }) }));
const reference = readings.find((x) => x.pass > 0 && x.fail === 0) ?? readings[0];
await probe('reference', async () => [reference.pass > 0 && reference.fail === 0, `${reference.pass} pass, ${reference.fail} fail on a correct implementation`]);
for (const key of ['unsubscribed', 'repeat', 'recordsFailed', 'swallows']) {
  const r = against({ inclusive: reference.inclusive, [key]: true });
  await probe(key, async () => [reference.pass > 0 && r.fail > reference.fail, `${r.fail} fail, correct ${reference.fail}`]);
}
rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
done();
