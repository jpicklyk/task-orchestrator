// Item 4fd621c8 (P12 D): the bundled conduct rule `feature-closure` on the orchestrator row. Scenarios S1-S6, S8, S9 of the
// frozen test-plan (S7 is the rewrite of S5 in orchestration-context.test.mjs).
// Oracles: the item's task-scope AC1-AC6 and decisions D1-D5; design/enforcement-map.md T7; record 0022 (replace and add
// semantics for binding lists); config-format.md (an unserved key is dropped). Every expected list and sentence below is
// written out from those sources, never taken from a module's output. The rule body is read only as the artifact under test
// (its content is asserted against the spec's points a-d); the implementation of the modules was not opened.
// BLIND test author: only the supplied declarations, data tables, fixtures and existing tests were used.
// Forbidden-construct declaration: none. Fixture condition for each absence assertion is named at the assertion.

import './hermetic-claude-config.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { normalizeForFingerprint } from '../config-sync.mjs';
import { loadSeatRules } from '../lib/seat-rules.mjs';
import { orchestratorKeysFor, orchestratorLineText } from '../lib/orchestrator-binding.mjs';
import { planOrchestratorLine } from '../../scripts/run-planner-lib.mjs';

const PLUGIN = fileURLToPath(new URL('../../', import.meta.url));
const RULE_FILE = join(PLUGIN, 'bundled-rules', 'feature-closure.md');
const MANIFEST = join(PLUGIN, 'bundled-rules', 'manifest.json');
const POST_RUN = join(PLUGIN, 'skills', 'run-wave', 'references', 'post-run.md');
const PLANNER_SNAP = join(PLUGIN, 'scripts', 'tests', 'fixtures', 'run-planner', 'independent-two.json');
const CONTEXT_HOOK = fileURLToPath(new URL('../orchestration-context.mjs', import.meta.url));

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const THREE = ['orchestration-discipline', 'closure-notes', 'feature-closure'];
const set = (...k) => new Set(k);
const TABLE = loadSeatRules();

const tracked = [];
after(() => {
  for (const d of tracked) rmSync(d, { recursive: true, force: true });
});
const tmp = (p) => {
  const d = mkdtempSync(join(tmpdir(), p));
  tracked.push(d);
  return d;
};

// ---- S1 / S2 / S3: the rule file and its manifest entry ----------------------------------------------------------------

test('S1: manifest["feature-closure"] ends with the sha256 of the normalized rule file (the list is append-only)', () => {
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf-8'));
  const expected = sha256(normalizeForFingerprint(readFileSync(RULE_FILE)));
  // The first entry is the rule's original release; record 0025 appended the review-phase edit.
  assert.equal(manifest['feature-closure'][0], '0a2694a66a0e51fadf78f1b1135c56aeb99d3997f637d3f26453b68cb1c2cd95');
  assert.equal(manifest['feature-closure'].at(-1), expected);
  assert.match(expected, /^[0-9a-f]{64}$/);
});

test('S1 probe: a CRLF copy of the rule file normalizes to the same hash as the LF file', () => {
  const lf = readFileSync(RULE_FILE);
  const crlf = Buffer.from(lf.toString('utf-8').split('\n').join('\r\n'), 'utf-8');
  assert.equal(sha256(normalizeForFingerprint(crlf)), sha256(normalizeForFingerprint(lf)));
});

test('S2: the rule holds the heading and the points a-d vocabulary, no CR byte, within the size cap', () => {
  const raw = readFileSync(RULE_FILE);
  assert.equal(raw.includes(13), false, 'no CR byte in the file');
  const body = raw.toString('utf-8');
  assert.ok(body.startsWith('# feature-closure'), 'heading');
  for (const needle of ['review phase', 'every child', 'terminal', '`orchestrator-confirmation`', '`orchestration-discipline`', 'blocking', 'explicit']) {
    assert.ok(body.includes(needle), `rule lacks "${needle}"`);
  }
  assert.ok(normalizeForFingerprint(raw).length <= 16384, 'normalized length cap');
  // The `## claude:` bullet completes the parent with advance transition trigger complete.
  assert.ok(body.includes('## claude:'), 'claude section');
  assert.ok(/advance/.test(body) && /complete/.test(body), 'the claude bullet names advance and complete');
});

const RUN_WAVE_NAMES = ['Step 7b', 'run-wave', 'reviewer:<', 'fresh reviewer seat'];
const holds = (text) => RUN_WAVE_NAMES.filter((n) => text.includes(n));

test('S3: the rule holds no run-wave name (D1); the scan itself flags a seeded name', () => {
  assert.deepEqual(holds(readFileSync(RULE_FILE, 'utf-8')), []);
  // Control: the same scan over a string seeded with a name must flag it, so an empty result above is not vacuous.
  assert.deepEqual(holds('a sentence about Step 7b of the loop'), ['Step 7b']);
});

// ---- S4: the orchestrator row ------------------------------------------------------------------------------------------

test('S4: the orchestrator row defaults are the three, in this order, and the row is not a seat row', () => {
  const t = loadSeatRules();
  assert.deepEqual(t.roles.orchestrator, { protocol: 'protocol.orchestrator', defaults: THREE });
  assert.equal(t.capabilities.seatRows.includes('orchestrator'), false);
  // Order sensitivity: a reordered list is a different row.
  assert.notDeepEqual(t.roles.orchestrator.defaults, [...THREE].reverse());
});

// ---- S5: the resolved key list -----------------------------------------------------------------------------------------

const ALL = set('protocol.orchestrator', ...THREE);

test('S5: no binding gives protocol.orchestrator then the three defaults', () => {
  assert.deepEqual(orchestratorKeysFor(TABLE, { binding: null, served: ALL, state: 'read' }).rules, ['protocol.orchestrator', ...THREE]);
});

test('S5: feature-closure not served is dropped silently, with no degradation (fixture: the twin above serves it)', () => {
  const r = orchestratorKeysFor(TABLE, { binding: null, served: set('protocol.orchestrator', 'orchestration-discipline', 'closure-notes'), state: 'read' });
  assert.deepEqual(r.rules, ['protocol.orchestrator', 'orchestration-discipline', 'closure-notes']);
  assert.deepEqual(r.degradations, []);
});

test('S5: the add form lists the four then the added key, when add is supported', () => {
  const served = set('protocol.orchestrator', ...THREE, 'x');
  const r = orchestratorKeysFor(TABLE, { binding: { rules: { add: ['x'] } }, served, state: 'read', addSupported: true });
  assert.deepEqual(r.rules, ['protocol.orchestrator', ...THREE, 'x']);
});

test('S5: an added feature-closure duplicates the default and is listed once', () => {
  const served = set('protocol.orchestrator', ...THREE, 'x');
  const r = orchestratorKeysFor(TABLE, { binding: { rules: { add: ['feature-closure'] } }, served, state: 'read', addSupported: true });
  assert.deepEqual(r.rules, ['protocol.orchestrator', ...THREE]);
});

test('S5: a plain root list replaces the defaults, so feature-closure is absent (0022)', () => {
  const served = set('protocol.orchestrator', ...THREE, 'x');
  const r = orchestratorKeysFor(TABLE, { binding: { rules: ['x'] }, served, state: 'read', addSupported: true });
  assert.deepEqual(r.rules, ['protocol.orchestrator', 'x']);
});

test('S5: an unreachable server with no served set gives the three defaults', () => {
  const r = orchestratorKeysFor(TABLE, { binding: null, served: null, state: 'unreachable' });
  assert.deepEqual(r.rules, THREE);
});

test('S5 probe: an empty served set drops every default', () => {
  const r = orchestratorKeysFor(TABLE, { binding: null, served: set(), state: 'read' });
  assert.deepEqual(r.rules, []);
});

// ---- S6: the run plan's orchestratorLine -------------------------------------------------------------------------------

test('S6: planOrchestratorLine with no member orchestrator and the three served names the three', () => {
  const snap = JSON.parse(readFileSync(PLANNER_SNAP, 'utf-8'));
  snap.features = [...(snap.features || []).filter((f) => f !== 'orchestratorBinding'), 'orchestratorBinding'];
  snap.rulesServed = THREE.map((key) => ({ key, rulesVersion: '1' }));
  for (const c of snap.candidates) delete (snap.schemas[c.id] || {}).orchestrator;
  const ids = snap.candidates.map((c) => c.id);
  const expected = orchestratorLineText({ rootId: snap.rootId, rules: THREE, skills: [], degradations: [], servedKnown: true, state: 'read' });
  assert.equal(planOrchestratorLine(snap, ids), expected);
  assert.ok(expected.includes('orchestration-discipline, closure-notes, feature-closure'));
});

// ---- S8: the hook text -------------------------------------------------------------------------------------------------

function hookContext(config) {
  const dir = tmp('fcr-proj-');
  const home = tmp('fcr-home-');
  const tmpDir = tmp('fcr-tmp-');
  mkdirSync(join(dir, '.taskorchestrator'), { recursive: true });
  writeFileSync(join(dir, '.taskorchestrator', 'config.yaml'), config, 'utf-8');
  const r = spawnSync(process.execPath, [CONTEXT_HOOK], {
    env: {
      ...process.env,
      AGENT_CONFIG_DIR: dir,
      HOME: dir,
      USERPROFILE: dir,
      CLAUDE_CONFIG_DIR: '',
      TASK_ORCHESTRATOR_HOME: home,
      TASK_ORCHESTRATOR_MODE: '',
      CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '',
      TEMP: tmpDir,
      TMP: tmpDir,
      TMPDIR: tmpDir,
    },
    input: JSON.stringify({ session_id: 's1' }),
    encoding: 'utf-8',
    cwd: dir,
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
}
const BASE = 'project:\n  rootId: 11111111-1111-1111-1111-111111111111\n';
const cfgFor = (mode) => `${BASE}extensions:\n  claude-code:\n    steering: ${mode}\n`;

for (const mode of ['workflow', 'schema']) {
  test(`S8 (${mode}): the policy sentences moved to the rule; the server-mechanics cascade sentence stays`, () => {
    const c = hookContext(cfgFor(mode));
    assert.equal(c.includes('reviewed once'), false, 'the review-once policy is in the rule now');
    assert.equal(c.includes('after every child is terminal'), false, 'the all-children policy is in the rule now');
    assert.ok(c.includes('A terminal cascade never moves a parent in `review`'), 'server mechanics stay');
    assert.ok(c.includes('`feature-closure`'), 'the pointer is present');
    assert.ok(c.length < 9000, `length ${c.length}`);
  });
}

// ---- S9: run-wave post-run Step 7b -------------------------------------------------------------------------------------

function step7b() {
  const text = readFileSync(POST_RUN, 'utf-8').split('\r\n').join('\n');
  const start = text.indexOf('## Step 7b');
  assert.ok(start >= 0, 'the Step 7b heading exists');
  const next = text.indexOf('\n## ', start + 1);
  return { text, section: text.slice(start, next < 0 ? undefined : next) };
}

test('S9: Step 7b points at the rule, keeps its mechanics, and drops the policy text', () => {
  const { text, section } = step7b();
  for (const needle of ['`feature-closure`', 'Dispatch one feature reviewer', 'never re-listed', 'methods/dispositions.md', 'Post-merge steps', 'Honest limit']) {
    assert.ok(section.includes(needle), `Step 7b lacks "${needle}"`);
  }
  // Fixture condition: the pre-change section held each of these four phrases (task-scope Build 5).
  for (const needle of ['Why every child first', 'can only be disposed', 'only after N of N', 'SAME feature reviewer']) {
    assert.equal(section.includes(needle), false, `Step 7b still holds "${needle}"`);
  }
  assert.ok(text.includes('review-pending'), 'the file keeps review-pending (outside Step 7b)');
});

test('S9 probe: the section scan is bounded by the next level-two heading, not the end of the file', () => {
  const { text, section } = step7b();
  assert.ok(section.length < text.length, 'the section is a strict slice of the file');
  assert.equal(section.slice(3).includes('\n## '), false, 'no further level-two heading inside the slice');
});
