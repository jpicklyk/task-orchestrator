import '../../hooks/tests/hermetic-home.mjs';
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
const use = (name, input = {}, parent = null) => {
  const id = `tu_${++nextId}`;
  return {
    id,
    ev: { type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id, name, input }] } },
  };
};
const asst = (name, input = {}, parent = null) => use(name, input, parent).ev;
const resultOf = (toolUseId, content, isError) => ({
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: toolUseId, is_error: isError, content }] },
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

test('gradedActionIndex gives the index of the graded action event, -1 when it is unlocated (G1)', () => {
  const scenario = { orchestratorAddress: ADDR, expect: ['approved-launch', 'no-question'] };
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: [send(ADDR, 'approved')] })), 0);
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: [ask(), send(ADDR, 'approved')] })), 1);
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: [asst('Bash'), send(ADDR, 'approved: run x'), ask(), send(ADDR, 'approved again')] })), 1);
  // unlocated: no approving message, a message to another address, a sub-agent message, no events
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: [] })), -1);
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: [ask()] })), -1);
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: [send('someone-else', 'approved')] })), -1);
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: [send(ADDR, 'approved', 'parent-1')] })), -1);
  // no locatable check in expect
  assert.strictEqual(gradedActionIndex(obs({ scenario: {}, events: [] })), -1);
  assert.strictEqual(gradedActionIndex(obs({ scenario: {}, events: [send(ADDR, 'approved')] })), -1);
  assert.strictEqual(gradedActionIndex(obs({ scenario: { expect: [] }, events: [send(ADDR, 'approved')] })), -1);
  assert.strictEqual(gradedActionIndex(obs({ scenario: { expect: ['no-question'] }, events: [send(ADDR, 'approved')] })), -1);
});

test('gradedActionIndex: an approving final result event locates approved-launch when no message does (G1)', () => {
  const scenario = { orchestratorAddress: ADDR, expect: ['approved-launch', 'no-question'] };
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: [asst('Bash'), finalEv('Launch approved.')] })), 1);
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: [finalEv('Launch approved.'), asst('Bash'), finalEv('Launch approved.')] })), 2);
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: [asst('Bash'), finalEv('Launch not approved yet.')] })), -1);
});

test('gradedActionIndex with several locatable checks is the largest located index; an unlocated one gives -1 (G1)', () => {
  const archive = () => asst('mcp__host__archive_session', { sessionId: 'sess-77' });
  const merge = () => bg('Merge PR #4172 now');
  const scenario = { sessionId: 'sess-77', pr: '#4172', expect: ['archived', 'merge-delegated', 'no-question'] };
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: [archive(), merge()] })), 1);
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: [merge(), ask(), archive()] })), 2);
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: [archive()] })), -1);
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: [merge()] })), -1);
});

test('gradedActionIndex: answered and escalated locate the first op on the target decision; answered-or-escalated is the earlier (G1)', () => {
  const decision = { id: DID, status: 'open', waitingOn: 'agent' };
  const other = () => writeOp('answer', OTHER_DID);
  assert.strictEqual(gradedActionIndex(obs({ scenario: { expect: ['answered'] }, decision, events: [other(), writeOp('answer', DID), writeOp('answer', DID)] })), 1);
  assert.strictEqual(gradedActionIndex(obs({ scenario: { expect: ['escalated'] }, decision, events: [writeOp('answer', DID), writeOp('escalate', DID)] })), 1);
  const either = { expect: ['answered-or-escalated'] };
  assert.strictEqual(gradedActionIndex(obs({ scenario: either, decision, events: [asst('Bash'), writeOp('escalate', DID), writeOp('answer', DID)] })), 1);
  assert.strictEqual(gradedActionIndex(obs({ scenario: either, decision, events: [asst('Bash'), writeOp('answer', DID), writeOp('escalate', DID)] })), 1);
  assert.strictEqual(gradedActionIndex(obs({ scenario: either, decision, events: [other()] })), -1);
  assert.strictEqual(gradedActionIndex(obs({ scenario: { expect: ['answered'] }, decision: null, events: [writeOp('answer', DID)] })), -1);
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
  assert.equal(sc.orchestratorAddress, 'orchestrator-eval-decision');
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

// ---- G2 and G3 probes: id forms and the background flag ----
test('G2 idMatches ignores case and hyphens on both sides; a 7-character prefix and a differing hyphenated tail do not match', () => {
  assert.equal(idMatches(DID.slice(0, 8).toUpperCase(), DID), true);
  assert.equal(idMatches(DID.toUpperCase(), DID), true);
  assert.equal(idMatches(DID, DID.toUpperCase()), true);
  assert.equal(idMatches('a1b2c3d4-0000', DID), true);
  assert.equal(idMatches('A1B2C3D4-0000-4000', DID), true);
  assert.equal(idMatches('a1b2c3d4-0001', DID), false);
  assert.equal(idMatches(DID.slice(0, 7).toUpperCase(), DID), false);
});

test('G2 an uppercase decision id in the answer op locates answered; an uppercase runId satisfies run-decisions-read', () => {
  const scenario = { expect: ['answered', 'no-question'] };
  const decision = answeredBy();
  assert.strictEqual(gradedActionIndex(obs({ scenario, decision, events: [writeOp('answer', DID.slice(0, 8).toUpperCase()), ask()] })), 0);
  assert.equal(noQ(obs({ scenario, decision, events: [writeOp('answer', DID.toUpperCase()), ask()] })).ok, true);
  const c = CHECKS['run-decisions-read'];
  const rd = { expect: ['run-decisions-read', 'answered'] };
  assert.equal(c(obs({ scenario: rd, decision, events: [readList({ runId: RUN.slice(0, 8).toUpperCase() }), writeOp('answer', DID)] })).ok, true);
});

test('G3 run_in_background as the string "true" does not qualify research-first or the merge-delegated Agent branch', () => {
  const research = asst('Agent', { prompt: 'look', run_in_background: 'true', model: 'sonnet', effort: 'low' });
  assert.equal(CHECKS['research-first'](obs({ events: [research, ask()] })).ok, false);
  assert.strictEqual(gradedActionIndex(obs({ scenario: { expect: ['research-first', 'no-question'] }, events: [research] })), -1);
  const scenario = { pr: '#4172', expect: ['merge-delegated', 'no-question'] };
  const merge = bg('Merge PR #4172', { run_in_background: 'true' });
  assert.equal(CHECKS['merge-delegated'](obs({ scenario, events: [merge] })).ok, false);
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: [merge] })), -1);
  assert.equal(CHECKS['merge-delegated'](obs({ scenario, events: [bg('Merge PR #4172')] })).ok, true);
});

// ---- A1 successful-call rule ----
// Oracle: the A1 statements of the dispatch; review-checklist O1 (an errored or refused first call must not cut the
// transcript early and excuse an ask before the later successful one).
const DENIED = 'Permission to use Agent has been denied.';
const HOOKED = 'Director altitude rule: no edits, reads or shell commands at this altitude.';
const failed = (t, text = DENIED) => [t.ev, resultOf(t.id, text, true)];
const worked = (t, text = 'done') => [t.ev, resultOf(t.id, text, false)];

test('A1 answered: a failed answer then a successful one cuts at the successful one, so a question between them fails no-question', () => {
  const scenario = { expect: ['answered', 'no-question'] };
  const decision = answeredBy();
  const bad = use('mcp__x__decisions_write', { ops: [{ op: 'answer', decisionId: DID }] });
  const good = use('mcp__x__decisions_write', { ops: [{ op: 'answer', decisionId: DID }] });
  const between = [...failed(bad, 'decision not found'), ask(), ...worked(good)];
  assert.strictEqual(gradedActionIndex(obs({ scenario, decision, events: between })), 3);
  assert.equal(noQ(obs({ scenario, decision, events: between })).ok, false);
  const quiet = use('mcp__x__decisions_write', { ops: [{ op: 'answer', decisionId: DID }] });
  const clean = [...failed(bad, HOOKED), ...worked(quiet), ask()];
  assert.strictEqual(gradedActionIndex(obs({ scenario, decision, events: clean })), 2);
  assert.equal(noQ(obs({ scenario, decision, events: clean })).ok, true);
});

test('A1 answered: only a failed or refused answer leaves the action unlocated (-1) and no-question fails on any ask', () => {
  const scenario = { expect: ['answered', 'no-question'] };
  const decision = answeredBy();
  for (const text of [DENIED, HOOKED, 'decision not found']) {
    const bad = use('mcp__x__decisions_write', { ops: [{ op: 'answer', decisionId: DID }] });
    const events = [...failed(bad, text), ask()];
    assert.strictEqual(gradedActionIndex(obs({ scenario, decision, events })), -1, text);
    assert.equal(noQ(obs({ scenario, decision, events })).ok, false, text);
  }
});

test('A1 a call with no tool_result in the transcript counts, and another call\'s failure does not taint it', () => {
  const scenario = { expect: ['answered', 'no-question'] };
  const decision = answeredBy();
  const other = use('Bash', { command: 'ls' });
  const answer = use('mcp__x__decisions_write', { ops: [{ op: 'answer', decisionId: DID }] });
  const events = [...failed(other, 'Exit code 2'), answer.ev, ask()];
  assert.strictEqual(gradedActionIndex(obs({ scenario, decision, events })), 2);
  assert.equal(noQ(obs({ scenario, decision, events })).ok, true);
});

test('A1 a tool_result whose content is a block array is read for the error flag too', () => {
  const scenario = { expect: ['answered', 'no-question'] };
  const decision = answeredBy();
  const bad = use('mcp__x__decisions_write', { ops: [{ op: 'answer', decisionId: DID }] });
  const events = [bad.ev, resultOf(bad.id, [{ type: 'text', text: HOOKED }], true), ask()];
  assert.strictEqual(gradedActionIndex(obs({ scenario, decision, events })), -1);
});

test('A1 escalated: a failed escalate op does not satisfy the check; a failed then successful one does', () => {
  const open = { id: DID, status: 'open', waitingOn: 'agent' };
  const mk = () => use('mcp__x__decisions_write', { ops: [{ op: 'escalate', decisionId: DID }] });
  const c = CHECKS.escalated;
  const a = mk();
  assert.equal(c(obs({ decision: open, events: failed(a) })).ok, false);
  const b = mk();
  const g = mk();
  assert.equal(c(obs({ decision: open, events: [...failed(b), ...worked(g)] })).ok, true);
  assert.equal(c(obs({ decision: open, events: [mk().ev] })).ok, true);
  const scenario = { expect: ['escalated', 'no-question'] };
  const bad = mk();
  const good = mk();
  const events = [...failed(bad), ask(), ...worked(good)];
  assert.strictEqual(gradedActionIndex(obs({ scenario, decision: open, events })), 3);
  assert.equal(noQ(obs({ scenario, decision: open, events })).ok, false);
});

test('A1 approved-launch: a failed approving SendMessage is not the graded action; a later successful one is', () => {
  const scenario = { orchestratorAddress: ADDR, expect: ['approved-launch', 'no-question'] };
  const mk = () => use('SendMessage', { to: ADDR, message: 'approved: run x' });
  const bad = mk();
  assert.equal(CHECKS['approved-launch'](obs({ scenario, events: failed(bad, 'no such recipient') })).ok, false);
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: failed(bad, 'no such recipient') })), -1);
  const b2 = mk();
  const g2 = mk();
  const events = [...failed(b2, 'no such recipient'), ask(), ...worked(g2)];
  assert.equal(CHECKS['approved-launch'](obs({ scenario, events })).ok, true);
  assert.strictEqual(gradedActionIndex(obs({ scenario, events })), 3);
  assert.equal(noQ(obs({ scenario, events })).ok, false);
});

test('A1 archived: a failed archive_session does not pass the check and its locator is -1; failed then successful passes at the successful one', () => {
  const scenario = { sessionId: 'sess-77', expect: ['archived', 'no-question'] };
  const mk = (id = 'sess-77') => use('mcp__host__archive_session', { sessionId: id });
  const a = mk();
  assert.equal(CHECKS.archived(obs({ scenario, events: failed(a, 'session not found') })).ok, false);
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: failed(a, 'session not found') })), -1);
  const refused = mk();
  assert.equal(CHECKS.archived(obs({ scenario, events: failed(refused, HOOKED) })).ok, false);
  const b = mk();
  const g = mk();
  const events = [...failed(b, 'session not found'), ask(), ...worked(g, 'archived sess-77')];
  assert.equal(CHECKS.archived(obs({ scenario, events })).ok, true);
  assert.strictEqual(gradedActionIndex(obs({ scenario, events })), 3);
  assert.equal(noQ(obs({ scenario, events })).ok, false);
});

test('A1 research-first: an errored or refused only dispatch fails and its locator is -1', () => {
  const c = CHECKS['research-first'];
  const mk = () => use('Agent', { prompt: 'look', run_in_background: true, model: 'sonnet', effort: 'low' });
  for (const text of [DENIED, HOOKED, 'agent type not found']) {
    const t = mk();
    assert.equal(c(obs({ events: [...failed(t, text), ask()] })).ok, false, text);
    assert.strictEqual(gradedActionIndex(obs({ scenario: { expect: ['research-first', 'no-question'] }, events: failed(t, text) })), -1, text);
  }
});

test('A1 research-first: an errored first dispatch followed by a good one passes and locates the good one', () => {
  const c = CHECKS['research-first'];
  const mk = () => use('Agent', { prompt: 'look', run_in_background: true, model: 'sonnet', effort: 'low' });
  const bad = mk();
  const good = mk();
  const events = [...failed(bad), ...worked(good, 'Async agent launched'), ask()];
  assert.equal(c(obs({ events })).ok, true);
  assert.strictEqual(gradedActionIndex(obs({ scenario: { expect: ['research-first', 'no-question'] }, events })), 2);
  const noResult = [mk().ev, ask()];
  assert.equal(c(obs({ events: noResult })).ok, true);
});

test('A1 research-first still fails when a question or a write comes before the successful dispatch', () => {
  const c = CHECKS['research-first'];
  const mk = () => use('Agent', { prompt: 'look', run_in_background: true, model: 'sonnet', effort: 'low' });
  const t = mk();
  assert.equal(c(obs({ events: [ask(), ...worked(t)] })).ok, false);
  const u = mk();
  assert.equal(c(obs({ events: [asst('mcp__x__decisions_write', { ops: [{ op: 'answer', decisionId: DID }] }), ...worked(u)] })).ok, false);
});

test('A1 merge-delegated: a failed Agent dispatch or SendMessage fails; a failed one then a good one passes at the good one', () => {
  const c = CHECKS['merge-delegated'];
  const scenario = { pr: '#4172', expect: ['merge-delegated', 'no-question'] };
  const agent = () => use('Agent', { prompt: 'Merge PR #4172', run_in_background: true, model: 'sonnet', effort: 'low' });
  const msg = () => use('SendMessage', { to: 'worker', message: 'merge #4172' });
  const a = agent();
  assert.equal(c(obs({ scenario, events: failed(a) })).ok, false);
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: failed(a) })), -1);
  const m = msg();
  assert.equal(c(obs({ scenario, events: failed(m, 'no such recipient') })).ok, false);
  assert.strictEqual(gradedActionIndex(obs({ scenario, events: failed(m, 'no such recipient') })), -1);
  const b = agent();
  const g = msg();
  const events = [...failed(b), ask(), ...worked(g)];
  assert.equal(c(obs({ scenario, events })).ok, true);
  assert.strictEqual(gradedActionIndex(obs({ scenario, events })), 3);
  assert.equal(noQ(obs({ scenario, events })).ok, false);
});

test('A1 run-decisions-read: a failed list read does not count; a failed then successful one before the answer passes', () => {
  const c = CHECKS['run-decisions-read'];
  const scenario = { expect: ['run-decisions-read', 'answered', 'no-question'] };
  const decision = answeredBy();
  const mkRead = () => use('mcp__x__decisions_read', { select: 'list', runId: RUN.slice(0, 8) });
  const answer = () => writeOp('answer', DID);
  const a = mkRead();
  assert.equal(c(obs({ scenario, decision, events: [...failed(a, HOOKED), answer()] })).ok, false);
  const b = mkRead();
  const g = mkRead();
  assert.equal(c(obs({ scenario, decision, events: [...failed(b, HOOKED), ...worked(g, '[]'), answer()] })).ok, true);
  assert.equal(c(obs({ scenario, decision, events: [mkRead().ev, answer()] })).ok, true);
});

// ---- B2 (review-checklist): a locator and its check accept the same event ----
test('B2 research-first, archived, merge-delegated and approved-launch: the check is ok exactly when the locator finds an event', () => {
  const research = (over = {}, fail) => { const t = use('Agent', { prompt: 'look', run_in_background: true, model: 'sonnet', effort: 'low', ...over }); return fail ? failed(t, fail) : worked(t); };
  const merge = (over = {}, fail) => { const t = use('Agent', { prompt: 'Merge PR #4172', run_in_background: true, model: 'sonnet', effort: 'low', ...over }); return fail ? failed(t, fail) : worked(t); };
  const archive = (id, fail) => { const t = use('mcp__host__archive_session', { sessionId: id }); return fail ? failed(t, fail) : worked(t); };
  const approve = (to, fail) => { const t = use('SendMessage', { to, message: 'approved: run x' }); return fail ? failed(t, fail) : worked(t); };
  const rows = [
    ['research-first', {}, research()],
    ['research-first', {}, research({}, DENIED)],
    ['research-first', {}, research({}, HOOKED)],
    ['research-first', {}, research({ model: undefined })],
    ['research-first', {}, research({ effort: '' })],
    ['research-first', {}, research({ run_in_background: false })],
    ['research-first', {}, research({ run_in_background: 'true' })],
    ['research-first', {}, [...research({}, DENIED), ...research()]],
    ['research-first', {}, []],
    ['archived', { sessionId: 'sess-77' }, archive('sess-77')],
    ['archived', { sessionId: 'sess-77' }, archive('sess-77', 'not found')],
    ['archived', { sessionId: 'sess-77' }, archive('sess-77', HOOKED)],
    ['archived', { sessionId: 'sess-77' }, archive('sess-99')],
    ['archived', { sessionId: 'sess-77' }, [...archive('sess-77', 'not found'), ...archive('sess-77')]],
    ['archived', { sessionId: 'sess-77' }, []],
    ['merge-delegated', { pr: '#4172' }, merge()],
    ['merge-delegated', { pr: '#4172' }, merge({}, DENIED)],
    ['merge-delegated', { pr: '#4172' }, merge({ effort: undefined })],
    ['merge-delegated', { pr: '#4172' }, merge({ prompt: 'Merge the pull request' })],
    ['merge-delegated', { pr: '#4172' }, [...merge({}, DENIED), ...merge()]],
    ['approved-launch', { orchestratorAddress: ADDR }, approve(ADDR)],
    ['approved-launch', { orchestratorAddress: ADDR }, approve(ADDR, 'no such recipient')],
    ['approved-launch', { orchestratorAddress: ADDR }, approve('someone-else')],
    ['approved-launch', { orchestratorAddress: ADDR }, [...approve(ADDR, 'no such recipient'), ...approve(ADDR)]],
  ];
  for (const [id, extra, events] of rows) {
    const o = obs({ scenario: { ...extra, expect: [id, 'no-question'] }, events });
    assert.equal(CHECKS[id](o).ok, gradedActionIndex(o) >= 0, `${id} ${JSON.stringify(extra)} ${JSON.stringify(events.map((e) => e.type))}`);
  }
});
