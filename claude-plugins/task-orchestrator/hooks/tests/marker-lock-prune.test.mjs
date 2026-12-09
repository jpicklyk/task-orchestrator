// withMarkerLock (lib/markers.mjs) and pruneMarkerRoot (lib/marker-prune.mjs): the lock that serializes a
// marker's read-modify-write across hook processes, and the age-based removal of abandoned session folders.

import './hermetic-claude-config.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { markerRoot, withMarkerLock } from '../lib/markers.mjs';
import { pruneMarkerRoot } from '../lib/marker-prune.mjs';

const tracked = [];
after(() => {
  for (const d of tracked) rmSync(d, { recursive: true, force: true });
});
function fresh(prefix) {
  const d = mkdtempSync(join(tmpdir(), prefix));
  tracked.push(d);
  return d;
}

function withTmp(dir, fn) {
  const saved = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
  process.env.TEMP = dir;
  process.env.TMP = dir;
  process.env.TMPDIR = dir;
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}


test('withMarkerLock runs its function once, releases the lock, and steals a stale lock', () => {
  const dir = fresh('to-race-lock-');
  const path = join(dir, 'marker.json');
  let ran = 0;
  assert.equal(withMarkerLock(path, () => ++ran), 1);
  assert.equal(existsSync(`${path}.lock`), false, 'the lock is released');
  writeFileSync(`${path}.lock`, '');
  const old = new Date(Date.now() - 60_000);
  utimesSync(`${path}.lock`, old, old);
  assert.equal(withMarkerLock(path, () => ++ran), 2, 'a lock older than the stale age is taken over');
  assert.equal(existsSync(`${path}.lock`), false);
  assert.deepEqual(readdirSync(dir), [], 'the taken-over file does not linger');
});

test('a stale lock taken over while the caller holds a fresh lock leaves the fresh lock alone', () => {
  const dir = fresh('to-race-lock-fresh-');
  const path = join(dir, 'marker.json');
  withMarkerLock(path, () => {
    // Inside the lock: a second caller that sees a live lock does not take it over, and gives up unlocked.
    let ran = false;
    withMarkerLock(path, () => (ran = true), { timeoutMs: 50 });
    assert.equal(ran, true);
    assert.equal(existsSync(`${path}.lock`), true, 'the holder lock is still there');
  });
  assert.equal(existsSync(`${path}.lock`), false);
});

test('withMarkerLock still runs its function when the lock stays held (fail-open)', () => {
  const dir = fresh('to-race-lock-held-');
  const path = join(dir, 'marker.json');
  writeFileSync(`${path}.lock`, ''); // fresh lock another process holds
  const started = Date.now();
  assert.equal(withMarkerLock(path, () => 'ran', { timeoutMs: 100 }), 'ran');
  assert.ok(Date.now() - started < 1500);
  assert.equal(existsSync(`${path}.lock`), true, 'a lock this call did not take is left alone');
});

test('pruneMarkerRoot removes session folders idle for longer than the age and keeps the rest', () => {
  const tmp = fresh('to-race-prune-');
  withTmp(tmp, () => {
    const root = markerRoot();
    const make = (name, ageMs) => {
      const d = join(root, name);
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, 'retro.json'), '{}');
      const t = new Date(Date.now() - ageMs);
      utimesSync(join(d, 'retro.json'), t, t);
      utimesSync(d, t, t);
      return d;
    };
    const DAY = 24 * 60 * 60 * 1000;
    const old = make('old-session', 30 * DAY);
    const recent = make('recent-session', 1 * DAY);
    writeFileSync(join(root, 'shared-marker.json'), '{}');
    const old2 = new Date(Date.now() - 30 * DAY);
    utimesSync(join(root, 'shared-marker.json'), old2, old2);
    const removed = pruneMarkerRoot({ maxAgeMs: 14 * DAY });
    assert.equal(removed, 1);
    assert.equal(existsSync(old), false);
    assert.equal(existsSync(recent), true);
    assert.equal(existsSync(join(root, 'shared-marker.json')), true, 'only session folders are pruned');
  });
});

test('pruneMarkerRoot answers 0 for a marker root that does not exist', () => {
  const tmp = fresh('to-race-prune-none-');
  withTmp(tmp, () => assert.equal(pruneMarkerRoot({ maxAgeMs: 1 }), 0));
});

test('session-start.mjs prunes an abandoned session folder and keeps a current one', () => {
  const tmp = fresh('to-race-prune-start-');
  const root = join(tmp, 'task-orchestrator');
  const DAY = 24 * 60 * 60 * 1000;
  for (const [name, age] of [['abandoned', 30 * DAY], ['current', 0]]) {
    mkdirSync(join(root, name), { recursive: true });
    writeFileSync(join(root, name, 'retro.json'), '{}');
    const t = new Date(Date.now() - age);
    utimesSync(join(root, name, 'retro.json'), t, t);
    utimesSync(join(root, name), t, t);
  }
  const hook = fileURLToPath(new URL('../session-start.mjs', import.meta.url));
  const env = { ...process.env, TEMP: tmp, TMP: tmp, TMPDIR: tmp, TASK_ORCHESTRATOR_HOME: join(tmp, 'home'), TASK_ORCHESTRATOR_CEILING: tmp };
  delete env.TASK_ORCHESTRATOR_API_URL;
  const res = spawnSync(process.execPath, [hook], { input: JSON.stringify({ session_id: 'prune-start' }), env, cwd: tmp, encoding: 'utf-8' });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(existsSync(join(root, 'abandoned')), false);
  assert.equal(existsSync(join(root, 'current')), true);
});
