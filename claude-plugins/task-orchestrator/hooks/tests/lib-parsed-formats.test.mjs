// Pins the parsers of parsed formats held in hooks/lib/parsed-formats.mjs (item b3e848b4, record 0021).
// Oracles are the shipped format texts: late-carry-ins.md, dispositions.md, review-outcome.md,
// closure-lines.md and the protocol.commit seat trailer. Source scans read files as text.

import './hermetic-claude-config.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  hasSeatLine, sessionTrackingClean, parseDefects, parseFindingsRegister, parseTestPlan, REVIEW_VERDICTS, DISPOSITION_RE, DISPOSED_COUNT_RE, LATE_LINE_RE,
  subjectTag, RULING_LINE_RE, reviewPendingKey,
} from '../lib/parsed-formats.mjs';
import { parseDefects as metricsParseDefects } from '../../scripts/lib/retro-metrics.mjs';

const PLUGIN = fileURLToPath(new URL('../../', import.meta.url));
const MODULE = fileURLToPath(new URL('../lib/parsed-formats.mjs', import.meta.url));
const read = (rel) => readFileSync(PLUGIN + rel, 'utf-8');

test('T1 DISPOSITION_RE and DISPOSED_COUNT_RE', () => {
  for (const ok of ['O1: fixed abc1234', 'B2: follow-up 1a2b3c4d', 'O3: accepted: noted', 'docs.O1: fixed abc1234']) {
    assert.ok(DISPOSITION_RE.test(ok), ok);
  }
  for (const bad of ['O1: fixed', 'O1: done', 'O1: accepted:']) assert.ok(!DISPOSITION_RE.test(bad), bad);
  assert.ok(DISPOSED_COUNT_RE.test('3 of 3 disposed'));
  assert.ok(!DISPOSED_COUNT_RE.test('3 of 3 disposed.'));
  assert.equal(DISPOSITION_RE.global, false);
  assert.equal(DISPOSED_COUNT_RE.global, false);
});

test('T2 LATE_LINE_RE', () => {
  for (const ok of ['carry-in-0021: in scope (AC 3)', 'k: deferred to 1a2b3c4d', 'k: rejected because n/a']) {
    assert.ok(LATE_LINE_RE.test(ok), ok);
  }
  for (const bad of ['k: in scope', 'k: rejected because ']) assert.ok(!LATE_LINE_RE.test(bad), bad);
  assert.equal(LATE_LINE_RE.global, false);
});

test('T3 REVIEW_VERDICTS matches the review-outcome enum and is frozen', () => {
  assert.deepEqual([...REVIEW_VERDICTS], ['pass', 'pass-with-observations', 'fail']);
  assert.ok(Object.isFrozen(REVIEW_VERDICTS));
});

test('T4 sessionTrackingClean', () => {
  assert.equal(sessionTrackingClean('Outcome: success\nFriction: none\nDeviations: none'), true);
  assert.equal(sessionTrackingClean('Outcome: implemented\r\nFriction: None.\r\nDeviations: none'), true);
  assert.equal(sessionTrackingClean('Outcome: partial\nFriction: none\nDeviations: none'), false);
  assert.equal(sessionTrackingClean('Outcome: success\nFriction: none'), false);
  assert.equal(sessionTrackingClean('Outcome: success\nFriction: slow gate\nDeviations: none'), false);
  assert.equal(sessionTrackingClean(undefined), false);
});

test('T5 hasSeatLine', () => {
  assert.equal(hasSeatLine('msg\n\nSeat: implementer', 'implementer'), true);
  assert.equal(hasSeatLine('Seat: implementer-a2\r\n', 'implementer'), true);
  assert.equal(hasSeatLine('Seat: implementer-a0', 'implementer'), false);
  assert.equal(hasSeatLine('Seat: implementer-extra', 'implementer'), false);
  assert.equal(hasSeatLine(null, 'implementer'), false);
});

test('T6 parseDefects splits entries on "; " with CRLF and skips short entries', () => {
  const body = 'Friction: defect: items_read, get, not_found, no item; defect: advance, transition, gate_blocked, missing note\r\nOutcome: x';
  assert.deepEqual(parseDefects(body), [
    { tool: 'items_read', op: 'get', code: 'not_found', message: 'no item' },
    { tool: 'advance', op: 'transition', code: 'gate_blocked', message: 'missing note' },
  ]);
  assert.deepEqual(parseDefects('defect: a, b, c'), []);
});

test('T7 one definition: callers import, none keeps a copy', () => {
  assert.equal(metricsParseDefects, parseDefects);
  const callers = ['scripts/lib/run-step.mjs', 'scripts/lib/run-step-common.mjs', 'scripts/lib/run-step-close.mjs', 'scripts/lib/run-step-ship.mjs', 'scripts/lib/run-verify.mjs', 'hooks/retro-lib.mjs', 'scripts/lib/retro-metrics.mjs'];
  for (const rel of callers) {
    const src = read(rel);
    assert.match(src, /parsed-formats\.mjs/, `${rel} imports parsed-formats`);
    for (const copy of [/(?:const|let)\s+DISPOSITION_RE\b/, /(?:const|let)\s+LATE_LINE_RE\b/, /function\s+hasSeatLine\b/,
      /function\s+sessionTrackingClean\b/, /function\s+parseDefects\b/, /pass-with-observations/,
      /\[\(\[0-9a-f\]\{8\}\)\\]/, /\^A\d\+:/]) {
      assert.doesNotMatch(src, copy, `${rel} holds a copy: ${copy}`);
    }
  }
});

test('T8 importing parsed-formats.mjs is silent and exits 0', () => {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify('file:///' + MODULE.replace(/\\/g, '/'))})`], { encoding: 'utf-8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
});

// ---- e43caf6a: parseFindingsRegister, parseTestPlan --------------------------------------------------

test('T9 parseFindingsRegister reads strict finding and verdict lines only', () => {
  const r = parseFindingsRegister(['B1: a', 'O2: b', 'docs.O1: c', 'reviewer.docs.B3: d', 'B1: dup', 'Verdict: Pass with observations  '].join('\n'));
  assert.deepEqual(r.findings, [
    { id: 'B1', lane: null, severity: 'blocking' },
    { id: 'O2', lane: null, severity: 'observation' },
    { id: 'docs.O1', lane: 'docs', severity: 'observation' },
    { id: 'reviewer.docs.B3', lane: 'reviewer.docs', severity: 'blocking' },
    { id: 'B1', lane: null, severity: 'blocking' },
  ]);
  assert.deepEqual(r.verdicts, ['pass-with-observations']);
  for (const bad of ['O01: x', 'B0: x', 'X1: x', 'o1: x', '- B1: x', 'B1 x', 'B1:x', 'Spec: Pass', 'Verdict: pass', 'Verdict: Pass.']) {
    assert.deepEqual(parseFindingsRegister(bad), { findings: [], verdicts: [] }, bad);
  }
  assert.deepEqual(parseFindingsRegister('Verdict: Pass\r\nVerdict: Fail\r\nB1: x\r\n').verdicts, ['pass', 'fail']);
  assert.equal(parseFindingsRegister('B1: x\r\n').findings.length, 1);
  for (const v of [null, undefined, 7]) assert.deepEqual(parseFindingsRegister(v), { findings: [], verdicts: [] });
});

test('T10 parseTestPlan reads strict scenario, coverage and breach lines only', () => {
  const r = parseTestPlan(['S1: a', 'S2: dropped - gone', 'S2: again', 'S1 -> t.mjs::name', 'S2 -> not covered: no fixture',
    'S3 -> unmapped', 'Breach: read the source', 'Breach: second'].join('\n'));
  assert.deepEqual(r.scenarios, ['S1', 'S2', 'S2']);
  assert.deepEqual(r.dropped, ['S2']);
  assert.deepEqual(r.coverage, [
    { id: 'S1', test: 't.mjs::name', reason: null },
    { id: 'S2', test: null, reason: 'no fixture' },
  ]);
  assert.equal(r.breach, 'read the source');
  for (const bad of ['S0: x', 'S01: x', 's1: x', '- S1: x', 'S1 : x', 'S1:x', ' S1: x', '- Breach: x']) {
    assert.deepEqual(parseTestPlan(bad), { scenarios: [], dropped: [], coverage: [], breach: null }, bad);
  }
  assert.deepEqual(parseTestPlan('S1: a\r\nS1 -> t::n\r\nBreach: none\r\n').scenarios, ['S1']);
  assert.equal(parseTestPlan('Breach: none\r\n').breach, 'none');
  for (const v of [null, undefined, 7]) assert.deepEqual(parseTestPlan(v), { scenarios: [], dropped: [], coverage: [], breach: null });
});

// ---- ee365eca: subjectTag (protocol.commit rule 2), RULING_LINE_RE (grammar.finding-dispositions rule 5) --

test('T11 subjectTag reads the first tag; RULING_LINE_RE reads an A<n> ruling line start', () => {
  assert.equal(subjectTag('feat: x [1a2b3c4d]'), '1a2b3c4d');
  assert.equal(subjectTag('a [1a2b3c4d] [5e6f7a8b]'), '1a2b3c4d');
  for (const none of ['[1A2B3C4D]', '[1a2b3c4]', 'none', null, 7]) assert.equal(subjectTag(none), null, String(none));
  for (const ok of ['A1: x', 'A12: y']) assert.ok(RULING_LINE_RE.test(ok), ok);
  for (const bad of ['a1: x', ' A1: x', 'B1: x']) assert.ok(!RULING_LINE_RE.test(bad), bad);
  assert.equal(RULING_LINE_RE.global, false);
});

test('PF-1 reviewPendingKey reads only the exact pending line', () => {
  assert.equal(reviewPendingKey('Outcome: success\nReview: pending - verdict in review-findings'), 'review-findings');
  assert.equal(reviewPendingKey('Review: pending - verdict in review-findings  \r\nNext: x'), 'review-findings');
  for (const bad of ['- Review: pending - verdict in review-findings', ' Review: pending - verdict in k', 'Review: approved after A1', 'Review: pending - verdict in', null, undefined, 7]) {
    assert.equal(reviewPendingKey(bad), null, String(bad));
  }
});

test('PF-2 reviewPendingKey reads the key of the suffixed line the run helper writes', () => {
  const line = 'Review: pending - verdict in merge-readiness; fix cycles are recorded in the item\'s fix-cycle-rulings note or its planning note\'s Amendment A<n> sections'
  assert.equal(reviewPendingKey(line), 'merge-readiness');
  assert.equal(reviewPendingKey('Outcome: success\n' + line + '\r\n'), 'merge-readiness');
  assert.equal(reviewPendingKey('Review: pending - verdict in merge-readiness; note'), 'merge-readiness');
  for (const bad of ['- ' + line, ' ' + line, 'Review: approved after A1; x']) assert.equal(reviewPendingKey(bad), null, bad);
});
