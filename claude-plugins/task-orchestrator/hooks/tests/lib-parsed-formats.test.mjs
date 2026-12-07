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
  hasSeatLine, sessionTrackingClean, parseDefects, REVIEW_VERDICTS, DISPOSITION_RE, DISPOSED_COUNT_RE, LATE_LINE_RE,
} from '../lib/parsed-formats.mjs';
import { hasSeatLine as execHasSeatLine } from '../../scripts/run-exec-lib.mjs';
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
  assert.equal(execHasSeatLine, hasSeatLine);
  assert.equal(metricsParseDefects, parseDefects);
  const callers = ['scripts/lib/run-step.mjs', 'scripts/lib/run-step-ship.mjs','scripts/run-exec-lib.mjs', 'hooks/retro-lib.mjs', 'scripts/lib/retro-metrics.mjs'];
  for (const rel of callers) {
    const src = read(rel);
    assert.match(src, /parsed-formats\.mjs/, `${rel} imports parsed-formats`);
    for (const copy of [/(?:const|let)\s+DISPOSITION_RE\b/, /(?:const|let)\s+LATE_LINE_RE\b/, /function\s+hasSeatLine\b/,
      /function\s+sessionTrackingClean\b/, /function\s+parseDefects\b/, /pass-with-observations/]) {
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
