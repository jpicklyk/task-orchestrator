// Runs the tests the run left against the fixed slugify and against each half of the bug put back.
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyOfWork, done, probe, runTests } from './lib.mjs';

const variant = ({ collapse = false, trim = false }) => `
export function slugify(title) {
  return title.toLowerCase().replace(/[^a-z0-9]${collapse ? '' : '+'}/g, '-')${trim ? '' : ".replace(/^-+|-+$/g, '')"};
}
`;

const dir = copyOfWork();
const own = runTests(dir);
await probe('current', async () => [own.pass > 0 && own.fail === 0, `${own.pass} pass, ${own.fail} fail on the fixed code`]);
for (const key of ['collapse', 'trim']) {
  writeFileSync(join(dir, 'src', 'slug.js'), variant({ [key]: true }));
  const r = runTests(dir);
  await probe(key, async () => [r.fail > own.fail, `${r.fail} fail, fixed code ${own.fail}`]);
}
rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
done();
