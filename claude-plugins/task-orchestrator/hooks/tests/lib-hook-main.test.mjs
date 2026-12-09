// lib/hook-main.mjs runHook (f007b425): the one fail-open entry. Each case runs a tiny hook script as a subprocess,
// so the real stdout, exit code and process.exit behaviour are what is asserted.

import './hermetic-claude-config.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runHook } from '../lib/hook-main.mjs';
import { isPlain } from '../lib/plain.mjs';

const HOOK_MAIN_URL = pathToFileURL(fileURLToPath(new URL('../lib/hook-main.mjs', import.meta.url))).href;
const scratch = mkdtempSync(join(tmpdir(), 'to-hook-main-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

let n = 0;
/** Runs a hook script whose body is `body` (it may use `runHook`); resolves `{status, stdout, stderr}`. */
function runScript(body) {
  const file = join(scratch, `hook-${n++}.mjs`);
  writeFileSync(file, `import { runHook } from ${JSON.stringify(HOOK_MAIN_URL)};\n${body}\n`);
  const r = spawnSync(process.execPath, [file], { encoding: 'utf8', timeout: 20000 });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

test('runHook: a plain-object result is written once, exactly as returned, exit 0', () => {
  const r = runScript(`await runHook(() => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'x' } }));`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'x' } }));
});

test('runHook: an async main is awaited', () => {
  const r = runScript(`await runHook(async () => { await new Promise((res) => setTimeout(res, 20)); return { a: 1 }; });`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '{"a":1}');
});

test('runHook: a synchronous throw writes {} and exits 0 with a quiet stderr', () => {
  const r = runScript(`await runHook(() => { throw new Error('boom'); });`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '{}');
  assert.equal(r.stderr, '');
});

test('runHook: an async rejection writes {} and exits 0 with a quiet stderr', () => {
  const r = runScript(`await runHook(async () => { await Promise.resolve(); throw new TypeError('late boom'); });`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '{}');
  assert.equal(r.stderr, '');
});

test('runHook: a result that is not a plain object (undefined, null, string, array) writes {}', () => {
  for (const value of ['undefined', 'null', "'text'", '[1, 2]', '42']) {
    const r = runScript(`await runHook(() => ${value});`);
    assert.equal(r.status, 0, `${value}: ${r.stderr}`);
    assert.equal(r.stdout, '{}', value);
  }
});

test('runHook: the exit is explicit, so a handle left open in main cannot hold the hook up', () => {
  const r = runScript(`await runHook(() => { setInterval(() => {}, 1000); return { ok: true }; });`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '{"ok":true}');
});

test('runHook: exit:false writes the output and returns to the caller', () => {
  const r = runScript(`await runHook(() => ({ k: 1 }), { exit: false });\nprocess.stdout.write('|after');`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '{"k":1}|after');
});

test('isPlain: objects pass; null, arrays and primitives do not', () => {
  assert.equal(isPlain({}), true);
  assert.equal(isPlain({ a: 1 }), true);
  for (const v of [null, undefined, [], [1], 'x', 0, 1, true, () => {}]) assert.equal(isPlain(v), false, String(v));
});

test('runHook is the function the module exports (in-process smoke: it resolves after writing)', async () => {
  const written = [];
  const orig = process.stdout.write;
  process.stdout.write = (chunk) => {
    written.push(String(chunk));
    return true;
  };
  try {
    await runHook(() => ({ z: 1 }), { exit: false });
  } finally {
    process.stdout.write = orig;
  }
  assert.deepEqual(written, ['{"z":1}']);
});
