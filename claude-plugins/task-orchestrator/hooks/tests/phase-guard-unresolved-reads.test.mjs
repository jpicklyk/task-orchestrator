// Unresolved reads (phase-guard-record.mjs keeps them, phase-guard.mjs settles them at Stop): the context view names
// only the current phase's seats and the notes' declared `seat`, so a declared seat that owns no note and reads an item
// outside its phase is not seen as a seat of it there. Its first read must still be the one that counts (decision 0024:
// identity from served facts), so a later read of an item in its phase is recorded only conditionally and dropped at
// Stop when an earlier kept item's served schema declares a seat the agent type names.
//
// Harness as in phase-guard-record-read.test.mjs: hook scripts fed hook input on stdin, TEMP/TMP/TMPDIR redirected per
// test; the record hook runs with spawnSync (no network), the guard with async spawn against a stub that answers
// `items_read` `select: "context"` and `select: "schema"` per item, and counts the requests by select.

import './hermetic-claude-config.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { phaseGuardMarkerPath, readPhaseGuardMarker, unresolvedReadsPath, readUnresolvedReads, MAX_UNRESOLVED_READS } from '../phase-guard-record.mjs';

const RECORD_HOOK = fileURLToPath(new URL('../phase-guard-record.mjs', import.meta.url));
const GUARD_HOOK = fileURLToPath(new URL('../phase-guard.mjs', import.meta.url));
const UNREACHABLE_API_URL = 'http://127.0.0.1:1';
const READ_TOOL = 'mcp__mcp-task-orchestrator__items_read';
const ADVANCE_TOOL = 'mcp__mcp-task-orchestrator__advance';
const AUDITOR = 'my-plugin:auditor';
const IMPL = 'task-orchestrator:implementer';

const A = 'a0a0a0a0-1111-4111-8111-000000000001'; // a type that declares the auditor in review, owning no note
const P = 'b0b0b0b0-2222-4222-8222-000000000002'; // a type whose auditor owns audit-notes
const Q = 'c0c0c0c0-3333-4333-8333-000000000003'; // a type that declares no auditor at all
const S = 'd0d0d0d0-4444-4444-8444-000000000004'; // a seat-less container

// Served facts per item: the context view (`seats` of the current phase, `schema` entries with their declared `seat`)
// and the schema read (every phase's `seats`, the notes with `owningSeat`).
const ITEMS = {
  [A]: {
    role: 'work',
    seats: [{ name: 'implementer', phase: 'work', enters: true }, { name: 'auditor', phase: 'review' }],
    notes: [{ key: 'implementation-notes', role: 'work', seat: 'implementer' }],
  },
  [P]: {
    role: 'review',
    seats: [{ name: 'implementer', phase: 'work', enters: true }, { name: 'auditor', phase: 'review' }],
    notes: [{ key: 'audit-notes', role: 'review', seat: 'auditor' }],
  },
  [Q]: {
    role: 'work',
    seats: [{ name: 'implementer', phase: 'work', enters: true }, { name: 'reviewer', phase: 'review' }],
    notes: [{ key: 'implementation-notes', role: 'work', seat: 'implementer' }],
  },
  [S]: { role: 'work', seats: [], notes: [{ key: 'summary', role: 'work' }] },
};

function contextData(itemId, { missing } = {}) {
  const it = ITEMS[itemId];
  const seatAware = it.seats.length > 0;
  const keys = missing ?? it.notes.filter((n) => n.role === it.role).map((n) => n.key);
  return {
    item: { id: itemId.slice(0, 8), title: 'Widget frobnicator', role: it.role },
    gateStatus: { canAdvance: keys.length === 0, missing: keys, violations: [] },
    ...(seatAware ? { seats: it.seats.filter((s) => s.phase === it.role) } : {}),
    schema: it.notes.map((n) => ({ key: n.key, role: n.role, required: true, ...(seatAware ? { seat: n.seat ?? null } : {}) })),
  };
}

function schemaData(itemId) {
  const it = ITEMS[itemId];
  return { seats: it.seats, notes: it.notes.map((n) => ({ key: n.key, role: n.role, owningSeat: n.seat ?? null })) };
}

function freshTempDir() {
  return mkdtempSync(join(tmpdir(), 'to-phase-guard-unresolved-'));
}

function childEnv(tempDir, apiUrl) {
  const env = { ...process.env, TEMP: tempDir, TMP: tempDir, TMPDIR: tempDir, TASK_ORCHESTRATOR_HOME: join(tempDir, 'to-home-empty'), TASK_ORCHESTRATOR_CEILING: tempDir };
  delete env.AGENT_CONFIG_DIR;
  delete env.TASK_ORCHESTRATOR_API_URL;
  delete env.TASK_ORCHESTRATOR_MODE;
  if (apiUrl) env.TASK_ORCHESTRATOR_API_URL = apiUrl;
  return env;
}

function withTmp(tempDir, fn) {
  const saved = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
  process.env.TEMP = tempDir;
  process.env.TMP = tempDir;
  process.env.TMPDIR = tempDir;
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const markerOf = (tempDir, sessionId) => withTmp(tempDir, () => readPhaseGuardMarker(phaseGuardMarkerPath(sessionId, 'agent-1')));
const markerExists = (tempDir, sessionId) => withTmp(tempDir, () => existsSync(phaseGuardMarkerPath(sessionId, 'agent-1')));
const readsOf = (tempDir, sessionId) => withTmp(tempDir, () => readUnresolvedReads(unresolvedReadsPath(sessionId, 'agent-1')));
const readsExist = (tempDir, sessionId) => withTmp(tempDir, () => existsSync(unresolvedReadsPath(sessionId, 'agent-1')));

function record(payload, tempDir) {
  const res = spawnSync(process.execPath, [RECORD_HOOK], { input: JSON.stringify(payload), env: childEnv(tempDir, UNREACHABLE_API_URL), cwd: tempDir, encoding: 'utf-8' });
  assert.equal(res.status, 0);
  assert.equal(res.stdout.trim(), '{}');
}

function readCall(sessionId, itemId, agentType = AUDITOR) {
  return {
    session_id: sessionId,
    agent_id: 'agent-1',
    agent_type: agentType,
    tool_name: READ_TOOL,
    tool_input: { select: 'context', itemId },
    tool_response: { content: [{ type: 'text', text: 'ok' }], structuredContent: { ok: true, data: contextData(itemId) } },
  };
}

function advanceCall(sessionId, itemId, newRole, agentType = AUDITOR) {
  return {
    session_id: sessionId,
    agent_id: 'agent-1',
    agent_type: agentType,
    tool_name: ADVANCE_TOOL,
    tool_input: { ops: [{ op: 'transition', itemId, trigger: 'start' }] },
    tool_response: { content: [{ type: 'text', text: 'ok' }], structuredContent: { ok: true, data: { results: [{ ok: true, itemId, newRole }], summary: { ok: 1, failed: 0 } } } },
  };
}

/** Stub: context and schema reads per item; `failSchema` ids answer not_found; `missing` overrides a gate's missing list. */
function startStub({ failSchema = [], missing = {} } = {}) {
  return new Promise((resolveListen) => {
    const requests = [];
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
        requests.push({ url: req.url, select: body.select, itemId: body.itemId });
        res.setHeader('Content-Type', 'application/json');
        const known = req.method === 'POST' && req.url === '/api/v1/ops/items_read' && ITEMS[body.itemId];
        if (known && body.select === 'context') {
          res.end(JSON.stringify({ ok: true, data: contextData(body.itemId, { missing: missing[body.itemId] }) }));
        } else if (known && body.select === 'schema' && !failSchema.includes(body.itemId)) {
          res.end(JSON.stringify({ ok: true, data: schemaData(body.itemId) }));
        } else {
          res.statusCode = 404;
          res.end(JSON.stringify({ ok: false, error: { code: 'not_found', kind: 'permanent', message: 'no item' } }));
        }
      });
    });
    server.requests = requests;
    server.listen(0, '127.0.0.1', () => resolveListen(server));
  });
}

function runGuard(sessionId, tempDir, server, agentType = AUDITOR) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [GUARD_HOOK], { env: childEnv(tempDir, `http://127.0.0.1:${server.address().port}`), cwd: tempDir });
    let stdout = '';
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.on('error', rejectPromise);
    child.on('close', () => resolvePromise(JSON.parse(stdout)));
    child.stdin.end(JSON.stringify({ session_id: sessionId, agent_id: 'agent-1', agent_type: agentType }));
  });
}

async function scenario(name, fn, stubOpts) {
  const tempDir = freshTempDir();
  const sessionId = `${name}-${randomUUID()}`;
  const server = await startStub(stubOpts);
  try {
    await fn({ tempDir, sessionId, server });
  } finally {
    await new Promise((r) => server.close(r));
    rmSync(tempDir, { recursive: true, force: true });
  }
}

const schemaReads = (server) => server.requests.filter((r) => r.select === 'schema').map((r) => r.itemId);

test('a seat that owns no note reads an item outside its phase first: its later in-phase read never blocks', async () => {
  await scenario('owns-none', async ({ tempDir, sessionId, server }) => {
    record(readCall(sessionId, A), tempDir);
    assert.equal(markerExists(tempDir, sessionId), false, 'the kept read writes no phase-guard marker');
    assert.deepEqual(readsOf(tempDir, sessionId), { items: [A], overflow: false, conditional: null });
    record(readCall(sessionId, P), tempDir);
    assert.deepEqual(markerOf(tempDir, sessionId).items, [P]);
    assert.equal(readsOf(tempDir, sessionId).conditional, P);

    assert.deepEqual(await runGuard(sessionId, tempDir, server), {});
    assert.ok(schemaReads(server).includes(A), JSON.stringify(server.requests));
    assert.equal(readsExist(tempDir, sessionId), false, 'the settled file is removed');
  });
});

test('control: the same seat reading its in-phase item first is blocked on the note it owns', async () => {
  await scenario('owns-none-control', async ({ tempDir, sessionId, server }) => {
    record(readCall(sessionId, P), tempDir);
    record(readCall(sessionId, A), tempDir);
    assert.equal(readsExist(tempDir, sessionId), false, 'nothing is kept once the first read is spent');
    const out = await runGuard(sessionId, tempDir, server);
    assert.equal(out.decision, 'block');
    assert.ok(out.reason.includes('audit-notes'), out.reason);
  });
});

test('a kept read of an item that declares no seat the agent type names leaves the later record in force', async () => {
  await scenario('not-a-seat', async ({ tempDir, sessionId, server }) => {
    record(readCall(sessionId, Q), tempDir);
    record(readCall(sessionId, P), tempDir);
    assert.equal(readsOf(tempDir, sessionId).conditional, P);
    const out = await runGuard(sessionId, tempDir, server);
    assert.equal(out.decision, 'block');
    assert.ok(out.reason.includes('audit-notes'), out.reason);
    assert.ok(schemaReads(server).includes(Q));
    assert.equal(readsExist(tempDir, sessionId), false);
  });
});

test('an implementer that reads its seat-less parent first keeps nothing and is still blocked on its own item', async () => {
  await scenario('seat-less-parent', async ({ tempDir, sessionId, server }) => {
    record(readCall(sessionId, S, IMPL), tempDir);
    assert.equal(readsExist(tempDir, sessionId), false, 'a seat-less view is never kept');
    record(readCall(sessionId, Q, IMPL), tempDir);
    const out = await runGuard(sessionId, tempDir, server, IMPL);
    assert.equal(out.decision, 'block');
    assert.ok(out.reason.includes('implementation-notes'), out.reason);
    assert.ok(!schemaReads(server).includes(S));
  });
});

test('a kept item whose schema read fails drops the conditional record (fail-open)', async () => {
  await scenario('schema-fails', async ({ tempDir, sessionId, server }) => {
    record(readCall(sessionId, Q), tempDir);
    record(readCall(sessionId, P), tempDir);
    assert.deepEqual(await runGuard(sessionId, tempDir, server), {});
  }, { failSchema: [Q] });
});

test('an advance that enters the conditional item makes the record certain: it blocks without settling', async () => {
  await scenario('advance-clears', async ({ tempDir, sessionId, server }) => {
    record(readCall(sessionId, A), tempDir);
    record(readCall(sessionId, P), tempDir);
    record(advanceCall(sessionId, P, 'review'), tempDir);
    assert.equal(readsOf(tempDir, sessionId).conditional, null);
    const out = await runGuard(sessionId, tempDir, server);
    assert.equal(out.decision, 'block');
    assert.ok(out.reason.includes('audit-notes'), out.reason);
    assert.ok(!schemaReads(server).includes(A), JSON.stringify(server.requests));
  });
});

test('a conditional item whose gate cannot block makes no schema read of the kept items', async () => {
  await scenario('cannot-block', async ({ tempDir, sessionId, server }) => {
    record(readCall(sessionId, A), tempDir);
    record(readCall(sessionId, P), tempDir);
    assert.deepEqual(await runGuard(sessionId, tempDir, server), {});
    assert.deepEqual(schemaReads(server), []);
  }, { missing: { [P]: [] } });
});

test('kept reads are deduped and capped; an overflowed list drops the conditional record', async () => {
  await scenario('overflow', async ({ tempDir, sessionId, server }) => {
    const ids = Array.from({ length: MAX_UNRESOLVED_READS + 1 }, (_, i) => `e0e0e0e0-0000-4000-8000-${String(i).padStart(12, '0')}`);
    for (const id of ids) ITEMS[id] = ITEMS[Q];
    try {
      record(readCall(sessionId, ids[0]), tempDir);
      record(readCall(sessionId, ids[0]), tempDir);
      assert.deepEqual(readsOf(tempDir, sessionId).items, [ids[0]]);
      for (const id of ids.slice(1)) record(readCall(sessionId, id), tempDir);
      const reads = readsOf(tempDir, sessionId);
      assert.equal(reads.items.length, MAX_UNRESOLVED_READS);
      assert.equal(reads.overflow, true);
      record(readCall(sessionId, P), tempDir);
      assert.deepEqual(await runGuard(sessionId, tempDir, server), {});
      assert.deepEqual(schemaReads(server).filter((id) => ids.includes(id)), []);
    } finally {
      for (const id of ids) delete ITEMS[id];
    }
  });
});

test('reads are kept only for a non-empty agent type, before the first read is spent and before anything is recorded', async () => {
  await scenario('keep-conditions', async ({ tempDir, sessionId }) => {
    record(readCall(sessionId, A, ''), tempDir);
    assert.equal(readsExist(tempDir, sessionId), false, 'empty agent type');
    record(advanceCall(sessionId, Q, 'work', IMPL), tempDir);
    record(readCall(sessionId, A), tempDir);
    assert.equal(readsExist(tempDir, sessionId), false, 'marker already holds an item');
  });
});
