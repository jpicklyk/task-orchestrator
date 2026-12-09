// Regression tests for the hook state races: the retro session state and the phase-guard marker were
// read, mutated and written whole, so parallel hook runs (parallel tool calls, subagents of one session)
// dropped each other's entries; and phase-guard.mjs could outlive its 5 s hook timeout because each of its
// network rounds had its own timeout. Oracle: the review's bugs 1, 2 and 9 (item 98a022b1 diagnosis).
//
// Two shapes of test. A deterministic interleaving (two readers, then two writers) reproduces the
// diagnosed mechanism exactly; a stress run (many real hook processes at once) proves the shipped hooks
// serialize their writes. Every hook is spawned as a node child process with its own TEMP, so no marker
// touches the real tmpdir.

import './hermetic-claude-config.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { readSessionState, writeSessionState } from '../retro-lib.mjs';
import { phaseGuardMarkerPath, readPhaseGuardMarker, writePhaseGuardMarker } from '../phase-guard-record.mjs';
import {
  ROOT,
  rid,
  retroConfig,
  makeSandbox,
  runHook,
  writePayload,
  openResultOk,
  HOOKS,
  readRetroState,
} from './retro-fake-runs.mjs';

const PG_HOOK = fileURLToPath(new URL('../phase-guard.mjs', import.meta.url));
const RECORD_HOOK = fileURLToPath(new URL('../phase-guard-record.mjs', import.meta.url));

const tracked = [];
after(() => {
  for (const d of tracked) rmSync(d, { recursive: true, force: true });
});
function fresh(prefix) {
  const d = mkdtempSync(join(tmpdir(), prefix));
  tracked.push(d);
  return d;
}

/** Redirects THIS process's tmpdir to `dir` for the duration of fn (the hooks resolve it per call). */
function withTmp(dir, fn) {
  const saved = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
  process.env.TEMP = dir;
  process.env.TMP = dir;
  process.env.TMPDIR = dir;
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

// ---- bug 1: retro session state ------------------------------------------------------------------

test('bug 1: two readers then two writers keep both runs opened and closed (no lost update)', () => {
  const tmp = fresh('to-race-retro-');
  withTmp(tmp, () => {
    const sid = `race-${randomUUID()}`;
    const a = readSessionState(sid);
    const b = readSessionState(sid); // both read the empty state, as two parallel hook runs do
    a.opened.push(rid(1));
    b.closes.push(rid(2));
    b.sawClose = true;
    writeSessionState(sid, a);
    writeSessionState(sid, b);
    const end = readSessionState(sid);
    assert.deepEqual(end.opened, [rid(1)]);
    assert.deepEqual(end.closes, [rid(2)]);
    assert.equal(end.sawClose, true);
  });
});

test('bug 1: a claim another run added survives a later write, and a claim this run removed stays removed', () => {
  const tmp = fresh('to-race-claims-');
  withTmp(tmp, () => {
    const sid = `race-${randomUUID()}`;
    const claim = (anchor) => ({ anchor, runs: [anchor], key: 'retro-claim', at: '2026-12-09T10:00:00.000Z', failed: false });
    const seed = readSessionState(sid);
    seed.claims = [claim(rid(1)), claim(rid(2))];
    writeSessionState(sid, seed);

    const remover = readSessionState(sid); // drops the claim of rid(1) after its retrospective finished
    const adder = readSessionState(sid); // adds a claim for rid(3) and a nudged run
    remover.claims = remover.claims.filter((c) => c.anchor !== rid(1));
    adder.claims.push(claim(rid(3)));
    adder.nudged.push(rid(4));
    adder.lastDispatchAt = '2026-12-09T10:05:00.000Z';
    writeSessionState(sid, remover);
    writeSessionState(sid, adder);

    const end = readSessionState(sid);
    assert.deepEqual(end.claims.map((c) => c.anchor).sort(), [rid(2), rid(3)].sort());
    assert.deepEqual(end.nudged, [rid(4)]);
    assert.equal(end.lastDispatchAt, '2026-12-09T10:05:00.000Z');
  });
});

test('bug 1: a claim marked failed by one run is kept failed when another run writes unrelated facts', () => {
  const tmp = fresh('to-race-failed-');
  withTmp(tmp, () => {
    const sid = `race-${randomUUID()}`;
    const seed = readSessionState(sid);
    seed.claims = [{ anchor: rid(1), runs: [rid(1)], key: 'retro-claim', at: '2026-12-09T10:00:00.000Z', failed: false }];
    writeSessionState(sid, seed);
    const stop = readSessionState(sid);
    const trigger = readSessionState(sid);
    stop.claims = stop.claims.map((c) => ({ ...c, failed: true }));
    trigger.opened.push(rid(5));
    writeSessionState(sid, stop);
    writeSessionState(sid, trigger);
    const end = readSessionState(sid);
    assert.equal(end.claims[0].failed, true);
    assert.deepEqual(end.opened, [rid(5)]);
  });
});

test('bug 1: parallel retro-trigger runs each record the runs they opened', async () => {
  const sbx = makeSandbox({ config: retroConfig({ rootId: ROOT, mode: 'dispatch', threshold: 3 }) });
  tracked.push(sbx.base);
  const sid = `race-${randomUUID()}`;
  const WORKERS = 12;
  const PER_WORKER = 3;
  const runIds = [];
  await Promise.all(
    Array.from({ length: WORKERS }, async (_, w) => {
      for (let i = 0; i < PER_WORKER; i++) {
        const id = rid(w * PER_WORKER + i + 1);
        runIds.push(id);
        const res = await runHook(HOOKS.trigger, writePayload({ sessionId: sid, ops: [{ op: 'open' }], results: [openResultOk(id)] }), sbx);
        assert.equal(res.status, 0, res.stderr);
      }
    }),
  );
  const state = readRetroState(sbx, sid);
  assert.deepEqual([...state.opened].sort(), [...runIds].sort());
});

// ---- bug 2: phase-guard marker -----------------------------------------------------------------

const TOOL = 'mcp__mcp-task-orchestrator__advance';
const AGENT = 'agent-1';
const uuid = (n) => `4a468f6c-9434-4cbf-97e8-${String(n).padStart(12, '0')}`;

function advanceHookInput(sessionId, itemId) {
  const results = [{ ok: true, itemId, newRole: 'work' }];
  return {
    session_id: sessionId,
    agent_id: AGENT,
    tool_name: TOOL,
    tool_input: { ops: [{ op: 'transition', itemId, trigger: 'start' }] },
    tool_response: {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { ok: true, data: { results, summary: { ok: 1, failed: 0 } }, meta: { reqId: 'req00001' } },
    },
  };
}

function spawnNode(script, payload, tempDir, extraEnv = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const env = {
      ...process.env,
      TEMP: tempDir,
      TMP: tempDir,
      TMPDIR: tempDir,
      TASK_ORCHESTRATOR_HOME: join(tempDir, 'to-home-empty'),
      TASK_ORCHESTRATOR_CEILING: tempDir,
      ...extraEnv,
    };
    delete env.AGENT_CONFIG_DIR;
    const child = spawn(process.execPath, [script], { env, cwd: extraEnv.cwd || tempDir });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', rejectPromise);
    child.on('close', (status) => resolvePromise({ status, stdout, stderr }));
    child.stdin.end(JSON.stringify(payload));
  });
}

test('bug 2: parallel phase-guard-record runs each keep the item they recorded', async () => {
  const tmp = fresh('to-race-record-');
  const sid = `race-${randomUUID()}`;
  const WORKERS = 16;
  const PER_WORKER = 3; // 48 items: under the marker's cap of 50
  const ids = [];
  await Promise.all(
    Array.from({ length: WORKERS }, async (_, w) => {
      for (let i = 0; i < PER_WORKER; i++) {
        const id = uuid(w * PER_WORKER + i + 1);
        ids.push(id);
        const res = await spawnNode(RECORD_HOOK, advanceHookInput(sid, id), tmp, { TASK_ORCHESTRATOR_API_URL: 'http://127.0.0.1:1' });
        assert.equal(res.status, 0, res.stderr);
      }
    }),
  );
  const marker = withTmp(tmp, () => readPhaseGuardMarker(phaseGuardMarkerPath(sid, AGENT)));
  assert.deepEqual([...marker.items].sort(), [...ids].sort());
  for (const id of ids) assert.equal(marker.enteredRoles[id], 'work');
});

function startGateStub({ gateDelayMs = 0, schemaDelayMs = 0, rulesHang = false, itemId }) {
  const sockets = new Set();
  let gateSeen;
  const gateArrived = new Promise((r) => (gateSeen = r));
  const span = { first: null, last: null }; // arrival of the first request, end of the last one (answered or given up on)
  const server = createServer((req, res) => {
    span.first ??= Date.now();
    res.on('close', () => {
      span.last = Date.now();
    });
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {
        /* empty */
      }
      const reply = (delay, status, payload) => setTimeout(() => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
      }, delay);
      if (req.url === '/api/v1/ops/items_read' && body.select === 'context') {
        gateSeen();
        reply(gateDelayMs, 200, {
          ok: true,
          data: {
            item: { id: itemId, title: 'Widget', role: 'work' },
            gateStatus: { canAdvance: false, missing: ['implementation-notes'], violations: [] },
            seats: [{ name: 'implementer', phase: 'work', enters: true }],
            schema: [{ key: 'implementation-notes', role: 'work', required: true, seat: 'implementer' }],
            skillPointer: 'some-rule',
          },
          meta: { reqId: 'req00001' },
        });
      } else if (req.url === '/api/v1/ops/items_read' && body.select === 'schema') {
        reply(schemaDelayMs, 404, { ok: false, error: { code: 'not_found', kind: 'permanent', message: 'none' } });
      } else if (req.url === '/api/v1/ops/config' && rulesHang) {
        // never answers
      } else {
        reply(0, 404, { ok: false, error: { code: 'not_found', kind: 'permanent', message: 'none' } });
      }
    });
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  return new Promise((r) =>
    server.listen(0, '127.0.0.1', () => {
      server.span = span;
      server.gateArrived = gateArrived;
      server.origin = `http://127.0.0.1:${server.address().port}`;
      server.stop = () => {
        for (const s of sockets) s.destroy();
        return new Promise((done) => server.close(done));
      };
      r(server);
    }),
  );
}

test('bug 2: an item recorded while phase-guard awaits the gate is kept when the guard writes its block', async () => {
  const tmp = fresh('to-race-guard-');
  const cwd = fresh('to-race-guard-cwd-');
  const sid = `race-${randomUUID()}`;
  const first = uuid(1);
  const second = uuid(2);
  withTmp(tmp, () => writePhaseGuardMarker(phaseGuardMarkerPath(sid, AGENT), { items: [first], blocks: 0, enteredRoles: { [first]: 'work' }, contextReadSeen: false }));
  const server = await startGateStub({ gateDelayMs: 1500, itemId: first });
  try {
    const guard = spawnNode(PG_HOOK, { session_id: sid, agent_id: AGENT, agent_type: 'task-orchestrator:implementer' }, tmp, { TASK_ORCHESTRATOR_API_URL: server.origin, cwd });
    await server.gateArrived; // the guard has read its marker and now waits for the gate
    const rec = await spawnNode(RECORD_HOOK, advanceHookInput(sid, second), tmp, { TASK_ORCHESTRATOR_API_URL: server.origin });
    assert.equal(rec.status, 0, rec.stderr);
    const res = await guard;
    assert.equal(JSON.parse(res.stdout).decision, 'block', res.stdout);
    const marker = withTmp(tmp, () => readPhaseGuardMarker(phaseGuardMarkerPath(sid, AGENT)));
    assert.equal(marker.blocks, 1);
    assert.deepEqual([...marker.items].sort(), [first, second].sort());
    assert.equal(marker.enteredRoles[second], 'work');
  } finally {
    await server.stop();
  }
});

test('bug 2: a marker deleted while phase-guard awaits the gate is written back from what the guard read', async () => {
  const tmp = fresh('to-race-gone-');
  const cwd = fresh('to-race-gone-cwd-');
  const sid = `race-${randomUUID()}`;
  const first = uuid(1);
  const path = withTmp(tmp, () => phaseGuardMarkerPath(sid, AGENT));
  withTmp(tmp, () => writePhaseGuardMarker(path, { items: [first], blocks: 0, enteredRoles: { [first]: 'work' }, contextReadSeen: false }));
  const server = await startGateStub({ gateDelayMs: 1000, itemId: first });
  try {
    const guard = spawnNode(PG_HOOK, { session_id: sid, agent_id: AGENT, agent_type: 'task-orchestrator:implementer' }, tmp, { TASK_ORCHESTRATOR_API_URL: server.origin, cwd });
    await server.gateArrived;
    unlinkSync(path);
    const res = await guard;
    assert.equal(JSON.parse(res.stdout).decision, 'block', res.stdout);
    const marker = withTmp(tmp, () => readPhaseGuardMarker(path));
    assert.equal(marker.blocks, 1);
    assert.deepEqual(marker.items, [first]);
    assert.equal(marker.enteredRoles[first], 'work');
  } finally {
    await server.stop();
  }
});

// ---- bug 9: one shared deadline ---------------------------------------------------------------

test('bug 9: phase-guard finishes inside its 5 s hook timeout when every network round runs long', async () => {
  const tmp = fresh('to-race-deadline-');
  const cwd = fresh('to-race-deadline-cwd-');
  mkdirSync(join(cwd, '.taskorchestrator'), { recursive: true });
  writeFileSync(join(cwd, '.taskorchestrator', 'config.yaml'), `project:\n  rootId: ${ROOT}\n`, 'utf-8');
  const sid = `race-${randomUUID()}`;
  const item = uuid(1);
  withTmp(tmp, () => writePhaseGuardMarker(phaseGuardMarkerPath(sid, AGENT), { items: [item], blocks: 0, enteredRoles: { [item]: 'work' }, contextReadSeen: false }));
  // Gate and schema each answer inside their own 2 s timeout, and the rules read never answers: the three
  // rounds are sequential, so separate timeouts add up to about 4.6 s, against 4.0 s under one deadline.
  const server = await startGateStub({ gateDelayMs: 1800, schemaDelayMs: 1800, rulesHang: true, itemId: item });
  try {
    const res = await spawnNode(PG_HOOK, { session_id: sid, agent_id: AGENT, agent_type: 'task-orchestrator:implementer' }, tmp, { TASK_ORCHESTRATOR_API_URL: server.origin, cwd });
    assert.equal(JSON.parse(res.stdout).decision, 'block', res.stdout);
    // Measured at the stub, from the first request to the last one's end, so process start (slow under load)
    // does not count: the unfixed hook gives the rules read its own full second and ends near 4.6 s.
    const spanMs = server.span.last - server.span.first;
    assert.ok(spanMs < 4300, `its network rounds took ${spanMs} ms, the shared deadline is 4 s`);
    const marker = withTmp(tmp, () => readPhaseGuardMarker(phaseGuardMarkerPath(sid, AGENT)));
    assert.equal(marker.blocks, 1, 'the block is recorded before the slow rules read');
  } finally {
    await server.stop();
  }
});
