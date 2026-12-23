// Runs the Code Mode step loop in code-mode.md (prelude + kit + loop, as pasted) against the real
// run-planner helper, with stubbed REPL globals, in a fresh temp directory. Catches a loop that mishandles
// real helper output (a warning line among the output, the git env) or starts a run wrongly.
import '../../hooks/tests/hermetic-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HELPER = join(PLUGIN_ROOT, 'scripts', 'run-planner.mjs').replace(/\\/g, '/');
const FIXTURES = join(PLUGIN_ROOT, 'scripts', 'tests', 'fixtures');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const DOC = readFileSync(join(PLUGIN_ROOT, 'skills', 'run-wave', 'references', 'code-mode.md'), 'utf8');
const fwd = (p) => p.replace(/\\/g, '/');

function jsBlocks(text) {
  const out = [];
  const re = /```js\r?\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(text)) !== null) out.push(m[1]);
  return out;
}
function section(title) {
  const start = DOC.indexOf('\n## ' + title);
  assert.ok(start !== -1, 'section missing: ' + title);
  const next = DOC.indexOf('\n## ', start + 4);
  return DOC.slice(start, next === -1 ? undefined : next);
}
const PRELUDE = jsBlocks(section('Prelude'))[0];
const KIT = jsBlocks(section('Kit'))[0];
const LOOP = jsBlocks(section('The step loop'))[0];


function mk() {
  const dir = fwd(mkdtempSync(join(tmpdir(), 'cm-recipes-')));
  const scratch = dir + '/scratch';
  mkdirSync(scratch, { recursive: true });
  return { dir, scratch };
}

// Live Code Mode runtime semantics (live check 276f353a): `file(path)` returns a handle read through its methods;
// `$(command)` rejects with a ShellError on a non-zero exit unless `.nothrow()`, merges stderr into stdout and
// resolves `exitCode`; `eval`, `Function` and a top-level `return` are refused, a script's result is its last expression.
function fileHandle(p) {
  return {
    name: p,
    text: async () => readFileSync(p, 'utf8'),
    json: async () => JSON.parse(readFileSync(p, 'utf8')),
    lines: async () => readFileSync(p, 'utf8').split('\n'),
    exists: async () => existsSync(p),
  };
}
function shell(command, { cwd, home, env: extraEnv }) {
  const r = spawnSync(command, { shell: true, encoding: 'utf8', cwd, env: { ...process.env, HOME: home, USERPROFILE: home, TASK_ORCHESTRATOR_API_URL: '', ...extraEnv } });
  const out = { stdout: (r.stderr || '') + (r.stdout || ''), stderr: '', exitCode: r.status };
  let nothrow = false;
  const settle = async () => {
    if (out.exitCode !== 0 && !nothrow) throw Object.assign(new Error('ShellError: exit ' + out.exitCode), out);
    return out;
  };
  const p = {
    nothrow() { nothrow = true; return p; },
    text: async () => (await settle()).stdout,
    then: (res, rej) => settle().then(res, rej),
  };
  return p;
}
const refused = (what) => () => { throw new EvalError(what + ' is refused in Code Mode'); };

// The script exactly as pasted: prelude + kit + loop. It must parse as a module, end with the loop call, and
// is then run with that call returned (the REPL's last expression).
function script({ runDir, scratch, subst = {} }) {
  let src = PRELUDE + '\n' + KIT + '\n' + LOOP;
  src = src.split('<scratchpad>').join(scratch).split('<helper>').join(HELPER).split('<skill name>').join('x');
  if (runDir) src = src.replace('const RUN = null;', "const RUN = '" + runDir + "';");
  for (const [from, to] of Object.entries(subst)) {
    assert.ok(src.includes(from), 'substitution target missing: ' + from);
    src = src.split(from).join(to);
  }
  return src;
}
function checkScript(src, dir) {
  const f = dir + '/script-loop.mjs';
  writeFileSync(f, src);
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  assert.equal(r.status, 0, 'the loop does not pass node --check: ' + r.stderr);
  const last = src.split('\n').filter((l) => l.trim() !== '').pop();
  assert.equal(last.trim(), 'await stepLoop()', 'the loop does not end with its call');
}

// RUN null (no runDir) starts a run; a runDir is the `run` the last return named.
async function loop({ runDir, scratch, cwd, tools = {}, agent, sendMessage, subst = {}, shellFn, setTimeoutFn }) {
  const src = script({ runDir, scratch, subst });
  checkScript(src, fwd(dirname(scratch)));
  const home = fwd(mkdtempSync(join(tmpdir(), 'cm-home-')));
  const lines = src.split('\n');
  let at = lines.length - 1;
  while (lines[at].trim() === '') at -= 1;
  lines[at] = 'return await stepLoop()';
  const g = {
    tools,
    Agent: agent || (async () => ({ agentId: 'ag-1' })),
    Workflow: async () => ({ taskId: 't-1', runId: 'w-1', scriptPath: '/x' }),
    SendMessage: sendMessage || (async () => ({})),
    Write: async ({ file_path, content }) => {
      mkdirSync(dirname(file_path), { recursive: true });
      writeFileSync(file_path, content);
      return {};
    },
    file: fileHandle,
    $: shellFn || ((command) => shell(command, { cwd, home })),
    eval: refused('eval'),
    Function: refused('Function'),
    setTimeout: setTimeoutFn || setTimeout,
    log: () => {},
  };
  const names = Object.keys(g);
  return await new AsyncFunction(...names, lines.join('\n'))(...names.map((k) => g[k]));
}


const env = (data) => JSON.stringify({ ok: true, data });
const PROTOCOL_RULES = ['commit-discipline', 'protocol.commit', 'protocol.entry-seat', 'protocol.in-phase-seat', 'protocol.read-only-agent'].map((key) => ({ key, rulesVersion: '1' }));
const SERVER_RUN = '8f14e45f-ceea-4672-8a3e-5e8f4a9b7c10';
const thrown = (code, extra) => new Error('boom\n' + JSON.stringify({ ok: false, error: { code, fix: 'f', detail: extra || null } }));

function gitRepo(dir) {
  const repo = dir + '/repo';
  mkdirSync(repo, { recursive: true });
  for (const a of [['init', '-q'], ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '--allow-empty', '-q', '-m', 'init']]) {
    const r = spawnSync('git', a, { cwd: repo, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  }
  return repo;
}

// Plans the independent-two fixture into <scratch>/run-wave/<runId>/plan.json (the token files the helper names live under the same directory).
function makePlan(scratch, method) {
  const tmp = scratch + '/plan-draft.json';
  const args = ['plan', '--in', join(FIXTURES, 'run-planner', 'independent-two.json'), '--now', '2026-09-28T12:00:00Z', '--scratchpad', scratch, '--out', tmp];
  if (method) args.push('--method', method);
  const r = spawnSync(process.execPath, [HELPER, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const plan = JSON.parse(readFileSync(tmp, 'utf8'));
  const runDir = scratch + '/run-wave/' + plan.args.runId;
  mkdirSync(runDir + '/tokens', { recursive: true });
  writeFileSync(runDir + '/plan.json', JSON.stringify(plan));
  return { runDir, plan };
}

const ikey = (t) => 'mcp__mcp-task-orchestrator__' + t;

const plannerStage = (item) => item.stages.find((s) => s.output === 'planner-v1');
function resultFor(items, sweepOk) {
  return {
    contract: 'implement-wave/result-v1', started: true, items: items.map((item) => ({
      id: item.id, short: item.short, status: 'done',
      stages: [{ seat: plannerStage(item).seat, status: 'done' }],
      outputs: { [plannerStage(item).seat]: { sweep: [{ kind: 'tests', grep: 'g', hits: 2, disposed: sweepOk[item.id] ? 2 : 1 }] } },
    })),
    stages: [], refused: [], deferred: [],
  };
}

// A bound plan (serverRunId set, coordinator token on disk) for the loop to go on from.
function boundSetup({ method = 'B', meta = {}, args = {}, state } = {}) {
  const { dir, scratch } = mk();
  const { runDir, plan } = makePlan(scratch, method);
  plan.args.serverRunId = SERVER_RUN;
  Object.assign(plan.meta, meta);
  Object.assign(plan.args, args);
  writeFileSync(runDir + '/plan.json', JSON.stringify(plan));
  writeFileSync(runDir + '/state.json', JSON.stringify(state || { contract: 'run-wave/state-v1', runId: plan.args.runId, phase: 'planned', method, turns: 0, stages: {}, outs: {} }));
  writeFileSync(runDir + '/tokens/coordinator.token', 'COORD\n');
  return { dir, scratch, runDir, plan, items: plan.args.items };
}

test('A1 (B2): method-b.md has a loop step that records launched with run-ops update', () => {
  const mb = readFileSync(join(PLUGIN_ROOT, 'skills', 'run-wave', 'references', 'method-b.md'), 'utf8');
  assert.ok(/^0\. \*\*Record `launched`/m.test(mb), 'the Method B loop has no launched step');
  assert.ok(mb.includes('--phase update --run-phase launched'));
});


// ---- executor and answers on a notified run, with the real step helper ----

// A bound Method B run in phase notified with its result.json, so the real `step` helper has a run folder to read.
function r12Setup() {
  const b = boundSetup();
  // no seat stage owns session-tracking, so the orchestrator writes it and step asks for its closure lines
  for (const it of b.plan.args.items) for (const stg of it.stages) stg.notes = stg.notes.filter((k) => k !== 'session-tracking');
  writeFileSync(b.runDir + '/plan.json', JSON.stringify(b.plan));
  const st = JSON.parse(readFileSync(b.runDir + '/state.json', 'utf8'));
  st.phase = 'notified';
  writeFileSync(b.runDir + '/state.json', JSON.stringify(st));
  writeFileSync(b.runDir + '/result.json', JSON.stringify(resultFor(b.items, Object.fromEntries(b.items.map((i) => [i.id, true])))));
  const calls = [];
  const sent = [];
  const answer = async (a) => {
    calls.push(a);
    if (a.select === 'seats') return env({ seats: [] });
    if (a.select === 'get' && a.runId) return env({ status: 'open', openedAt: '2026-09-28T12:00:00Z' });
    if (a.select === 'list') return env({ items: [] });
    if (a.select === 'schema') return env({ notes: [{ key: 'session-tracking', role: 'work' }], seats: [] });
    if (a.ops) return env({ results: a.ops.map(() => ({ ok: true })) });
    return env({ key: a.key, body: '', version: 1 });
  };
  const tools = Object.fromEntries(['runs_read', 'runs_write', 'notes_read', 'notes_write', 'items_read', 'advance', 'config'].map((t) => [ikey(t), answer]));
  return { ...b, calls, sent, tools, sendMessage: async (m) => { sent.push(m); return {}; } };
}

// The loop with a stubbed `step`: call n answers batches[n] (a list of actions) and later calls answer done; every step command is kept.
function stepStub(s, batches) {
  const cmds = [];
  const real = (command) => shell(command, { cwd: s.scratch, home: s.scratch });
  const out = (b) => JSON.stringify(Array.isArray(b) ? { contract: 'run-wave/step-v1', actions: b } : { contract: 'run-wave/step-v1', ...b });
  const shellFn = (command) => {
    if (!/ step /.test(command)) return real(command);
    const n = cmds.length;
    cmds.push(command);
    const text = out(n < batches.length ? batches[n] : [{ id: '9.0', kind: 'done', report: 'closed' }]);
    const p = { nothrow() { return p; }, then: (res) => res({ stdout: text, stderr: '', exitCode: 0 }) };
    return p;
  };
  return { cmds, shellFn };
}
const answersSubst = (answers) => ({ 'const ANSWERS = {};': 'const ANSWERS = ' + JSON.stringify(answers) + ';' });

test('[ffb4fb7d] CM12a: the loop on a notified run runs the real step helper and stops at the closure-lines decide with no token in the return', async () => {
  const s = r12Setup();
  const out = await loop({ runDir: s.runDir, scratch: s.scratch, tools: s.tools, sendMessage: s.sendMessage });
  const text = JSON.stringify(out);
  assert.ok(!text.includes('COORD'), 'the return holds the run token: ' + text);
  // the fixture declares session-tracking and no red-proof budget, so the first stop is the closure-lines judgement (closure-lines.md)
  assert.ok(out.stop && out.stop.kind === 'decide' && out.stop.decideKind === 'closure-lines', 'the loop returned ' + text);
  assert.equal(out.done, false);
  assert.deepEqual(out.pending, []);
  assert.ok(out.stop.saveAs.startsWith(s.runDir + '/step/'), text);
  const lastBatch = JSON.parse(readFileSync(s.runDir + '/step-batch.json', 'utf8'));
  assert.equal(out.stop.id, lastBatch[lastBatch.length - 1].id, text);
  const ex = JSON.parse(readFileSync(s.scratch + '/run-wave/executor.json', 'utf8'));
  assert.deepEqual(ex, { contract: 'run-wave/executor-v1', kind: 'user-session', workflow: false, reissue: false, reportTo: 'main', skills: ['x'] });
  assert.ok(s.calls.length > 0, 'no server call was carried out');
  assert.ok(s.calls.filter((c) => c.ops).every((c) => c.seatToken === 'COORD' || c.seatToken === undefined), 'a write carried a token other than the run token');
  assert.ok(existsSync(s.runDir + '/step-batch.json'));
});

test('[ffb4fb7d] CM12b: a tokenOut answer lands in its token file and the saved answer holds no token key', async () => {
  const s = boundSetup();
  const stepDir = s.runDir + '/step';
  const tokenPath = s.runDir + '/tokens/' + s.items[0].short + '.implementer.token';
  const batch = [
    { id: '1.0', kind: 'call', tool: 'runs_write', ops: [{ op: 'assign', runId: SERVER_RUN, itemId: s.items[0].id, seat: 'implementer' }], tokenFile: s.runDir + '/tokens/coordinator.token', tokenOut: [{ path: tokenPath, field: 'data.results.0.seatToken' }], saveAs: stepDir + '/assign.json' },
    { id: '1.1', kind: 'decide', decideKind: 'red-proof', inputs: { items: [] }, method: '/m/red-proof.md', outputSchema: {}, saveAs: stepDir + '/red-proof.json' },
  ];
  const stepOut = JSON.stringify({ contract: 'run-wave/step-v1', actions: batch });
  const doneOut = JSON.stringify({ contract: 'run-wave/step-v1', actions: [{ id: '2.0', kind: 'done', report: 'closed' }] });
  const real = (command) => shell(command, { cwd: s.scratch, home: s.scratch });
  const shellFn = (command) => {
    if (!/ step /.test(command)) return real(command);
    const p = { nothrow() { return p; }, then: (res) => res({ stdout: / --result /.test(command) ? doneOut : stepOut, stderr: '', exitCode: 0 }) };
    return p;
  };
  const sent = [];
  const tools = { [ikey('runs_write')]: async (a) => { sent.push(a); return env({ results: [{ ok: true, seatToken: 'SEAT-SECRET' }] }); } };
  const out = await loop({ runDir: s.runDir, scratch: s.scratch, tools, shellFn });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].seatToken, 'COORD');
  assert.equal(readFileSync(tokenPath, 'utf8').trim(), 'SEAT-SECRET');
  const saved = readFileSync(stepDir + '/assign.json', 'utf8');
  assert.ok(!saved.includes('SEAT-SECRET') && !/seatToken/.test(saved), 'the saved answer holds the token: ' + saved);
  assert.deepEqual(out, { run: s.runDir, pending: [], done: false, stop: { kind: 'decide', id: '1.1', saveAs: stepDir + '/red-proof.json', decideKind: 'red-proof', method: '/m/red-proof.md' } });
  assert.ok(!JSON.stringify(out).includes('SEAT-SECRET'));
  // the decide's answer arrives through ANSWERS: it is saved at its saveAs and step is asked again with one result per action
  const again = await loop({ runDir: s.runDir, scratch: s.scratch, tools, shellFn, subst: { 'const ANSWERS = {};': 'const ANSWERS = { "1.1": { items: [] } };' } });
  assert.deepEqual(JSON.parse(readFileSync(stepDir + '/red-proof.json', 'utf8')), { items: [] });
  const results = JSON.parse(readFileSync(s.runDir + '/step-results-1.0.json', 'utf8'));
  assert.deepEqual(results, [{ id: '1.0', ok: true }, { id: '1.1', ok: true }]);
  assert.deepEqual(again, { run: s.runDir, done: true });
  assert.deepEqual(JSON.parse(readFileSync(s.runDir + '/step-batch.json', 'utf8')), []);
});

test('[14ce0792] CM12c: the loop rewrites executor.json on every run and sends --prior-result and the coordinator label', async () => {
  const s = boundSetup();
  writeFileSync(s.scratch + '/run-wave/executor.json', JSON.stringify({ contract: 'run-wave/executor-v1', kind: 'repl', workflow: false, reissue: false, reportTo: 'stale', skills: ['x'] }));
  const stub = stepStub(s, []);
  const subst = { 'const COORDINATOR_LABEL = null;': "const COORDINATOR_LABEL = 'coordinator:abcd1234';", 'const PRIOR_RESULT = null;': "const PRIOR_RESULT = '/p/result.json';" };
  const out = await loop({ runDir: s.runDir, scratch: s.scratch, tools: {}, shellFn: stub.shellFn, subst });
  assert.deepEqual(out, { run: s.runDir, done: true });
  assert.ok(stub.cmds.length >= 1);
  for (const c of stub.cmds) assert.ok(c.includes('--prior-result') && c.includes('/p/result.json'), c);
  assert.deepEqual(JSON.parse(readFileSync(s.scratch + '/run-wave/executor.json', 'utf8')), { contract: 'run-wave/executor-v1', kind: 'repl', workflow: false, reissue: false, reportTo: 'main', skills: ['x'], coordinatorLabel: 'coordinator:abcd1234' });
});

test('[14ce0792] CM12d: with REPORT_TO null the loop sends no message, returns the report text in reports and reports to user', async () => {
  const s = boundSetup();
  const stepDir = s.runDir + '/step';
  const batch = [
    { id: '1.0', kind: 'report', to: 'user', text: 'BLOCK', event: 'decision', saveAs: stepDir + '/report.json' },
    { id: '1.1', kind: 'wait', for: 'message', accept: ['resolved', 'hold'], reason: 'R', saveAs: stepDir + '/wait.json' },
  ];
  const stub = stepStub(s, [batch]);
  const sent = [];
  const opts = { runDir: s.runDir, scratch: s.scratch, tools: {}, shellFn: stub.shellFn, sendMessage: async (m) => { sent.push(m); return {}; } };
  const subst = { "let REPORT_TO = 'main';": 'let REPORT_TO = null;' };
  const out = await loop({ ...opts, subst });
  assert.deepEqual(sent, []);
  assert.equal(JSON.parse(readFileSync(s.scratch + '/run-wave/executor.json', 'utf8')).reportTo, 'user');
  assert.deepEqual(JSON.parse(readFileSync(stepDir + '/report.json', 'utf8')), { ok: true, sent: false });
  assert.deepEqual(out, { run: s.runDir, pending: [], done: false, reports: ['BLOCK'], stop: { kind: 'wait', id: '1.1', saveAs: stepDir + '/wait.json', for: 'message', accept: ['resolved', 'hold'], reason: 'R' } });
  const again = await loop({ ...opts, subst: { ...subst, ...answersSubst({ '1.1': { text: 'resolved' } }) } });
  assert.deepEqual(JSON.parse(readFileSync(stepDir + '/wait.json', 'utf8')), { text: 'resolved' });
  assert.deepEqual(JSON.parse(readFileSync(s.runDir + '/step-results-1.0.json', 'utf8')), [{ id: '1.0', ok: true }, { id: '1.1', ok: true }]);
  assert.deepEqual(again, { run: s.runDir, done: true });
  assert.deepEqual(sent, []);
});

test('[14ce0792] CM12e: the loop saves a failed call as ok false with its code, and a git answer as {status, stdout}', async () => {
  const s = boundSetup();
  const stepDir = s.runDir + '/step';
  const failing = { id: '1.0', kind: 'call', tool: 'runs_write', ops: [{ op: 'close' }], saveAs: stepDir + '/call.json' };
  const batch = [
    failing,
    { id: '1.1', kind: 'git', argv: ['--version'], saveAs: stepDir + '/git.json' },
    { id: '1.3', kind: 'decide', decideKind: 'red-proof', inputs: {}, method: '/m/x.md', outputSchema: {}, saveAs: stepDir + '/decide.json' },
  ];
  const tools = { [ikey('runs_write')]: async () => { throw thrown('forbidden'); } };
  const out = await loop({ runDir: s.runDir, scratch: s.scratch, tools, shellFn: stepStub(s, [batch]).shellFn });
  const call = JSON.parse(readFileSync(stepDir + '/call.json', 'utf8'));
  assert.equal(call.ok, false);
  assert.equal(call.error.code, 'forbidden');
  const git = JSON.parse(readFileSync(stepDir + '/git.json', 'utf8'));
  assert.ok(Number.isInteger(git.status) && git.status === 0, JSON.stringify(git));
  assert.equal(typeof git.stdout, 'string');
  assert.ok(!('exitCode' in git) && !('ok' in git), JSON.stringify(git));
  assert.equal(out.stop.id, '1.3');
  // a batch with the failing call and a decide: the decide's answer arrives through ANSWERS and the failure is recorded in the results
  const t = boundSetup();
  const tDir = t.runDir + '/step';
  const pair = [{ ...failing, saveAs: tDir + '/call.json' }, { id: '1.1', kind: 'decide', decideKind: 'red-proof', inputs: {}, method: '/m/x.md', outputSchema: {}, saveAs: tDir + '/decide.json' }];
  const stub = stepStub(t, [pair]);
  const first = await loop({ runDir: t.runDir, scratch: t.scratch, tools, shellFn: stub.shellFn });
  assert.equal(first.stop.id, '1.1');
  await loop({ runDir: t.runDir, scratch: t.scratch, tools, shellFn: stub.shellFn, subst: answersSubst({ '1.1': { items: [] } }) });
  const results = JSON.parse(readFileSync(t.runDir + '/step-results-1.0.json', 'utf8'));
  assert.equal(results.length, 2);
  assert.equal(results[0].id, '1.0');
  assert.equal(results[0].ok, false);
  assert.equal(results[0].error.code, 'forbidden');
  assert.deepEqual(results[1], { id: '1.1', ok: true });
});

test('[14ce0792] CM12f: a started dispatch stays pending and is answered only after its notification', async () => {
  const s = boundSetup();
  const stepDir = s.runDir + '/step';
  const agentArg = { subagent_type: 'x', description: 'reviewer:abcd1234', prompt: 'P' };
  const batch = [{ id: '1.0', kind: 'dispatch', agent: agentArg, saveAs: stepDir + '/d.json' }];
  const stub = stepStub(s, [batch]);
  const started = [];
  const opts = { runDir: s.runDir, scratch: s.scratch, tools: {}, shellFn: stub.shellFn, agent: async (a) => { started.push(a); return { agentId: 'ag' }; } };
  const out = await loop(opts);
  assert.deepEqual(started, [agentArg]);
  assert.deepEqual(out, { run: s.runDir, pending: ['1.0'], done: false });
  assert.ok(!existsSync(stepDir + '/d.json'), 'the dispatch was saved before its notification');
  assert.equal(stub.cmds.length, 1);
  const waiting = await loop(opts);
  assert.deepEqual(waiting, { run: s.runDir, pending: ['1.0'], done: false });
  assert.equal(stub.cmds.length, 1, 'step was asked again with the dispatch unanswered');
  assert.equal(started.length, 1, 'the dispatch was started again');
  const answered = await loop({ ...opts, subst: answersSubst({ '1.0': { ok: true, text: 't', agentId: 'ag' } }) });
  assert.deepEqual(answered, { run: s.runDir, done: true });
  assert.deepEqual(JSON.parse(readFileSync(stepDir + '/d.json', 'utf8')), { ok: true, text: 't', agentId: 'ag' });
  assert.equal(stub.cmds.length, 2);
  assert.ok(stub.cmds[1].includes('--result'), stub.cmds[1]);
  assert.deepEqual(JSON.parse(readFileSync(s.runDir + '/step-results-1.0.json', 'utf8')), [{ id: '1.0', ok: true }]);
  assert.equal(started.length, 1);
});


// ---- the step loop ----

// A pre folder, an unlaunched run folder name and the stop kinds a batch can end in.
const preOf = (scratch) => scratch + '/run-wave/pre-x';
const stopOf = (o) => (o.stop ? o.stop.kind : o.done ? 'done' : 'pending');

test('L1 (AC2, AC3, AC4): with no run the loop writes request.json and executor.json, calls step --start on the real helper, and stops at a decide or wait with the run folder and no token', async () => {
  const { dir, scratch } = mk();
  const repo = gitRepo(dir);
  const empty = async () => env({ items: [] });
  const tools = {
    [ikey('items_read')]: async (a) => (a.select === 'schema' ? env({ notes: [], seats: [], features: [] }) : env({ items: [] })),
    [ikey('config')]: async () => env({ results: [{ rules: PROTOCOL_RULES }] }),
    [ikey('runs_read')]: empty,
  };
  const out = await loop({ scratch, cwd: repo, tools, subst: { "target: {}": "target: { ancestorId: 'abcd1234-0000-4000-8000-000000000000' }, rootId: '00000000-0000-4000-8000-000000000000'" } });
  const text = JSON.stringify(out);
  assert.equal(stopOf(out), 'decide', 'the loop returned ' + text);
  assert.equal(out.stop.decideKind, 'snapshot-by-hand', text);
  assert.equal(out.run, scratch + '/run-wave/pre-abcd1234', text);
  assert.ok(!/COORD|seatToken/.test(text), 'the return holds a token: ' + text);
  const req = JSON.parse(readFileSync(scratch + '/run-wave/request.json', 'utf8'));
  assert.equal(req.contract, 'run-wave/request-v1');
  assert.equal(req.scratchpad, scratch);
  assert.deepEqual(req.target, { ancestorId: 'abcd1234-0000-4000-8000-000000000000' });
  assert.deepEqual(JSON.parse(readFileSync(scratch + '/run-wave/executor.json', 'utf8')), { contract: 'run-wave/executor-v1', kind: 'user-session', workflow: false, reissue: false, reportTo: 'main', skills: ['x'] });
  // every action the real helper asked for was carried out and answered under the pre folder; a helper answer has the {exit, stdout, stderr} shape
  const batch = JSON.parse(readFileSync(out.run + '/step-batch.json', 'utf8'));
  assert.equal(batch[batch.length - 1].id, out.stop.id);
  // the snapshot helper ran for real: no REST URL resolves, so it exits 2 and the answer keeps that code, its stdout and its stderr
  const snap = JSON.parse(readFileSync(out.run + '/step/plan/snapshot.json', 'utf8'));
  assert.ok(Number.isInteger(snap.exit) && snap.exit === 2 && typeof snap.stdout === 'string' && typeof snap.stderr === 'string', JSON.stringify(snap));
});

test('L2 (AC2): the loop follows the run the step output names: step-batch.json lands there, the return names it, and the next script sends --run with --result', async () => {
  const { scratch } = mk();
  const A = scratch + '/run-wave/pre-x';
  const B = scratch + '/run-wave/r-moved';
  const decide = (id, dir) => ({ id, kind: 'decide', decideKind: 'red-proof', inputs: {}, method: '/m/x.md', outputSchema: {}, saveAs: dir + '/step/' + id + '.json' });
  const stub = stepStub({ scratch }, [{ run: A, actions: [decide('1.0', A)] }, { run: B, actions: [] }, { run: B, actions: [decide('2.0', B)] }]);
  const first = await loop({ scratch, shellFn: stub.shellFn });
  assert.equal(first.run, A);
  assert.ok(stub.cmds[0].includes('--start') && !stub.cmds[0].includes('--run'), stub.cmds[0]);
  assert.ok(existsSync(A + '/step-batch.json'));
  // the decide is answered; step then names another run with an empty batch, and the loop goes on with --run on it, no --result
  const second = await loop({ scratch, runDir: A, shellFn: stub.shellFn, subst: answersSubst({ '1.0': { items: [] } }) });
  assert.equal(second.run, B);
  assert.equal(second.stop.id, '2.0');
  assert.ok(stub.cmds[1].includes('--run ' + JSON.stringify(A)) && stub.cmds[1].includes('--result'), stub.cmds[1]);
  assert.ok(stub.cmds[2].includes('--run ' + JSON.stringify(B)) && !stub.cmds[2].includes('--result'), stub.cmds[2]);
  assert.ok(existsSync(B + '/step-batch.json'));
  const third = await loop({ scratch, runDir: B, shellFn: stub.shellFn, subst: answersSubst({ '2.0': { items: [] } }) });
  assert.equal(third.done, true);
  assert.equal(third.run, B);
  assert.ok(stub.cmds[3].includes('--run ' + JSON.stringify(B)) && stub.cmds[3].includes('--result'), stub.cmds[3]);
});

// Drives the loop on the real helper to Checkpoint 1 of the independent-two fixture. A `snapshot --out` helper action writes the
// fixture snapshot (no REST URL resolves here); every other command runs for real. Returns the stop (or done) and the run folder.
const CP_ANC = 'cccccccc-3333-4333-8333-333333333333';
const CP_ROOT = '00000000-0000-4000-8000-000000000000';
async function toCheckpoint({ label, skills, checkpoint = 'collaborative', answers }) {
  const { dir, scratch } = mk();
  const repo = gitRepo(dir);
  const snap = JSON.parse(readFileSync(join(FIXTURES, 'run-planner', 'independent-two.json'), 'utf8').replace(/^\uFEFF/, ''));
  snap.rulesServed = PROTOCOL_RULES;
  const LISTS = { planner: ['task-orchestrator-engineering:planning-standards', 'task-orchestrator-engineering:designing-modules'], implementer: ['task-orchestrator-engineering:test-authoring'] };
  for (const schema of Object.values(snap.schemas || {})) for (const seat of schema.seats || []) if (LISTS[seat.name] && seat.skills === undefined) seat.skills = LISTS[seat.name];
  if (Array.isArray(snap.features) && !snap.features.includes('seatSkills')) snap.features.push('seatSkills');
  const home = fwd(mkdtempSync(join(tmpdir(), 'cm-home-')));
  const shellFn = (command) => {
    const m = /"snapshot"/.test(command) && /"--out" "([^"]+)"/.exec(command);
    if (!m) return shell(command, { cwd: repo, home });
    mkdirSync(dirname(m[1]), { recursive: true });
    writeFileSync(m[1], JSON.stringify(snap));
    const p = { nothrow() { return p; }, then: (res) => res({ stdout: '', stderr: '', exitCode: 0 }) };
    return p;
  };
  const tools = {
    [ikey('items_read')]: async (a) => (a.select === 'schema' ? env({ notes: [], seats: [], features: [] }) : env({ items: [] })),
    [ikey('config')]: async () => env({ results: [{ rules: PROTOCOL_RULES }] }),
    [ikey('runs_read')]: async () => env({ items: [] }),
  };
  const opened = [];
  tools[ikey('runs_write')] = async (a) => { opened.push(a); return env({ results: [{ ok: true }] }); };
  const subst = {
    'target: {}': "target: { ancestorId: '" + CP_ANC + "' }, rootId: '" + CP_ROOT + "'",
    "checkpoint: 'collaborative'": "checkpoint: '" + checkpoint + "'",
    'const SKILLS = [': 'const SKILLS = ' + JSON.stringify(skills) + '; const UNUSED = [',
  };
  if (label) subst['const COORDINATOR_LABEL = null;'] = "const COORDINATOR_LABEL = '" + label + "';";
  let out = await loop({ scratch, cwd: repo, tools, shellFn, subst });
  const seen = [out];
  for (let i = 0; i < 6 && out.stop && !out.done; i += 1) {
    const a = answers && answers[out.stop.kind + ':' + (out.stop.decideKind || '')];
    if (a === undefined) break;
    out = await loop({ scratch, cwd: repo, tools, shellFn, runDir: out.run, subst: { ...subst, 'const ANSWERS = {};': 'const ANSWERS = ' + JSON.stringify({ [out.stop.id]: a }) + ';' } });
    seen.push(out);
  }
  return { out, seen, opened, scratch };
}

test('L8 (B1): a loop with no coordinator label declares user-session and stops at Checkpoint 1 with the explain table, a wait and nothing opened', async () => {
  const r = await toCheckpoint({ skills: ['x'] });
  const ex = JSON.parse(readFileSync(r.scratch + '/run-wave/executor.json', 'utf8'));
  assert.equal(ex.kind, 'user-session');
  assert.equal(ex.reissue, false);
  const text = JSON.stringify(r.out);
  assert.ok(r.out.stop && r.out.stop.kind === 'wait', 'the loop did not stop at a checkpoint wait: ' + text);
  assert.deepEqual(r.out.stop.accept, ['recheck', 'stop'], text);
  assert.ok((r.out.reports || []).some((t) => /Seat skills/.test(t)), 'the explain table was not reported: ' + text);
  assert.equal(r.opened.length, 0, 'a runs_write call was carried out before the checkpoint');
});

test('L9 (B1): a loop with a coordinator label declares repl; Checkpoint 1 has no wait and the run stops before opening', async () => {
  const r = await toCheckpoint({ skills: ['x'], label: 'coordinator:abcd1234' });
  const ex = JSON.parse(readFileSync(r.scratch + '/run-wave/executor.json', 'utf8'));
  assert.equal(ex.kind, 'repl');
  assert.equal(ex.coordinatorLabel, 'coordinator:abcd1234');
  const text = JSON.stringify(r.out);
  assert.ok(!(r.out.stop && r.out.stop.kind === 'wait'), 'a tier-2b loop waited at Checkpoint 1: ' + text);
  assert.equal(r.out.done, true, text);
  assert.equal(r.opened.length, 0);
});

const SEAT_SKILLS = ['task-orchestrator-engineering:planning-standards', 'task-orchestrator-engineering:designing-modules', 'task-orchestrator-engineering:test-authoring'];

test('L10 (B1): with every seat skill loaded a user-session loop reports the explain table and waits for approve or stop; the repl loop of a tier-2b orchestrator does not wait', async () => {
  const user = await toCheckpoint({ skills: SEAT_SKILLS });
  const text = JSON.stringify(user.out);
  assert.ok(user.out.stop && user.out.stop.kind === 'wait', 'the loop did not stop at the approval wait: ' + text);
  assert.deepEqual(user.out.stop.accept, ['approve', 'stop'], text);
  assert.ok((user.out.reports || []).some((t) => /Seat skills/.test(t)), 'the explain table was not reported: ' + text);
  assert.equal(user.opened.length, 0, 'a run was opened before approval');
  const tier2b = await toCheckpoint({ skills: SEAT_SKILLS, label: 'coordinator:abcd1234' });
  const waits = tier2b.seen.filter((o) => o.stop && o.stop.kind === 'wait' && Array.isArray(o.stop.accept) && o.stop.accept.includes('approve'));
  assert.equal(waits.length, 0, 'a tier-2b loop waited for approval: ' + JSON.stringify(tier2b.out));
});

test('L3 (AC4): a git action with env runs git with those variables and is answered {status, stdout}', async () => {
  const { scratch } = mk();
  const R = scratch + '/run-wave/pre-x';
  const git = { id: '1.0', kind: 'git', argv: ['var', 'GIT_AUTHOR_IDENT'], env: { GIT_AUTHOR_NAME: 'Envy', GIT_AUTHOR_EMAIL: 'e@e' }, saveAs: R + '/step/g.json' };
  const wait = { id: '1.1', kind: 'wait', for: 'message', accept: ['ok'], saveAs: R + '/step/w.json' };
  const stub = stepStub({ scratch }, [{ run: R, actions: [git, wait] }]);
  await loop({ scratch, shellFn: stub.shellFn });
  const ans = JSON.parse(readFileSync(R + '/step/g.json', 'utf8'));
  assert.equal(ans.status, 0, JSON.stringify(ans));
  assert.ok(ans.stdout.startsWith('Envy <e@e>'), JSON.stringify(ans));
});

test('L4 (AC4): a helper action is answered {exit, stdout, stderr}; a warning line among its output is not in stdout', async () => {
  const { scratch } = mk();
  const R = scratch + '/run-wave/pre-x';
  const script = scratch + '/emit.mjs';
  writeFileSync(script, "if (process.argv[2] === 'x') { console.error('helper-failed'); process.exit(3); }\nconsole.log(JSON.stringify({ warning: 'w' }));\nconsole.log(JSON.stringify({ a: 1 }));\n");
  const helperAction = { id: '1.0', kind: 'helper', script, argv: [], saveAs: R + '/step/h.json' };
  const failing = { id: '1.1', kind: 'helper', script, argv: ['x'], saveAs: R + '/step/h2.json' };
  const wait = { id: '1.2', kind: 'wait', for: 'message', accept: ['ok'], saveAs: R + '/step/w.json' };
  const stub = stepStub({ scratch }, [{ run: R, actions: [helperAction, failing, wait] }]);
  await loop({ scratch, shellFn: stub.shellFn });
  const ans = JSON.parse(readFileSync(R + '/step/h.json', 'utf8'));
  assert.equal(ans.exit, 0);
  assert.deepEqual(JSON.parse(ans.stdout), { a: 1 });
  assert.equal(typeof ans.stderr, 'string');
  const bad = JSON.parse(readFileSync(R + '/step/h2.json', 'utf8'));
  assert.equal(bad.exit, 3, JSON.stringify(bad));
  assert.ok((bad.stdout + bad.stderr).includes('helper-failed'), JSON.stringify(bad));
});

test('L11 (AC2): EVENT on a closed run is written to step-event.json and sent as --result, and a step-batch.json left there is not used', async () => {
  const { scratch } = mk();
  const R = scratch + '/run-wave/r-closed';
  mkdirSync(R, { recursive: true });
  writeFileSync(R + '/step-batch.json', JSON.stringify([{ id: '1.0', kind: 'wait', for: 'message', accept: ['ok'], saveAs: R + '/step/w.json' }]));
  const stub = stepStub({ scratch }, []);
  const out = await loop({ scratch, runDir: R, shellFn: stub.shellFn, subst: { 'const EVENT = null;': "const EVENT = { event: 'merged', sha: 'abc123' };" } });
  assert.deepEqual(JSON.parse(readFileSync(R + '/step-event.json', 'utf8')), [{ event: 'merged', sha: 'abc123' }]);
  assert.ok(stub.cmds[0].includes('--run ' + JSON.stringify(R)) && stub.cmds[0].includes('--result') && stub.cmds[0].includes('step-event.json'), stub.cmds[0]);
  assert.equal(out.done, true);
});

test('L12 (AC2): an answer given as {fromFile} is read from that file and saved at the action saveAs', async () => {
  const { scratch } = mk();
  const R = scratch + '/run-wave/pre-x';
  const decide = { id: '1.0', kind: 'decide', decideKind: 'red-proof', inputs: {}, method: '/m/x.md', outputSchema: {}, saveAs: R + '/step/d.json' };
  const stub = stepStub({ scratch }, [{ run: R, actions: [decide] }]);
  const first = await loop({ scratch, shellFn: stub.shellFn });
  assert.equal(first.stop.id, '1.0');
  const src = scratch + '/answer-source.json';
  writeFileSync(src, JSON.stringify({ items: [{ id: 'z' }] }));
  const second = await loop({ scratch, runDir: R, shellFn: stub.shellFn, subst: answersSubst({ '1.0': { fromFile: src } }) });
  assert.deepEqual(JSON.parse(readFileSync(R + '/step/d.json', 'utf8')), { items: [{ id: 'z' }] });
  assert.equal(second.done, true);
  assert.ok(stub.cmds[1].includes('--result'), stub.cmds[1]);
});

test('L5 (AC4): a workflow action returns unsupported_action naming its kind and id; so does a director-profile call', async () => {
  const { scratch } = mk();
  const R = scratch + '/run-wave/pre-x';
  const wf = { id: '1.0', kind: 'workflow', workflow: 'w', args: {}, saveAs: R + '/step/wf.json' };
  const out = await loop({ scratch, shellFn: stepStub({ scratch }, [{ run: R, actions: [wf] }]).shellFn });
  assert.deepEqual(out, { failed: true, code: 'unsupported_action', kind: 'workflow', id: '1.0', run: R });
  const prof = { id: '1.0', kind: 'call', tool: 'runs_write', profile: 'director', ops: [], saveAs: R + '/step/p.json' };
  const again = await loop({ scratch, shellFn: stepStub({ scratch }, [{ run: R, actions: [prof] }]).shellFn });
  assert.deepEqual(again, { failed: true, code: 'unsupported_action', kind: 'call', id: '1.0', run: R });
});

test('L13 (AC1): a batch holding an unsupported action is carried out whole or not at all, and a rerun returns the same failure without calling step', async () => {
  for (const variant of ['workflow', 'director']) {
    const { scratch } = mk();
    const R = scratch + '/run-wave/pre-x';
    mkdirSync(R + '/step', { recursive: true });
    writeFileSync(R + '/step-batch.json', JSON.stringify([{ id: '1.0', kind: 'report', saveAs: R + '/step/r.json' }]));
    writeFileSync(R + '/step/r.json', JSON.stringify({ ok: true, sent: true }));
    const bad = variant === 'workflow'
      ? { id: '2.2', kind: 'workflow', workflow: 'w', args: {}, saveAs: R + '/step/wf.json' }
      : { id: '2.2', kind: 'call', tool: 'runs_write', profile: 'director', ops: [], saveAs: R + '/step/dir.json' };
    const batch = [
      { id: '2.0', kind: 'call', tool: 'runs_write', ops: [], saveAs: R + '/step/c.json' },
      { id: '2.1', kind: 'dispatch', agent: { subagent_type: 'x', description: 'seat:abcd1234', prompt: 'P' }, saveAs: R + '/step/d.json' },
      bad,
    ];
    const stub = stepStub({ scratch }, [{ run: R, actions: batch }]);
    let calls = 0;
    const started = [];
    const opts = { scratch, runDir: R, shellFn: stub.shellFn, tools: { [ikey('runs_write')]: async () => { calls += 1; return env({ results: [] }); } }, agent: async (a) => { started.push(a); return { agentId: 'ag' }; } };
    const expected = { failed: true, code: 'unsupported_action', kind: bad.kind, id: '2.2', run: R };
    assert.deepEqual(await loop(opts), expected, variant);
    assert.equal(stub.cmds.length, 1);
    assert.ok(stub.cmds[0].includes('step-results-1.0.json'), stub.cmds[0]);
    assert.deepEqual(await loop(opts), expected, variant + ' rerun');
    assert.equal(stub.cmds.length, 1, 'the rerun called step');
    assert.equal(calls, 0);
    assert.equal(started.length, 0);
    assert.ok(!existsSync(R + '/step-results-2.0.json'));
  }
});

test('L14 (AC2): a call with afterMs waits that long before it is sent', async () => {
  const { scratch } = mk();
  const R = scratch + '/run-wave/pre-x';
  const order = [];
  const batch = [{ id: '1.0', kind: 'call', tool: 'runs_write', ops: [], afterMs: 25, saveAs: R + '/step/c.json' }];
  const stub = stepStub({ scratch }, [{ run: R, actions: batch }]);
  const out = await loop({ scratch, shellFn: stub.shellFn, tools: { [ikey('runs_write')]: async () => { order.push('call'); return env({ results: [] }); } }, setTimeoutFn: (fn, ms) => { order.push('timer:' + ms); fn(); } });
  assert.equal(out.done, true);
  assert.deepEqual(order, ['timer:25', 'call']);
});

test('L15 (AC2): a refused step helper returns code refused with the refusal and the run', async () => {
  const { scratch } = mk();
  const R = scratch + '/run-wave/pre-x';
  mkdirSync(R, { recursive: true });
  const shellFn = () => { const p = { nothrow() { return p; }, then: (res) => res({ stdout: '', stderr: 'Permission denied for Bash: node', exitCode: 1 }) }; return p; };
  const out = await loop({ scratch, runDir: R, shellFn });
  assert.equal(out.failed, true);
  assert.equal(out.step, 'step');
  assert.equal(out.code, 'refused');
  assert.equal(out.run, R);
  assert.equal(out.refused.refused, true);
  assert.equal(out.refused.tool, 'Bash');
  assert.ok(out.refused.reason.startsWith('Permission denied'), JSON.stringify(out.refused));
});

test('L16 (AC2): an empty batch from the run already named returns empty_batch with the run', async () => {
  const { scratch } = mk();
  const R = scratch + '/run-wave/pre-x';
  mkdirSync(R, { recursive: true });
  const stub = stepStub({ scratch }, [{ run: R, actions: [] }]);
  const out = await loop({ scratch, runDir: R, shellFn: stub.shellFn });
  assert.deepEqual(out, { failed: true, step: 'step', code: 'empty_batch', run: R });
  assert.equal(stub.cmds.length, 1);
});

test('L17 (AC2): empty batches that each name a different run stop at round_limit after 50 step commands', async () => {
  const { scratch } = mk();
  const A = scratch + '/run-wave/a';
  const B = scratch + '/run-wave/b';
  mkdirSync(A, { recursive: true });
  const stub = stepStub({ scratch }, Array.from({ length: 50 }, (_, i) => ({ run: i % 2 ? A : B, actions: [] })));
  const out = await loop({ scratch, runDir: A, shellFn: stub.shellFn });
  assert.deepEqual(out, { failed: true, step: 'step', code: 'round_limit', run: A });
  assert.equal(stub.cmds.length, 50);
});

test('D3 (AC3): code-mode.md and post-run.md say a Code Mode dispatch starts in the background whatever its background flag', () => {
  const phrase = 'whatever its `background` flag';
  const answers = section('The step loop').split('**Answers.**')[1];
  assert.ok(answers && answers.includes(phrase) && answers.includes('user-session') && answers.includes('pending'), 'code-mode.md Answers paragraph');
  const post = readFileSync(join(PLUGIN_ROOT, 'skills', 'run-wave', 'references', 'post-run.md'), 'utf8');
  const carrying = post.split('**Carrying out a batch.**')[1].split('\n\n')[0];
  assert.ok(carrying.includes(phrase), 'post-run.md Carrying out a batch paragraph');
});

test('L6 (AC4): a dispatch answer through ANSWERS loses every redactTokenFiles value; a sendTo dispatch is one SendMessage and stays pending', async () => {
  const { scratch } = mk();
  const R = scratch + '/run-wave/pre-x';
  const tokenFile = R + '/tokens/s.token';
  mkdirSync(dirname(tokenFile), { recursive: true });
  writeFileSync(tokenFile, 'SEAT-SECRET-123\n');
  const agentArg = { subagent_type: 'x', description: 'seat:abcd1234', prompt: 'P' };
  const d1 = { id: '1.0', kind: 'dispatch', agent: agentArg, redactTokenFiles: [tokenFile], saveAs: R + '/step/d1.json' };
  const d2 = { id: '1.1', kind: 'dispatch', sendTo: 'ag-9', message: 'again', saveAs: R + '/step/d2.json' };
  const stub = stepStub({ scratch }, [{ run: R, actions: [d1, d2] }]);
  const started = [];
  const messages = [];
  const opts = { scratch, shellFn: stub.shellFn, agent: async (a) => { started.push(a); return { agentId: 'ag' }; }, sendMessage: async (m) => { messages.push(m); return {}; } };
  const first = await loop(opts);
  assert.deepEqual(started, [agentArg]);
  assert.deepEqual(messages, [{ to: 'ag-9', message: 'again' }]);
  assert.deepEqual(first.pending, ['1.0', '1.1']);
  const answers = { '1.0': { ok: true, text: 'my token is SEAT-SECRET-123 ok', agentId: 'ag' }, '1.1': { ok: true, text: 't' } };
  const done = await loop({ ...opts, runDir: R, subst: answersSubst(answers) });
  assert.equal(done.done, true);
  const saved = readFileSync(R + '/step/d1.json', 'utf8');
  assert.ok(!saved.includes('SEAT-SECRET-123') && saved.includes('[redacted-token]'), saved);
  assert.equal(started.length, 1);
  assert.equal(messages.length, 1);
});

test('L7 (AC4): a report to user is returned in reports and sent to nobody; a report to main is one SendMessage', async () => {
  const { scratch } = mk();
  const R = scratch + '/run-wave/pre-x';
  const rep = (id, to, text) => ({ id, kind: 'report', to, text, event: 'decision', saveAs: R + '/step/' + id + '.json' });
  const wait = { id: '1.2', kind: 'wait', for: 'message', accept: ['ok'], saveAs: R + '/step/w.json' };
  const stub = stepStub({ scratch }, [{ run: R, actions: [rep('1.0', 'user', 'FOR-USER'), rep('1.1', 'main', 'FOR-MAIN'), wait] }]);
  const sent = [];
  const out = await loop({ scratch, shellFn: stub.shellFn, sendMessage: async (m) => { sent.push(m); return {}; } });
  assert.deepEqual(sent, [{ to: 'main', message: 'FOR-MAIN' }]);
  assert.deepEqual(out.reports, ['FOR-USER']);
  assert.deepEqual(JSON.parse(readFileSync(R + '/step/1.0.json', 'utf8')), { ok: true, sent: false });
  assert.deepEqual(JSON.parse(readFileSync(R + '/step/1.1.json', 'utf8')), { ok: true, sent: true });
});

test('D1 (AC1): code-mode.md has no R<n> recipe, no Coverage table, none of the removed kit helpers; every js block passes node --check and the loop ends with its call', () => {
  assert.ok(!/^## R\d+:/m.test(DOC), 'an R<n> recipe section is left');
  assert.ok(!/^## Coverage/m.test(DOC), 'the Coverage table is left');
  for (const name of ['adoptNotes', 'sendReport', 'endSeats', 'setPhase', 'failedElement', 'stop', 'elementCode', 'initState', 'RUN_DIR']) {
    assert.ok(!new RegExp('\\b(?:const|let|function)\\s+' + name + '\\b').test(DOC), name + ' is still defined');
  }
  assert.ok(!DOC.includes('Turn-boundary'), 'the Turn-boundary comment is left');
  const { dir, scratch } = mk();
  checkScript(script({ scratch }), dir);
  for (const block of jsBlocks(DOC)) {
    assert.ok(!/\bfetch\s*\(/.test(block), 'a js block calls fetch(');
    assert.ok(!/\beval\s*\(|new Function/.test(block), 'a js block calls eval or Function');
  }
  const bad = dir + '/bad.mjs';
  writeFileSync(bad, 'const a = 1;\nif (a) return a;\n');
  assert.notEqual(spawnSync(process.execPath, ['--check', bad], { encoding: 'utf8' }).status, 0, 'a top-level return must fail the check');
  assert.ok(!/[^\x00-\x7f]/.test(DOC), 'non-ASCII character');
});

test('D2 (AC5): no plugin file describes Code Mode as recipes or cites a removed one; the agent names the step loop', () => {
  const roots = ['skills', 'agents', 'hooks', 'scripts/lib'].map((d) => join(PLUGIN_ROOT, d));
  const files = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'tests' || e.name === 'node_modules') continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(md|mjs)$/.test(e.name)) files.push(p);
    }
  };
  for (const r of roots) walk(r);
  assert.ok(files.length > 20);
  for (const f of files) {
    const t = readFileSync(f, 'utf8');
    for (const needle of ['Coverage table', 'Resume matrix', 'REPORT_TO from the brief', 'R12']) assert.ok(!t.includes(needle), f + ' still says ' + needle);
  }
  const agent = readFileSync(join(PLUGIN_ROOT, 'agents', 'orchestrator.md'), 'utf8');
  assert.ok(agent.includes('references/code-mode.md') && agent.includes('step loop'));
  assert.ok(!/recipes/.test(agent));
});
