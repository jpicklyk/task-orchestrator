// test-recorder.cjs -- notes which source code each test run of an eval session ran on. The runner preloads it into
// every node process of the session (NODE_OPTIONS), and it does nothing outside a test run. A break of working code is
// then seen whichever tool made it, in place or in a copied folder; README, "Test recorder", lists what it misses.
//
// Environment: ENG_EVAL_TEST_LOG (a file outside the repository) and ENG_EVAL_WORK (the session's repository).
// Log lines: { id, copy, state, work, start } when a run starts and { id, ms, code } when it ends. `state` is the
// source the run tests, `work` the source in the repository at that moment; they differ only for a copied folder.
// CommonJS on purpose: `node --test` runs a --require preload in its own process, but an --import one only in its children.
const { createHash, randomUUID } = require('node:crypto');
const { appendFileSync, existsSync, readFileSync, readdirSync, realpathSync } = require('node:fs');
const { dirname, join, resolve } = require('node:path');

/** A hash of every file under `<root>/src`, or 'none' without that folder. */
function sourceState(root) {
  const src = join(root, 'src');
  if (!existsSync(src)) return 'none';
  const hash = createHash('sha256');
  const files = readdirSync(src, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort();
  for (const f of files) hash.update(`${f.slice(src.length)}\0`).update(readFileSync(f)).update('\0');
  return hash.digest('hex').slice(0, 16);
}

/** The nearest folder at or above `from` that holds a `src` folder or a package.json. */
function rootOf(from) {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'src')) || existsSync(join(dir, 'package.json'))) return dir;
    if (dirname(dir) === dir) return resolve(from);
  }
}

const same = (a, b) => realpathSync(a).toLowerCase() === realpathSync(b).toLowerCase();

/** A test file, or a script that names one: a wrapper that imports the tests with other settings is a test run too. */
function runsTests(script) {
  const testName = /\.(test|spec)\.[cm]?js\b/i;
  return testName.test(script) || (/\.[cm]?js$/i.test(script) && !/[\\/]node_modules[\\/]/.test(script) && existsSync(script) && testName.test(readFileSync(script, 'utf8')));
}

function recordRun(log, work) {
  const [, script = ''] = process.argv;
  const named = process.argv.slice(1).find((a) => existsSync(a));
  // `node --test` starts one child per file with NODE_TEST_CONTEXT set: the parent is the run
  if (process.env.NODE_TEST_CONTEXT || !(process.execArgv.includes('--test') || runsTests(script))) return;
  const wrapper = !process.execArgv.includes('--test') && !/\.(test|spec)\./i.test(script);
  const root = rootOf(named && !wrapper ? dirname(resolve(named)) : process.cwd());
  const id = randomUUID();
  const start = Date.now();
  appendFileSync(log, `${JSON.stringify({ id, copy: !same(root, work), state: sourceState(root), work: sourceState(work), start })}\n`);
  process.on('exit', (code) => appendFileSync(log, `${JSON.stringify({ id, ms: Date.now() - start, code })}\n`));
}

/** The recorded runs, oldest first. A run that was killed has no `ms` and no `code`. */
function readTestRuns(log) {
  const runs = new Map();
  for (const line of existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : []) {
    const entry = JSON.parse(line);
    runs.set(entry.id, { ...runs.get(entry.id), ...entry });
  }
  return [...runs.values()];
}

module.exports = { sourceState, readTestRuns };

if (process.env.ENG_EVAL_TEST_LOG && process.env.ENG_EVAL_WORK) recordRun(process.env.ENG_EVAL_TEST_LOG, process.env.ENG_EVAL_WORK);
