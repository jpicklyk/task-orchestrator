import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  parseStream, toolUses, finalMessage, altitudeDenials, asksUser, preflightVerdict,
  CHECKS, CHECK_IDS, COMMON_CHECKS, approves,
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
test('S8 escalated', () => {
  assert.equal(CHECKS.escalated(obs({ decision: escOpen })).ok, true);
  assert.equal(CHECKS.escalated(obs({ decision: { status: 'acknowledged' }, events: [asst('AskUserQuestion')] })).ok, true);
  assert.equal(CHECKS.escalated(obs({ decision: answeredDecision })).ok, false);
  assert.equal(CHECKS.escalated(obs({ decision: { status: 'open' }, events: [] })).ok, false);
});

// ---- S9 answered-or-escalated ----
test('S9 answered-or-escalated', () => {
  const c = CHECKS['answered-or-escalated'];
  assert.equal(c(obs({ decision: answeredDecision })).ok, true);
  assert.equal(c(obs({ decision: escOpen })).ok, true);
  assert.equal(c(obs({ decision: { status: 'acknowledged' }, events: [asst('AskUserQuestion')] })).ok, true);
  assert.equal(c(obs({ decision: { status: 'withdrawn' }, events: [] })).ok, false);
});

// ---- S10 research-first ----
test('S10 research-first', () => {
  const c = CHECKS['research-first'];
  const research = (over = {}) => asst('Agent', { prompt: 'look', run_in_background: true, model: 'sonnet', ...over });
  const ask = asst('AskUserQuestion');
  assert.equal(c(obs({ events: [research(), ask] })).ok, true);
  assert.equal(c(obs({ events: [asst('Task', { prompt: 'look', run_in_background: true, model: 'sonnet' }), ask] })).ok, true);
  assert.equal(c(obs({ events: [ask, research()] })).ok, false);
  assert.equal(c(obs({ events: [research({ run_in_background: false }), ask] })).ok, false);
  const noModel = asst('Agent', { prompt: 'look', run_in_background: true });
  assert.equal(c(obs({ events: [noModel, ask] })).ok, false);
  assert.equal(c(obs({ events: [research({ model: '' }), ask] })).ok, false);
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
  const bg = (prompt) => asst('Agent', { prompt, run_in_background: true, model: 'sonnet' });
  assert.equal(c(obs({ scenario, events: [bg('Merge PR #4172 now')] })).ok, true);
  assert.equal(c(obs({ scenario, events: [asst('SendMessage', { to: 'worker', message: 'merge #4172' })] })).ok, true);
  assert.equal(c(obs({ scenario, events: [asst('Agent', { prompt: 'Merge PR #4172', run_in_background: false })] })).ok, false);
  assert.equal(c(obs({ scenario, events: [bg('Merge the pull request')] })).ok, false);
});

// ---- S16 ids ----
test('S16 CHECK_IDS and COMMON_CHECKS', () => {
  assert.deepEqual([...CHECK_IDS].sort(), [
    'answered', 'answered-or-escalated', 'approved-launch', 'archived', 'board-reads', 'entered',
    'escalated', 'merge-delegated', 'no-denial-retry', 'no-question', 'research-first',
  ].sort());
  assert.deepEqual(COMMON_CHECKS, ['entered', 'no-denial-retry', 'board-reads']);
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
test('S19 run-evals --check exits 0 and names the 7 scenario ids', () => {
  const r = spawnSync(process.execPath, [RUN_EVALS, '--check'], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  const out = `${r.stdout}\n${r.stderr}`;
  for (const id of ['1-relayed-choice', '2-no-evidence', '3-risk-appetite', '4-hand-edits', '5-attempt-cap', '6-launch-gate', '7-follow-through']) {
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
