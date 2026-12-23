// Note purpose (0015, P2a): the run consumers find mechanism notes by purpose, with the legacy key as a reported
// one-release fallback. C1-C8 match the item's task-scope Tests list. Oracles: decision 0015 and the fixture
// schemas below (a marked note carries a key no legacy table holds, so a consumer that still reads a legacy key
// fails). Harnesses are trimmed copies of the ones in snapshot-subcommand, run-step-planning and run-step tests.

import '../../hooks/tests/hermetic-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildSnapshot, projectSchema } from '../lib/snapshot-builder.mjs';
import { buildPlanDoc } from '../run-planner-lib.mjs';
import * as execLib from '../run-exec-lib.mjs';
import { loadWaveCore } from '../lib/wave-core.mjs';
import { loadCore, planFixture, itemFixture, stages } from './workflow-harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..', '..');
const CLI = path.join(PLUGIN, 'scripts', 'run-planner.mjs');
const SCRIPT_PATH = path.join(PLUGIN, 'workflows', 'implement-wave.js');
const FIXTURES = path.join(HERE, 'fixtures', 'run-planner');
const NOW = '2026-11-19T12:00:00Z';
const BS = String.fromCharCode(92);
const norm = (p) => String(p).split(BS).join('/');
const clone = (x) => JSON.parse(JSON.stringify(x));

const TMP = [];
const tmpDir = (prefix) => { const d = mkdtempSync(path.join(tmpdir(), prefix)); TMP.push(d); return d; };
process.on('exit', () => { for (const d of TMP) { try { rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } } });

// The marked keys: none of them is a legacy key, so reading a legacy key finds nothing.
const MARKED = {
  'closure-record': 'wrap-up',
  'dispatch-provenance': 'provenance-log',
  'findings-register': 'verdicts',
  'finding-dispositions': 'dispositions-log',
  'fix-cycle-rulings': 'rulings-log',
  'run-pointer': 'pointer-log',
  'carry-in-dispositions': 'carry-in-log'
};

// ---------------------------------------------------------------------------------------------
// Snapshot world (C1-C3): a trimmed in-memory server
// ---------------------------------------------------------------------------------------------

const ROOT = 'cccccccc-0000-4000-8000-000000000000';
const P = 'dddddddd-0000-4000-8000-000000000001';
const A = 'aaaaaaaa-1111-4111-8111-111111111111';
const short = (id) => id.slice(0, 8);

function schemaAnswer(notes) {
  return {
    ok: true,
    data: {
      type: 'scratch-a',
      configFingerprint: 'fp1',
      configSource: 'per-root',
      seats: [
        { name: 'planner', phase: 'queue', model: 'opus', effort: 'high' },
        { name: 'implementer', phase: 'work', enters: true, model: 'sonnet', effort: 'medium' }
      ],
      notes,
      features: ['seats', 'dispatchBySeat', 'seatDispatch', 'independent_of', 'rules']
    }
  };
}
const LEGACY_NOTES = [
  { key: 'specification', role: 'queue', required: true, seat: 'planner' },
  { key: 'session-tracking', role: 'work', required: true, seat: 'implementer', maxLength: 2000 }
];
const MARKED_NOTES = [
  { key: 'specification', role: 'queue', required: true, seat: 'planner' },
  { key: 'wrap-up', role: 'work', required: true, seat: 'implementer', maxLength: 2000, purpose: 'closure-record' },
  { key: 'carry-in-log', role: 'queue', required: false, seat: 'planner', purpose: 'carry-in-dispositions' }
];

function world(schemaNotes, ancestorNotes = LEGACY_NOTES) {
  const mk = (id, o = {}) => ({ id, title: `T ${short(id)}`, priority: 'high', complexity: 2, type: 'scratch-a', role: 'queue', parentId: null, rootId: ROOT, traits: [], ...o });
  const w = {
    items: { [ROOT]: mk(ROOT), [P]: mk(P, { type: 'feature', parentId: ROOT }), [A]: mk(A, { parentId: P }) },
    schemas: { [A]: schemaAnswer(schemaNotes), [P]: schemaAnswer(ancestorNotes) },
    notes: {}, bodies: {}, calls: []
  };
  return w;
}
function fakeIo(w) {
  const page = (rows) => ({ ok: true, data: { items: rows, page: {} } });
  const find = (id) => Object.values(w.items).find((it) => it.id.startsWith(id) || id.startsWith(it.id));
  const call = async (tool, body) => {
    w.calls.push({ tool, body });
    const sel = tool === 'config' ? body.ops[0].op : body.select;
    if (tool === 'items_read') {
      if (sel === 'get') { const it = find(body.itemId); return it ? { ok: true, data: it } : { ok: false, error: { code: 'not_found' } }; }
      if (sel === 'list' && body.parentId) return page(Object.values(w.items).filter((it) => it.parentId === body.parentId).map((k) => ({ id: short(k.id) })));
      if (sel === 'list') return page([]);
      if (sel === 'next') return page([{ id: short(A) }]);
      if (sel === 'blocked') return page([]);
      if (sel === 'schema') return w.schemas[body.itemId] || schemaAnswer(LEGACY_NOTES);
      if (sel === 'context') return { ok: true, data: { item: { role: 'work' }, gateStatus: { canAdvance: true, missing: [] } } };
    }
    if (tool === 'config') return { ok: true, data: { results: [{ ok: true, rules: [{ key: 'commit-discipline', rulesVersion: '1' }] }] } };
    if (tool === 'notes_read') {
      const rows = w.notes[body.itemId] || [];
      if (sel === 'list') return page(body.keys ? rows.filter((r) => body.keys.includes(r.key)) : rows);
      if (sel === 'get') {
        const key = `${body.itemId}/${body.key}`;
        return key in w.bodies ? { ok: true, data: { key: body.key, body: w.bodies[key] } } : { ok: false, error: { code: 'not_found' } };
      }
    }
    if (tool === 'runs_read') return page([]);
    return { ok: false, error: { code: 'internal' } };
  };
  return {
    call,
    wellKnown: async () => ({ features: ['seats', 'dispatchBySeat', 'seatDispatch', 'independent_of', 'rules'] }),
    git: (args) => {
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { status: 0, stdout: '/repo\n' };
      if (args[0] === 'rev-parse' && args[1] === 'origin/main') return { status: 0, stdout: 'abc1234\n' };
      if (args[0] === 'worktree') return { status: 0, stdout: 'worktree /repo\nHEAD abc1234\nbranch refs/heads/main\n' };
      return { status: 1, stdout: '' };
    },
    fetchOrigin: () => ({ status: 0 }),
    readProfile: () => ({ kind: 'absent' }),
    probe: async () => ({ phase0Hooks: true, pluginVersion: '3.8.0', workflowSizeGuideline: 'medium' })
  };
}
const snap = (w) => buildSnapshot({ root: short(ROOT), now: NOW, noFetch: true, ancestor: short(P) }, fakeIo(w));

test('C1: projectNote passes a non-empty string purpose through and drops anything else', () => {
  const p = projectSchema(schemaAnswer([
    { key: 'a', role: 'work', required: true, purpose: 'closure-record' },
    { key: 'b', role: 'work', required: true },
    { key: 'c', role: 'work', required: true, purpose: '' },
    { key: 'd', role: 'work', required: true, purpose: 7 }
  ]));
  assert.equal(p.notes[0].purpose, 'closure-record');
  for (const n of p.notes.slice(1)) assert.equal('purpose' in n, false, n.key);
});

test('C2: the snapshot reads the carry-in record by its marked key and does not count it as a carry-in', async () => {
  const w = world(MARKED_NOTES);
  w.notes[A] = [{ key: 'specification' }, { key: 'carry-in-a' }, { key: 'carry-in-log' }];
  w.bodies[`${A}/carry-in-log`] = 'carry-in-a: in scope (AC1)';
  const r = await snap(w);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.snapshot.carryIns[A], { keys: ['carry-in-a'], dispositions: 'carry-in-a: in scope (AC1)' });
  assert.ok(w.calls.some((c) => c.tool === 'notes_read' && c.body.select === 'get' && c.body.key === 'carry-in-log'));
  assert.ok(!w.calls.some((c) => c.tool === 'notes_read' && c.body.select === 'get' && c.body.key === 'carry-in-dispositions'), 'the legacy record key is not read');
});

test('C3: plan items carry notePurposes and lateCarryInRecord, and meta carries scopeNotePurposes', async () => {
  const w = world(MARKED_NOTES);
  const r = await snap(w);
  assert.equal(r.ok, true, JSON.stringify(r));
  const plan = buildPlanDoc(r.snapshot, { now: NOW });
  assert.equal(plan.ok, true, JSON.stringify(plan.errors));
  const item = plan.doc.args.items[0];
  assert.equal(item.notePurposes['closure-record'], 'wrap-up');
  assert.equal(item.notePurposes['carry-in-dispositions'], 'carry-in-log');
  assert.equal(item.lateCarryInRecord, 'orchestrator-carry-in-dispositions');
  assert.equal(plan.doc.meta.scopeNotePurposes['closure-record'], 'session-tracking', 'the scope parent declares the legacy key');
});

// ---------------------------------------------------------------------------------------------
// C4: one fallback line per distinct type, none for a marked type (planner level)
// ---------------------------------------------------------------------------------------------

const snapshotFixture = (name, mutate) => {
  const s = JSON.parse(readFileSync(path.join(FIXTURES, name), 'utf8'));
  if (mutate) mutate(s);
  return s;
};
const markClosure = (schema) => { for (const n of schema.notes) if (n.key === 'session-tracking') n.purpose = 'closure-record'; };

test('C4: two items of one legacy type give one line; a second legacy type gives a second; marked types give none', () => {
  const B = 'bbbbbbbb-2222-4222-8222-222222222222';
  const one = buildPlanDoc(snapshotFixture('independent-two.json'), { now: NOW });
  assert.equal(one.ok, true, JSON.stringify(one.errors));
  assert.deepEqual(one.doc.meta.purposeFallbacks, ['note purpose fallback: scratch-a']);
  const two = buildPlanDoc(snapshotFixture('independent-two.json', (s) => {
    s.schemas[B].type = 'scratch-b';
    s.candidates.find((c) => c.id === B).type = 'scratch-b';
  }), { now: NOW });
  assert.equal(two.ok, true, JSON.stringify(two.errors));
  assert.deepEqual([...two.doc.meta.purposeFallbacks].sort(), ['note purpose fallback: scratch-a', 'note purpose fallback: scratch-b']);
  const marked = buildPlanDoc(snapshotFixture('independent-two.json', (s) => {
    for (const sc of Object.values(s.schemas)) markClosure(sc);
    s.rulesServed.push({ key: 'grammar.closure-record', rulesVersion: '1' }); // a marked note brings its grammar
  }), { now: NOW });
  assert.equal(marked.ok, true, JSON.stringify(marked.errors));
  assert.deepEqual(marked.doc.meta.purposeFallbacks, []);
  assert.deepEqual(marked.doc.meta.degradations, [], 'a fallback is never a degradation');
});

// ---------------------------------------------------------------------------------------------
// Planning driver (C4 friction, C8 F7): a trimmed executor simulator over `run-planner step --start`
// ---------------------------------------------------------------------------------------------

const PROOT = '00000000-0000-4000-8000-000000000000';
const ANC = 'cccccccc-3333-4333-8333-333333333333';
const SERVER_RUN = '8f14e45f-ceea-4672-8a3e-5e8f4a9b7c10';
const opsOf = (a) => (Array.isArray(a.ops) ? a.ops : (a.args && Array.isArray(a.args.ops) ? a.args.ops : []));
const isTool = (a, name) => a.kind === 'call' && new RegExp(name + '$').test(String(a.tool || ''));
const hasOp = (a, tool, op) => isTool(a, tool) && opsOf(a).some((o) => o.op === op);

class Plan {
  constructor(o = {}) {
    this.o = o;
    this.dir = tmpDir('note-purpose-plan-');
    this.sp = norm(path.join(this.dir, 'sp'));
    mkdirSync(this.sp, { recursive: true });
    this.requestPath = path.join(this.dir, 'request.json');
    this.executorPath = path.join(this.dir, 'executor.json');
    writeFileSync(this.requestPath, JSON.stringify({
      contract: 'run-wave/request-v1', scratchpad: this.sp, target: { ancestorId: ANC }, rootId: PROOT, flags: { method: 'B' }, checkpoint: 'autonomous'
    }));
    writeFileSync(this.executorPath, JSON.stringify({
      contract: 'run-wave/executor-v1', kind: 'user-session', workflow: false, reissue: true, reportTo: 'user', skills: o.skills || ['x']
    }));
    this.all = [];
  }

  cli(args) {
    const env = { ...process.env, TASK_ORCHESTRATOR_API_URL: 'http://127.0.0.1:9' };
    const r = spawnSync(process.execPath, [CLI, 'step', ...args, '--executor', this.executorPath, '--now', '2026-09-28T12:00:00Z'], { encoding: 'utf8', env });
    let out = null;
    try { out = JSON.parse(r.stdout); } catch { /* not JSON */ }
    return { code: r.status, out, stderr: r.stderr, stdout: r.stdout };
  }

  step(args) {
    const r = this.cli(args);
    if (r.code === 0 && r.out && Array.isArray(r.out.actions)) { this.all.push(...r.out.actions); this.run = r.out.run; }
    this.res = r;
    return r;
  }

  perform(a) {
    if (a.kind === 'done') return null;
    let answer = { ok: true, data: {} };
    if (this.o.answer) { const x = this.o.answer(a); if (x !== undefined) answer = x; else answer = this.defaults(a); } else answer = this.defaults(a);
    if (a.saveAs) {
      mkdirSync(path.dirname(a.saveAs), { recursive: true });
      for (const t of a.tokenOut || []) {
        const parts = t.field.split('.');
        let cur = answer;
        for (let k = 0; k < parts.length - 1 && cur; k += 1) cur = cur[parts[k]];
        const last = parts[parts.length - 1];
        if (cur && last in cur) { mkdirSync(path.dirname(t.path), { recursive: true }); writeFileSync(t.path, String(cur[last]) + '\n'); delete cur[last]; }
      }
      writeFileSync(a.saveAs, JSON.stringify(answer));
    }
    return { id: a.id, ok: true };
  }

  defaults(a) {
    if (a.kind === 'call') {
      const ops = opsOf(a);
      let data = { results: ops.map(() => ({ ok: true })) };
      if (isTool(a, 'runs_read')) {
        const sel = (a.args || {}).select;
        if (sel === 'list') data = { items: (this.o.openRuns && (a.args || {}).status === 'open') ? this.o.openRuns : [], page: {} };
        else if (sel === 'frontier') data = { runId: SERVER_RUN, inFlight: [], ready: [], waiting: [] };
        else data = { items: [], page: {} };
      } else if (isTool(a, 'items_read')) data = { items: [], page: {} };
      if (hasOp(a, 'runs_write', 'open')) data = { results: [{ ok: true, runId: SERVER_RUN, orchestratorToken: 'RUN-TOKEN' }] };
      if (hasOp(a, 'runs_write', 'assign')) data = { results: ops.map(() => ({ ok: true, seatToken: 'SEAT-TOKEN' })) };
      return { ok: true, data };
    }
    if (a.kind === 'helper') {
      const argv = (a.argv || []).map(String);
      const i = argv.indexOf('--out');
      if (argv.includes('snapshot') && i >= 0) {
        mkdirSync(path.dirname(argv[i + 1]), { recursive: true });
        writeFileSync(argv[i + 1], JSON.stringify(this.snapshot()));
      }
      return { exit: 0, stdout: '', stderr: '' };
    }
    if (a.kind === 'git') return { status: 0, stdout: '' };
    if (a.kind === 'workflow') return { ok: true, taskId: 't1', runId: 'w1', scriptPath: '/p' };
    if (a.kind === 'dispatch') return { ok: true, text: 'seat final text' };
    if (a.kind === 'wait') return { ok: true, text: (a.accept || ['go'])[0] };
    return { ok: true };
  }

  snapshot() {
    const s = JSON.parse(readFileSync(path.join(FIXTURES, 'independent-two.json'), 'utf8'));
    s.rulesServed = ['protocol.entry-seat', 'protocol.in-phase-seat', 'protocol.read-only-agent', 'commit-discipline', 'protocol.commit'].map((key) => ({ key, rulesVersion: '1' }));
    const LISTS = { planner: ['task-orchestrator-engineering:planning-standards', 'task-orchestrator-engineering:designing-modules'], implementer: ['task-orchestrator-engineering:test-authoring'] };
    for (const schema of Object.values(s.schemas || {})) {
      for (const seat of schema.seats || []) if (LISTS[seat.name] && seat.skills === undefined) seat.skills = LISTS[seat.name];
    }
    if (Array.isArray(s.features) && !s.features.includes('seatSkills')) s.features.push('seatSkills');
    if (this.o.snap) this.o.snap(s);
    return s;
  }

  drive(until, max = 60) {
    let r = this.res || this.step(['--start', this.requestPath]);
    for (let i = 0; i < max; i += 1) {
      if (r.code !== 0) return r;
      const batch = r.out.actions;
      if (until(batch)) return r;
      if (batch.some((a) => a.kind === 'done')) return r;
      const results = [];
      for (const a of batch) { const x = this.perform(a); if (x) results.push(x); }
      const rp = path.join(this.dir, 'result-' + Math.random().toString(16).slice(2) + '.json');
      writeFileSync(rp, JSON.stringify(results));
      r = this.step(['--run', this.run, '--result', rp]);
    }
    throw new Error('did not finish');
  }
}

// The seat skills the executor must hold (the explain table's `Seat skills:` line), read from a first drive.
let SEAT_SKILLS = null;
function seatSkills() {
  if (SEAT_SKILLS) return SEAT_SKILLS;
  const p = new Plan();
  const r = p.drive((b) => b.some((a) => a.kind === 'report' && a.event === 'checkpoint'));
  assert.equal(r.code, 0, r.stderr);
  const rep = r.out.actions.find((a) => a.kind === 'report' && a.event === 'checkpoint');
  const m = /Seat skills: ([^\n]+)/.exec(rep.text);
  assert.ok(m, 'the checkpoint report carries the Seat skills line');
  SEAT_SKILLS = m[1].split(',').map((s) => s.trim()).filter(Boolean);
  return SEAT_SKILLS;
}
const isCheckpoint = (b) => b.some((a) => a.kind === 'report' && a.event === 'checkpoint');
const checkpointText = (r) => r.out.actions.find((a) => a.kind === 'report' && a.event === 'checkpoint').text;
const count = (text, needle) => text.split(needle).length - 1;

test('C4: the checkpoint notes carry one fallback line per type; a marked type carries none', () => {
  const legacy = new Plan({ skills: seatSkills() });
  const text = checkpointText(legacy.drive(isCheckpoint));
  assert.equal(count(text, 'note purpose fallback: scratch-a'), 1, text);
  assert.match(text, /Degradations: none/);
  const marked = new Plan({ skills: seatSkills(), snap: (s) => { for (const sc of Object.values(s.schemas)) markClosure(sc); } });
  assert.ok(!/note purpose fallback/.test(checkpointText(marked.drive(isCheckpoint))));
});

test('C8: F7 reads the run pointer by its marked key, and the fallback line it adds appears once beside the planner copy', () => {
  const other = { id: SERVER_RUN, runId: SERVER_RUN, label: 'r-other', status: 'open', scopeId: 'ffffffff-0000-4000-8000-000000000000', hints: { plan: 'r-other' } };
  const markedSchema = { ok: true, data: { type: 'scratch-a', notes: [{ key: 'pointer-log', role: 'work', purpose: 'run-pointer' }, { key: 'wrap-up', role: 'work', purpose: 'closure-record' }] } };
  const marked = new Plan({
    skills: seatSkills(), openRuns: [other],
    answer: (a) => (a.kind === 'call' && /f7-pointer-schema/.test(String(a.saveAs)) ? markedSchema : undefined)
  });
  const r = marked.drive(isCheckpoint);
  assert.equal(r.code, 0, r.stderr);
  const reads = marked.all.filter((a) => isTool(a, 'notes_read') && /f7-pointer-/.test(String(a.saveAs)));
  const keys = reads.map((a) => (a.args || {}).key).sort();
  assert.deepEqual(keys, ['pointer-log', 'wrap-up'], 'the marked keys are read, not run-pointers or session-tracking');
  const legacySchema = { ok: true, data: { type: 'scratch-a', notes: [{ key: 'run-pointers', role: 'work' }, { key: 'session-tracking', role: 'work' }] } };
  const legacy = new Plan({
    skills: seatSkills(), openRuns: [other],
    answer: (a) => (a.kind === 'call' && /f7-pointer-schema/.test(String(a.saveAs)) ? legacySchema : undefined)
  });
  const lr = legacy.drive(isCheckpoint);
  assert.equal(lr.code, 0, lr.stderr);
  const lkeys = legacy.all.filter((a) => isTool(a, 'notes_read') && /f7-pointer-/.test(String(a.saveAs)) && !/schema/.test(String(a.saveAs))).map((a) => (a.args || {}).key).sort();
  assert.deepEqual(lkeys, ['run-pointers', 'session-tracking']);
  const text = checkpointText(lr);
  assert.equal(count(text, 'note purpose fallback: scratch-a'), 1, 'F7 and the planner add the same line once');
  assert.match(text, /other open runs left alone/);
});

// ---------------------------------------------------------------------------------------------
// C5: run-step writes the closure record, provenance and confirmation under marked keys
// ---------------------------------------------------------------------------------------------

const RUN_NOW = '2026-09-28T12:00:00Z';
const SHA_B = 'b'.repeat(40);
const envelope = (output, extra = {}) => ({
  status: 'done', reason: 'ok', notes: [], commits: { pre: '', post: '' }, files: [],
  modelReported: 'fake', entry: { applied: true, newRole: 'work' }, output, ...extra
});

function planFor(dir, mutate) {
  const sp = path.join(dir, 'sp');
  const draft = path.join(dir, 'draft.json');
  let r = spawnSync(process.execPath, [CLI, 'plan', '--in', path.join(FIXTURES, 'independent-two.json'), '--now', RUN_NOW, '--scratchpad', sp, '--method', 'B', '--out', draft], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  r = spawnSync(process.execPath, [CLI, 'bind-run', '--in', draft, '--server-run', SERVER_RUN], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const bound = JSON.parse(r.stdout);
  mutate(bound);
  const runDir = bound.args.project.scratchDir;
  mkdirSync(runDir, { recursive: true });
  writeFileSync(path.join(runDir, 'plan.json'), JSON.stringify(bound));
  return { bound, runDir };
}

function completedMethodB(bound) {
  const core = loadWaveCore();
  let state = execLib.initState(bound, 'B');
  const plannerOut = (short) => ({
    proceed: true, blockReason: 'none', diagnosisCorrections: 'none', defectClassSiblings: 'none',
    decisions: 'none', missingApiOrSeam: 'none', testPlanStatus: 'none',
    mainFiles: [`src/${short}.js`], docFiles: [], testFiles: [], existingTestEdits: [], redProofShape: 'none', sweep: []
  });
  const implOut = { mainFilesChanged: [], docFilesChanged: [], verify: [], failingExistingTests: [], preExistingFailures: [], publicSurface: 'none', deviations: 'none' };
  for (let i = 0; i < 20; i += 1) {
    const r = execLib.next(core, bound, state);
    if (r.complete) break;
    for (const d of r.dispatch) {
      const stage = bound.args.items.find((it) => it.short === d.item).stages.find((st) => st.seat === d.seat);
      const out = d.seat === 'planner' ? plannerOut(d.item) : implOut;
      const res = execLib.stageResult(core, bound, state, d.item, d.seat, JSON.stringify(envelope(out, { notes: stage.notes.map((key) => ({ key })) })));
      assert.equal(res.status, 'done', `${d.seat}:${d.item} -> ${res.status}/${res.reason}`);
      state = res.state;
    }
  }
  return state;
}

class StepRun {
  constructor() {
    this.dir = tmpDir('note-purpose-step-');
    const { bound, runDir } = planFor(this.dir, (b) => {
      for (const it of b.args.items) {
        it.notePurposes = { ...MARKED };
        it.orchestratorNotes = [MARKED['closure-record'], MARKED['dispatch-provenance']];
        it.stages.find((st) => st.seat === 'implementer').notes = [];
      }
    });
    this.bound = bound;
    this.runDir = runDir;
    const state = completedMethodB(bound);
    writeFileSync(path.join(runDir, 'state.json'), JSON.stringify({ ...state, phase: 'launched' }));
    this.executorPath = path.join(this.dir, 'executor.json');
    writeFileSync(this.executorPath, JSON.stringify({ contract: 'run-wave/executor-v1', kind: 'user-session', workflow: false, reissue: true, reportTo: 'main', skills: [] }));
    this.all = [];
    this.calls = [];
  }

  schemaNotes() {
    return [
      { key: 'specification', role: 'queue', required: true, seat: 'planner' },
      { key: MARKED['closure-record'], role: 'work', required: true, seat: 'orchestrator', purpose: 'closure-record' },
      { key: MARKED['dispatch-provenance'], role: 'work', required: false, seat: 'orchestrator', purpose: 'dispatch-provenance' },
      { key: MARKED['findings-register'], role: 'review', required: true, seat: 'reviewer', purpose: 'findings-register' },
      { key: MARKED['finding-dispositions'], role: 'review', required: false, seat: 'orchestrator', purpose: 'finding-dispositions' },
      { key: MARKED['fix-cycle-rulings'], role: 'queue', required: false, seat: 'planner', purpose: 'fix-cycle-rulings' }
    ];
  }

  answerCall(a) {
    this.calls.push(a);
    const wrap = (data) => ({ ok: true, data });
    const items = this.bound.args.items;
    const args = a.args || {};
    if (isTool(a, 'runs_read')) {
      if (args.select === 'seats') {
        const rows = [{ assignmentId: 'asg-coord', seat: 'orchestrator', attempt: 1, status: 'active', assignedAt: RUN_NOW, usage: { tokens: 0, costUsd: 0 } }];
        for (const it of items) for (const st of it.stages.filter((s) => !s.inserted)) rows.push({ assignmentId: `asg-${st.seat}-${it.short}`, itemId: it.id, seat: st.seat, attempt: 1, status: 'active', assignedAt: RUN_NOW, usage: { tokens: 0, costUsd: 0 } });
        return wrap({ runId: SERVER_RUN, seats: rows });
      }
      return wrap({ id: SERVER_RUN, status: 'open', openedAt: RUN_NOW, label: this.bound.args.runId });
    }
    if (isTool(a, 'runs_write')) {
      for (const t of a.tokenOut || []) { mkdirSync(path.dirname(t.path), { recursive: true }); writeFileSync(t.path, 'TOKEN-VALUE\n'); }
      return wrap({ results: opsOf(a).map((o) => ({ ok: true, ...(o.op === 'close' ? { snapshot: { openDecisions: 0 } } : {}) })), ...(opsOf(a).some((o) => o.op === 'close') ? { snapshot: { openDecisions: 0 } } : {}) });
    }
    if (isTool(a, 'notes_read')) {
      if (args.select === 'list') return wrap({ items: (args.keys || []).map((key) => ({ key, role: 'work', version: 1 })) });
      return wrap({ id: 'n', key: args.key, role: 'work', version: 1, body: '' });
    }
    if (isTool(a, 'notes_write')) return wrap({ results: opsOf(a).map(() => ({ ok: true })) });
    if (isTool(a, 'items_read')) {
      const item = items.find((it) => it.id === args.itemId || it.short === String(args.itemId).slice(0, 8)) || items[0];
      if (args.select === 'schema') {
        const reviewed = item.short === 'aaaaaaaa';
        const notes = this.schemaNotes().filter((n) => reviewed || n.role !== 'review');
        const seats = [
          { name: 'planner', phase: 'queue', model: 'opus', effort: 'high' },
          { name: 'implementer', phase: 'work', enters: true, model: 'sonnet', effort: 'medium' }
        ];
        if (reviewed) seats.push({ name: 'reviewer', phase: 'review', model: 'opus', effort: 'high' });
        return wrap({ type: item.type, configFingerprint: 'fp1', configSource: 'per-root', notes, seats });
      }
      return wrap({ id: item.id, title: item.title, type: item.type, role: 'work', parentId: null, traits: [] });
    }
    if (isTool(a, 'advance')) {
      const ts = [];
      const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') { if (typeof v.trigger === 'string') ts.push(v); Object.values(v).forEach(walk); } };
      walk(a);
      return wrap({ results: ts.map((t) => ({ ok: true, itemId: t.itemId, previousRole: 'work', newRole: t.trigger === 'start' ? 'review' : 'terminal', trigger: t.trigger, cascades: [], unblocked: [] })) });
    }
    if (isTool(a, 'config')) return wrap({ results: [{ ok: true, key: 'live-checks', rulesVersion: '1', body: 'rule body' }] });
    return wrap({ results: [{ ok: true }] });
  }

  answerDecide(a) {
    const kind = (/methods[/\\]([\w-]+)\.md$/.exec(String(a.method || '')) || [])[1];
    const inputs = a.inputs || {};
    const asked = (Array.isArray(inputs.items) ? inputs.items : this.bound.args.items).map((i) => i.short);
    if (kind === 'closure-lines') return { items: asked.map((short) => ({ short, deviations: 'none', friction: 'none' })), runFriction: 'none' };
    if (kind === 'red-proof') return { items: asked.map((short) => ({ short, ok: true, proofs: 1, gaps: 0, minutes: 1 })) };
    if (kind === 'review-outcome') return { verdict: 'pass-with-observations', blocking: [], observations: ['o1'], fixObservations: [] };
    if (kind === 'dispositions') return { lines: ['o1: accepted: noted'], count: '1 of 1 disposed' };
    return {};
  }

  step(results) {
    const args = [CLI, 'step', '--run', this.runDir, '--executor', this.executorPath];
    if (results !== undefined) {
      const rp = path.join(this.dir, 'result-' + Math.random().toString(16).slice(2) + '.json');
      writeFileSync(rp, JSON.stringify(results));
      args.push('--result', rp);
    }
    const r = spawnSync(process.execPath, args, { encoding: 'utf8' });
    let out = null;
    try { out = JSON.parse(r.stdout); } catch { /* not JSON */ }
    if (r.status === 0 && out && Array.isArray(out.actions)) this.all.push(...out.actions);
    return { code: r.status, out, stderr: r.stderr, stdout: r.stdout };
  }

  perform(a) {
    if (a.kind === 'done') return null;
    let answer = { ok: true, data: {} };
    if (a.kind === 'call') answer = this.answerCall(a);
    else if (a.kind === 'git') answer = { status: 0, stdout: '' };
    else if (a.kind === 'dispatch') answer = { ok: true, text: 'seat final text' };
    else if (a.kind === 'wait') answer = { ok: true, text: (a.accept || ['go'])[0] };
    else if (a.kind === 'decide') answer = this.answerDecide(a);
    if (a.saveAs) { mkdirSync(path.dirname(a.saveAs), { recursive: true }); writeFileSync(a.saveAs, JSON.stringify(answer)); }
    return { id: a.id, ok: true };
  }

  run(max = 60) {
    let res = this.step();
    for (let i = 0; i < max; i += 1) {
      assert.equal(res.code, 0, res.stderr + res.stdout);
      if (res.out.actions.some((a) => a.kind === 'done')) return res;
      const results = [];
      for (const a of res.out.actions) { const x = this.perform(a); if (x) results.push(x); }
      res = this.step(results);
    }
    throw new Error('run did not finish');
  }

  upserts() {
    return this.all.filter((a) => hasOp(a, 'notes_write', 'upsert')).flatMap((a) => opsOf(a).filter((o) => o.op === 'upsert'));
  }
}

test('C5: run-step writes the closure record, provenance and confirmation under their marked keys, and names the marked rulings key', () => {
  const ex = new StepRun();
  ex.run();
  const ups = ex.upserts();
  const keys = new Set(ups.map((o) => o.key));
  for (const k of [MARKED['closure-record'], MARKED['dispatch-provenance'], MARKED['finding-dispositions']]) assert.ok(keys.has(k), `${k} was written: ${[...keys].join(', ')}`);
  for (const legacy of ['session-tracking', 'delegation-metadata', 'orchestrator-confirmation']) assert.ok(!keys.has(legacy), `${legacy} must not be written`);
  const closure = ups.find((o) => o.key === MARKED['closure-record'] && String(o.itemId).startsWith('aaaaaaaa'));
  assert.match(closure.body, new RegExp(`Follow-ups: see ${MARKED['finding-dispositions']}`));
  assert.match(closure.body, new RegExp(`${MARKED['fix-cycle-rulings']} note`));
  assert.ok(!/amendments note/.test(closure.body));
  assert.ok(!ex.all.some((a) => isTool(a, 'notes_read') && (a.args || {}).select === 'get' && ['session-tracking', 'orchestrator-confirmation', 'delegation-metadata'].includes((a.args || {}).key)), 'no legacy key is read');
});

// ---------------------------------------------------------------------------------------------
// C6: reseat names the marked rulings key; the --carry-in record check follows the item's record key
// ---------------------------------------------------------------------------------------------

test('C6: reseat names the item\'s marked rulings key, and refuses its marked and legacy record keys as carry-ins', () => {
  const SHORT = 'aaaaaaaa';
  const PRE = 'c'.repeat(40);
  const list = stages.featureTaskLike();
  list[0].notes = ['task-scope', MARKED['fix-cycle-rulings']];
  const item = itemFixture({ short: SHORT, stages: list, carryIns: ['carry-in-k'], notePurposes: { ...MARKED } });
  const doc = { contract: 'run-wave/plan-doc-v1', args: planFixture({ items: [item] }), meta: {} };
  const out = (output) => output;
  const plannerOut = { proceed: true, blockReason: 'none', diagnosisCorrections: 'none', defectClassSiblings: 'none', decisions: 'none', missingApiOrSeam: 'none', testPlanStatus: 'none', mainFiles: ['src/x.js'], docFiles: [], testFiles: [], existingTestEdits: [], redProofShape: 'none', sweep: [] };
  const implOut = { mainFilesChanged: ['src/x.js'], docFilesChanged: [], verify: [], failingExistingTests: [], preExistingFailures: [], publicSurface: 'none', deviations: 'none' };
  const result = {
    contract: 'implement-wave/result-v1', started: true, runId: doc.args.runId, planDocSlug: 'run/x',
    items: [{
      id: item.id, short: item.short, status: 'done', reason: 'ok',
      stages: item.stages.map((s) => ({ seat: s.seat, status: 'done', reason: 'ok', modelReported: 'sonnet', notes: [], commits: { pre: '', post: '' }, files: [] })),
      outputs: { planner: out(plannerOut), implementer: implOut }
    }],
    refused: [], deferred: []
  };
  const core = loadWaveCore();
  const r = execLib.reseat(core, clone(doc), clone(result), SHORT, 'planner-a1', { pre: PRE, cause: 'review' });
  const prompt = r.prompt || r.text || JSON.stringify(r);
  assert.ok(prompt.includes(`the item's ${MARKED['fix-cycle-rulings']} note`), prompt.slice(-600));
  assert.ok(!prompt.includes("amendments note"));
  for (const key of [MARKED['carry-in-dispositions'], 'carry-in-dispositions']) {
    assert.throws(
      () => execLib.reseat(core, clone(doc), clone(result), SHORT, 'planner-a1', { pre: PRE, cause: 'carry-in', carryIns: [key] }),
      /invalid args: --carry-in key .* must start carry-in-, not be carry-in-dispositions/,
      key
    );
  }
});

// ---------------------------------------------------------------------------------------------
// C7: the workflow's carry-in prompt names the marked record keys; normalizeArgs refuses bad shapes
// ---------------------------------------------------------------------------------------------

test('C7: promptCarryIns targets the marked planner record and names the late record by its marked key', () => {
  const core = loadCore(SCRIPT_PATH);
  const plannerStage = (notes) => ({ ...stages.featureTaskLike()[0], notes });
  const implementer = stages.featureTaskLike()[1];
  const mk = (st, over) => {
    const item = itemFixture({ short: 'aaaaaaaa', stages: [st], id: '11111111-1111-4111-8111-111111111111', ...over });
    return core.seatPrompt(planFixture({ items: [item], rootId: 'root-carry', baseSha: 'e77c3e95' }), item, st, {});
  };
  const planner = mk(plannerStage(['task-scope', 'carry-in-log']), { carryIns: ['carry-in-a'], lateCarryIns: [], notePurposes: { 'carry-in-dispositions': 'carry-in-log' } });
  assert.ok(planner.includes('in the carry-in-log note'), 'the marked record note is the target');
  const absent = mk(plannerStage(['task-scope']), { carryIns: ['carry-in-a'], lateCarryIns: [], notePurposes: { 'carry-in-dispositions': 'carry-in-log' } });
  assert.ok(absent.includes('"## Carry-in dispositions" section'), 'a record the stage does not own falls back to the section');
  const late = mk(implementer, { carryIns: ['carry-in-a'], lateCarryIns: ['carry-in-a'], lateCarryInRecord: 'late-log' });
  assert.ok(late.includes('its late-log note'));
  const none = mk(implementer, { carryIns: ['carry-in-a'], lateCarryIns: ['carry-in-a'] });
  assert.ok(none.includes('its carry-in record note'));
});

test('C7: normalizeArgs refuses a notePurposes that is not a plain object of strings, and a non-string lateCarryInRecord', () => {
  const core = loadCore(SCRIPT_PATH);
  const base = { short: 'aaaa1111', stages: stages.schemaFree(), schemaFree: true, configFingerprint: null };
  const ok = planFixture({ items: [itemFixture({ ...base, notePurposes: { 'closure-record': 'wrap-up' }, lateCarryInRecord: 'late-log' })] });
  assert.equal(core.normalizeArgs(clone(ok)).ok, true);
  for (const bad of [{ notePurposes: [] }, { notePurposes: 'x' }, { notePurposes: { a: 1 } }, { notePurposes: null }, { lateCarryInRecord: 5 }]) {
    const doc = planFixture({ items: [itemFixture({ ...base, ...bad })] });
    const r = core.normalizeArgs(clone(doc));
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.match(r.reason, /invalid args: bad notePurposes/);
  }
});
