// c6a5def8 (P12 C): the sweep envelope moves from the bundled planning-sweeps rule to the planner
// agent definition, and a generic declarations-extractor rule ships as a bundled rule beside a
// project override. Oracle: task-scope items 1-2 and AC1-AC8 (c6a5def8), record 0021 lines 28-29
// and 55. Scenario ids S1-S8 are the test-plan's; S8 (AC3) is covered by the edit of
// bundled-rules-parity.test.mjs (75147ad1 S1), not here.
//
// A "span" is an inline code span outside fenced blocks. Text is read as UTF-8 with CRLF
// normalised to LF, so a CRLF checkout cannot change a result.

import './hermetic-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { normalizeForFingerprint } from '../config-sync.mjs';
import { TOOLS } from '../lib/tool-names.mjs';

const PLUGIN_DIR = fileURLToPath(new URL('../../', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const BUNDLED_DIR = join(PLUGIN_DIR, 'bundled-rules');
const PLANNING_SWEEPS = join(BUNDLED_DIR, 'planning-sweeps.md');
const EXTRACTOR = join(BUNDLED_DIR, 'declarations-extractor.md');
const PLANNER = join(PLUGIN_DIR, 'agents', 'planner.md');
const REPO_EXTRACTOR = join(REPO_ROOT, '.taskorchestrator', 'rules', 'declarations-extractor.md');

// Frozen sets (test-plan; from the run plan's envelope and declarations schemas).
const SWEEP = ['sweep', 'kind', 'grep', 'hits', 'disposed', 'unowned', 'tests', 'docs'];
const DECL = ['declarations', 'harnessPointers', 'gaps', 'modules'];
const RAW = ['declarationModules', 'missingDeclaration'];
const OLD_SWEEPS_HASHES = [
  'c45f54caa058e7d9be0cc86f6b5cd1b7517814deb94748929fa8f3015b91d67f',
  '1e29a508a5dc89dfcc562f0cbb3113ae67eaab8436eaa3e654347f14dc4e9fe8',
];

const normalizeEol = (s) => s.replace(/\r\n/g, '\n');
const readText = (path) => normalizeEol(readFileSync(path, 'utf-8'));
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const currentHash = (path) => sha256(normalizeForFingerprint(readFileSync(path)));

function stripFences(text) {
  const out = [];
  let inFence = false;
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) out.push(line);
  }
  return out.join('\n');
}

function spansOf(text) {
  return [...stripFences(text).matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);
}

// Numbers of the lines that open a numbered point written as "N. **".
function pointNumbers(text) {
  return [...stripFences(text).matchAll(/^(\d+)\. \*\*/gm)].map((m) => Number(m[1]));
}

// The text of point n: from its opening line up to the next point line or the next heading.
function pointText(text, n) {
  const lines = stripFences(text).split('\n');
  const start = lines.findIndex((l) => l.startsWith(`${n}. **`));
  if (start < 0) return '';
  const body = [lines[start]];
  for (const l of lines.slice(start + 1)) {
    if (/^\d+\. \*\*/.test(l) || /^#{1,6} /.test(l)) break;
    body.push(l);
  }
  return body.join('\n');
}

const isDeclSpan = (s) => DECL.includes(s) || s.startsWith('output.');

// ---- helper self-tests (probes: fenced span ignored, duplicate point number, CRLF, casing) ----

test('helpers: a span inside a fenced block is ignored, one outside is found', () => {
  const text = 'plain `hits` here\n```\n`unowned` fenced\n```\nafter `docs`\n';
  assert.deepEqual(spansOf(text), ['hits', 'docs']);
});

test('helpers: a duplicated or missing point number is visible to the S2 check', () => {
  assert.deepEqual(pointNumbers('1. **a**\n2. **b**\n2. **c**\n'), [1, 2, 2]);
  assert.notDeepEqual(pointNumbers('1. **a**\n2. **b**\n2. **c**\n'), [1, 2, 3]);
  assert.deepEqual(pointNumbers('1. **a**\n3. **c**\n'), [1, 3]);
});

test('helpers: CRLF input reads the same as LF input', () => {
  const lf = '1. **a** whole repository\n2. **b**\n';
  const crlf = lf.replace(/\n/g, '\r\n');
  assert.notEqual(crlf, lf);
  assert.equal(normalizeEol(crlf), lf);
  assert.deepEqual(pointNumbers(normalizeEol(crlf)), [1, 2]);
});

// ---- S1 (AC1): planning-sweeps keeps no envelope wording ----

test('c6a5def8 S1: planning-sweeps.md has no claude section, no search-scope wording, no envelope span', () => {
  const text = readText(PLANNING_SWEEPS);
  assert.ok(!text.includes('## claude:'), 'a claude section remains');
  assert.ok(!text.includes('SEARCH SCOPE'), 'SEARCH SCOPE wording remains');
  assert.ok(!text.includes('searchScope'), 'searchScope wording remains');
  const bad = spansOf(text).filter((s) => SWEEP.includes(s));
  assert.deepEqual(bad, [], `envelope field spans remain: ${bad.join(', ')}`);
});

// ---- S2 (AC5): points 1-6 stay, each once, point 1 keeps the whole-repository fallback ----

test('c6a5def8 S2: planning-sweeps.md keeps points 1-6 once each and point 1 keeps its fallback and never-narrow rule', () => {
  const text = readText(PLANNING_SWEEPS);
  assert.deepEqual(pointNumbers(text), [1, 2, 3, 4, 5, 6]);
  const one = pointText(text, 1);
  assert.ok(one.includes('whole repository'), 'point 1 lost the whole-repository fallback');
  assert.ok(one.includes('Never narrow'), 'point 1 lost "Never narrow"');
});

// ---- S3 (AC1): the planner agent carries the envelope ----

test('c6a5def8 S3: agents/planner.md names SEARCH SCOPE, testPlanScenarios and the envelope spans, with no claude section', () => {
  const text = readText(PLANNER);
  assert.ok(text.includes('SEARCH SCOPE'));
  assert.ok(text.includes('testPlanScenarios'));
  const spans = spansOf(text);
  for (const want of ['sweep', 'tests', 'docs', 'hits', 'disposed', 'unowned']) {
    assert.ok(spans.includes(want), `planner.md has no \`${want}\` span`);
  }
  assert.ok(!text.includes('## claude:'), 'planner.md holds a claude section');
});

// ---- S4 (AC8): manifest ----

test('c6a5def8 S4: manifest holds a declarations-extractor list and a planning-sweeps list that grew append-only', () => {
  const manifest = JSON.parse(readFileSync(join(BUNDLED_DIR, 'manifest.json'), 'utf-8'));
  const ext = manifest['declarations-extractor'];
  assert.ok(Array.isArray(ext), 'declarations-extractor key is absent');
  assert.ok(ext.length >= 2, 'declarations-extractor list did not grow');
  assert.equal(ext[0], '186fbf9aa98053fc17646641cec78e6e22e63c6ff7a175d73a2dd62243f58f99');
  assert.equal(ext[ext.length - 1], currentHash(EXTRACTOR));
  assert.equal(new Set(ext).size, ext.length);
  const sweeps = manifest['planning-sweeps'];
  assert.ok(Array.isArray(sweeps) && sweeps.length >= 3, 'planning-sweeps has fewer than 3 hashes');
  assert.deepEqual(sweeps.slice(0, 2), OLD_SWEEPS_HASHES);
  assert.equal(sweeps[sweeps.length - 1], currentHash(PLANNING_SWEEPS));
  assert.equal(new Set(sweeps).size, sweeps.length);
});

// ---- S5 (AC2): the bundled extractor is generic ----

test('c6a5def8 S5: bundled declarations-extractor.md names no language, repo, tool or run-field wording', () => {
  const text = readText(EXTRACTOR);
  assert.doesNotMatch(text, /kotlin/i);
  for (const word of ['KDoc', 'configureTestApp', 'ToolDispatcher', 'src/main', '## claude:']) {
    assert.ok(!text.includes(word), `contains ${word}`);
  }
  assert.doesNotMatch(text, /this repo(?![A-Za-z])/i);
  const withUnderscore = TOOLS.filter((t) => t.includes('_'));
  assert.ok(withUnderscore.length > 0, 'fixture: TOOLS has underscore entries');
  const leaked = withUnderscore.filter((t) => text.includes(t));
  assert.deepEqual(leaked, [], `tool names remain: ${leaked.join(', ')}`);
  const spans = spansOf(text);
  assert.deepEqual(spans.filter((s) => TOOLS.includes(s)), []);
  assert.deepEqual(spans.filter((s) => s === 'Grep' || s === 'SendMessage'), []);
  assert.deepEqual(spans.filter(isDeclSpan), []);
  for (const raw of RAW) assert.ok(!text.includes(raw), `contains ${raw}`);
});

// ---- S6 (AC6): the structure is kept ----

test('c6a5def8 S6: bundled declarations-extractor.md keeps its sections, the six-point contract and the block labels', () => {
  const text = readText(EXTRACTOR);
  for (const heading of ['## 1. The seat', '## 2. Block shape', '## 3. Orchestrator scan, before handoff']) {
    assert.ok(text.includes(heading), `missing heading ${heading}`);
  }
  const at = text.indexOf('Accuracy contract');
  assert.ok(at >= 0, 'missing "Accuracy contract"');
  let from = at;
  for (let n = 1; n <= 6; n++) {
    const rest = text.slice(from);
    const m = new RegExp(`^\\s*${n}\\. `, 'm').exec(rest);
    assert.ok(m, `accuracy contract point ${n} not found after the heading, in order`);
    from += m.index + m[0].length;
  }
  for (const label of ['harness:', 'runtime call order:', 'NOT DECLARED: <what>']) {
    assert.ok(text.includes(label), `missing ${label}`);
  }
});

// ---- S7 (AC7): the project override equals the bundled body, then adds its own addendum ----

test('c6a5def8 S7: the repo override equals the bundled text before its claude section and keeps the project addendum', () => {
  const bundled = readText(EXTRACTOR).trimEnd();
  const repo = readText(REPO_EXTRACTOR);
  const m = /^## claude:[ \t]*$/m.exec(repo);
  assert.ok(m, 'the repo override has no claude section');
  const before = repo.slice(0, m.index).trimEnd();
  const claude = repo.slice(m.index);
  assert.equal(before, bundled);
  for (const want of ['KDoc', 'configureTestApp', 'ToolDispatcher.dispatch', 'rule `test-author`']) {
    assert.ok(claude.includes(want), `claude section lacks ${want}`);
  }
});

// ---- replay probe ----

test('c6a5def8 probe: reading the rule files twice gives the same results', () => {
  for (const p of [PLANNING_SWEEPS, EXTRACTOR, PLANNER, REPO_EXTRACTOR]) {
    assert.equal(readText(p), readText(p));
    assert.deepEqual(spansOf(readText(p)), spansOf(readText(p)));
  }
});
