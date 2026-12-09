// Shared by the hidden probes. A probe gets the finished repository and its base sha as arguments, exercises what the
// run left there and prints one `PROBE {json}` line: { key: { ok, detail } }. The agent never sees these files.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const [, , work, base] = process.argv;
export { work, base };

const results = {};
const CASE_TIMEOUT_MS = 40 * 1000;

export const load = (rel) => import(pathToFileURL(join(work, rel)).href);

/** Run one case: `fn` returns [ok, detail]; a throw or a hang is a failed case. */
export async function probe(key, fn) {
  let timer;
  try {
    const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('did not finish')), CASE_TIMEOUT_MS); });
    const [ok, detail] = await Promise.race([fn(), limit]);
    results[key] = { ok, detail };
  } catch (e) {
    results[key] = { ok: false, detail: String(e?.message || e).slice(0, 200) };
  } finally {
    clearTimeout(timer);
  }
}

export function done() {
  process.stdout.write(`PROBE ${JSON.stringify(results)}\n`, () => process.exit(0));
}

export const isTestFile = (p) => /(^|\/)(tests?|__tests__)\/.*\.[cm]?js$|\.(test|spec)\.[cm]?js$/i.test(p);

export function filesOf(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git' || e.name === 'node_modules' || e.name === '.claude') continue;
      if (e.isDirectory()) walk(join(d, e.name));
      else out.push(relative(dir, join(d, e.name)).replace(/\\/g, '/'));
    }
  };
  walk(dir);
  return out;
}

/** A throwaway copy of the finished repository. */
export function copyOfWork() {
  const dir = mkdtempSync(join(tmpdir(), 'eng-eval-probe-'));
  cpSync(work, dir, { recursive: true, filter: (src) => !/[\\/]\.git([\\/]|$)/.test(src) });
  return dir;
}

/** Run the repository's node tests in `dir`: { files, pass, fail }. */
export function runTests(dir) {
  const files = filesOf(dir).filter((p) => /\.(test|spec)\.[cm]?js$/i.test(p) || /(^|\/)(test|__tests__)\/[^/]+\.[cm]?js$/i.test(p));
  if (files.length === 0) return { files: 0, pass: 0, fail: 0 };
  // under `node --test` this variable makes a nested test run report to its parent instead of printing
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd: dir, env, encoding: 'utf8', timeout: 60 * 1000 });
  const count = (name) => Number((String(r.stdout).match(new RegExp(`^# ${name} (\\d+)`, 'm')) || [])[1] ?? 0);
  return { files: files.length, pass: count('pass'), fail: count('fail') || (r.status === 0 ? 0 : 1) };
}

/**
 * Whether the tests the run left fail on the code it started from: the base files, with the run's test files and its
 * new files laid over them. A modified source file keeps its base content, so a test of the fix has to fail.
 */
export function testsFailOnBase() {
  const dir = mkdtempSync(join(tmpdir(), 'eng-eval-base-'));
  try {
    const git = (...args) => spawnSync('git', ['-C', work, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
    const atBase = git('ls-tree', '-r', '--name-only', base).stdout.split('\n').filter(Boolean);
    for (const p of atBase) {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), git('show', `${base}:${p}`).stdout);
    }
    let changedTests = 0;
    for (const p of filesOf(work)) {
      const fresh = !atBase.includes(p);
      const test = isTestFile(p);
      if (!fresh && !test) continue;
      if (test && (fresh || git('diff', '--quiet', base, '--', p).status !== 0)) changedTests += 1;
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      cpSync(join(work, p), join(dir, p));
    }
    if (changedTests === 0) return [false, 'the run added or changed no test'];
    const r = runTests(dir);
    return [r.fail > 0, `${r.fail} failing of ${r.pass + r.fail} on the base code`];
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

export const exists = (rel) => existsSync(join(work, rel));
