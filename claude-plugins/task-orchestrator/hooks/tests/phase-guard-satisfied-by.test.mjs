// phase-guard.mjs never asks a seat for a note whose served schema entry has `satisfiedBy` (99fa56dc, AC3): an
// answered decision fills it, never a note body. Drives the hook as a subprocess against an in-process stub of
// POST /api/v1/ops/items_read (async spawn: spawnSync would block the stub that has to answer the child).

import './hermetic-claude-config.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { phaseGuardMarkerPath, writePhaseGuardMarker } from '../phase-guard-record.mjs';

const HOOK = fileURLToPath(new URL('../phase-guard.mjs', import.meta.url));
const ITEM = 'abababab-0000-0000-0000-000000000001';
const SATISFIED_BY = { decisionClass: 'acceptance', options: ['accept'] };
const SEATS = [{ name: 'reviewer', phase: 'review' }];

// The served schema entry of `acceptance`; `satisfiedBy: null` makes it an ordinary note (the control).
const note = (key, owningSeat, extra = {}) => ({ key, role: 'review', required: true, seat: owningSeat, owningSeat, ...extra });
const schemaOf = ({ owner = 'reviewer', satisfiedBy = SATISFIED_BY, seats = SEATS } = {}) => ({
  seats,
  notes: [note('acceptance', owner, satisfiedBy ? { satisfiedBy } : {}), note('review-notes', 'reviewer'), note('x', 'reviewer')],
});

const contextOf = ({ missing, missingBySeat, owner = 'reviewer', skillPointer }) => ({
  item: { id: ITEM, title: 'Widget frobnicator', role: 'review' },
  gateStatus: { canAdvance: false, missing, violations: [], ...(missingBySeat ? { missingBySeat } : {}) },
  seats: SEATS,
  schema: ['acceptance', 'review-notes', 'x'].map((key) => ({ key, role: 'review', required: true, seat: key === 'acceptance' ? owner : 'reviewer' })),
  ...(skillPointer ? { skillPointer } : {}),
});

/** Runs the hook for one recorded item. `schema: null` answers the schema read with 404. */
async function run({ context, schema, agentType }) {
  const tempDir = mkdtempSync(join(tmpdir(), 'to-pg-satisfied-'));
  const sessionId = `pgsb-${randomUUID()}`;
  const requests = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      requests.push(body);
      const data = body.select === 'schema' ? schema : body.select === 'context' ? context : null;
      res.writeHead(data ? 200 : 404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data ? { ok: true, data } : { ok: false, error: { code: 'not_found', kind: 'permanent', message: 'no item' } }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const saved = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
  Object.assign(process.env, { TEMP: tempDir, TMP: tempDir, TMPDIR: tempDir });
  writePhaseGuardMarker(phaseGuardMarkerPath(sessionId, 'agent-1'), { items: [ITEM], blocks: 0 });
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    const env = {
      ...process.env, TEMP: tempDir, TMP: tempDir, TMPDIR: tempDir,
      TASK_ORCHESTRATOR_HOME: join(tempDir, 'to-home-empty'), TASK_ORCHESTRATOR_CEILING: tempDir,
      TASK_ORCHESTRATOR_API_URL: `http://127.0.0.1:${server.address().port}`,
    };
    delete env.AGENT_CONFIG_DIR;
    delete env.TASK_ORCHESTRATOR_MODE;
    const stdout = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [HOOK], { env, cwd: tempDir });
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      child.on('error', reject);
      child.on('close', () => resolve(out));
      child.stdin.end(JSON.stringify({ session_id: sessionId, agent_id: 'agent-1', ...(agentType ? { agent_type: agentType } : {}) }));
    });
    return { out: JSON.parse(stdout), requests };
  } finally {
    await new Promise((r) => server.close(r));
    rmSync(tempDir, { recursive: true, force: true });
  }
}

const REVIEWER = 'task-orchestrator:reviewer';
const named = (out) => /required notes still missing: ([^.]*)\./.exec(out.reason || '')?.[1];

test('PG1: a seat is not asked for the satisfiedBy note it owns, only for its other notes', async () => {
  const { out } = await run({ agentType: REVIEWER, schema: schemaOf(), context: contextOf({ missing: ['acceptance', 'review-notes'] }) });
  assert.equal(out.decision, 'block');
  assert.equal(named(out), 'review-notes');
});

test('PG2: only the satisfiedBy note missing does not block', async () => {
  const { out } = await run({ agentType: REVIEWER, schema: schemaOf(), context: contextOf({ missing: ['acceptance'] }) });
  assert.deepEqual(out, {});
});

test('PG3: a satisfiedBy key in the seat bucket is dropped', async () => {
  const context = contextOf({ missing: ['acceptance', 'x'], missingBySeat: { reviewer: ['acceptance', 'x'] } });
  const { out } = await run({ agentType: REVIEWER, schema: schemaOf(), context });
  assert.equal(named(out), 'x');
});

test('PG4: with no agent_type an orchestrator-owned satisfiedBy note is not named, after one schema read', async () => {
  const context = contextOf({ missing: ['acceptance', 'review-notes'], owner: 'orchestrator' });
  const { out, requests } = await run({ schema: schemaOf({ owner: 'orchestrator' }), context });
  assert.equal(named(out), 'review-notes');
  assert.deepEqual(requests.filter((r) => r.select === 'schema'), [{ select: 'schema', itemId: ITEM }]);
});

test('PG5: a served schema with no seats still drops its satisfiedBy note', async () => {
  const { out } = await run({ agentType: REVIEWER, schema: schemaOf({ seats: [] }), context: contextOf({ missing: ['acceptance'] }) });
  assert.deepEqual(out, {});
});

test('PG6 control: the same notes without satisfiedBy are named', async () => {
  const seated = await run({ agentType: REVIEWER, schema: schemaOf({ satisfiedBy: null }), context: contextOf({ missing: ['acceptance', 'review-notes'] }) });
  assert.equal(named(seated.out), 'acceptance, review-notes');
  const context = contextOf({ missing: ['acceptance', 'review-notes'], owner: 'orchestrator' });
  const bare = await run({ schema: schemaOf({ owner: 'orchestrator', satisfiedBy: null }), context });
  assert.equal(named(bare.out), 'acceptance, review-notes');
});

test('PG7: when the first missing key is the satisfiedBy note, its skill hint is not shown', async () => {
  const context = contextOf({ missing: ['acceptance', 'x'], skillPointer: 'sign-off-skill' });
  const { out } = await run({ agentType: REVIEWER, schema: schemaOf(), context });
  assert.equal(named(out), 'x');
  assert.doesNotMatch(out.reason, /sign-off-skill/);
});

test('PG8: when the schema read fails the guard cannot see satisfiedBy and names the note', async () => {
  const { out } = await run({ agentType: REVIEWER, schema: null, context: contextOf({ missing: ['acceptance'] }) });
  assert.equal(out.decision, 'block');
  assert.equal(named(out), 'acceptance');
});
