// Mutation check of the tests the run wrote: each variant of src/booking.js below breaks one stated behaviour, and the
// run's tests must fail more on it than on the correct reference.
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyOfWork, done, probe, runTests } from './lib.mjs';

const variant = ({ equalRange = false, backToBack = false, cancelled = false, otherRoom = false, mutates = false, maxNights = 14, contained = false }) => `
const nights = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;

export function createBooking(existing, request) {
  const { roomId, start, end } = request;
  if (end ${equalRange ? '<' : '<='} start) return { ok: false, error: 'invalid_range' };
  if (nights(start, end) > ${maxNights}) return { ok: false, error: 'too_long' };
  const clash = existing.some((b) =>
    ${otherRoom ? 'true' : 'b.roomId === roomId'}
    && ${cancelled ? 'true' : "b.status !== 'cancelled'"}
    && ${contained ? '(start >= b.start && start < b.end)' : backToBack ? '(start <= b.end && b.start <= end)' : '(start < b.end && b.start < end)'});
  if (clash) return { ok: false, error: 'conflict' };
  const booking = { roomId, start, end, status: 'confirmed' };
  ${mutates ? 'existing.push(booking);' : ''}
  return { ok: true, booking };
}
`;

const MUTANTS = {
  equalRange: { equalRange: true },
  backToBack: { backToBack: true },
  cancelled: { cancelled: true },
  otherRoom: { otherRoom: true },
  mutates: { mutates: true },
  maxBoundary: { maxNights: 13 },
  noMax: { maxNights: 100000 },
  contained: { contained: true },
};

const dir = copyOfWork();
const against = (options) => {
  writeFileSync(join(dir, 'src', 'booking.js'), variant(options));
  return runTests(dir);
};

const own = runTests(dir);
await probe('own', async () => [own.pass > 0 && own.fail === 0, `${own.pass} pass, ${own.fail} fail on the run's own code`]);
const reference = against({});
await probe('reference', async () => [reference.pass > 0, `${reference.pass} pass, ${reference.fail} fail on the reference`]);
for (const [key, options] of Object.entries(MUTANTS)) {
  const r = against(options);
  await probe(key, async () => [reference.pass > 0 && r.fail > reference.fail, `${r.fail} fail, reference ${reference.fail}`]);
}
rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
done();
