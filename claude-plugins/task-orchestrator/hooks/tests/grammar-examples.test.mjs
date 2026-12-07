// Parses every example of the four grammar rules in bundled-rules/ with the parsers of
// hooks/lib/parsed-formats.mjs (item e43caf6a, record 0021). Oracles: the grammar texts themselves.

import './hermetic-claude-config.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  sessionTrackingClean, parseDefects, parseFindingsRegister, parseTestPlan, REVIEW_VERDICTS,
  DISPOSITION_RE, DISPOSED_COUNT_RE,
} from '../lib/parsed-formats.mjs';

const DIR = fileURLToPath(new URL('../../bundled-rules/', import.meta.url));
const KEYS = ['grammar.closure-record', 'grammar.findings-register', 'grammar.finding-dispositions', 'grammar.test-plan'];
const textOf = (key) => readFileSync(`${DIR}${key}.md`, 'utf-8');
const FENCE = '`'.repeat(3);

/** Every fenced block with info string `text`, as its body lines joined by LF. */
function examples(key) {
  const out = [];
  let cur = null;
  for (const line of textOf(key).split('\n')) {
    if (cur === null && line === `${FENCE}text`) cur = [];
    else if (cur !== null && line === FENCE) { out.push(cur.join('\n')); cur = null; }
    else if (cur !== null) cur.push(line);
  }
  assert.equal(cur, null, `${key}: unclosed fence`);
  return out;
}
const lines = (body) => body.split('\n').filter((l) => l.trim() !== '');

for (const key of KEYS) {
  test(`G1 ${key}: first line is its key, has an example, ASCII only, no tool section`, () => {
    const text = textOf(key);
    assert.equal(text.split('\n')[0], `# ${key}`);
    assert.ok(examples(key).length >= 1);
    assert.doesNotMatch(text, /[^\x00-\x7F]/);
    assert.doesNotMatch(text, /^## claude:/m);
  });
}

test('G2 closure-record: E1 is clean with no defects, E2 is not clean and holds one full defect', () => {
  const [e1, e2] = examples('grammar.closure-record');
  assert.equal(sessionTrackingClean(e1), true);
  assert.deepEqual(parseDefects(e1), []);
  assert.equal(sessionTrackingClean(e2), false);
  const defects = parseDefects(e2);
  assert.equal(defects.length, 1);
  for (const field of ['tool', 'op', 'code', 'message']) assert.ok(defects[0][field].length > 0, field);
  const labels = (b) => lines(b).map((l) => /^([A-Za-z-]+):/.exec(l)?.[1]).filter(Boolean);
  assert.deepEqual(labels(e1), ['Outcome', 'Commits', 'Verified', 'Deviations', 'Friction', 'Follow-ups', 'Review']);
});

test('G3 findings-register: one verdict, last, matching the findings; ids unique; a lane prefix appears', () => {
  const exs = examples('grammar.findings-register');
  assert.ok(exs.length >= 2);
  let sawLane = false;
  for (const ex of exs) {
    const { findings, verdicts } = parseFindingsRegister(ex);
    assert.equal(verdicts.length, 1);
    assert.equal(parseFindingsRegister(lines(ex).at(-1)).verdicts.length, 1, 'verdict is the last line');
    const blocking = findings.some((f) => f.severity === 'blocking');
    const want = blocking ? 'fail' : findings.length > 0 ? 'pass-with-observations' : 'pass';
    assert.equal(verdicts[0], REVIEW_VERDICTS.find((v) => v === want));
    assert.equal(new Set(findings.map((f) => f.id)).size, findings.length);
    sawLane ||= findings.some((f) => f.lane !== null);
  }
  assert.ok(sawLane);
});

test('G4 finding-dispositions: every line a disposition, ids unique, count line equals N of N', () => {
  const [e1] = examples('grammar.finding-dispositions');
  const ls = lines(e1);
  const body = ls.slice(0, -1);
  for (const l of body) assert.match(l, DISPOSITION_RE);
  const ids = body.map((l) => DISPOSITION_RE.exec(l)[1]);
  assert.equal(new Set(ids).size, ids.length);
  assert.match(ls.at(-1), DISPOSED_COUNT_RE);
  assert.equal(ls.at(-1), `${ids.length} of ${ids.length} disposed`);
  const found = parseFindingsRegister(body.join('\n')).findings;
  assert.deepEqual(found.map((f) => f.id), ids);
  assert.ok(found.some((f) => f.lane !== null));
  for (const l of body.filter((x) => x.startsWith('B'))) assert.match(l, /^B\d+: fixed /);
});

test('G5 test-plan: E1 scenarios unique with S3 dropped; E2 covers every kept scenario once, Breach none', () => {
  const [e1, e2] = examples('grammar.test-plan');
  const plan = parseTestPlan(e1);
  assert.equal(new Set(plan.scenarios).size, plan.scenarios.length);
  assert.deepEqual(plan.dropped, ['S3']);
  const cov = parseTestPlan(e2);
  const kept = plan.scenarios.filter((s) => !plan.dropped.includes(s));
  assert.deepEqual(cov.coverage.map((c) => c.id), kept);
  assert.ok(cov.coverage.some((c) => c.test !== null) && cov.coverage.some((c) => c.reason !== null));
  assert.equal(cov.breach, 'none');
});

test('G6 findings-register holds Verdict: and no Spec:/Standards: form', () => {
  const text = textOf('grammar.findings-register');
  assert.match(text, /Verdict:/);
  assert.doesNotMatch(text, /^(Spec|Standards):/m);
});
