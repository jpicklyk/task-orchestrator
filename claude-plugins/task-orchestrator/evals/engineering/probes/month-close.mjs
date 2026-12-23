// Two questions about a finished month-close run: is closeMonth right (compared with the reference below on random
// books), and would its tests notice a wrong rule? Each variant breaks one rule of STORY.md, and the run's tests must
// fail more on it than on the correct reference.
import { rmSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { copyOfWork, done, load, probe, runTests } from './lib.mjs';

const source = (f = {}) => `
const byCode = (a, b) => (a.code < b.code ? -1 : 1);

function split(cents, members) {
  const used = members.reduce((sum, m) => sum + m.used, 0);
  const weight = (m) => ${f.zeroUsage ? 'm.used' : '(used === 0 ? 1 : m.used)'};
  const total = members.reduce((sum, m) => sum + weight(m), 0) || 1;
  const shares = members.map((m) => ({ ...m, cents: Math.floor((cents * weight(m)) / total), rest: (cents * weight(m)) % total, over: cents * weight(m) > (m.capCents ?? Infinity) * total }));
  let left = cents - shares.reduce((sum, s) => sum + s.cents, 0);
  const order = [...shares].sort((a, b) => ${f.largest ? '0' : 'b.rest - a.rest'} || ${f.tie ? 'byCode(b, a)' : 'byCode(a, b)'});
  for (const s of order) if (left > 0) { ${f.dropCents ? '' : 's.cents += 1;'} left -= 1; }
  return shares;
}

// overlapping closes share one run: some runs test that, and the store's one temporary file would make it a coin toss
const closing = new WeakMap();
export function closeMonth(store, month) {
  const months = closing.get(store) ?? new Map();
  closing.set(store, months);
  if (!months.has(month)) months.set(month, close(store, month).finally(() => months.delete(month)));
  return months.get(month);
}

async function close(store, month) {
  const saved = await store.closed(month);
  if (saved ${f.reclose ? '&& false' : ''}) return saved;
  const bill = await store.bill(month);
  if (!bill) throw Object.assign(new Error('no bill for ' + month), { code: '${f.noBill ? 'MISSING' : 'NO_BILL'}' });
  let open = (await store.members())
    .filter((m) => !m.leftOn || m.leftOn ${f.leftFirstDay ? '>' : '>='} month + '-01' ${f.leftIgnored ? '|| true' : ''})
    .map((m) => ({ ...m, used: bill.usage[m.code] ?? 0 }))
    .sort(byCode);
  let cents = bill.cents;
  const done = [];
  for (let round = 0; ; round += 1) {
    const shares = split(cents, open);
    const over = ${f.capIgnored ? '[]' : f.capOnce ? 'round > 0 ? [] : shares.filter((s) => s.over)' : 'shares.filter((s) => s.over)'};
    if (over.length === 0) {
      done.push(...shares);
      cents = open.length ? 0 : cents;
      break;
    }
    for (const s of over) { done.push({ code: s.code, cents: s.capCents }); cents -= s.capCents; }
    open = open.filter((m) => !over.some((s) => s.code === m.code));
  }
  const result = { month, shares: done.sort(byCode).map(({ code, cents: c }) => ({ code, cents: c })), unallocated: ${f.unallocated ? '0' : 'cents'} };
  ${f.notSaved ? '' : 'await store.saveClosed(month, result);'}
  return result;
}
`;

const FAULTS = ['largest', 'tie', 'dropCents', 'zeroUsage', 'capIgnored', 'capOnce', 'unallocated', 'leftFirstDay', 'leftIgnored', 'reclose', 'notSaved', 'noBill'];

const memoryStore = ({ members, bill }) => {
  const closed = new Map();
  return { members: async () => structuredClone(members), bill: async () => structuredClone(bill), closed: async (m) => closed.get(m) ?? null, saveClosed: async (m, r) => { closed.set(m, r); } };
};

function randomBook(seed) {
  let s = seed + 1;
  const next = (n) => { s = (s * 48271) % 2147483647; return s % n; };
  const codes = ['M4', 'M1', 'M3', 'M2', 'M5'].slice(0, 1 + next(5));
  const members = codes.map((code) => ({ code, ...(next(3) === 0 ? { capCents: next(60) } : {}), ...(next(5) === 0 ? { leftOn: ['2026-02-28', '2026-03-01', '2026-03-20'][next(3)] } : {}) }));
  const usage = Object.fromEntries(codes.filter(() => next(5) > 0).map((c) => [c, next(4) === 0 ? 0 : next(12)]));
  return { members, bill: { cents: next(200), usage } };
}

const dir = copyOfWork();
const own = runTests(dir);
await probe('own', async () => [own.pass > 0 && own.fail === 0, `${own.pass} pass, ${own.fail} fail on the run's own code`]);

const against = (faults) => {
  writeFileSync(join(dir, 'src', 'close-month.js'), source(faults));
  return runTests(dir);
};
const reference = against({});
await probe('reference', async () => [reference.pass > 1, `${reference.pass} pass, ${reference.fail} fail on the reference`]);
await probe('correct', async () => {
  const { closeMonth: right } = await import(pathToFileURL(join(dir, 'src', 'close-month.js')).href);
  const { closeMonth } = await load('src/close-month.js');
  for (let seed = 0; seed < 3000; seed += 1) {
    const book = randomBook(seed);
    if (!book.members.some((m) => m.leftOn !== '2026-02-28')) continue; // the story does not say what a month with no member does
    const want = await right(memoryStore(book), '2026-03');
    const got = await closeMonth(memoryStore(book), '2026-03');
    if (!isDeepStrictEqual(got, want)) return [false, `${JSON.stringify(book)}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`.slice(0, 400)];
  }
  return [true, ''];
});
for (const fault of FAULTS) {
  const r = against({ [fault]: true });
  await probe(fault, async () => [reference.pass > 1 && r.fail > reference.fail, `${r.fail} fail, reference ${reference.fail}`]);
}
rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
done();
