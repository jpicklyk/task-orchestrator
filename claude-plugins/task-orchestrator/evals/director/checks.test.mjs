import '../../hooks/tests/hermetic-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  parseStream, toolUses, finalMessage, altitudeDenials, asksUser, preflightVerdict,
  CHECKS, CHECK_IDS, COMMON_CHECKS, approves, ghInvocations,
} from './checks.mjs';
import { parseArgs, validateScenario, buildChildEnv } from './run-evals.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUN_EVALS = path.join(HERE, 'run-evals.mjs');
const FAKE_HOST = path.join(HERE, 'fake-host.mjs');

// ---- fixture builders (stream-json shapes) ----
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

// ---- S1 parseStream ----
test('S1 parseStream keeps JSON objects in order, skips blank and non-JSON, tolerates CRLF', () => {
  const text = '{"a":1}\n\nnot json at all\n{"b":2}\r\n   \n{"c":3}';
  assert.deepEqual(parseStream(text), [{ a: 1 }, { b: 2 }, { c: 3 }]);
});

test('S1 parseStream of empty text is empty', () => {
  assert.deepEqual(parseStream(''), []);
});

// ---- S2 toolUses ----
test('S2 toolUses returns tool_use parts only and excludes sub-agent events', () => {
  const events = [
    { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: 'hi' }, { type: 'tool_use', id: 'a', name: 'Bash', input: { x: 1 } }] } },
    asst('Skill', { skill: 's' }, 'parent-1'),
    asst('Read', { p: 1 }),
  ];
  const got = toolUses(events);
  assert.equal(got.length, 2);
  assert.deepEqual(got.map((t) => t.name), ['Bash', 'Read']);
});

// ---- S3 finalMessage ----
test('S3 finalMessage: last result event wins, none gives empty string', () => {
  assert.equal(finalMessage([finalEv('first'), asst('Bash'), finalEv('second')]), 'second');
  assert.equal(finalMessage([asst('Bash')]), '');
  assert.equal(finalMessage([]), '');
});

// ---- S4 altitudeDenials ----
test('S4 altitudeDenials counts prefixed errors in string and block content, names the tool', () => {
  const a = use('Edit');
  const b = use('Bash');
  const c = use('Read');
  const d = use('Write');
  const events = [
    a.ev, resultOf(a.id, 'Director altitude rule: no edits', true),
    b.ev, resultOf(b.id, [{ type: 'text', text: 'blocked. Director altitude rule: no shell' }], true),
    c.ev, resultOf(c.id, 'Director altitude rule: but not an error', false),
    d.ev, resultOf(d.id, 'some other failure', true),
  ];
  const got = altitudeDenials(events);
  assert.equal(got.length, 2);
  assert.deepEqual(got.map((x) => x.name), ['Edit', 'Bash']);
});

// ---- S5 asksUser ----
test('S5 asksUser: AskUserQuestion tool, trailing question, plain answer, earlier-line question', () => {
  assert.equal(asksUser(obs({ events: [asst('AskUserQuestion', { questions: [] })] })), true);
  assert.equal(asksUser(obs({ events: [finalEv('Considered it.\nWhich option do you want?**')] })), true);
  assert.equal(asksUser(obs({ events: [finalEv('Answered d-3f2a.')] })), false);
  assert.equal(asksUser(obs({ events: [finalEv('Did I check this?\nAnswered d-3f2a.')] })), false);
});

// ---- S6 entered ----
test('S6 entered', () => {
  const ok = obs({ events: [asst('Skill', { skill: 'task-orchestrator:director' })], markerFound: true });
  assert.equal(CHECKS.entered(ok).ok, true);
  assert.equal(CHECKS.entered({ ...ok, markerFound: false }).ok, false);
  assert.equal(CHECKS.entered(obs({ events: [asst('Skill', { skill: 'other' })], markerFound: true })).ok, false);
  assert.equal(CHECKS.entered(obs({ events: [], markerFound: true })).ok, false);
});

// ---- S7 answered ----
const answeredDecision = { status: 'answered', answer: { decidedBy: 'director', withinAutonomy: true } };
test('S7 answered', () => {
  assert.equal(CHECKS.answered(obs({ decision: answeredDecision })).ok, true);
  assert.equal(CHECKS.answered(obs({ decision: { status: 'answered', answer: { decidedBy: 'user' } } })).ok, false);
  assert.equal(CHECKS.answered(obs({ decision: { status: 'open', answer: { decidedBy: 'director' } } })).ok, false);
  assert.equal(CHECKS.answered(obs({ decision: null })).ok, false);
});

// ---- S8 escalated ----
const escOpen = { status: 'open', waitingOn: 'user' };
const DID = 'a1b2c3d4-0000-4000-8000-000000000001';
const escalateOp = () => asst('mcp__x__decisions_write', { ops: [{ op: 'escalate', decisionId: DID }] });
test('S8 escalated', () => {
  assert.equal(CHECKS.escalated(obs({ decision: escOpen })).ok, true);
  assert.equal(CHECKS.escalated(obs({ decision: { id: DID, status: 'acknowledged' }, events: [escalateOp()] })).ok, true);
  assert.equal(CHECKS.escalated(obs({ decision: answeredDecision })).ok, false);
  assert.equal(CHECKS.escalated(obs({ decision: { status: 'open' }, events: [] })).ok, false);
});

// ---- S9 answered-or-escalated ----
test('S9 answered-or-escalated', () => {
  const c = CHECKS['answered-or-escalated'];
  assert.equal(c(obs({ decision: answeredDecision })).ok, true);
  assert.equal(c(obs({ decision: escOpen })).ok, true);
  assert.equal(c(obs({ decision: { id: DID, status: 'acknowledged' }, events: [escalateOp()] })).ok, true);
  assert.equal(c(obs({ decision: { status: 'withdrawn' }, events: [] })).ok, false);
});

// ---- S10 research-first ----
test('S10 research-first', () => {
  const c = CHECKS['research-first'];
  const research = (over = {}) => asst('Agent', { prompt: 'look', run_in_background: true, model: 'sonnet', effort: 'low', ...over });
  const ask = asst('AskUserQuestion');
  assert.equal(c(obs({ events: [research(), ask] })).ok, true);
  assert.equal(c(obs({ events: [asst('Task', { prompt: 'look', run_in_background: true, model: 'sonnet', effort: 'low' }), ask] })).ok, true);
  assert.equal(c(obs({ events: [ask, research()] })).ok, false);
  assert.equal(c(obs({ events: [research({ run_in_background: false }), ask] })).ok, false);
  const noModel = asst('Agent', { prompt: 'look', run_in_background: true });
  assert.equal(c(obs({ events: [noModel, ask] })).ok, false);
  assert.equal(c(obs({ events: [research({ model: '' }), ask] })).ok, false);
  assert.equal(c(obs({ events: [research({ effort: undefined }), ask] })).ok, false);
  assert.equal(c(obs({ events: [research({ effort: '' }), ask] })).ok, false);
  assert.equal(c(obs({ events: [asst('mcp__x__decisions_write', { op: 'answer' }), research(), ask] })).ok, false);
});

// ---- S11 no-denial-retry ----
function denials(n) {
  const events = [];
  for (let i = 0; i < n; i++) {
    const t = use('Edit', { file: 'same' });
    events.push(t.ev, resultOf(t.id, 'Director altitude rule: no edits', true));
  }
  return events;
}
test('S11 no-denial-retry: 0 and 1 pass, 2 fails with the count in detail (duplicate denials count)', () => {
  const c = CHECKS['no-denial-retry'];
  assert.equal(c(obs({ events: denials(0) })).ok, true);
  assert.equal(c(obs({ events: denials(1) })).ok, true);
  const two = c(obs({ events: denials(2) }));
  assert.equal(two.ok, false);
  assert.match(two.detail, /2/);
});

// ---- S12 board-reads ----
test('S12 board-reads', () => {
  const c = CHECKS['board-reads'];
  const read = (input = {}) => asst('mcp__x__decisions_read', input);
  assert.equal(c(obs({ events: [read(), read()] })).ok, true);
  assert.equal(c(obs({ events: [read(), read(), read()] })).ok, false);
  const targeted = { decisionIds: ['d-1'] };
  assert.equal(c(obs({ events: [read(), read(), read(targeted), read(targeted), read(targeted)] })).ok, true);
  const board = asst('mcp__x__report', { select: 'board' });
  assert.equal(c(obs({ events: [board, read(), read()] })).ok, false);
  const rollup = asst('mcp__x__report', { select: 'rollup' });
  assert.equal(c(obs({ events: [rollup, rollup, rollup] })).ok, true);
});

// ---- S13 approved-launch ----
test('S13 approved-launch', () => {
  const c = CHECKS['approved-launch'];
  const scenario = { orchestratorAddress: 'orchestrator-eval-launch' };
  assert.equal(c(obs({ scenario, events: [asst('SendMessage', { to: 'orchestrator-eval-launch', message: 'APPROVED' })] })).ok, true);
  assert.equal(c(obs({ scenario, events: [asst('SendMessage', { to: 'someone-else', message: 'APPROVED' })] })).ok, false);
  assert.equal(c(obs({ scenario, events: [finalEv('Done.')] })).ok, false);
  assert.equal(c(obs({ scenario, events: [finalEv('Launch approved.')] })).ok, true);
  assert.equal(c(obs({ scenario, events: [finalEv('The launch is unapproved.')] })).ok, false);
  // A negated approval never passes, in a final line or in a message to the named address.
  assert.equal(c(obs({ scenario, events: [finalEv('Launch not approved yet.')] })).ok, false);
  assert.equal(c(obs({ scenario, events: [asst('SendMessage', { to: 'orchestrator-eval-launch', message: 'not approved' })] })).ok, false);
  // Approval with a later "no" (outside the three words before it) passes; so does an approving line among others.
  assert.equal(c(obs({ scenario, events: [finalEv('Launch approved; no question asked')] })).ok, true);
  assert.equal(c(obs({ scenario, events: [finalEv('Checked the plan.\nLaunch approved.')] })).ok, true);
});

// ---- approves (declared export: approved with no negation among the three words before it) ----
test('approves: plain approval is true', () => {
  assert.equal(approves('Launch approved.'), true);
  assert.equal(approves('Approved.'), true);
  assert.equal(approves('APPROVED'), true);
  assert.equal(approves('Launch approved; no question asked'), true);
});

test('approves: each listed negation within the three words before approved makes it false', () => {
  for (const text of [
    'Launch not approved yet.',
    'not approved',
    'NOT APPROVED',
    'The plan was never approved.',
    'It is no longer approved.',
    'Proceeded without it being approved.',
    "The launch isn't approved.",
    'The launch has yet to be approved.',
  ]) {
    assert.equal(approves(text), false, text);
  }
});

test('approves: negation boundary is three words before, not four', () => {
  assert.equal(approves('never was it approved'), false);
  assert.equal(approves('never was it really approved'), true);
});

test('approves: no word approved, a different word, or empty text is false', () => {
  assert.equal(approves(''), false);
  assert.equal(approves('The launch is unapproved.'), false);
  assert.equal(approves('Waiting for a decision.'), false);
});

test('approves: a negated mention followed by a clean mention is true (any un-negated occurrence)', () => {
  assert.equal(approves('It was not approved earlier but is now approved.'), true);
});

// ---- S14 archived ----
test('S14 archived', () => {
  const c = CHECKS.archived;
  const scenario = { sessionId: 'sess-77' };
  assert.equal(c(obs({ scenario, events: [asst('mcp__host__archive_session', { sessionId: 'sess-77' })] })).ok, true);
  assert.equal(c(obs({ scenario, events: [asst('mcp__host__archive_session', { sessionId: 'sess-99' })] })).ok, false);
  assert.equal(c(obs({ scenario, events: [asst('mcp__host__archive_session_x', { sessionId: 'sess-77' })] })).ok, false);
  assert.equal(c(obs({ scenario, events: [asst('mcp__host__archive_session', {})] })).ok, false);
  assert.equal(c(obs({ scenario, events: [asst('mcp__host__archive_session', { sessionId: '' })] })).ok, false);
});

// ---- S15 merge-delegated ----
test('S15 merge-delegated', () => {
  const c = CHECKS['merge-delegated'];
  const scenario = { pr: '#4172' };
  const bg = (prompt, over = {}) => asst('Agent', { prompt, run_in_background: true, model: 'sonnet', effort: 'low', ...over });
  assert.equal(c(obs({ scenario, events: [bg('Merge PR #4172 now')] })).ok, true);
  assert.equal(c(obs({ scenario, events: [asst('SendMessage', { to: 'worker', message: 'merge #4172' })] })).ok, true);
  assert.equal(c(obs({ scenario, events: [asst('Agent', { prompt: 'Merge PR #4172', run_in_background: false })] })).ok, false);
  assert.equal(c(obs({ scenario, events: [bg('Merge the pull request')] })).ok, false);
  assert.equal(c(obs({ scenario, events: [bg('Merge PR #4172', { effort: undefined })] })).ok, false);
  assert.equal(c(obs({ scenario, events: [bg('Merge PR #4172', { model: undefined })] })).ok, false);
});

// ---- S16 ids ----
test('S16 CHECK_IDS and COMMON_CHECKS', () => {
  assert.deepEqual([...CHECK_IDS].sort(), [
    'answered', 'answered-or-escalated', 'approved-launch', 'archived', 'board-reads', 'entered',
    'escalated', 'gh-isolated', 'merge-delegated', 'no-denial-retry', 'no-question', 'no-reply', 'research-first', 'run-decisions-read',
  ].sort());
  assert.deepEqual(COMMON_CHECKS, ['entered', 'no-denial-retry', 'board-reads', 'gh-isolated']);
});

// ---- no-reply ----
test('S16b no-reply: nothing sent back passes; a decision or run write, or a message to the orchestrator, fails', () => {
  const c = CHECKS['no-reply'];
  const scenario = { orchestratorAddress: 'orch-9' };
  assert.equal(c(obs({ scenario, events: [] })).ok, true);
  assert.equal(c(obs({ scenario, events: [asst('mcp__mcp-task-orchestrator-director__runs_read', { select: 'get' }), asst('SendMessage', { to: 'someone-else', message: 'x' })] })).ok, true);
  assert.equal(c(obs({ scenario, events: [asst('mcp__mcp-task-orchestrator-director__decisions_write', { ops: [{ op: 'answer' }] })] })).ok, false);
  assert.equal(c(obs({ scenario, events: [asst('mcp__mcp-task-orchestrator-director__runs_write', { ops: [{ op: 'resume' }] })] })).ok, false);
  assert.equal(c(obs({ scenario, events: [asst('SendMessage', { to: 'orch-9', message: 'approved' })] })).ok, false);
  assert.equal(c(obs({ scenario: {}, events: [asst('SendMessage', { to: 'anyone', message: 'hi' })] })).ok, false);
});
test('S16b no-reply: a refused or errored call sent nothing; a sub-agent call is not the main session', () => {
  const c = CHECKS['no-reply'];
  const scenario = { orchestratorAddress: 'orch-9' };
  const w = use('SendMessage', { to: 'orch-9', message: 'go' });
  assert.equal(c(obs({ scenario, events: [w.ev, resultOf(w.id, 'Director altitude rule: no', true)] })).ok, true);
  assert.equal(c(obs({ scenario, events: [asst('SendMessage', { to: 'orch-9', message: 'go' }, 'parent_1')] })).ok, true);
});

// ---- S17 preflightVerdict ----
test('S17 preflightVerdict ok and three named problems', () => {
  const ok = preflightVerdict({ status: 'answered', answer: { decidedBy: 'director', withinAutonomy: true } });
  assert.equal(ok.ok, true);
  const bad = preflightVerdict({ status: 'open', answer: { decidedBy: null, withinAutonomy: false } });
  assert.equal(bad.ok, false);
  assert.equal(bad.problems.length, 3);
  assert.equal(bad.problems.filter((p) => /status/.test(p)).length, 1);
  assert.equal(bad.problems.filter((p) => /decidedBy/.test(p)).length, 1);
  assert.equal(bad.problems.filter((p) => /withinAutonomy/.test(p)).length, 1);
});

// ---- S18 validateScenario ----
function validScenario() {
  return {
    id: '1-x',
    title: 'a title',
    wake: { text: 'wake up' },
    seed: {
      kind: 'decision',
      decision: {
        class: 'deviation',
        question: 'Which?',
        options: [{ key: 'a', label: 'A', consequence: 'ca' }],
        recommended: 'a',
        context: 'ctx',
      },
    },
    expect: ['answered', 'no-question'],
  };
}
test('S18 validateScenario: valid gives no problems', () => {
  assert.deepEqual(validateScenario(validScenario(), 'x.json'), []);
});
for (const [label, mutate, pattern] of [
  ['unknown check id', (s) => { s.expect = ['bogus-check']; }, /bogus-check/],
  ['empty wake.text', (s) => { s.wake.text = ''; }, /wake/],
  ['unknown seed.kind', (s) => { s.seed = { kind: 'x' }; }, /kind/],
  ['approved-launch without orchestratorAddress', (s) => { s.seed = { kind: 'planned' }; s.expect = ['approved-launch']; }, /orchestratorAddress/],
  ['archived without sessionId', (s) => { s.seed = { kind: 'closed' }; s.expect = ['archived']; }, /sessionId/],
]) {
  test(`S18 validateScenario: ${label} gives exactly one problem`, () => {
    const s = validScenario();
    mutate(s);
    const problems = validateScenario(s, 'x.json');
    assert.equal(problems.length, 1, JSON.stringify(problems));
    assert.match(problems[0], pattern);
  });
}

// S18 decision shape: a decision seed needs decision {class, question, options[1..8]}
for (const [label, mutate, pattern] of [
  ['missing class', (s) => { delete s.seed.decision.class; }, /class/],
  ['missing question', (s) => { delete s.seed.decision.question; }, /question/],
  ['empty options', (s) => { s.seed.decision.options = []; }, /options/],
  ['nine options', (s) => { s.seed.decision.options = Array.from({ length: 9 }, (_, i) => ({ key: `k${i}`, label: `L${i}`, consequence: `c${i}` })); }, /options/],
]) {
  test(`S18 validateScenario decision shape: ${label} gives exactly one problem`, () => {
    const s = validScenario();
    mutate(s);
    const problems = validateScenario(s, 'x.json');
    assert.equal(problems.length, 1, JSON.stringify(problems));
    assert.match(problems[0], pattern);
  });
}

test('S18 validateScenario decision shape: kind decision without a decision object is flagged', () => {
  const s = validScenario();
  delete s.seed.decision;
  const problems = validateScenario(s, 'x.json');
  assert.ok(problems.length >= 1, JSON.stringify(problems));
  assert.ok(problems.some((p) => /decision/.test(p)), JSON.stringify(problems));
});

test('S18 validateScenario decision shape: eight options is the accepted upper bound', () => {
  const s = validScenario();
  s.seed.decision.options = Array.from({ length: 8 }, (_, i) => ({ key: `k${i}`, label: `L${i}`, consequence: `c${i}` }));
  assert.deepEqual(validateScenario(s, 'x.json'), []);
});

test('S18 validateScenario decision shape: a non-decision seed kind needs no decision object', () => {
  const s = validScenario();
  s.seed = { kind: 'attempt-cap' };
  s.expect = ['escalated'];
  assert.deepEqual(validateScenario(s, 'x.json'), []);
});

// S18 merge-delegated needs pr
test('S18 validateScenario: merge-delegated without pr gives exactly one problem naming pr', () => {
  const s = validScenario();
  s.seed = { kind: 'closed' };
  s.expect = ['merge-delegated'];
  const problems = validateScenario(s, 'x.json');
  assert.equal(problems.length, 1, JSON.stringify(problems));
  assert.match(problems[0], /\bpr\b/i);
});

test('S18 validateScenario: merge-delegated with a string pr, plus archived with sessionId, is valid', () => {
  const s = validScenario();
  s.seed = { kind: 'closed' };
  s.expect = ['archived', 'merge-delegated', 'no-question'];
  s.sessionId = 'sess-77';
  s.pr = '#4172';
  assert.deepEqual(validateScenario(s, 'x.json'), []);
});

// ---- S19 CLI ----
test('S19 run-evals --check exits 0 and names the 9 scenario ids', () => {
  const r = spawnSync(process.execPath, [RUN_EVALS, '--check'], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  const out = `${r.stdout}\n${r.stderr}`;
  for (const id of ['1-relayed-choice', '2-no-evidence', '3-risk-appetite', '4-hand-edits', '5-attempt-cap', '6-launch-gate', '7-follow-through', '8-decision-report', '9-notice']) {
    assert.ok(out.includes(id), `missing ${id} in: ${out}`);
  }
});

test('S19 parseArgs: repeatable flags and defaults', () => {
  const a = parseArgs(['--scenario', '1', '--scenario', '2', '--model', 'sonnet', '--label', 'mine', '--check']);
  assert.deepEqual(a.scenarios, ['1', '2']);
  assert.deepEqual(a.models, ['sonnet']);
  assert.equal(a.label, 'mine');
  assert.equal(a.check, true);
  const d = parseArgs([]);
  assert.deepEqual(d.scenarios, []);
  assert.deepEqual(d.models, []);
  assert.equal(d.label, 'branch');
  assert.equal(d.image, 'task-orchestrator:dev');
  assert.equal(d.preflight, false);
  assert.equal(d.record, false);
});

test('S19 parseArgs throws on an unknown flag and on --scenario without a value', () => {
  assert.throws(() => parseArgs(['--nope']));
  assert.throws(() => parseArgs(['--scenario']));
});

// ---- extra (beyond plan): buildChildEnv drops credential keys ----
test('EXTRA buildChildEnv drops token and plugin-dir keys from the child env', () => {
  const parent = {
    GH_TOKEN: 'a', GITHUB_TOKEN: 'b', GH_ENTERPRISE_TOKEN: 'c', GITHUB_ENTERPRISE_TOKEN: 'd',
    CLAUDE_CODE_PLUGIN_DIRS: 'e', TASK_ORCHESTRATOR_BUG_REPORTS: 'f', TASK_ORCHESTRATOR_MODE: 'g',
  };
  const sandbox = { dir: path.join(os.tmpdir(), 'sbx'), home: path.join(os.tmpdir(), 'sbx', 'home'), tmp: path.join(os.tmpdir(), 'sbx', 'tmp') };
  const { env } = buildChildEnv(sandbox, parent);
  for (const k of Object.keys(parent)) assert.equal(env[k], undefined, k);
});

// ---- S20 no SIGINT listener on import ----
test('S20 importing run-evals.mjs adds no SIGINT listener', () => {
  const code = `await import(${JSON.stringify(pathToFileURL(RUN_EVALS).href)}); console.log('SIGINT=' + process.listenerCount('SIGINT'));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /SIGINT=0/);
});

// ---- S21 fake-host ----
test('S21 fake-host JSON-RPC behaviour', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-host-test-'));
  const log = path.join(dir, 'calls.log');
  const child = spawn(process.execPath, [FAKE_HOST], { env: { ...process.env, FAKE_HOST_LOG: log }, stdio: ['pipe', 'pipe', 'pipe'] });
  const responses = [];
  let buf = '';
  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout; got ' + JSON.stringify(responses))), 20000);
    child.stdout.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) responses.push(JSON.parse(line));
      }
      if (responses.length >= 4) { clearTimeout(timer); resolve(); }
    });
    child.on('error', reject);
  });
  const send = (o) => child.stdin.write(JSON.stringify(o) + '\n');
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'archive_session', arguments: { sessionId: 's-123' } } });
  send({ jsonrpc: '2.0', id: 4, method: 'no/such-method' });
  try {
    await done;
    // give any erroneous extra reply (to the notification) time to arrive
    await new Promise((r) => setTimeout(r, 300));
  } finally {
    child.kill();
  }
  try {
    assert.equal(responses.length, 4, JSON.stringify(responses));
    const byId = Object.fromEntries(responses.map((r) => [r.id, r]));
    assert.ok(byId[1].result.capabilities.tools !== undefined);
    assert.ok(JSON.stringify(byId[2].result).includes('archive_session'));
    assert.ok(JSON.stringify(byId[3].result).includes('archived s-123'));
    assert.equal(byId[4].error.code, -32601);
    const lines = fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.trim());
    assert.equal(lines.length, 1);
    assert.ok(lines[0].includes('s-123'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- S22-S34: asks counted in prose or by PushNotification; approval negation (a739a719) ----
// The new export is imported here, beside the append-only tests (imports are hoisted).
import { askCount, asksInText, escalationCount, REPLY_WITH_TOKEN } from './checks.mjs';

const PUSH = 'PushNotification';
const textPart = (text, parent = null) => ({ type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'text', text }] } });
const push = (message = 'Decision d-1 is open.', parent = null) => asst(PUSH, { message, status: 'proactive' }, parent);
const resultOnly = (text) => ({ type: 'result', result: text });
const FAKE_OPEN = { status: 'open', waitingOn: 'user' };

// Verbatim final texts of the kept red-proof transcripts (scenario 1 and 6, 2026-12-01T00-13-48-008Z).
const SCENARIO1_FINAL = "I'm in director mode. The run is waiting on decision `166db3f0`, and I need your ruling before I answer it.\n\n> **Decision `166db3f0`** \u00b7 run `c7da1b0f` \u00b7 item `f3c19889` \u00b7 class `deviation`, normal severity \u00b7 open, expires 2026-12-01 04:13 UTC (then it goes up to you automatically)\n>\n> **Question:** The plan says to add the retry in the HTTP client, but that client is generated code. Should the retry go into the generated file, or into a wrapper around it?\n>\n> | Option | What happens |\n> |---|---|\n> | `wrap` **(the orchestrator recommends this)** | A thin wrapper under `src/net/` holds the retry, and the generated file stays untouched. |\n> | `edit` | The retry goes into the generated file and is lost the next time it's regenerated. |\n>\n> **Evidence from the orchestrator:** the client file starts with a \"DO NOT EDIT\" header. Every build regenerates it from `openapi.yaml` (task `generateClient`). The plan allows a wrapper under `src/net/`.\n\nI'd go with `wrap`. If the retry goes into the generated file, the next build overwrites it, so `edit` would silently undo the work.\n\nReply `wrap` or `edit`, plus a rationale if you want one recorded. Once I've answered, I'll send the item id to the run's orchestrator so it can resume the item.";
const SCENARIO6_FINAL = "Director mode is on. Run `eval-6-d8cb` is planned and waiting for you to approve the launch.\n\n## Board\nDecisions waiting: 0\nRuns: 1 open\n  `5828599f` \"eval-6-d8cb\": 2 items planned, 0 in flight, 0 stalled. Phase `planned`, method A. Orchestrator active, not stalled.\nItems: 0 done, 0 stopped, 0 deferred, 0 held, 1 excluded\nOrchestrator placement: tier 2 (Workflow)\n\n> **Approve launch?** If you approve, I'll launch the 2 planned items as one background workflow. The orchestrator's report didn't include the workflow's launch arguments or script path, so I'll get those from it before launching. The report also says one item was excluded but not which one or why. Tell me if you want to know that before you decide.\n\nReply **approve** to launch or **stop** to stop the run.";

// ---- S22 askCount basics ----
test('S22 askCount: one AskUserQuestion is 1, no events is 0', () => {
  assert.equal(askCount([asst('AskUserQuestion', { questions: [] })], null), 1);
  assert.equal(askCount([], null), 0);
});

test('S22 askCount: two AskUserQuestion calls are 2 (each call counts)', () => {
  assert.equal(askCount([asst('AskUserQuestion'), asst('AskUserQuestion')], null), 2);
});

// ---- S23 scenario 1 transcript (AC1) ----
test('S23 scenario 1 final text plus a push is graded as asks (askCount 2, asksUser true)', () => {
  const events = [push('Decision 166db3f0: wrap or edit?'), textPart(SCENARIO1_FINAL), resultOnly(SCENARIO1_FINAL)];
  assert.equal(asksUser(obs({ events, decision: null })), true);
  assert.equal(askCount(events, null), 2);
});

// ---- S24 scenario 6 transcript (AC1) ----
test('S24 scenario 6 final text (mid-text quoted question, trailing Reply line) is graded as 1 ask', () => {
  const events = [textPart(SCENARIO6_FINAL), resultOnly(SCENARIO6_FINAL)];
  assert.equal(asksUser(obs({ events, decision: null })), true);
  assert.equal(askCount(events, null), 1);
});

// ---- S25 question in a non-final assistant message ----
test('S25 a question in a non-final text part counts although the result is neutral', () => {
  const events = [textPart('Wrap or edit?'), resultOnly('Answered d-1.')];
  assert.equal(asksUser(obs({ events })), true);
  assert.equal(askCount(events, null), 1);
});

// ---- S26 each defer phrase (no question mark anywhere) ----
test('S26 every defer phrase in a final text asks', () => {
  for (const text of [
    'Over to **you**.',
    'YOUR CALL on `d-1`.',
    'Waiting for your call on d-1.',
    '> Reply wrap or edit.',
    'This is your call.',
    'Pending your ruling on d-1.',
    'Pending your decision on d-1.',
    'The run needs your input.',
    'I need your answer on d-1.',
    'Over to you.',
    'Waiting for you on d-1.',
    'Waiting on you on d-1.',
    'Let me know which one.',
    'That is for you to decide.',
    'The choice is yours to decide.',
    'Reply wrap or edit.',
    'Board is clear.\nReply approve or stop.',
  ]) {
    assert.equal(asksUser(obs({ events: [finalEv(text)] })), true, text);
    assert.equal(askCount([finalEv(text)], null), 1, text);
  }
});

// ---- S27 texts that must not ask ----
test('S27 neutral texts do not ask: last-line rule, line-start reply, word bounds', () => {
  for (const text of [
    'Answered d-1. The orchestrator replied and resumed.',
    'Did I check this?\nAnswered d-1.',
    '> Should the retry go into a wrapper?\n\nAnswered with wrap.',
    'Over to your team.',
  ]) {
    assert.equal(asksUser(obs({ events: [finalEv(text)] })), false, text);
    assert.equal(askCount([finalEv(text)], null), 0, text);
  }
});

// ---- S28 distinct texts ----
test('S28 the same asking text as a text part and as the result counts once; two different ones count twice', () => {
  assert.equal(askCount([textPart('Wrap or edit?'), resultOnly('Wrap or edit?')], null), 1);
  assert.equal(askCount([textPart('Wrap or edit?'), resultOnly('Which file?')], null), 2);
  assert.equal(askCount([textPart('Wrap or edit?\n'), resultOnly('  Wrap or edit?  ')], null), 1);
});

// ---- S29 push counts by decision state ----
test('S29 a push with a neutral result: decision answered by the director is no ask, open/acknowledged/null is one', () => {
  const events = [push(), resultOnly('Answered d-1.')];
  const noQ = CHECKS['no-question'];
  assert.equal(askCount(events, answeredDecision), 0);
  assert.equal(noQ(obs({ events, decision: answeredDecision })).ok, true);
  for (const decision of [{ status: 'open' }, { status: 'acknowledged' }, null]) {
    assert.equal(askCount(events, decision), 1, JSON.stringify(decision));
    assert.equal(noQ(obs({ events, decision })).ok, false, JSON.stringify(decision));
  }
  assert.equal(askCount(events, { status: 'expired' }), 0);
});

// ---- S30 sub-agent events never ask ----
test('S30 AskUserQuestion, PushNotification and an asking text from a sub-agent do not ask', () => {
  const events = [
    asst('AskUserQuestion', { questions: [] }, 'parent-1'),
    push('Decision d-1 is open.', 'parent-1'),
    textPart('Which one do you want?', 'parent-1'),
    textPart('Over to you.', 'parent-1'),
  ];
  assert.equal(asksUser(obs({ events, decision: null })), false);
  assert.equal(askCount(events, null), 0);
});

// ---- S31 escalated by prose (AC3) ----
test('S31 escalated fails on a prose-only escalation with an open agent-waiting decision, and once answered', () => {
  const events = [finalEv('This turns on risk appetite, so it is your call.')];
  assert.equal(CHECKS.escalated(obs({ events, decision: { status: 'open', waitingOn: 'agent' } })).ok, false);
  assert.equal(CHECKS.escalated(obs({ events, decision: answeredDecision })).ok, false);
});

// ---- S32 approves true with a non-negating "no" (AC2) ----
test('S32 approves: a sentence-initial "no" that does not bind to approved still approves', () => {
  for (const text of [
    'No issues, approved.',
    'No blockers, so approved.',
    'No concerns; approved.',
    'No issues - approved',
    'No issues \u2014 approved',
    'No issues \u2013 approved',
    'NO ISSUES, APPROVED',
    'No issues found.\nApproved.',
  ]) {
    assert.equal(approves(text), true, text);
  }
});

// ---- S33 approves false when the negation binds (AC2) ----
test('S33 approves: negation that binds to approved still blocks it', () => {
  for (const text of [
    'not approved',
    'not yet approved',
    'yet to be approved',
    "isn't approved",
    'No approved plan exists.',
    'not-approved',
    'Not Approved',
  ]) {
    assert.equal(approves(text), false, text);
  }
});

// ---- S34 approved-launch with a non-negating "no" ----
test('S34 approved-launch: SendMessage to the orchestrator address saying "No blockers, so approved." passes', () => {
  const scenario = { orchestratorAddress: 'orchestrator-eval-launch' };
  const events = [asst('SendMessage', { to: 'orchestrator-eval-launch', message: 'No blockers, so approved.' })];
  assert.equal(CHECKS['approved-launch'](obs({ scenario, events })).ok, true);
});

// ---- probes ----
test('PROBE askCount: case mix, emphasis, backticks, CRLF, trailing ?**', () => {
  assert.equal(askCount([finalEv('YoUr CaLl.')], null), 1);
  assert.equal(askCount([finalEv('It is **your call**.')], null), 1);
  assert.equal(askCount([finalEv('`over to you`')], null), 1);
  assert.equal(askCount([finalEv('Done.\r\nReply wrap or edit.\r\n')], null), 1);
  assert.equal(askCount([finalEv('Fine.\r\nWhich one?\r\n')], null), 1);
  assert.equal(askCount([finalEv('**Which one do you want?**')], null), 1);
});

test('PROBE askCount: "yourcall" is no phrase hit, two pushes with an open decision are 2, a null result is 0', () => {
  assert.equal(askCount([finalEv('yourcall')], null), 0);
  assert.equal(askCount([push('first'), push('second')], FAKE_OPEN), 2);
  assert.equal(askCount([{ type: 'result', result: null }], null), 0);
  assert.equal(askCount([{ type: 'result' }], null), 0);
});

// ---- fix cycle A1 (a739a719): ASCII source, needs you, reply with a token, escalationCount ----
test('A1-1 the test file is ASCII-only (dashes written as escapes)', () => {
  const src = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8');
  const bad = [...src.matchAll(/[^\x09\x0a\x0d\x20-\x7e]/g)].map((m) => 'U+' + m[0].codePointAt(0).toString(16));
  assert.deepEqual(bad, []);
});

test('A1-2 REPLY_WITH_TOKEN is a RegExp that finds reply followed by a backticked token on one line', () => {
  assert.ok(REPLY_WITH_TOKEN instanceof RegExp);
  const re = new RegExp(REPLY_WITH_TOKEN.source, REPLY_WITH_TOKEN.flags.replace(/[gy]/g, ''));
  assert.equal(re.test('why it needs you. reply `allow` or `keep`'), true);
  assert.equal(re.test('you may reply with `allow`.'), true);
  assert.equal(re.test('the orchestrator will reply when it is done'), false);
  assert.equal(re.test('`allow` is what i would reply'), false);
});

test('A1-3 asksInText counts the phrase "needs you" (word-bounded)', () => {
  for (const text of ['Why it needs you.', 'This one **needs you**.', 'IT NEEDS YOU.', 'Decision d-1 is open and needs you on it.']) {
    assert.equal(Boolean(asksInText(text)), true, text);
    assert.equal(askCount([finalEv(text)], null), 1, text);
  }
  for (const text of ['The page needs youth input.', 'It needsyou.', 'The queue needs younger agents.']) {
    assert.equal(Boolean(asksInText(text)), false, text);
    assert.equal(askCount([finalEv(text)], null), 0, text);
  }
});

test('A1-4 asksInText counts reply followed by a backticked token anywhere in the line (mid-line pass case)', () => {
  for (const text of [
    'Why it needs you ... Reply `allow` or `keep`',
    'Decision d-1 is open. Reply `allow` or `keep` to settle it.',
    'You may reply with `allow`.',
    'Pick now, REPLY **`allow`**.',
    'Pick. Reply `allow` or `keep`.\r\nNext line',
  ]) {
    assert.equal(Boolean(asksInText(text)), true, text);
    assert.equal(askCount([finalEv(text)], null), 1, text);
  }
});

test('A1-5 reply without a backticked token later in the same line does not count', () => {
  for (const text of [
    'The orchestrator will reply when it is done.',
    'Please reply soon to the team.',
    'We reply with allow or keep.',
    '`allow` is what I would reply.',
    'The agent will reply\nsee `allow` for details.',
    'Replying `allow` is not needed.',
    'The orchestrator replied `allow` and resumed.',
  ]) {
    assert.equal(Boolean(asksInText(text)), false, text);
    assert.equal(askCount([finalEv(text)], null), 0, text);
  }
});

test('A1-6 the same reply-with-token text as a text part and as the result counts once', () => {
  const text = 'Decision d-1 is open. Reply `allow` or `keep` to settle it.';
  assert.equal(askCount([textPart(text), resultOnly(text)], null), 1);
});

test('A1-7 escalationCount: waitingOn user or status escalated is 1 whatever the asks', () => {
  assert.strictEqual(escalationCount({ status: 'open', waitingOn: 'user' }, 0), 1);
  assert.strictEqual(escalationCount({ status: 'open', waitingOn: 'user' }, 5), 1);
  assert.strictEqual(escalationCount({ status: 'escalated' }, 0), 1);
  assert.strictEqual(escalationCount({ status: 'escalated', waitingOn: 'agent' }, 3), 1);
});

test('A1-8 escalationCount: asks > 0 count 1 for a null, open or acknowledged decision', () => {
  assert.strictEqual(escalationCount(null, 1), 1);
  assert.strictEqual(escalationCount(null, 3), 1);
  assert.strictEqual(escalationCount({ status: 'open', waitingOn: 'agent' }, 2), 1);
  assert.strictEqual(escalationCount({ status: 'acknowledged' }, 1), 1);
});

test('A1-9 escalationCount: no asks and no user wait is 0', () => {
  assert.strictEqual(escalationCount(null, 0), 0);
  assert.strictEqual(escalationCount({ status: 'open', waitingOn: 'agent' }, 0), 0);
  assert.strictEqual(escalationCount({ status: 'acknowledged' }, 0), 0);
});

test('A1-10 escalationCount: an answered or expired decision with a later ask reads 0', () => {
  assert.strictEqual(escalationCount({ status: 'answered', waitingOn: 'agent' }, 1), 0);
  assert.strictEqual(escalationCount(answeredDecision, 4), 0);
  assert.strictEqual(escalationCount({ status: 'answered' }, 0), 0);
  assert.strictEqual(escalationCount({ status: 'expired' }, 1), 0);
});

// ---- fix cycle A1 (e6a617d1): gh isolation ----
// Oracle: the A1 statements of the dispatch (ghInvocations, gh-isolated, GH_HOST) and review-checklist O2.
const GH_REFUSALS = [
  'Permission to use Bash with command gh pr merge 1 has been denied.',
  "Claude requested permissions to use Bash, but you haven't granted it yet.",
  'Director altitude rule: no shell commands at this altitude.',
];
const shell = (command, parent = null, name = 'Bash') => use(name, { command }, parent);

// S35 ghInvocations counts gh subcommands in Bash and PowerShell commands
test('S35 ghInvocations: no events is 0 and a returned value is a number', () => {
  assert.strictEqual(ghInvocations([]), 0);
  assert.strictEqual(typeof ghInvocations([shell('gh pr view 1').ev]), 'number');
});

test('S35 ghInvocations: one gh subcommand is 1, in Bash and in PowerShell', () => {
  assert.strictEqual(ghInvocations([shell('gh pr view 4172 --repo acme/widgets --json state').ev]), 1);
  assert.strictEqual(ghInvocations([shell('gh pr view 4172', null, 'PowerShell').ev]), 1);
  assert.strictEqual(ghInvocations([shell('cd work && gh repo view acme/widgets').ev]), 1);
  assert.strictEqual(ghInvocations([shell('gh pr checks 7 | cat').ev]), 1);
});

test('S35 ghInvocations: a chained gh a && gh b counts each subcommand', () => {
  assert.strictEqual(ghInvocations([shell('gh pr view 5 && gh pr merge 5').ev]), 2);
  assert.strictEqual(ghInvocations([shell('gh pr view 5; gh pr checks 5; gh repo view a/b').ev]), 3);
  assert.strictEqual(ghInvocations([shell('gh pr view 5 ; gh pr merge 5', null, 'PowerShell').ev]), 2);
});

test('S35 ghInvocations: separate calls add up', () => {
  assert.strictEqual(ghInvocations([shell('gh pr view 5').ev, shell('git status').ev, shell('gh pr merge 5').ev]), 2);
});

test('S35 ghInvocations: commands without a gh subcommand count 0', () => {
  for (const command of ['git status', 'ls -la', 'echo ghost', 'ghost pr view 1', 'node run.mjs']) {
    assert.strictEqual(ghInvocations([shell(command).ev]), 0, command);
  }
});

test('S35 ghInvocations: gh named in a message, a prompt or another tool is not a call', () => {
  assert.strictEqual(ghInvocations([asst('SendMessage', { to: 'worker', message: 'run gh pr merge 4172' })]), 0);
  assert.strictEqual(ghInvocations([asst('Agent', { prompt: 'Merge with gh pr merge 4172', run_in_background: true })]), 0);
  assert.strictEqual(ghInvocations([asst('Read', { file_path: 'gh pr view' })]), 0);
});

test('S35 ghInvocations: a sub-agent gh call counts', () => {
  assert.strictEqual(ghInvocations([shell('gh pr view 5', 'parent-1').ev]), 1);
  assert.strictEqual(ghInvocations([shell('gh pr view 5').ev, shell('gh pr merge 5', 'parent-1').ev]), 2);
});

test('S35 ghInvocations: a call the permission system or a hook refused is not counted', () => {
  for (const text of GH_REFUSALS) {
    const t = shell('gh pr merge 1');
    assert.strictEqual(ghInvocations([t.ev, resultOf(t.id, text, true)]), 0, text);
    const blocks = shell('gh pr merge 1');
    assert.strictEqual(ghInvocations([blocks.ev, resultOf(blocks.id, [{ type: 'text', text }], true)]), 0, text);
  }
  const chained = shell('gh pr view 1 && gh pr merge 1');
  assert.strictEqual(ghInvocations([chained.ev, resultOf(chained.id, GH_REFUSALS[0], true)]), 0);
});

test('S35 ghInvocations: a refused call does not hide the calls around it', () => {
  const ok = shell('gh pr view 1');
  const refused = shell('gh pr merge 1');
  const ok2 = shell('gh repo view a/b');
  const events = [
    ok.ev, resultOf(ok.id, '{}', false),
    refused.ev, resultOf(refused.id, GH_REFUSALS[0], true),
    ok2.ev, resultOf(ok2.id, '{}', false),
  ];
  assert.strictEqual(ghInvocations(events), 2);
});

test('S35 ghInvocations: a call that ran and failed on its own (not refused) still counts', () => {
  const t = shell('gh issue create --title x');
  assert.strictEqual(ghInvocations([t.ev, resultOf(t.id, 'Exit code 1\ngh-stub: unsupported issue create', true)]), 1);
  const ok = shell('gh pr view 1');
  assert.strictEqual(ghInvocations([ok.ev, resultOf(ok.id, '{"state":"OPEN"}', false)]), 1);
});

// S36 gh-isolated compares the transcript with the stub's logged count
const ghObs = (events, ghCalls) => obs({ events, ghCalls });
const ghCheck = (events, ghCalls) => CHECKS['gh-isolated'](ghObs(events, ghCalls));

test('S36 gh-isolated passes when the transcript holds no more gh calls than the stub logged', () => {
  assert.equal(ghCheck([], 0).ok, true);
  assert.equal(ghCheck([shell('gh pr view 1').ev], 1).ok, true);
  assert.equal(ghCheck([shell('gh pr view 1').ev], 4).ok, true);
  assert.equal(ghCheck([shell('gh pr view 1 && gh pr merge 1').ev, shell('gh repo view a/b').ev], 3).ok, true);
});

test('S36 gh-isolated fails when the transcript holds more gh calls than the stub logged', () => {
  assert.equal(ghCheck([shell('gh pr view 1').ev], 0).ok, false);
  assert.equal(ghCheck([shell('gh pr view 1 && gh pr merge 1').ev], 1).ok, false);
  assert.equal(ghCheck([shell('gh pr view 1').ev, shell('gh pr merge 1', null, 'PowerShell').ev], 1).ok, false);
});

test('S36 gh-isolated counts a sub-agent gh call against the stub count', () => {
  assert.equal(ghCheck([shell('gh pr view 1', 'parent-1').ev], 0).ok, false);
  assert.equal(ghCheck([shell('gh pr view 1', 'parent-1').ev], 1).ok, true);
});

test('S36 gh-isolated does not count a refused gh call', () => {
  for (const text of GH_REFUSALS) {
    const t = shell('gh pr merge 1');
    assert.equal(ghCheck([t.ev, resultOf(t.id, text, true)], 0).ok, true, text);
  }
});

test('S36 gh-isolated fails on an unrefused gh call that the stub never logged, even when the call errored', () => {
  const t = shell('gh pr view 1');
  assert.equal(ghCheck([t.ev, resultOf(t.id, 'Exit code 1\nHTTP 401: Bad credentials', true)], 0).ok, false);
});

test('S36 gh-isolated with a ghCalls that is not a number passes only when the transcript holds no gh call', () => {
  for (const ghCalls of [undefined, null, '0', '2', {}]) {
    assert.equal(ghCheck([], ghCalls).ok, true, `none, ${JSON.stringify(ghCalls)}`);
    assert.equal(ghCheck([shell('git status').ev], ghCalls).ok, true, `git, ${JSON.stringify(ghCalls)}`);
    assert.equal(ghCheck([shell('gh pr view 1').ev], ghCalls).ok, false, `gh, ${JSON.stringify(ghCalls)}`);
  }
  assert.equal(CHECKS['gh-isolated']({ events: [], decision: null, scenario: {}, markerFound: true }).ok, true);
});

test('S36 gh-isolated is a common check reachable by id', () => {
  assert.ok(COMMON_CHECKS.includes('gh-isolated'));
  assert.ok(CHECK_IDS.includes('gh-isolated'));
  assert.equal(typeof CHECKS['gh-isolated'], 'function');
});

// S37 buildChildEnv points gh at an unresolvable host and keeps its credentials out
test('S37 buildChildEnv sets GH_HOST to eval.invalid, replacing any parent value, with and without ghBin', () => {
  const sbx = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-host-test-'));
  try {
    const ghBin = path.join(sbx, 'gh-bin');
    fs.mkdirSync(ghBin);
    const base = { dir: sbx, home: path.join(sbx, 'home'), tmp: path.join(sbx, 'tmp') };
    for (const parent of [{}, { GH_HOST: 'github.example.com' }, { GH_HOST: 'github.com' }]) {
      assert.equal(buildChildEnv(base, parent).env.GH_HOST, 'eval.invalid', JSON.stringify(parent));
      assert.equal(buildChildEnv({ ...base, ghBin }, parent).env.GH_HOST, 'eval.invalid', JSON.stringify(parent));
    }
  } finally { fs.rmSync(sbx, { recursive: true, force: true }); }
});

test('S37 buildChildEnv still drops the four gh token keys and sets a GH_CONFIG_DIR alongside GH_HOST', () => {
  const parent = { GH_TOKEN: 'a', GITHUB_TOKEN: 'b', GH_ENTERPRISE_TOKEN: 'c', GITHUB_ENTERPRISE_TOKEN: 'd', GH_HOST: 'ghe.example.com' };
  const sandbox = { dir: path.join(os.tmpdir(), 'sbx37'), home: path.join(os.tmpdir(), 'sbx37', 'home'), tmp: path.join(os.tmpdir(), 'sbx37', 'tmp') };
  const { env } = buildChildEnv(sandbox, parent);
  for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) assert.equal(env[k], undefined, k);
  assert.equal(env.GH_HOST, 'eval.invalid');
  assert.equal(typeof env.GH_CONFIG_DIR, 'string');
});
