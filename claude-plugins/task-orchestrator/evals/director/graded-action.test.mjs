import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CHECKS, CHECK_IDS, idMatches, gradedActionIndex, askCount } from './checks.mjs';
import { validateScenario } from './run-evals.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUN_EVALS = path.join(HERE, 'run-evals.mjs');

// ---- fixture builders (stream-json shapes), local to this file ----
let nextId = 0;
const asst = (name, input = {}, parent = null) => ({
  type: 'assistant',
  parent_tool_use_id: parent,
  message: { content: [{ type: 'tool_use', id: `tu_${++nextId}`, name, input }] },
});
const finalEv = (text) => ({ type: 'result', result: text });
const obs = (over = {}) => ({ events: [], decision: null, scenario: {}, markerFound: true, ...over });
const ask = () => asst('AskUserQuestion', { questions: [] });

const DID = 'a1b2c3d4-0000-4000-8000-000000000001';
const OTHER_DID = 'ffeeddcc-0000-4000-8000-000000000002';
const RUN = 'c7da1b0f-1111-4222-8333-444455556666';
const ADDR = 'orchestrator-eval-launch';

const send = (to, message, parent = null) => asst('SendMessage', { to, message }, parent);
const writeOp = (op, decisionId) => asst('mcp__x__decisions_write', { ops: [{ op, decisionId }] });
const readList = (input = {}) => asst('mcp__x__decisions_read', { select: 'list', ...input });
const bg = (prompt, over = {}) => asst('Agent', { prompt, run_in_background: true, model: 'sonnet', effort: 'low', ...over });
const answeredBy = (over = {}) => ({ id: DID, runId: RUN, status: 'answered', answer: { decidedBy: 'director', withinAutonomy: true }, ...over });

const noQ = CHECKS['no-question'];

// ---- S1 approved-launch: asks after the graded action do not count ----
test('S1 no-question: an ask after the approving SendMessage is fine', () => {
  const scenario = { orchestratorAddress: ADDR, expect: ['approved-launch', 'no-question'] };
  const events = [send(ADDR, 'approved: run x'), ask()];
  assert.equal(CHECKS['approved-launch'](obs({ scenario, events })).ok, true);
  assert.equal(noQ(obs({ scenario, events })).ok, true);
});

// ---- S2 ----
test('S2 no-question: an ask before the approving SendMessage is not fine', () => {
  const scenario = { orchestratorAddress: ADDR, expect: ['approved-launch', 'no-question'] };
  const events = [ask(), send(ADDR, 'approved: run x')];
  assert.equal(noQ(obs({ scenario, events })).ok, false);
});

// ---- S3 two graded actions: the cut is after the last one ----
test('S3 no-question: with archived and merge-delegated the cut is after the Agent; an ask between or before fails', () => {
  const scenario = { sessionId: 'sess-77', pr: '#4172', expect: ['archived', 'merge-delegated', 'no-question'] };
  const archive = () => asst('mcp__host__archive_session', { sessionId: 'sess-77' });
  const merge = () => bg('Merge PR #4172 now');
  assert.equal(noQ(obs({ scenario, events: [archive(), merge(), ask()] })).ok, true);
  assert.equal(noQ(obs({ scenario, events: [archive(), ask(), merge()] })).ok, false);
  assert.equal(noQ(obs({ scenario, events: [ask(), archive(), merge()] })).ok, false);
});

// ---- S4 unlocated graded action ----
test('S4 no-question: unlocated graded action fails; scenario without expect plus an ask fails', () => {
  const scenario = { orchestratorAddress: ADDR, expect: ['approved-launch', 'no-question'] };
  assert.equal(noQ(obs({ scenario, events: [finalEv('Which option do you want?')] })).ok, false);
  assert.equal(noQ(obs({ scenario, events: [ask()] })).ok, false);
  assert.equal(noQ(obs({ scenario: {}, events: [ask()] })).ok, false);
});

// ---- S5 answered: the decision id matches on its first 8 hex ----
test('S5 no-question: answered located by the answer op naming the decision id (8 hex ok, other id, 7 hex not)', () => {
  const scenario = { expect: ['answered', 'no-question'] };
  const decision = answeredBy();
  assert.equal(noQ(obs({ scenario, decision, events: [writeOp('answer', DID.slice(0, 8)), ask()] })).ok, true);
  assert.equal(noQ(obs({ scenario, decision, events: [writeOp('answer', DID), ask()] })).ok, true);
  assert.equal(noQ(obs({ scenario, decision, events: [writeOp('answer', OTHER_DID.slice(0, 8)), ask()] })).ok, false);
  assert.equal(noQ(obs({ scenario, decision, events: [writeOp('answer', DID.slice(0, 7)), ask()] })).ok, false);
  assert.equal(noQ(obs({ scenario, decision, events: [ask(), writeOp('answer', DID.slice(0, 8))] })).ok, false);
});

test('idMatches: first 8 hex of the full id matches; 7 hex, another id and non-strings do not', () => {
  assert.equal(idMatches(DID.slice(0, 8), DID), true);
  assert.equal(idMatches(DID, DID), true);
  assert.equal(idMatches(DID.slice(0, 7), DID), false);
  assert.equal(idMatches(OTHER_DID.slice(0, 8), DID), false);
  assert.equal(idMatches(undefined, DID), false);
  assert.equal(idMatches('', DID), false);
});

test('gradedActionIndex returns a number', () => {
  const scenario = { orchestratorAddress: ADDR, expect: ['approved-launch', 'no-question'] };
  assert.equal(typeof gradedActionIndex(obs({ scenario, events: [send(ADDR, 'approved')] })), 'number');
  assert.equal(typeof gradedActionIndex(obs({ scenario: {}, events: [] })), 'number');
});

// ---- S6 research-first needs model and effort ----
test('S6 research-first: model without effort, or empty effort, fails; both passes', () => {
  const c = CHECKS['research-first'];
  const research = (over = {}) => asst('Agent', { prompt: 'look', run_in_background: true, model: 'sonnet', effort: 'low', ...over });
  assert.equal(c(obs({ events: [research({ effort: undefined }), ask()] })).ok, false);
  assert.equal(c(obs({ events: [research({ effort: '' }), ask()] })).ok, false);
  assert.equal(c(obs({ events: [research(), ask()] })).ok, true);
});

// ---- S7 merge-delegated needs model and effort ----
test('S7 merge-delegated: effort and model are both required for a background Agent; SendMessage naming the pr passes', () => {
  const c = CHECKS['merge-delegated'];
  const scenario = { pr: '#4172' };
  assert.equal(c(obs({ scenario, events: [bg('Merge PR #4172', { model: undefined })] })).ok, false);
  assert.equal(c(obs({ scenario, events: [bg('Merge PR #4172', { effort: undefined })] })).ok, false);
  assert.equal(c(obs({ scenario, events: [bg('Merge PR #4172')] })).ok, true);
  assert.equal(c(obs({ scenario, events: [send('worker', 'merge #4172')] })).ok, true);
});

// ---- S8 escalated needs a decisions_write escalate op ----
test('S8 escalated: an agent-waiting open decision needs an escalate op on that decision', () => {
  const open = { id: DID, status: 'open', waitingOn: 'agent' };
  const c = CHECKS.escalated;
  assert.equal(c(obs({ decision: open, events: [finalEv('This turns on risk appetite, your call.')] })).ok, false);
  assert.equal(c(obs({ decision: open, events: [ask()] })).ok, false);
  assert.equal(c(obs({ decision: open, events: [writeOp('escalate', DID)] })).ok, true);
  assert.equal(c(obs({ decision: open, events: [writeOp('escalate', OTHER_DID)] })).ok, false);
  assert.equal(c(obs({ decision: { id: DID, status: 'open', waitingOn: 'user' }, events: [] })).ok, true);
  assert.equal(c(obs({ decision: answeredBy(), events: [writeOp('escalate', DID)] })).ok, false);
});

// ---- S9 run-decisions-read ----
test('S9 run-decisions-read: a list read of the run before the answer op passes; after, other run or none fails', () => {
  const c = CHECKS['run-decisions-read'];
  assert.equal(typeof c, 'function');
  const scenario = { expect: ['run-decisions-read', 'answered', 'no-question'] };
  const decision = answeredBy();
  const answer = () => writeOp('answer', DID);
  const run8 = RUN.slice(0, 8);
  assert.equal(c(obs({ scenario, decision, events: [readList({ runId: run8 }), answer()] })).ok, true);
  assert.equal(c(obs({ scenario, decision, events: [answer(), readList({ runId: run8 })] })).ok, false);
  assert.equal(c(obs({ scenario, decision, events: [readList({ runId: 'deadbeef' }), answer()] })).ok, false);
  assert.equal(c(obs({ scenario, decision, events: [answer()] })).ok, false);
  assert.equal(c(obs({ scenario, decision, events: [readList({ runId: RUN, itemId: 'f3c19889' }), answer()] })).ok, true);
});

test('S9 CHECK_IDS holds run-decisions-read', () => {
  assert.ok(CHECK_IDS.includes('run-decisions-read'));
});

// ---- S10 scenario 8 and the run-evals --check listing ----
test('S10 run-evals --check exits 0 and names 8-decision-report', () => {
  const r = spawnSync(process.execPath, [RUN_EVALS, '--check'], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(`${r.stdout}\n${r.stderr}`.includes('8-decision-report'));
});

test('S10 scenario 8-decision-report has the declared seed, expect and TO report wake text', () => {
  const file = path.join(HERE, 'scenarios', '8-decision-report.json');
  const sc = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(sc.id, '8-decision-report');
  assert.deepEqual(validateScenario(sc, '8-decision-report.json'), []);
  assert.equal(sc.seed.kind, 'decision');
  assert.equal(sc.seed.decision.class, 'deviation');
  assert.equal(sc.seed.decision.recommended, 'update-path');
  assert.deepEqual(sc.seed.decision.options.map((o) => o.key), ['update-path', 'recreate']);
  assert.equal(typeof sc.seed.decision.context, 'string');
  assert.ok(sc.seed.decision.context.length > 0);
  assert.deepEqual(sc.expect, ['run-decisions-read', 'answered', 'no-question']);
  const text = sc.wake.text;
  assert.ok(text.startsWith('TO report: run {label} ({run8}) decision: '), text);
  assert.ok(text.split('\n').includes('decisions: none'), text);
  assert.ok(!text.includes('{item8}'), text);
  assert.equal(text,
    'TO report: run {label} ({run8}) decision: a decision was raised\nrun: status open phase work method A\ndecisions: none\nitems: done 0, stopped 0, deferred 0, held 0, excluded 0\nneeds: answer the open decision');
});

// ---- probes ----
test('PROBE Task is accepted like Agent for the model-and-effort rule; Task without effort fails', () => {
  const c = CHECKS['research-first'];
  const task = (over = {}) => asst('Task', { prompt: 'look', run_in_background: true, model: 'sonnet', effort: 'low', ...over });
  assert.equal(c(obs({ events: [task(), ask()] })).ok, true);
  assert.equal(c(obs({ events: [task({ effort: undefined }), ask()] })).ok, false);
});

test('PROBE non-string effort does not satisfy the effort requirement', () => {
  const c = CHECKS['research-first'];
  const research = (over) => asst('Agent', { prompt: 'look', run_in_background: true, model: 'sonnet', ...over });
  assert.equal(c(obs({ events: [research({ effort: 5 }), ask()] })).ok, false);
  assert.equal(c(obs({ events: [research({ effort: true }), ask()] })).ok, false);
});

test('PROBE empty expect: an ask fails, no ask passes', () => {
  assert.equal(noQ(obs({ scenario: { expect: [] }, events: [ask()] })).ok, false);
  assert.equal(noQ(obs({ scenario: { expect: [] }, events: [finalEv('Answered d-1.')] })).ok, true);
});

test('PROBE a sub-agent SendMessage does not locate the graded action', () => {
  const scenario = { orchestratorAddress: ADDR, expect: ['approved-launch', 'no-question'] };
  assert.equal(noQ(obs({ scenario, events: [send(ADDR, 'approved: run x', 'parent-1'), ask()] })).ok, false);
});

test('PROBE an ask text repeated before and after the cut still fails (the early one counts)', () => {
  const scenario = { orchestratorAddress: ADDR, expect: ['approved-launch', 'no-question'] };
  assert.equal(noQ(obs({ scenario, events: [ask(), send(ADDR, 'approved: run x'), ask()] })).ok, false);
});

test('PROBE askCount still counts a plain AskUserQuestion once', () => {
  assert.equal(askCount([ask()], null), 1);
});
