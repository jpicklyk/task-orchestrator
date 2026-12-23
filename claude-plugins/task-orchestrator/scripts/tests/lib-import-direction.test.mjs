// Import direction of scripts/lib: the helpers lib modules need live in lib, and only the step command files
// (lib/run-step*.mjs) reach up into the executor and planner cores. Item 6fbf4fbc.

import '../../hooks/tests/hermetic-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findCycles } from '../lib/audit-metrics/deps.mjs';

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOOKS = path.resolve(SCRIPTS, '..', 'hooks');
const LIB = path.join(SCRIPTS, 'lib');
const PLANNER = path.join(SCRIPTS, 'run-planner-lib.mjs');
const EXEC = path.join(SCRIPTS, 'run-exec-lib.mjs');
const PROVENANCE_SHIM = path.join(SCRIPTS, 'provenance-lib.mjs');
const UPWARD = new Set([PLANNER, EXEC, PROVENANCE_SHIM]);
const PLANNER_CORE_NAMES = ['buildPlanDoc', 'explainPlan', 'bindRun', 'validatePlanDoc', 'deriveStages'];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === 'tests' || name === 'node_modules') continue;
      walk(p, out);
    } else if (name.endsWith('.mjs')) out.push(p);
  }
  return out;
}

/** edgesOf(file, text) -> [{from, to, names}] for every relative static import, re-export and import(). */
function edgesOf(file, text) {
  const edges = [];
  const add = (spec, names) => {
    if (!spec.startsWith('.')) return;
    edges.push({ from: file, to: path.resolve(path.dirname(file), spec), names });
  };
  for (const m of text.matchAll(/\b(?:import|export)\s*(?:[\w*$]+(?:\s+as\s+\w+)?\s*,?\s*)?(\{[^}]*\})?\s*from\s*['"]([^'"]+)['"]/g)) {
    const names = m[1]
      ? m[1].slice(1, -1).split(',').map((s) => s.trim().split(/\s+as\s+/)[0]).filter(Boolean)
      : null;
    add(m[2], names);
  }
  for (const m of text.matchAll(/\bimport\s*['"]([^'"]+)['"]/g)) add(m[1], null);
  for (const m of text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) add(m[1], null);
  return edges;
}

const edgesIn = (files) => files.flatMap((f) => edgesOf(f, readFileSync(f, 'utf8')));
const rel = (p) => path.relative(SCRIPTS, p).replace(/\\/g, '/');

test('S6 (control): the extractor maps an upward import in a lib file to the top-level module', () => {
  const file = path.join(LIB, 'x.mjs');
  const edges = edgesOf(file, "import { a, b as c } from '../run-planner-lib.mjs';\nexport * from '../provenance-lib.mjs';\nconst m = await import('../run-exec-lib.mjs');");
  assert.deepEqual(edges.map((e) => e.to), [PLANNER, PROVENANCE_SHIM, EXEC]);
  assert.deepEqual(edges[0].names, ['a', 'b']);
  assert.ok(edges.every((e) => UPWARD.has(e.to)));
});

test('S6 (control): side-effect, default-plus-named, namespace and multi-line import forms are caught', () => {
  const file = path.join(LIB, 'x.mjs');
  const to = (src) => edgesOf(file, src).map((e) => ({ to: e.to, names: e.names }));
  assert.deepEqual(to("import '../run-exec-lib.mjs';"), [{ to: EXEC, names: null }]);
  assert.deepEqual(to("import def, { a, b as c } from '../run-planner-lib.mjs';"), [{ to: PLANNER, names: ['a', 'b'] }]);
  assert.deepEqual(to("import * as ns from '../provenance-lib.mjs';"), [{ to: PROVENANCE_SHIM, names: null }]);
  assert.deepEqual(to("import {\n  a,\n  b\n} from '../run-planner-lib.mjs';"), [{ to: PLANNER, names: ['a', 'b'] }]);
});

test('S1 (AC 2): lib reaches provenance-lib never; run-exec-lib and run-planner-lib only from step command files, planner core names only', () => {
  const upward = edgesIn(walk(LIB)).filter((e) => UPWARD.has(e.to));
  assert.deepEqual(upward.filter((e) => e.to === PROVENANCE_SHIM).map((e) => rel(e.from)), []);
  const strays = upward.filter((e) => !/^run-step[^/]*\.mjs$/.test(path.basename(e.from)) || path.dirname(e.from) !== LIB);
  assert.deepEqual(strays.map((e) => `${rel(e.from)} -> ${rel(e.to)}`), []);
  for (const e of upward.filter((x) => x.to === PLANNER)) {
    assert.ok(e.names, `${rel(e.from)} imports the planner without a named import list`);
    for (const n of e.names) assert.ok(PLANNER_CORE_NAMES.includes(n), `${rel(e.from)} imports ${n} from the planner`);
  }
});

test('S2 (AC 1): the helper modules exist and import nothing from the three upward modules', () => {
  for (const f of ['run-snapshot.mjs', 'provenance.mjs', 'run-kernel.mjs']) {
    const p = path.join(LIB, f);
    assert.ok(existsSync(p), `lib/${f} exists`);
    assert.deepEqual(edgesIn([p]).filter((e) => UPWARD.has(e.to)).map((e) => rel(e.to)), [], `lib/${f}`);
  }
  assert.deepEqual(edgesIn([path.join(LIB, 'run-kernel.mjs')]), [], 'run-kernel has no imports');
});

test('S3: the scripts and hooks import graph has no cycle', () => {
  const files = [...walk(SCRIPTS), ...walk(HOOKS)];
  const ids = files.map(rel);
  const idOf = (p) => {
    const r = rel(p);
    return ids.includes(r) ? r : null;
  };
  const edges = edgesIn(files)
    .map((e) => ({ from: rel(e.from), to: idOf(e.to) }))
    .filter((e) => e.to);
  assert.deepEqual(findCycles(ids, edges), []);
});

const PLANNER_EXPORTS = ['SEAT_WRITES_FEATURE', 'SEAT_DISPATCH_FEATURE', 'RUN_STEPS_FEATURE', 'REQUIRED_FEATURES', 'NO_DECLARED_SEATS',
  'INDEPENDENT_AUTHOR_OUTPUT', 'SERVER_DEFAULT_TRANSITIONS', 'SNAPSHOT_CONTRACT', 'PLAN_DOC_CONTRACT', 'ARGS_CONTRACT',
  'PLAN_DOC_MAX_BYTES', 'carryInKeys', 'isCarryInDisposed', 'servedRunSteps', 'validateSnapshot', 'compareVersions', 'probeFrom',
  'chooseMode', 'chooseEntry', 'ownership', 'EXTRACTOR_CLASS', 'resolveDispatch', 'featureReviewDispatchErrors', 'deriveStages',
  'lastWritingWorkSeat', 'classifyEdge', 'frontier', 'orderItems', 'applyCap', 'resourceDeferrals', 'lockSourceDeferrals',
  'crossRunDeferrals', 'missingNoteDeferrals', 'worktreeKey', 'worktreeConflicts', 'sharedFileEdgeWarnings', 'liveKnownRed',
  'planOrchestratorLine', 'assembleArgs', 'buildPlanDoc', 'explainPlan', 'bindRun', 'validatePlanDoc', 'artifactWriteGuard'];

const PROVENANCE_EXPORTS = ['FIELD_ORDER', 'TAIL_ORDER', 'STRUCTURED_RE', 'formatProvenance', 'parseProvenance', 'formatExtraSeats',
  'FIX_CYCLE_SEAT_RE', 'parseExtraSeats', 'REVIEW_FAIL_CLASSES', 'REVIEW_FAIL_RE', 'formatReviewFail', 'parseReviewFails', 'parseLayerMeters'];

test('S4 (AC 4): the old modules keep every export and each moved name is the same object', async () => {
  assert.equal(PLANNER_EXPORTS.length, 44);
  const planner = await import(pathToFileURL(PLANNER).href);
  assert.deepEqual(Object.keys(planner).sort(), [...PLANNER_EXPORTS].sort());
  const snapshot = await import(pathToFileURL(path.join(LIB, 'run-snapshot.mjs')).href);
  for (const n of ['RUN_STEPS_FEATURE', 'SNAPSHOT_CONTRACT', 'carryInKeys', 'servedRunSteps', 'validateSnapshot', 'compareVersions']) {
    assert.ok(snapshot[n] !== undefined, `run-snapshot exports ${n}`);
    assert.equal(planner[n], snapshot[n], n);
  }
  const kernel = await import(pathToFileURL(path.join(LIB, 'run-kernel.mjs')).href);
  assert.equal(typeof kernel.worktreeKey, 'function');
  assert.equal(planner.worktreeKey, kernel.worktreeKey);
  const lib = await import(pathToFileURL(path.join(LIB, 'provenance.mjs')).href);
  const shim = await import(pathToFileURL(PROVENANCE_SHIM).href);
  assert.deepEqual(Object.keys(lib).sort(), [...PROVENANCE_EXPORTS].sort());
  assert.deepEqual(Object.keys(shim).sort(), Object.keys(lib).sort());
  for (const k of Object.keys(lib)) assert.equal(shim[k], lib[k], k);
});

test('S5: run-snapshot.mjs stays pure and names no item type', () => {
  const src = readFileSync(path.join(LIB, 'run-snapshot.mjs'), 'utf8');
  for (const tok of ['Date.now(', 'Math.random(', 'new Date()', 'bug-fix', 'feature-task', 'plugin-change']) {
    assert.ok(!src.includes(tok), tok);
  }
});
