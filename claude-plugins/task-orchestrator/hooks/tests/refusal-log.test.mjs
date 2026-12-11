// Item 27d5be5a (unit A): the refusal codes `REFUSED[<point>/<check>]` at the three refusal points, and the report of
// each refusal to the server's refusal log (REST runs_write op `log`).
//
// Oracles: the item's specification (sections 2, 3, 5, 6) and the server wire rules (RunsLogOp.kt: point is one of
// dispatch|seat_entry|exit, check `^[a-z][a-z0-9_-]{0,63}$`, agentType and sessionId `^[A-Za-z0-9][A-Za-z0-9:_.-]{0,127}$`,
// one anchor of itemId or rootId, never both).
//
// Every spawn pins its env: the hook must never reach the developer's live server or user registration.
// The stub server runs in THIS process, so every hook is spawned asynchronously (spawnSync would block the stub).

import './hermetic-claude-config.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { directorMarkerPath } from '../execution-mode.mjs';
import { writeRequired } from '../lib/seat-skill-state.mjs';
import { phaseGuardMarkerPath, writePhaseGuardMarker } from '../phase-guard-record.mjs';

const hookPath = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));
const DISPATCH = hookPath('dispatch-model-guard.mjs');
const DIRECTOR = hookPath('director-guard.mjs');
const GATE = hookPath('seat-skill-gate.mjs');
const SE = hookPath('skill-enforcement.mjs');
const PHASE = hookPath('phase-guard.mjs');
const HOOKS_DIR = fileURLToPath(new URL('..', import.meta.url));

const R = '11111111-1111-1111-1111-111111111111';
const U1 = '4a468f6c-9434-4cbf-97e8-b6c546c1b112';
const U2 = '5b579f7d-a545-4dae-a869-c7d657d205c3';
const IMPL = 'task-orchestrator:implementer';
const NOTES_WRITE = 'mcp__mcp-task-orchestrator__notes_write';
const LOG_TIMEOUT_MS = 750;
const LOG_PATH = '/api/v1/ops/runs_write';
const WELL_KNOWN = '/.well-known/mcp-task-orchestrator.json';
const POINT_RE = /^(dispatch|seat_entry|exit)$/;
const CHECK_RE = /^[a-z][a-z0-9_-]{0,63}$/;
const TAG_RE = /REFUSED\[([a-z_]+)\/([^\]]+)\]/g;

const tracked = [];
after(() => {
  for (const d of tracked) rmSync(d, { recursive: true, force: true });
});
function fresh(prefix) {
  const d = mkdtempSync(join(tmpdir(), prefix));
  tracked.push(d);
  return d;
}

/** `config`: the config.yaml text, or null for none. cwd, HOME, USERPROFILE and CLAUDE_CONFIG_DIR are the fixture dir. */
function fixture(config = `project:\n  rootId: ${R}\n`) {
  const dir = fresh('to-refusal-');
  const toHome = join(dir, 'to-home-empty');
  mkdirSync(toHome, { recursive: true });
  if (config !== null) {
    mkdirSync(join(dir, '.taskorchestrator'), { recursive: true });
    writeFileSync(join(dir, '.taskorchestrator', 'config.yaml'), config, 'utf-8');
  }
  return { dir, toHome, tmp: fresh('to-refusal-tmp-') };
}

function withTmp(fx, fn) {
  const saved = {};
  for (const k of ['TEMP', 'TMP', 'TMPDIR']) {
    saved[k] = process.env[k];
    process.env[k] = fx.tmp;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

// ---- stub ------------------------------------------------------------------------------------------------

const okEnv = (data) => ({ status: 200, body: { ok: true, data, meta: { reqId: 'req00001' } } });
const errEnv = (status, code) => ({ status, body: { ok: false, error: { code, kind: 'permanent', message: `${code} fixture` }, meta: { reqId: 'req00002' } } });

/**
 * features: the well-known `features` (null: the route answers 404). log: 'ok' | '500' | 'invalid' | 'hang'.
 * gates / schemas: items_read context and schema replies by itemId. handle(req, body): a reply that overrides the routes. Every request lands on `server.requests`.
 */
async function startStub({ features = ['refusalLog'], log = 'ok', gates = {}, schemas = {}, handle } = {}) {
  const requests = [];
  const sockets = new Set();
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => {
      raw += d;
    });
    req.on('end', () => {
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {
        /* leave empty */
      }
      requests.push({ method: req.method, url: req.url, body });
      const send = (reply) => {
        res.writeHead(reply.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(reply.body));
      };
      const custom = handle ? handle(req, body) : undefined;
      if (custom) return send(custom);
      if (req.method === 'GET' && req.url === WELL_KNOWN) {
        if (features === null) return send({ status: 404, body: {} });
        return send({ status: 200, body: { name: 'mcp-task-orchestrator', features } });
      }
      if (req.method === 'POST' && req.url === LOG_PATH) {
        if (log === 'hang') return; // never answers
        if (log === '500') return send(errEnv(500, 'internal'));
        if (log === 'invalid') return send(errEnv(200, 'invalid_request'));
        return send(okEnv({ results: (body.ops ?? []).map(() => ({ ok: true, recorded: true })), summary: { ok: 1, failed: 0 } }));
      }
      if (req.method === 'POST' && req.url === '/api/v1/ops/items_read') {
        const reply = body.select === 'schema' ? schemas[body.itemId] : gates[body.itemId];
        return send(reply ?? errEnv(404, 'not_found'));
      }
      return send(errEnv(404, 'not_found'));
    });
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  server.requests = requests;
  server.origin = `http://127.0.0.1:${server.address().port}`;
  server.logs = () => requests.filter((r) => r.method === 'POST' && r.url === LOG_PATH);
  server.gets = () => requests.filter((r) => r.method === 'GET' && r.url === WELL_KNOWN);
  server.stop = () => {
    for (const s of sockets) s.destroy();
    return new Promise((r) => server.close(r));
  };
  return server;
}

async function withStub(opts, fx, body) {
  const server = await startStub(opts);
  try {
    return await body(server, fx ?? fixture());
  } finally {
    await server.stop();
  }
}

// ---- runner ----------------------------------------------------------------------------------------------

function run(hook, payload, fx, apiUrl, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      HOME: fx.dir,
      USERPROFILE: fx.dir,
      CLAUDE_CONFIG_DIR: fx.dir,
      AGENT_CONFIG_DIR: fx.dir,
      TASK_ORCHESTRATOR_HOME: fx.toHome,
      TASK_ORCHESTRATOR_CEILING: fx.dir,
      TEMP: fx.tmp,
      TMP: fx.tmp,
      TMPDIR: fx.tmp,
    };
    for (const k of ['TASK_ORCHESTRATOR_API_URL', 'TASK_ORCHESTRATOR_API_TOKEN', 'TASK_ORCHESTRATOR_MODE', 'CLAUDE_PROJECT_DIR', 'CLAUDE_CODE_ENTRYPOINT']) delete env[k];
    if (apiUrl) env.TASK_ORCHESTRATOR_API_URL = apiUrl;
    Object.assign(env, extraEnv);
    const started = Date.now();
    const child = spawn(process.execPath, [hook], { env, cwd: fx.dir });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr, ms: Date.now() - started }));
    child.stdin.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
  });
}

const parse = (res) => (res.stdout.trim() === '' ? {} : JSON.parse(res.stdout));
const reasonOf = (res) => {
  const o = parse(res);
  return o.hookSpecificOutput?.permissionDecisionReason ?? o.reason ?? '';
};
const tagsOf = (text) => [...text.matchAll(TAG_RE)].map((m) => `${m[1]}/${m[2]}`);
const sid = (name) => `${name}-${randomUUID()}`;

const agentCall = (session, toolInput = {}) => ({
  session_id: session,
  tool_name: 'Agent',
  tool_input: { subagent_type: IMPL, description: 'd', prompt: 'p', ...toolInput },
});
const dispatch = (fx, session, toolInput, apiUrl, payloadOver = {}) => run(DISPATCH, { ...agentCall(session, toolInput), ...payloadOver }, fx, apiUrl);

// ---- S1 ---------------------------------------------------------------------------------------------------

test('S1: refusalTag forms; every frozen point and check matches the server patterns', async () => {
  const lib = await import('../lib/refusal-log.mjs').catch(() => null);
  assert.ok(lib, 'hooks/lib/refusal-log.mjs exists');
  assert.equal(lib.REFUSAL_LOG_FEATURE, 'refusalLog');
  assert.equal(lib.refusalTag('dispatch', ['model-missing']), 'REFUSED[dispatch/model-missing]');
  assert.equal(
    lib.refusalTag('dispatch', ['model-missing', 'effort-missing']),
    'REFUSED[dispatch/model-missing] REFUSED[dispatch/effort-missing]',
  );
  assert.ok(Object.isFrozen(lib.REFUSAL_POINTS));
  const points = Object.values(lib.REFUSAL_POINTS);
  assert.deepEqual([...points].sort(), ['dispatch', 'exit', 'seat_entry']);
  for (const p of points) assert.match(p, POINT_RE);
  assert.ok(Object.isFrozen(lib.REFUSAL_CHECKS));
  const checks = Object.values(lib.REFUSAL_CHECKS);
  assert.deepEqual(
    [...checks].sort(),
    ['effort-missing', 'foreground-dispatch', 'independence-violation', 'model-missing', 'note-skills-missing', 'notes-missing', 'skills-missing'],
  );
  for (const c of checks) assert.match(c, CHECK_RE);
  assert.equal(typeof lib.noteServedFeatures, 'function');
  assert.equal(typeof lib.reportRefusal, 'function');
});

// ---- S2 ---------------------------------------------------------------------------------------------------

test('S2: a dispatch with neither model nor effort ends with both tags in order; one missing field, one tag; the off pointer stays', async () => {
  const fx = fixture();
  const both = await dispatch(fx, sid('s2'), {});
  const reason = reasonOf(both);
  assert.ok(reason.endsWith('REFUSED[dispatch/model-missing] REFUSED[dispatch/effort-missing]'), reason);
  assert.ok(reason.includes('Do not change that config yourself.'), reason);
  assert.ok(reason.indexOf('Do not change that config yourself.') < reason.indexOf('REFUSED['), reason);
  const only = reasonOf(await dispatch(fx, sid('s2b'), { model: 'sonnet' }));
  assert.deepEqual(tagsOf(only), ['dispatch/effort-missing']);
  assert.ok(only.endsWith('REFUSED[dispatch/effort-missing]'), only);
  assert.ok(only.includes('Do not change that config yourself.'), only);
  const onlyModel = reasonOf(await dispatch(fx, sid('s2c'), { effort: 'low' }));
  assert.deepEqual(tagsOf(onlyModel), ['dispatch/model-missing']);
});

// ---- S3 ---------------------------------------------------------------------------------------------------

function plantDirector(fx, session) {
  withTmp(fx, () => {
    const p = directorMarkerPath(session);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, '');
  });
}

test('S3: the director foreground Agent deny ends REFUSED[dispatch/foreground-dispatch]; a Read deny and the guard-failed deny carry no tag', async () => {
  const fx = fixture();
  const s = sid('s3');
  plantDirector(fx, s);
  const fg = await run(DIRECTOR, agentCall(s, { prompt: 'x' }), fx);
  const reason = reasonOf(fg);
  assert.ok(reason.startsWith('Director altitude rule:'), reason);
  assert.ok(reason.includes('a foreground dispatch'), reason);
  assert.ok(reason.endsWith('REFUSED[dispatch/foreground-dispatch]'), reason);
  assert.deepEqual(tagsOf(reason), ['dispatch/foreground-dispatch']);
  const read = await run(DIRECTOR, { session_id: s, tool_name: 'Read', tool_input: { file_path: '/x/y.txt' } }, fx);
  assert.equal(parse(read).hookSpecificOutput?.permissionDecision, 'deny');
  assert.ok(!reasonOf(read).includes('REFUSED['), reasonOf(read));
  // The fail-closed deny of main() is not a refusal point: its only denyOutput call carries no code.
  const src = readFileSync(join(HOOKS_DIR, 'director-guard.mjs'), 'utf8');
  assert.equal((src.match(/refusalTag\(/g) ?? []).length, 1, 'exactly one tagged deny site in director-guard');
});

test('S3b: the director R3 deny reports one dispatch/foreground-dispatch row anchored on the config root', async () => {
  await withStub({}, undefined, async (server, fx) => {
    const s = sid('s3b');
    plantDirector(fx, s);
    const res = await run(DIRECTOR, agentCall(s, { prompt: 'x' }), fx, server.origin);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(server.logs().length, 1);
    assert.deepEqual(server.logs()[0].body.ops, [
      { op: 'log', event: 'guard.refused', point: 'dispatch', check: 'foreground-dispatch', agentType: IMPL, sessionId: s, rootId: R },
    ]);
  });
});

// ---- S4 / S8 ----------------------------------------------------------------------------------------------

function seatRecord(fx, session, agentId, over = {}) {
  withTmp(fx, () => {
    assert.ok(
      writeRequired(session, agentId, {
        itemId: U1,
        seat: 'implementer',
        phase: 'work',
        gate: 'edit',
        skills: ['p:a'],
        source: 'schema',
        enforce: true,
        preloaded: [],
        callerSeat: false,
        ...over,
      }),
    );
  });
}
const editCall = (session, agentId) => ({
  session_id: session,
  agent_id: agentId,
  agent_type: IMPL,
  tool_name: 'Edit',
  tool_input: { file_path: '/x/a.txt', old_string: 'a', new_string: 'b' },
});

test('S4: the seat-skill-gate deny starts SEAT SKILLS REQUIRED: and ends REFUSED[seat_entry/skills-missing]', async () => {
  const fx = fixture();
  const s = sid('s4');
  seatRecord(fx, s, 'agent-1');
  const res = await run(GATE, editCall(s, 'agent-1'), fx);
  const reason = reasonOf(res);
  assert.ok(reason.startsWith('SEAT SKILLS REQUIRED:'), reason);
  assert.ok(reason.endsWith('REFUSED[seat_entry/skills-missing]'), reason);
  assert.deepEqual(tagsOf(reason), ['seat_entry/skills-missing']);
});

test('S8: a seat-skill-gate deny sends one op with the record seat and itemId, point seat_entry, no rootId', async () => {
  await withStub({}, undefined, async (server, fx) => {
    const s = sid('s8');
    seatRecord(fx, s, 'agent-1');
    const res = await run(GATE, editCall(s, 'agent-1'), fx, server.origin);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(server.logs().length, 1);
    assert.equal(server.gets().length, 1, 'the gate holds no REST answer, so it probes once');
    assert.deepEqual(server.logs()[0].body.ops, [
      { op: 'log', event: 'guard.refused', point: 'seat_entry', check: 'skills-missing', agentType: IMPL, sessionId: s, itemId: U1, seat: 'implementer' },
    ]);
  });
});

// ---- S5 ---------------------------------------------------------------------------------------------------

const note = (key) => ({ key, role: 'work', required: true, description: 'd', skill: 'y-skill', skills: ['y-skill'] });
const schemaReply = (features) =>
  okEnv({ type: 'test-schema', configFingerprint: 'fp', configSource: 'per-root', notes: [note('note-a'), note('note-b')], ...(features ? { features } : {}) });
const rulesReply = okEnv({ results: [{ ok: true, rootId: R, rules: [] }], summary: { ok: 1, failed: 0 } });

/** The stub of the skill-enforcement hook: config effective + rules + the per-item schema view. */
function startSeStub({ features = ['seats', 'seatSkills', 'refusalLog'], wk = ['refusalLog'], log = 'ok' } = {}) {
  return startStub({
    features: wk,
    log,
    handle: (req, body) => {
      if (req.method === 'POST' && req.url === '/api/v1/ops/config') {
        if (body?.ops?.[0]?.op === 'rules') return rulesReply;
        return okEnv({ results: [{ ok: true, schemas: [{ type: 'test-schema', notes: [note('note-a'), note('note-b')] }], traits: [], types: [], statusGraph: {} }], summary: { ok: 1, failed: 0 } });
      }
      if (req.method === 'POST' && req.url === '/api/v1/ops/items_read' && body.select === 'schema') return schemaReply(features);
      return undefined;
    },
  });
}

const upsert = (session, agentId, ops) => ({
  session_id: session,
  agent_id: agentId,
  agent_type: IMPL,
  tool_name: NOTES_WRITE,
  tool_input: { ops: ops.map((o) => ({ op: 'upsert', role: 'work', body: 'b'.repeat(400), ...o })) },
});

test('S5: skill-enforcement with two denied ops carries exactly one REFUSED[seat_entry/note-skills-missing]; no probe, one POST', async () => {
  const server = await startSeStub();
  const fx = fixture();
  try {
    const s = sid('s5');
    const res = await run(SE, upsert(s, 'agent-1', [{ itemId: U1, key: 'note-a' }, { itemId: U2, key: 'note-b' }]), fx, server.origin);
    assert.equal(res.status, 0, res.stderr);
    const reason = reasonOf(res);
    assert.ok(reason.startsWith('NOTE SKILL REQUIRED:'), reason);
    assert.ok(reason.includes('\n\n'), 'two denials are joined by a blank line');
    assert.deepEqual(tagsOf(reason), ['seat_entry/note-skills-missing']);
    assert.ok(reason.endsWith('REFUSED[seat_entry/note-skills-missing]'), reason);
    assert.equal(server.gets().length, 0, 'skill-enforcement never probes: it holds the item view features');
    assert.equal(server.logs().length, 1);
    const ops = server.logs()[0].body.ops;
    assert.ok(ops.length >= 1);
    for (const o of ops) {
      assert.equal(o.point, 'seat_entry');
      assert.equal(o.check, 'note-skills-missing');
      assert.equal(o.agentType, IMPL);
      assert.ok([U1, U2].includes(o.itemId), JSON.stringify(o));
      assert.equal(o.rootId, undefined);
    }
  } finally {
    await server.stop();
  }
});

// ---- S6 / S9 ----------------------------------------------------------------------------------------------

const SCHEMA = (features) => ({
  seats: [
    { name: 'planner', phase: 'queue' },
    { name: 'implementer', phase: 'work', enters: true },
    { name: 'reviewer', phase: 'review' },
  ],
  notes: [
    { key: 'build-notes', role: 'work', owningSeat: 'implementer' },
    { key: 'review-checklist', role: 'review', owningSeat: 'reviewer' },
  ],
  ...(features ? { features } : {}),
});
const gateReply = (itemId, { missing = [], violations = [] } = {}) =>
  okEnv({
    item: { id: itemId, title: 'Widget frobnicator', role: 'work' },
    gateStatus: { canAdvance: false, missing, violations },
    seats: [{ name: 'implementer', phase: 'work', enters: true }],
    schema: [{ key: 'build-notes', role: 'work', required: true, seat: 'implementer' }],
  });
const VIOLATION = { key: 'test-manifest', constraint: 'same_actor', seat: 'implementer', waived: false };

function phaseSetup(fx, session, agentId, items, blocks = 0) {
  withTmp(fx, () => writePhaseGuardMarker(phaseGuardMarkerPath(session, agentId), { items, blocks }));
}
const stopPayload = (session, agentId, over = {}) => ({ session_id: session, agent_id: agentId, agent_type: IMPL, hook_event_name: 'SubagentStop', ...over });
const handbackPayload = (session, agentId) =>
  stopPayload(session, agentId, { hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', tool_input: { message: 'REPORT' } });
const twoItemStub = (features) =>
  startStub({
    features: null,
    gates: { [U1]: gateReply(U1, { missing: ['build-notes'] }), [U2]: gateReply(U2, { violations: [VIOLATION] }) },
    schemas: { [U1]: okEnv(SCHEMA(features)), [U2]: okEnv(SCHEMA(features)) },
  });

test('S6: phase-guard stop block and hand-back deny each end with both exit tags, once each; the capped hand-back has no tag and no POST', async () => {
  await withStub({ features: null, gates: { [U1]: gateReply(U1, { missing: ['build-notes'] }), [U2]: gateReply(U2, { violations: [VIOLATION] }) }, schemas: { [U1]: okEnv(SCHEMA()), [U2]: okEnv(SCHEMA()) } }, undefined, async (server, fx) => {
    const s = sid('s6');
    phaseSetup(fx, s, 'agent-1', [U1, U2]);
    const stop = await run(PHASE, stopPayload(s, 'agent-1'), fx, server.origin);
    assert.equal(parse(stop).decision, 'block', stop.stdout);
    assert.ok(parse(stop).reason.endsWith('REFUSED[exit/notes-missing] REFUSED[exit/independence-violation]'), parse(stop).reason);
    assert.deepEqual(tagsOf(parse(stop).reason), ['exit/notes-missing', 'exit/independence-violation']);

    const s2 = sid('s6b');
    phaseSetup(fx, s2, 'agent-1', [U1, U2]);
    const hb = await run(PHASE, handbackPayload(s2, 'agent-1'), fx, server.origin);
    assert.equal(parse(hb).hookSpecificOutput?.permissionDecision, 'deny', hb.stdout);
    assert.ok(reasonOf(hb).endsWith('REFUSED[exit/notes-missing] REFUSED[exit/independence-violation]'), reasonOf(hb));

    const s3 = sid('s6c');
    phaseSetup(fx, s3, 'agent-1', [U1, U2], 2);
    server.requests.length = 0;
    const capped = await run(PHASE, handbackPayload(s3, 'agent-1'), fx, server.origin);
    const updated = parse(capped).hookSpecificOutput?.updatedInput?.message ?? '';
    assert.ok(updated.includes('[task-orchestrator phase guard]'), capped.stdout);
    assert.ok(!capped.stdout.includes('REFUSED['), capped.stdout);
    assert.equal(server.logs().length, 0);
  });
});

test('S9: a phase-guard block whose schema lists refusalLog sends one POST, one op per (item, check) with the stopping seat; no well-known GET', async () => {
  const server = await twoItemStub(['refusalLog']);
  const fx = fixture();
  try {
    const s = sid('s9');
    phaseSetup(fx, s, 'agent-1', [U1, U2]);
    const res = await run(PHASE, stopPayload(s, 'agent-1'), fx, server.origin);
    assert.equal(parse(res).decision, 'block', res.stdout);
    assert.equal(server.gets().length, 0);
    assert.equal(server.logs().length, 1);
    const ops = server.logs()[0].body.ops;
    assert.equal(ops.length, 2);
    const byCheck = Object.fromEntries(ops.map((o) => [o.check, o]));
    assert.deepEqual(byCheck['notes-missing'], { op: 'log', event: 'guard.refused', point: 'exit', check: 'notes-missing', agentType: IMPL, sessionId: s, itemId: U1, seat: 'implementer' });
    assert.deepEqual(byCheck['independence-violation'], { op: 'log', event: 'guard.refused', point: 'exit', check: 'independence-violation', agentType: IMPL, sessionId: s, itemId: U2, seat: 'implementer' });
  } finally {
    await server.stop();
  }
});

// ---- S7 ---------------------------------------------------------------------------------------------------

test('S7: with refusalLog served a dispatch deny makes one GET and one POST with the section 3 ops; the deny equals the no-server deny', async () => {
  await withStub({}, undefined, async (server, fx) => {
    const s = sid('s7');
    const baseline = await dispatch(fx, sid('s7-base'), {}, undefined);
    const res = await dispatch(fx, s, {}, server.origin);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, baseline.stdout);
    assert.equal(server.gets().length, 1);
    assert.equal(server.logs().length, 1);
    const base = { op: 'log', event: 'guard.refused', point: 'dispatch', agentType: IMPL, sessionId: s, rootId: R };
    assert.deepEqual(server.logs()[0].body, { ops: [{ ...base, check: 'model-missing' }, { ...base, check: 'effort-missing' }] });
    for (const o of server.logs()[0].body.ops) {
      assert.equal(o.runId, undefined);
      assert.equal(o.itemId, undefined);
      assert.equal(o.seatToken, undefined);
    }
    assert.equal(server.logs()[0].body.seatToken, undefined);
  });
});

// ---- S10 / S11 --------------------------------------------------------------------------------------------

test('S10: feature absent (well-known without refusalLog, or a phase-guard schema without it): no log request, deny unchanged', async () => {
  await withStub({ features: ['seats'] }, undefined, async (server, fx) => {
    const baseline = await dispatch(fx, sid('s10-base'), {}, undefined);
    const res = await dispatch(fx, sid('s10'), {}, server.origin);
    assert.equal(res.stdout, baseline.stdout);
    assert.equal(server.logs().length, 0);
  });
  await withStub({ features: null }, undefined, async (server, fx) => {
    const res = await dispatch(fx, sid('s10b'), {}, server.origin);
    assert.ok(reasonOf(res).includes('REFUSED['));
    assert.equal(server.logs().length, 0, 'a well-known document that cannot be read is not a served feature');
  });
  const server = await twoItemStub(['seats']);
  const fx = fixture();
  try {
    const s = sid('s10c');
    phaseSetup(fx, s, 'agent-1', [U1, U2]);
    const res = await run(PHASE, stopPayload(s, 'agent-1'), fx, server.origin);
    assert.equal(parse(res).decision, 'block');
    assert.equal(server.logs().length, 0);
    assert.equal(server.gets().length, 0);
  } finally {
    await server.stop();
  }
});

test('S11: no API URL: zero requests and the deny is the tagged text', async () => {
  const fx = fixture();
  const res = await dispatch(fx, sid('s11'), {}, undefined);
  assert.equal(res.status, 0);
  assert.ok(reasonOf(res).endsWith('REFUSED[dispatch/model-missing] REFUSED[dispatch/effort-missing]'), reasonOf(res));
  assert.deepEqual(readdirSync(fx.tmp).filter((n) => n !== 'task-orchestrator'), []);
});

// ---- S12 --------------------------------------------------------------------------------------------------

test('S12: a log route that answers 500, invalid_request or never: same stdout, exit 0, one POST, within the time bound', async () => {
  const fx0 = fixture();
  const baselines = [await dispatch(fx0, sid('s12-base'), {}, undefined), await dispatch(fx0, sid('s12-base2'), {}, undefined)];
  const baseMs = Math.max(...baselines.map((b) => b.ms));
  for (const log of ['500', 'invalid', 'hang']) {
    await withStub({ log }, undefined, async (server, fx) => {
      const res = await dispatch(fx, sid(`s12-${log}`), {}, server.origin);
      assert.equal(res.status, 0, res.stderr);
      assert.equal(res.stdout, baselines[0].stdout, log);
      assert.equal(server.logs().length, 1, `${log}: one POST, no retry`);
      assert.ok(res.ms <= baseMs + LOG_TIMEOUT_MS + 500 + 500, `${log}: ${res.ms} ms against a no-server run of ${baseMs} ms`);
    });
  }
});

// ---- S13 / S14 / S15 --------------------------------------------------------------------------------------

test('S13: two dispatch denials in one session make one well-known GET and two POSTs', async () => {
  await withStub({}, undefined, async (server, fx) => {
    const s = sid('s13');
    await dispatch(fx, s, {}, server.origin);
    await dispatch(fx, s, { model: 'sonnet' }, server.origin);
    assert.equal(server.gets().length, 1);
    assert.equal(server.logs().length, 2);
  });
});

test('S14: a config with no project.rootId: the dispatch deny, no POST', async () => {
  await withStub({}, fixture('project:\n  name: demo\n'), async (server, fx) => {
    const res = await dispatch(fx, sid('s14'), {}, server.origin);
    assert.ok(reasonOf(res).includes('REFUSED[dispatch/model-missing]'), res.stdout);
    assert.equal(server.logs().length, 0);
  });
});

test('S15: an absent or invalid subagent_type reports agentType unknown; an invalid session_id is left out', async () => {
  await withStub({}, undefined, async (server, fx) => {
    await dispatch(fx, sid('s15a'), { subagent_type: undefined }, server.origin);
    await dispatch(fx, sid('s15b'), { subagent_type: 'a b' }, server.origin);
    await dispatch(fx, 'bad session!', { model: 'x' }, server.origin);
    const bodies = server.logs().map((l) => l.body.ops);
    assert.equal(bodies.length, 3);
    assert.equal(bodies[0][0].agentType, 'unknown');
    assert.equal(bodies[1][0].agentType, 'unknown');
    assert.equal(bodies[2][0].agentType, IMPL);
    assert.equal(Object.hasOwn(bodies[2][0], 'sessionId'), false);
    assert.equal(typeof bodies[0][0].sessionId, 'string');
  });
});

// ---- S16 / AC3 --------------------------------------------------------------------------------------------

// Item 49a941bd (U3): only the refusal-log library sends rule.digest, through reportRuleDigest; no hook names the event.
test('S16: only hooks/lib/refusal-log.mjs contains rule.digest', () => {
  const holders = [];
  for (const f of readdirSync(HOOKS_DIR).filter((n) => n.endsWith('.mjs'))) {
    if (readFileSync(join(HOOKS_DIR, f), 'utf8').includes('rule.digest')) holders.push(f);
  }
  for (const f of readdirSync(join(HOOKS_DIR, 'lib')).filter((n) => n.endsWith('.mjs'))) {
    if (readFileSync(join(HOOKS_DIR, 'lib', f), 'utf8').includes('rule.digest')) holders.push(`lib/${f}`);
  }
  assert.deepEqual(holders, ['lib/refusal-log.mjs']);
});

test('reportRuleDigest sends one log op in the D8 shape, and nothing when a guard fails', async () => {
  const lib = await import('../lib/refusal-log.mjs');
  const bodies = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      bodies.push(JSON.parse(raw));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, data: { results: [{ ok: true }], summary: { ok: 1, failed: 0 } }, meta: { reqId: 'req00001' } }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const savedUrl = process.env.TASK_ORCHESTRATOR_API_URL;
  process.env.TASK_ORCHESTRATOR_API_URL = `http://127.0.0.1:${server.address().port}`;
  try {
    const base = { sessionId: 'sess-1', itemId: U1, seat: 'planner', count: 3, features: ['refusalLog'] };
    await lib.reportRuleDigest(base);
    assert.deepEqual(bodies, [{ ops: [{ op: 'log', event: 'rule.digest', seat: 'planner', count: 3, sessionId: 'sess-1', itemId: U1 }] }]);
    const sent = bodies.length;
    await lib.reportRuleDigest({ ...base, features: ['seats'] });
    await lib.reportRuleDigest({ ...base, features: undefined });
    await lib.reportRuleDigest({ ...base, count: 0 });
    await lib.reportRuleDigest({ ...base, count: 10001 });
    await lib.reportRuleDigest({ ...base, count: 1.5 });
    await lib.reportRuleDigest({ ...base, seat: 'bad seat' });
    await lib.reportRuleDigest({ ...base, sessionId: '' });
    await lib.reportRuleDigest({ ...base, itemId: undefined });
    assert.equal(bodies.length, sent, 'no guard-failing call sent a request');
    await lib.reportRuleDigest({ ...base, itemId: undefined, rootId: R });
    assert.deepEqual(bodies.at(-1).ops[0].rootId, R);
    assert.equal(bodies.at(-1).ops[0].itemId, undefined);
    assert.equal(await lib.reportRuleDigest(null), undefined, 'bad input never throws');
  } finally {
    if (savedUrl === undefined) delete process.env.TASK_ORCHESTRATOR_API_URL;
    else process.env.TASK_ORCHESTRATOR_API_URL = savedUrl;
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
});

test('AC3: the seat-skill-gate non-deny path (no record) makes no request', async () => {
  await withStub({}, undefined, async (server, fx) => {
    const res = await run(GATE, editCall(sid('ac3'), 'agent-1'), fx, server.origin);
    assert.equal(res.stdout.trim() === '' || res.stdout.trim() === '{}', true);
    assert.equal(server.requests.length, 0);
  });
});
