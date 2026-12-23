// Coverage for the run-planner `snapshot` subcommand (scripts/lib/snapshot-builder.mjs + the CLI row in
// run-planner.mjs), item c04b783d. Oracles are the item's specification (D1-D14, AC1-AC11) and
// skills/run-wave/references/snapshot.md, never the builder's own output.
//
// The builder runs against a fake io (a small in-memory server world); S4, S10 and S12 also spawn the CLI.

import '../../hooks/tests/hermetic-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildPlanDoc, validateSnapshot } from '../run-planner-lib.mjs';
import { buildSnapshot, parseWorktreePorcelain, carryInSection, scopeNeeds, projectSchema, splitScopes } from '../lib/snapshot-builder.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, '..', 'run-planner.mjs');
const NOW = '2026-11-19T12:00:00Z';

const ROOT = 'cccccccc-0000-4000-8000-000000000000';
const P = 'dddddddd-0000-4000-8000-000000000001';
const A = 'aaaaaaaa-1111-4111-8111-111111111111';
const B = 'bbbbbbbb-2222-4222-8222-222222222222';
const L = 'eeeeeeee-3333-4333-8333-333333333333';
const short = (id) => id.slice(0, 8);

function item(id, o = {}) {
  return { id, title: `T ${short(id)}`, priority: 'high', complexity: 2, type: 'scratch-a', role: 'queue', parentId: null, rootId: ROOT, traits: [], ...o };
}

function defaultSchema() {
  return {
    ok: true,
    data: {
      type: 'scratch-a',
      configFingerprint: 'fp1',
      configSource: 'per-root',
      // 0024: a type planned into a run declares its seats, with their dispatch.
      seats: [
        { name: 'planner', phase: 'queue', model: 'opus', effort: 'high' },
        { name: 'implementer', phase: 'work', enters: true, model: 'sonnet', effort: 'medium' }
      ],
      notes: [
        { key: 'specification', role: 'queue', required: true, seat: 'planner', description: 'DESC-SENTINEL', guidance: 'GUIDE-SENTINEL' },
        { key: 'session-tracking', role: 'work', required: true, seat: 'implementer', maxLength: 2000, description: 'DESC-SENTINEL-2' }
      ],
      features: ['seats', 'dispatchBySeat', 'seatDispatch', 'independent_of', 'rules']
    }
  };
}

function mkWorld(extra = {}) {
  const w = {
    items: { [ROOT]: item(ROOT, { rootId: ROOT }) },
    nextRows: [],
    workRows: [],
    blockedRows: [],
    schemas: {},
    notes: {},
    bodies: {},
    contexts: {},
    pageSize: 200,
    rules: [{ key: 'commit-discipline', rulesVersion: '1' }],
    failures: {},
    calls: [],
    wellKnown: { features: ['seats', 'dispatchBySeat', 'seatDispatch', 'independent_of', 'rules'] },
    origin: 'abc1234',
    ...extra
  };
  return w;
}

function page(w, rows, body) {
  const start = body.cursor ? Number(body.cursor) : 0;
  const size = Math.min(w.pageSize, body.limit || 200);
  const slice = rows.slice(start, start + size);
  const data = { items: slice, page: {} };
  if (start + size < rows.length) data.page.next = String(start + size);
  return { ok: true, data };
}

function findItem(w, id) {
  return Object.values(w.items).find((it) => it.id.startsWith(id) || id.startsWith(it.id));
}

function fakeCall(w) {
  return async (tool, body) => {
    w.calls.push({ tool, body });
    const sel = tool === 'config' ? body.ops[0].op : body.select;
    const failure = w.failures[`${tool} ${sel}`];
    if (failure) return { ok: false, error: { code: failure } };
    if (tool === 'items_read') {
      if (sel === 'get') {
        const it = findItem(w, body.itemId);
        return it ? { ok: true, data: it } : { ok: false, error: { code: 'not_found' } };
      }
      if (sel === 'list' && body.parentId) {
        const kids = Object.values(w.items).filter((it) => it.parentId === body.parentId);
        return { ok: true, data: { items: kids.slice(0, body.limit || 200).map((k) => ({ id: short(k.id) })), page: {} } };
      }
      if (sel === 'list') return page(w, w.workRows, body);
      if (sel === 'next') return page(w, w.nextRows, body);
      if (sel === 'blocked') return page(w, w.blockedRows, body);
      if (sel === 'schema') return w.schemas[body.itemId] || defaultSchema();
      if (sel === 'context') {
        return w.contexts[body.itemId] || { ok: true, data: { item: { role: 'work' }, gateStatus: { canAdvance: true, missing: [] } } };
      }
    }
    if (tool === 'config' && sel === 'effective') return { ok: true, data: { results: [w.effective || { ok: true, schemas: [] }] } };
    if (tool === 'config') return { ok: true, data: { results: [{ ok: true, rules: w.rules }] } };
    if (tool === 'notes_read') {
      const rows = w.notes[body.itemId] || [];
      if (sel === 'list') {
        const filtered = body.keys ? rows.filter((r) => body.keys.includes(r.key)) : rows;
        return page(w, filtered, body);
      }
      if (sel === 'get') {
        const key = `${body.itemId}/${body.key}`;
        return key in w.bodies ? { ok: true, data: { key: body.key, body: w.bodies[key] } } : { ok: false, error: { code: 'not_found' } };
      }
    }
    // 08c8b0eb: the run reads. `list` answers the rows of w.runs with the requested status (paged like every list);
    // `frontier` answers w.frontiers[runId] (ready, inFlight, waiting rows carry the 8-hex short as `id`).
    if (tool === 'runs_read') {
      if (sel === 'list') return page(w, (w.runs || []).filter((r) => r.status === body.status), body);
      if (sel === 'frontier') {
        const f = (w.frontiers || {})[body.runId];
        return { ok: true, data: f || { ready: [], inFlight: [], waiting: [] } };
      }
    }
    return { ok: false, error: { code: 'internal' } };
  };
}

function fakeIo(w, opts = {}) {
  return {
    call: fakeCall(w),
    wellKnown: async () => w.wellKnown,
    git: (args) => {
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { status: 0, stdout: '/repo\n' };
      if (args[0] === 'symbolic-ref' && w.originHead) return { status: 0, stdout: `${w.originHead}\n` };
      if (args[0] === 'rev-parse' && w.refs) return w.refs[args[1]] ? { status: 0, stdout: `${w.refs[args[1]]}\n` } : { status: 128, stdout: `${args[1]}\n` };
      if (args[0] === 'rev-parse' && args[1] === 'origin/main') return w.origin ? { status: 0, stdout: `${w.origin}\n` } : { status: 128, stdout: 'origin/main\n' };
      if (args[0] === 'worktree') return { status: 0, stdout: 'worktree /repo\nHEAD abc1234\nbranch refs/heads/main\n\nworktree /repo/.claude/worktrees/x\nHEAD def5678\ndetached\n' };
      return { status: 1, stdout: '' };
    },
    fetchOrigin: () => ({ status: opts.fetchStatus ?? 0 }),
    readProfile: () => opts.profile || { kind: 'absent' },
    probe: async () => ({ phase0Hooks: true, pluginVersion: '3.8.0', workflowSizeGuideline: 'medium' })
  };
}

// P with children A and B (both queue); B is dependency-blocked by A.
function parentWorld(extra = {}) {
  const w = mkWorld(extra);
  w.items[P] = item(P, { type: 'feature', parentId: ROOT });
  w.items[A] = item(A, { parentId: P });
  w.items[B] = item(B, { parentId: P });
  w.nextRows = [{ id: short(A) }];
  w.blockedRows = [
    { id: short(B), role: 'queue', blockType: 'dependency', blockers: [{ id: A, role: 'queue', threshold: 'work', satisfied: false }] }
  ];
  return w;
}

const run = (w, input, ioOpts) => buildSnapshot({ root: short(ROOT), now: NOW, noFetch: true, ...input }, fakeIo(w, ioOpts));

function cliRun(args, { env, cwd } = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, ...env }, cwd });
}

function cliRunAsync(args, { env, cwd } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, ...env }, cwd });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

test('S1: ancestor with children A and B: both candidates, validates, plans ok', async () => {
  const w = parentWorld();
  const r = await run(w, { ancestor: short(P) });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.snapshot.candidates.map((c) => c.id), [A, B]);
  assert.deepEqual(r.snapshot.candidates.map((c) => c.source), ['ready', 'ready']);
  assert.equal(r.snapshot.ancestorId, P);
  assert.equal(r.snapshot.rootId, ROOT);
  assert.equal(r.snapshot.contract, 'run-wave/snapshot-v1');
  assert.equal(r.snapshot.capturedAt, NOW);
  assert.equal(validateSnapshot(r.snapshot).ok, true);
  const plan = buildPlanDoc(r.snapshot, { now: NOW });
  assert.equal(plan.ok, true, JSON.stringify(plan.errors));
  assert.deepEqual(plan.doc.args.items.map((it) => it.short).sort(), [short(A), short(B)].sort());
});

test('S1: a leaf ancestor is its own single candidate and plans ok', async () => {
  const w = mkWorld();
  w.items[L] = item(L, { parentId: ROOT });
  w.nextRows = [{ id: short(L) }];
  const r = await run(w, { ancestor: L });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.snapshot.candidates.map((c) => c.id), [L]);
  assert.equal(r.snapshot.candidates[0].hasChildren, false);
  const plan = buildPlanDoc(r.snapshot, { now: NOW });
  assert.equal(plan.ok, true, JSON.stringify(plan.errors));
});

test('S2: zero candidates takes features from the well-known document; absent profile is {}; rulesServed is an array', async () => {
  const w = mkWorld();
  w.items[L] = item(L, { parentId: ROOT });
  const r = await run(w, { ancestor: L });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.snapshot.candidates, []);
  assert.deepEqual(r.snapshot.features, w.wellKnown.features);
  assert.deepEqual(r.snapshot.profile, {});
  assert.ok(Array.isArray(r.snapshot.rulesServed));
  assert.deepEqual(r.snapshot.rulesServed, [{ key: 'commit-discipline', rulesVersion: '1' }]);
});

test('S2: with candidates, features come from the first schema answer even when the well-known document differs', async () => {
  const w = parentWorld({ wellKnown: { features: ['other'] } });
  const r = await run(w, { ancestor: P });
  assert.deepEqual(r.snapshot.features, ['seats', 'dispatchBySeat', 'seatDispatch', 'independent_of', 'rules']);
});

test('S2: no features source is exit 3 and carries no snapshot', async () => {
  const w = mkWorld({ wellKnown: null });
  w.items[L] = item(L, { parentId: ROOT });
  const r = await run(w, { ancestor: L });
  assert.equal(r.ok, false);
  assert.equal(r.exit, 3);
  assert.equal(r.snapshot, undefined);
});

test('S2: a parsed run profile is carried verbatim', async () => {
  const w = parentWorld();
  const r = await run(w, { ancestor: P }, { profile: { kind: 'ok', value: { maxItems: 3, verify: [] } } });
  assert.deepEqual(r.snapshot.profile, { maxItems: 3, verify: [] });
});

test('S3: an ancestor with children is never a candidate, even when next and list return it', async () => {
  const w = parentWorld();
  w.nextRows = [{ id: short(P) }, { id: short(A) }];
  w.workRows = [{ id: short(P) }];
  const r = await run(w, { ancestor: P });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(!r.snapshot.candidates.some((c) => c.id === P));
  assert.deepEqual(r.snapshot.candidates.map((c) => c.id), [A, B]);
});

test('S3: a container below the ancestor stays a candidate and records hasChildren', async () => {
  const w = parentWorld();
  w.items[A] = item(A, { parentId: P });
  const kid = 'ffffffff-4444-4444-8444-444444444444';
  w.items[kid] = item(kid, { parentId: A });
  const r = await run(w, { ancestor: P });
  assert.equal(r.snapshot.candidates.find((c) => c.id === A).hasChildren, true);
});

test('S3: candidate order is next rows, then blocked-only-by-candidates joins, then work rows', async () => {
  const w = parentWorld();
  const W = 'b1b1b1b1-9999-4999-8999-999999999999';
  const C = 'a1a1a1a1-8888-4888-8888-888888888888';
  w.items[W] = item(W, { parentId: P, role: 'work' });
  w.items[C] = item(C, { parentId: P });
  w.workRows = [{ id: short(W) }];
  // C is blocked only by the work candidate W and by B (itself a join of A): a fixpoint
  w.blockedRows.push({ id: short(C), role: 'queue', blockType: 'dependency', blockers: [{ id: W, role: 'work', threshold: 'terminal', satisfied: false }, { id: B, role: 'queue', threshold: 'terminal', satisfied: false }] });
  const r = await run(w, { ancestor: P });
  assert.deepEqual(r.snapshot.candidates.map((c) => c.id), [A, B, C, W]);
  assert.equal(r.snapshot.candidates.find((c) => c.id === W).source, 'work');
});

test('S3: an item blocked by a non-candidate is not joined', async () => {
  const w = parentWorld();
  const X = 'a2a2a2a2-7777-4777-8777-777777777777';
  const Y = 'b2b2b2b2-6666-4666-8666-666666666666';
  w.items[X] = item(X, { parentId: P });
  w.items[Y] = item(Y, { parentId: P });
  w.blockedRows.push({ id: short(Y), role: 'queue', blockType: 'dependency', blockers: [{ id: X, role: 'queue', threshold: 'work', satisfied: false }] });
  const r = await run(w, { ancestor: P });
  assert.ok(!r.snapshot.candidates.some((c) => c.id === Y));
});

test('S4: no REST URL exits 2 naming it and writes no --out file', () => {
  const empty = mkdtempSync(path.join(tmpdir(), 'snap-s4-'));
  const out = path.join(empty, 'snapshot.json');
  const res = cliRun(['snapshot', '--root', ROOT, '--ancestor', P, '--out', out], {
    cwd: empty,
    env: {
      TASK_ORCHESTRATOR_API_URL: '',
      TASK_ORCHESTRATOR_HOME: empty,
      CLAUDE_CONFIG_DIR: empty,
      HOME: empty,
      USERPROFILE: empty
    }
  });
  assert.equal(res.status, 2, res.stderr);
  assert.match(res.stderr, /no REST API URL/);
  assert.equal(existsSync(out), false);
});

test('S5: no note body, guidance or description enters the snapshot except the carry-in record', async () => {
  const w = parentWorld();
  const W = 'b1b1b1b1-9999-4999-8999-999999999999';
  w.items[W] = item(W, { parentId: P, role: 'work' });
  w.workRows = [{ id: short(W) }];
  // Every list row and every note a careless builder might read hands out a sentinel body.
  w.notes[A] = [
    { key: 'specification', owner: { seat: 'planner' }, body: 'BODY-SENTINEL-ROW-A' },
    { key: 'carry-in-x', body: 'BODY-SENTINEL-ROW-CARRY' },
    { key: 'carry-in-dispositions', body: 'BODY-SENTINEL-ROW-RECORD' }
  ];
  w.notes[W] = [{ key: 'specification', owner: { seat: 'planner' }, body: 'BODY-SENTINEL-ROW-W' }];
  w.bodies[`${A}/specification`] = 'BODY-SENTINEL';
  w.bodies[`${A}/carry-in-x`] = 'BODY-SENTINEL-CARRY';
  w.bodies[`${W}/specification`] = 'BODY-SENTINEL-W';
  w.bodies[`${A}/carry-in-dispositions`] = 'carry-in-x: in scope (AC1)';
  w.schemas[A] = defaultSchema();
  w.schemas[A].data.seats = [{ name: 'implementer', description: 'DESC-SEAT-SENTINEL', skills: ['s'] }];
  const r = await run(w, { ancestor: P });
  assert.equal(r.ok, true, JSON.stringify(r));
  const text = JSON.stringify(r.snapshot);
  for (const s of ['BODY-SENTINEL', 'GUIDE-SENTINEL', 'DESC-SENTINEL', 'DESC-SEAT-SENTINEL']) assert.ok(!text.includes(s), s);
  assert.equal(r.snapshot.carryIns[A].dispositions, 'carry-in-x: in scope (AC1)');
  assert.deepEqual(r.snapshot.noteOwners[W], [{ key: 'specification', seat: 'planner' }]);
  assert.deepEqual(r.snapshot.schemas[A].seats, [{ name: 'implementer', skills: ['s'] }]);
  // The only note body the builder reads is the carry-in record.
  const gets = w.calls.filter((c) => c.tool === 'notes_read' && c.body.select === 'get').map((c) => c.body.key);
  assert.deepEqual(gets, ['carry-in-dispositions']);
});

test('S5: a note projects to its structural fields only', () => {
  const s = projectSchema({
    ok: true,
    data: {
      type: 't', configFingerprint: 'f', configSource: 'per-root',
      notes: [{ key: 'k', role: 'queue', required: true, seat: 'planner', skill: 'x', skills: ['a', 'b'], skillMode: 'method-on-diff', lane: { output: 'findings', after: ['q'] }, maxLength: 4000, description: 'D', guidance: 'G', extra: 1 }]
    }
  });
  assert.deepEqual(s.notes, [{ key: 'k', role: 'queue', required: true, seat: 'planner', skill: 'x', skills: ['a', 'b'], skillMode: 'method-on-diff', lane: { output: 'findings', after: ['q'] }, maxLength: 4000 }]);
  const t = projectSchema({ ok: true, data: { type: 't', notes: [{ key: 'k', role: 'queue', required: false, maxLength: 0 }, { key: 'j', role: 'work', required: false, maxLength: 1.5 }] } });
  assert.equal('maxLength' in t.notes[0], false);
  assert.equal('maxLength' in t.notes[1], false);
});

test('S6: schemaFree and a not_found error give not-found; any other error gives unavailable', async () => {
  assert.deepEqual(projectSchema({ ok: true, data: { schemaFree: true } }), { status: 'not-found' });
  assert.deepEqual(projectSchema({ ok: false, error: { code: 'not_found' } }), { status: 'not-found' });
  assert.deepEqual(projectSchema({ ok: false, error: { code: 'internal' } }), { status: 'unavailable' });
  assert.deepEqual(projectSchema({ ok: false, error: { code: 'client_error' } }), { status: 'unavailable' });
  const w = parentWorld();
  w.schemas[A] = { ok: true, data: { schemaFree: true } };
  w.schemas[B] = { ok: false, error: { code: 'internal' } };
  const r = await run(w, { ancestor: P });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.snapshot.schemas[A].status, 'not-found');
  assert.equal(r.snapshot.schemas[B].status, 'unavailable');
});

test('S7: blocked[] carries reason, decisionId and resumable when present', async () => {
  const w = parentWorld();
  const D = 'abababab-0000-4000-8000-000000000009';
  w.blockedRows.push({ id: short(L), role: 'blocked', blockType: 'explicit', reason: 'awaiting_decision', decisionId: D, resumable: true });
  w.items[L] = item(L, { parentId: P, role: 'blocked' });
  const r = await run(w, { ancestor: P });
  const entry = r.snapshot.blocked.find((b) => b.itemId === short(L));
  assert.equal(entry.reason, 'awaiting_decision');
  assert.equal(entry.decisionId, D);
  assert.equal(entry.resumable, true);
  assert.equal(entry.blockType, 'explicit');
  const dep = r.snapshot.blocked.find((b) => b.itemId === short(B));
  assert.deepEqual(dep.blockedBy, [{ itemId: A, role: 'queue', effectiveUnblockRole: 'work', satisfied: false }]);
  assert.equal('reason' in dep, false);
  assert.equal('resumable' in dep, false);
});

test('S7: --items mode keeps only the given ids\' blocked entries and skips non queue/work roles', async () => {
  const w = parentWorld();
  const T = 'abababab-5555-4555-8555-555555555555';
  w.items[T] = item(T, { parentId: P, role: 'terminal' });
  w.blockedRows.push({ id: short(L), role: 'queue', blockType: 'dependency', blockers: [{ id: A, role: 'queue', threshold: 'work', satisfied: false }] });
  w.items[L] = item(L, { parentId: P });
  const r = await run(w, { items: [A, B, T] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.snapshot.ancestorId, null);
  assert.deepEqual(r.snapshot.candidates.map((c) => c.id), [A, B]);
  assert.deepEqual(r.summary.skipped, [{ id: T, role: 'terminal' }]);
  assert.deepEqual(r.snapshot.blocked.map((b) => b.itemId), [short(B)]);
  const blockedCall = w.calls.find((c) => c.body.select === 'blocked');
  assert.equal(blockedCall.body.ancestorId, ROOT);
});

test('S8: carryIns keys are collected across pages, exclude the record, dispositions come from the record', async () => {
  const w = parentWorld({ pageSize: 1 });
  w.notes[A] = [{ key: 'specification' }, { key: 'carry-in-a' }, { key: 'carry-in-dispositions' }, { key: 'carry-in-b' }];
  w.bodies[`${A}/carry-in-dispositions`] = 'carry-in-a: in scope (AC1)\ncarry-in-b: rejected because x';
  const r = await run(w, { ancestor: P });
  assert.deepEqual(r.snapshot.carryIns[A], { keys: ['carry-in-a', 'carry-in-b'], dispositions: 'carry-in-a: in scope (AC1)\ncarry-in-b: rejected because x' });
  assert.equal(B in r.snapshot.carryIns, false);
  assert.ok(w.calls.filter((c) => c.tool === 'notes_read' && c.body.itemId === A && c.body.select === 'list' && !c.body.keys).length >= 3);
});

test('S8: without a record the planner note section is used; a missing section gives null', async () => {
  const w = parentWorld();
  w.notes[A] = [{ key: 'specification' }, { key: 'carry-in-a' }];
  w.bodies[`${A}/specification`] = 'intro\n## Carry-in dispositions\ncarry-in-a: in scope (AC2)\n\n## Next\nignored';
  w.notes[B] = [{ key: 'specification' }, { key: 'carry-in-b' }];
  w.bodies[`${B}/specification`] = 'no section here';
  const r = await run(w, { ancestor: P });
  assert.equal(r.snapshot.carryIns[A].dispositions, 'carry-in-a: in scope (AC2)');
  assert.equal(r.snapshot.carryIns[B].dispositions, null);
});

test('S8: a carry-in record answered ok without a string body is exit 3 with code bad_answer, not no_response', async () => {
  const w = parentWorld();
  w.notes[A] = [{ key: 'specification' }, { key: 'carry-in-a' }, { key: 'carry-in-dispositions' }];
  w.bodies[`${A}/carry-in-dispositions`] = undefined;
  const r = await run(w, { ancestor: P });
  assert.equal(r.ok, false);
  assert.equal(r.exit, 3);
  assert.deepEqual(r.detail, { read: 'notes_read get', code: 'bad_answer' });
});

test('S8: carryInSection stops at the next heading, trims, and gives null when empty', () => {
  assert.equal(carryInSection('## Carry-in dispositions\n  x: y  \n# Other\nz'), 'x: y');
  assert.equal(carryInSection('## Carry-in dispositions\n\n## Next'), null);
  assert.equal(carryInSection('nothing'), null);
  assert.equal(carryInSection('## Carry-in dispositions\na\n### sub\nb'), 'a\n### sub\nb');
});

test('S9: needs.scopes lists both ends of same-parent edges; --scopes entries land in snapshot.scopes and leave needs', async () => {
  const w = parentWorld();
  const r = await run(w, { ancestor: P });
  assert.deepEqual(r.summary.needs.scopes.sort(), [A, B].sort());
  assert.equal('scopes' in r.snapshot, false);
  const scopes = { [A]: { files: ['a.mjs'] } };
  const r2 = await run(parentWorld(), { ancestor: P, scopes });
  assert.deepEqual(r2.snapshot.scopes, scopes);
  assert.deepEqual(r2.summary.needs.scopes, [B]);
  const r3 = await run(parentWorld(), { ancestor: P, scopes: { [A]: { files: [] }, [B]: { files: [] } } });
  assert.deepEqual(r3.summary.needs.scopes, []);
});

test('S9: an edge between different parents or to a satisfied blocker needs no scopes', () => {
  const c = [
    { id: A, parentId: 'p1' },
    { id: B, parentId: 'p2' },
    { id: L, parentId: 'p1' }
  ];
  const blocked = [
    { itemId: short(B), blockedBy: [{ itemId: A, satisfied: false }] },
    { itemId: short(L), blockedBy: [{ itemId: A, satisfied: true }] }
  ];
  assert.deepEqual(scopeNeeds(c, blocked, undefined), []);
});

test('S11: parseWorktreePorcelain maps branch, head and detached to a null branch', () => {
  const text = 'worktree C:/repo\nHEAD 1111\nbranch refs/heads/main\n\nworktree C:/repo/.claude/worktrees/f\nHEAD 2222\nbranch refs/heads/feat/x\n\nworktree C:/repo/.claude/worktrees/d\nHEAD 3333\ndetached\n';
  assert.deepEqual(parseWorktreePorcelain(text), {
    'C:/repo': { branch: 'main', head: '1111' },
    'C:/repo/.claude/worktrees/f': { branch: 'feat/x', head: '2222' },
    'C:/repo/.claude/worktrees/d': { branch: null, head: '3333' }
  });
  assert.deepEqual(parseWorktreePorcelain(''), {});
});

const NO_DEFAULT = 'default branch of origin not found: run git remote set-head origin --auto';

test('f9ce877e: the base is the branch origin/HEAD names, else main, else master', async () => {
  const cases = [
    [{ originHead: 'refs/remotes/origin/trunk', refs: { 'origin/trunk': 'aaa1111', 'origin/main': 'bbb2222' } }, 'aaa1111'],
    [{ originHead: 'refs/remotes/origin/gone', refs: { 'origin/main': 'bbb2222', 'origin/master': 'ccc3333' } }, 'bbb2222'],
    [{ refs: { 'origin/master': 'ccc3333' } }, 'ccc3333'],
    [{ refs: { 'origin/trunk': 'aaa1111' } }, null],
  ];
  for (const [world, base] of cases) {
    const r = await run(parentWorld(world), { ancestor: P });
    assert.equal(r.snapshot.git.originMain, base, JSON.stringify(world));
    assert.deepEqual(r.summary.warnings, base ? [] : [NO_DEFAULT]);
  }
});

test('S11: git facts: repoRoot, originMain, worktrees; warnings for a failed fetch and a missing origin/main', async () => {
  const w = parentWorld({ origin: null });
  const r = await run(w, { ancestor: P, noFetch: false }, { fetchStatus: 1 });
  assert.equal(r.snapshot.git.repoRoot, '/repo');
  assert.equal(r.snapshot.git.originMain, null);
  assert.deepEqual(r.snapshot.git.worktrees['/repo/.claude/worktrees/x'], { branch: null, head: 'def5678' });
  assert.deepEqual(r.summary.warnings, ['git fetch origin failed', NO_DEFAULT]);
  const r2 = await run(parentWorld(), { ancestor: P });
  assert.equal(r2.snapshot.git.originMain, 'abc1234');
  assert.deepEqual(r2.summary.warnings, []);
});

test('S12: argument errors are exit 2 (root mismatch, root not depth 0, missing or both scopes)', async () => {
  const w = parentWorld();
  w.items[L] = item(L, { parentId: ROOT, rootId: 'ffffffff-0000-4000-8000-00000000000f' });
  const exit2 = (r, reason) => {
    assert.equal(r.exit, 2, JSON.stringify(r));
    assert.equal(r.error, 'invalid args');
    assert.match(r.detail, reason);
  };
  exit2(await run(w, { ancestor: L }), /--ancestor .* belongs to another root/);
  exit2(await buildSnapshot({ root: short(P), ancestor: short(A), now: NOW, noFetch: true }, fakeIo(w)), /is not a root item/);
  exit2(await run(w, {}), /one of --ancestor <id> or --items <id,...> is required/);
  exit2(await run(w, { ancestor: P, items: [A] }), /--ancestor and --items are mutually exclusive/);
  exit2(await buildSnapshot({ ancestor: P, now: NOW }, fakeIo(w)), /--root <rootId> is required/);
});

test('S12: an unusable checkout or an invalid profile file is exit 2', async () => {
  const w = parentWorld();
  const badGit = { ...fakeIo(w), git: () => ({ status: 128, stdout: '' }) };
  const git = await buildSnapshot({ root: ROOT, ancestor: P, now: NOW, noFetch: true }, badGit);
  assert.equal(git.exit, 2);
  assert.match(git.detail, /not a git checkout/);
  const profile = await run(w, { ancestor: P }, { profile: { kind: 'invalid' } });
  assert.equal(profile.exit, 2);
  assert.match(profile.detail, /run-profile\.json is not valid JSON/);
});

test('S12 (CLI): missing --out, both scopes, neither scope and a non-object --scopes file exit 2', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'snap-s12-'));
  const out = path.join(dir, 's.json');
  const noOut = cliRun(['snapshot', '--root', ROOT, '--ancestor', P, '--api-url', 'http://127.0.0.1:9']);
  assert.equal(noOut.status, 2);
  assert.match(noOut.stderr, /--out/);
  const both = cliRun(['snapshot', '--root', ROOT, '--ancestor', P, '--items', A, '--out', out, '--api-url', 'http://127.0.0.1:9']);
  assert.equal(both.status, 2);
  assert.match(both.stderr, /mutually exclusive/);
  const neither = cliRun(['snapshot', '--root', ROOT, '--out', out, '--api-url', 'http://127.0.0.1:9']);
  assert.equal(neither.status, 2);
  assert.match(neither.stderr, /one of --ancestor/);
  const badScopes = path.join(dir, 'scopes.json');
  writeFileSync(badScopes, '[1]');
  const bad = cliRun(['snapshot', '--root', ROOT, '--ancestor', P, '--out', out, '--scopes', badScopes, '--api-url', 'http://127.0.0.1:9']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /is not a JSON object file/);
  assert.equal(existsSync(out), false);
});

test('S12 (CLI): a flag whose next token is another flag has no value and exits 2 (not a failed read)', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'snap-s12b-'));
  const out = path.join(dir, 's.json');
  const res = cliRun(['snapshot', '--root', '--ancestor', P, '--out', out, '--api-url', 'http://127.0.0.1:9']);
  assert.equal(res.status, 2, res.stderr);
  assert.match(res.stderr, /--root needs a value/);
  assert.equal(existsSync(out), false);
});

test('S13: a failed required read is exit 3 with the read and code, and no snapshot', async () => {
  const w = parentWorld({ failures: { 'items_read blocked': 'internal' } });
  const r = await run(w, { ancestor: P });
  assert.equal(r.ok, false);
  assert.equal(r.exit, 3);
  assert.deepEqual(r.detail, { read: 'items_read blocked', code: 'internal' });
  const w2 = parentWorld({ failures: { 'config rules': 'unavailable' } });
  const r2 = await run(w2, { ancestor: P });
  assert.equal(r2.exit, 3);
  assert.equal(r2.detail.read, 'config rules');
  const w3 = parentWorld({ failures: { 'items_read context': 'internal' } });
  const r3 = await run(w3, { ancestor: P });
  assert.equal(r3.exit, 3);
  assert.equal(r3.detail.read, 'items_read context');
});

test('S13: a snapshot that fails validateSnapshot is exit 3 and carries the errors', async () => {
  const w = parentWorld();
  w.items[A] = item(A, { parentId: P, role: 'Weird' });
  const r = await run(w, { ancestor: P });
  assert.equal(r.exit, 3);
  assert.ok(Array.isArray(r.detail) && r.detail.some((e) => /invalid role/.test(e)));
});

test('noteOwners: work candidates only, from owner.seat rows; parents context is projected', async () => {
  const w = parentWorld();
  const W = 'b1b1b1b1-9999-4999-8999-999999999999';
  w.items[W] = item(W, { parentId: P, role: 'work' });
  w.workRows = [{ id: short(W) }];
  w.notes[W] = [{ key: 'specification', owner: { seat: 'planner' } }, { key: 'session-tracking' }];
  w.contexts[P] = { ok: true, data: { item: { role: 'work' }, gateStatus: { canAdvance: false, missing: [{ key: 'x' }] } } };
  const r = await run(w, { ancestor: P });
  assert.deepEqual(r.snapshot.noteOwners, { [W]: [{ key: 'specification', seat: 'planner' }] });
  assert.deepEqual(r.snapshot.parents, { [P]: { role: 'work', canAdvance: false, missing: [{ key: 'x' }] } });
});

test('S10 (CLI): end to end against an http stub: exit 0, summary line with the origin warning, plan accepts the file', async () => {
  const w = parentWorld();
  const call = fakeCall(w);
  const server = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', async () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET') {
        res.end(JSON.stringify(w.wellKnown));
        return;
      }
      const tool = req.url.split('/').pop();
      const r = await call(tool, JSON.parse(data || '{}'));
      res.end(JSON.stringify(r.ok ? { ok: true, data: r.data } : { ok: false, error: { code: r.error.code, kind: 'permanent', message: r.error.code } }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}`;
    const repo = mkdtempSync(path.join(tmpdir(), 'snap-s10-'));
    assert.equal(spawnSync('git', ['init', '-q', repo]).status, 0);
    const out = path.join(repo, 'snapshot.json');
    const res = await cliRunAsync(['snapshot', '--root', ROOT, '--ancestor', P, '--out', out, '--api-url', url, '--no-server-check', '--no-fetch', '--cwd', repo, '--now', NOW], { cwd: repo });
    assert.equal(res.status, 0, res.stderr);
    const summary = JSON.parse(res.stdout.trim());
    assert.equal(summary.ok, true);
    assert.equal(path.resolve(summary.out), path.resolve(out));
    assert.equal(summary.candidates, 2);
    assert.deepEqual(summary.needs.scopes.sort(), [A, B].sort());
    assert.deepEqual(summary.skipped, []);
    assert.deepEqual(summary.warnings, [NO_DEFAULT]);
    const snap = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(snap.contract, 'run-wave/snapshot-v1');
    assert.equal(snap.capturedAt, NOW);
    assert.ok(snap.probe && typeof snap.probe === 'object');
    assert.equal(snap.git.originMain, null);
    const scratch = mkdtempSync(path.join(tmpdir(), 'snap-s10-scratch-'));
    mkdirSync(path.join(scratch, 'run-wave'), { recursive: true });
    const plan = spawnSync(process.execPath, [CLI, 'plan', '--in', out, '--scratchpad', scratch], { encoding: 'utf8' });
    assert.equal(plan.status, 0, plan.stderr);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('S10 (CLI): a valid --scopes file reaches the snapshot and leaves the stdout needs', async () => {
  const w = parentWorld();
  const call = fakeCall(w);
  const server = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', async () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET') return res.end(JSON.stringify(w.wellKnown));
      const r = await call(req.url.split('/').pop(), JSON.parse(data || '{}'));
      res.end(JSON.stringify(r.ok ? { ok: true, data: r.data } : { ok: false, error: { code: r.error.code, kind: 'permanent', message: r.error.code } }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const repo = mkdtempSync(path.join(tmpdir(), 'snap-s10c-'));
    assert.equal(spawnSync('git', ['init', '-q', repo]).status, 0);
    const out = path.join(repo, 'snapshot.json');
    const scopesFile = path.join(repo, 'scopes.json');
    const scopes = { [A]: { files: ['a.mjs'] }, [B]: { files: ['b.mjs'], dependsOn: [A] } };
    writeFileSync(scopesFile, JSON.stringify(scopes));
    const res = await cliRunAsync(['snapshot', '--root', ROOT, '--ancestor', P, '--out', out, '--scopes', scopesFile, '--api-url', `http://127.0.0.1:${server.address().port}`, '--no-server-check', '--no-fetch', '--cwd', repo, '--now', NOW], { cwd: repo });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(JSON.parse(res.stdout.trim()).needs.scopes, []);
    assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).scopes, scopes);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('S10 (CLI): a server that fails a read gives exit 3 and writes no file', async () => {
  const w = parentWorld({ failures: { 'items_read next': 'internal' } });
  const call = fakeCall(w);
  const server = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', async () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET') return res.end(JSON.stringify(w.wellKnown));
      const r = await call(req.url.split('/').pop(), JSON.parse(data || '{}'));
      res.end(JSON.stringify(r.ok ? { ok: true, data: r.data } : { ok: false, error: { code: r.error.code, kind: 'permanent', message: r.error.code } }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const repo = mkdtempSync(path.join(tmpdir(), 'snap-s13-'));
    assert.equal(spawnSync('git', ['init', '-q', repo]).status, 0);
    const out = path.join(repo, 'snapshot.json');
    const res = await cliRunAsync(['snapshot', '--root', ROOT, '--ancestor', P, '--out', out, '--api-url', `http://127.0.0.1:${server.address().port}`, '--no-server-check', '--no-fetch', '--cwd', repo], { cwd: repo });
    assert.equal(res.status, 3, res.stderr);
    assert.match(res.stderr, /items_read next/);
    assert.equal(existsSync(out), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('S10 (CLI): --out under a missing nested directory creates it, exits 0 and writes the file', async () => {
  const w = parentWorld();
  const call = fakeCall(w);
  const server = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', async () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET') {
        res.end(JSON.stringify(w.wellKnown));
        return;
      }
      const tool = req.url.split('/').pop();
      const r = await call(tool, JSON.parse(data || '{}'));
      res.end(JSON.stringify(r.ok ? { ok: true, data: r.data } : { ok: false, error: { code: r.error.code, kind: 'permanent', message: r.error.code } }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}`;
    const repo = mkdtempSync(path.join(tmpdir(), 'snap-mkdir-'));
    assert.equal(spawnSync('git', ['init', '-q', repo]).status, 0);
    const out = path.join(repo, 'missing', 'nested', 'snapshot.json');
    const res = await cliRunAsync(['snapshot', '--root', ROOT, '--ancestor', P, '--out', out, '--api-url', url, '--no-server-check', '--no-fetch', '--cwd', repo, '--now', NOW], { cwd: repo });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(JSON.parse(readFileSync(out, 'utf8')).contract, 'run-wave/snapshot-v1');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('T6: a candidate carries rank and createdAt when its get answer has them, and every candidate get asks for createdAt', async () => {
  const stamp = '2026-11-27T20:12:40.491Z';
  for (const mode of ['ancestor', 'items']) {
    const w = parentWorld();
    w.items[A] = item(A, { parentId: P, rank: 10, createdAt: stamp });
    const r = await run(w, mode === 'ancestor' ? { ancestor: short(P) } : { items: [short(A), short(B)] });
    assert.equal(r.ok, true, JSON.stringify(r));
    const a = r.snapshot.candidates.find((c) => c.id === A);
    const b = r.snapshot.candidates.find((c) => c.id === B);
    assert.equal(a.rank, 10, mode);
    assert.equal(a.createdAt, stamp, mode);
    assert.equal('rank' in b, false, mode);
    assert.equal('createdAt' in b, false, mode);
    const gets = w.calls.filter((c) => c.tool === 'items_read' && c.body.select === 'get' && [A, B].some((id) => id.startsWith(c.body.itemId) || c.body.itemId === id));
    assert.ok(gets.length >= 2, mode);
    for (const g of gets) assert.ok(Array.isArray(g.body.fields) && g.body.fields.includes('createdAt'), `${mode}: ${JSON.stringify(g.body)}`);
  }
});

// ---- 08c8b0eb: other open or paused runs on the root (AC2, AC3) ----

const R1 = 'e1e1e1e1-0000-4000-8000-000000000001';
const R2 = 'e2e2e2e2-0000-4000-8000-000000000002';
const R3 = 'e3e3e3e3-0000-4000-8000-000000000003';
const M1 = '11111111';
const M2 = '22222222';
const M3 = '33333333';
const M4 = '44444444';

function runsWorld(extra = {}) {
  const w = parentWorld(extra);
  w.runs = [
    { runId: R1, status: 'open', label: 'wave-one', scopeId: P, hints: { plan: 'r-202611271200-aaaa', worktree: '/w/one', branch: 'feat/one' } },
    { runId: R2, status: 'paused', hints: { plan: 'manual-plan' } }
  ];
  w.frontiers = {
    [R1]: { ready: [{ id: M1 }], inFlight: [{ id: M2 }], waiting: [{ id: M3 }, { id: M1 }] },
    [R2]: { ready: [], inFlight: [], waiting: [{ id: M4 }] }
  };
  return w;
}

test('[08c8b0eb] S5: one open and one paused run give two otherRuns entries with distinct member shorts of ready, inFlight and waiting', async () => {
  const w = runsWorld();
  const r = await run(w, { ancestor: P });
  assert.equal(r.ok, true, JSON.stringify(r));
  const others = r.snapshot.otherRuns;
  assert.equal(others.length, 2, JSON.stringify(others));
  const [one, two] = others;
  assert.deepEqual({ ...one, members: [...one.members].sort() }, {
    runId: R1, label: 'wave-one', status: 'open', scopeId: P, worktree: '/w/one', branch: 'feat/one', members: [M1, M2, M3]
  });
  // no label: hints.plan; no scopeId, worktree or branch: null
  assert.deepEqual({ ...two, members: [...two.members].sort() }, {
    runId: R2, label: 'manual-plan', status: 'paused', scopeId: null, worktree: null, branch: null, members: [M4]
  });
  assert.equal(validateSnapshot(r.snapshot).ok, true, JSON.stringify(validateSnapshot(r.snapshot).errors));
  const lists = w.calls.filter((c) => c.tool === 'runs_read' && c.body.select === 'list');
  assert.deepEqual(lists.map((c) => c.body.status), ['open', 'paused']);
  for (const c of lists) {
    assert.equal(c.body.limit, 200);
    assert.ok(ROOT.startsWith(c.body.rootId) || c.body.rootId.startsWith(ROOT), c.body.rootId);
  }
  const fronts = w.calls.filter((c) => c.tool === 'runs_read' && c.body.select === 'frontier').map((c) => c.body.runId).sort();
  assert.deepEqual(fronts, [R1, R2]);
});

test('[08c8b0eb] S5: label falls back to the first 8 chars of the run id when label and hints.plan are absent', async () => {
  const w = runsWorld();
  w.runs = [{ runId: R3, status: 'open', hints: {} }];
  const r = await run(w, { ancestor: P });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.snapshot.otherRuns[0].label, 'e3e3e3e3');
});

test('[08c8b0eb] S5: with no other run the otherRuns key is absent, not an empty array', async () => {
  const w = runsWorld();
  w.runs = [];
  const r = await run(w, { ancestor: P });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal('otherRuns' in r.snapshot, false);
  assert.deepEqual(r.summary.needs.scopes.sort(), [A, B].sort());
});

test('[08c8b0eb] S5 (probe): runs list pages are followed through page.next', async () => {
  const w = runsWorld({ pageSize: 1 });
  w.runs.push({ runId: R3, status: 'open', label: 'wave-three', hints: {} });
  const r = await run(w, { ancestor: P });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.snapshot.otherRuns.map((o) => o.runId).sort(), [R1, R2, R3]);
});

test('[08c8b0eb] S6: with other runs, needs.scopes lists every candidate id and every member short', async () => {
  const w = runsWorld();
  const r = await run(w, { ancestor: P });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual([...r.summary.needs.scopes].sort(), [A, B, M1, M2, M3, M4].sort());
  // a scopes input covering some of them removes exactly those
  const covered = await run(runsWorld(), { ancestor: P, scopes: { [A]: { files: ['a.mjs'] }, [M2]: { files: ['x.js'] } } });
  assert.deepEqual([...covered.summary.needs.scopes].sort(), [B, M1, M3, M4].sort());
});

test('[08c8b0eb] S6: --scopes entries keyed by a member short become that run claims, other keys stay in snapshot.scopes', async () => {
  const w = runsWorld();
  const scopes = { [A]: { files: ['a.mjs'] }, [B]: { files: ['b.mjs'] }, [M1]: { files: ['src/x.js', 'src/y.js'] }, [M4]: { files: ['docs/z.md'] } };
  const r = await run(w, { ancestor: P, scopes });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.snapshot.scopes, { [A]: { files: ['a.mjs'] }, [B]: { files: ['b.mjs'] } });
  const one = r.snapshot.otherRuns.find((o) => o.runId === R1);
  const two = r.snapshot.otherRuns.find((o) => o.runId === R2);
  assert.deepEqual(one.claims, { [M1]: ['src/x.js', 'src/y.js'] });
  assert.deepEqual(two.claims, { [M4]: ['docs/z.md'] });
  assert.deepEqual([...r.summary.needs.scopes].sort(), [M2, M3].sort());
});

test('[08c8b0eb] S6: splitScopes sets claims on the passed otherRuns entries and returns the remaining scopes', () => {
  const others = [{ runId: R1, members: [M1, M2] }, { runId: R2, members: [M3] }];
  const raw = { [A]: { files: ['a.mjs'] }, [M2]: { files: ['m2.js'] }, [M3]: { files: ['m3.js'] }, zzzz: { files: ['q.js'] } };
  const out = splitScopes(raw, [{ id: A, parentId: P }], others);
  assert.deepEqual(out.scopes, { [A]: { files: ['a.mjs'] }, zzzz: { files: ['q.js'] } });
  assert.deepEqual(others[0].claims, { [M2]: ['m2.js'] });
  assert.deepEqual(others[1].claims, { [M3]: ['m3.js'] });
});

test('[08c8b0eb] S12: a failed runs_read list is exit 3 naming the read and code, with no snapshot', async () => {
  const r = await run(runsWorld({ failures: { 'runs_read list': 'internal' } }), { ancestor: P });
  assert.equal(r.ok, false);
  assert.equal(r.exit, 3);
  assert.deepEqual(r.detail, { read: 'runs_read list', code: 'internal' });
  assert.equal(r.snapshot, undefined);
});

test('[08c8b0eb] S12: a failed runs_read frontier is exit 3 naming that read', async () => {
  const r = await run(runsWorld({ failures: { 'runs_read frontier': 'unavailable' } }), { ancestor: P });
  assert.equal(r.ok, false);
  assert.equal(r.exit, 3);
  assert.deepEqual(r.detail, { read: 'runs_read frontier', code: 'unavailable' });
});

test('[08c8b0eb] S12 (CLI): a runs_read list failure on the server gives exit 3 naming runs_read list and writes no file', async () => {
  const w = runsWorld({ failures: { 'runs_read list': 'internal' } });
  const call = fakeCall(w);
  const server = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', async () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET') return res.end(JSON.stringify(w.wellKnown));
      const r = await call(req.url.split('/').pop(), JSON.parse(data || '{}'));
      res.end(JSON.stringify(r.ok ? { ok: true, data: r.data } : { ok: false, error: { code: r.error.code, kind: 'permanent', message: r.error.code } }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const repo = mkdtempSync(path.join(tmpdir(), 'snap-runs-'));
    assert.equal(spawnSync('git', ['init', '-q', repo]).status, 0);
    const out = path.join(repo, 'snapshot.json');
    const res = await cliRunAsync(['snapshot', '--root', ROOT, '--ancestor', P, '--out', out, '--api-url', `http://127.0.0.1:${server.address().port}`, '--no-server-check', '--no-fetch', '--cwd', repo], { cwd: repo });
    assert.equal(res.status, 3, res.stderr);
    assert.match(res.stderr, /runs_read list/);
    assert.equal(existsSync(out), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('[899] a queue candidate lacking a required orchestrator-owned queue note is listed in missingNotes; a written note, a seat-owned note and a work candidate are not', async () => {
  const w = parentWorld();
  w.schemas[A] = defaultSchema();
  w.schemas[A].data.notes.push({ key: 'acceptance-criteria', role: 'queue', required: true, seat: 'orchestrator' }, { key: 'optional-ctx', role: 'queue', required: false, seat: 'orchestrator' });
  w.schemas[B] = defaultSchema();
  w.schemas[B].data.notes.push({ key: 'acceptance-criteria', role: 'queue', required: true, seat: 'orchestrator' });
  w.notes[A] = [{ key: 'specification' }];
  w.notes[B] = [{ key: 'specification' }, { key: 'acceptance-criteria' }];
  const r = await run(w, { ancestor: P });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.snapshot.missingNotes, { [A]: ['acceptance-criteria'] });
});

// a5ecf650: the steps declared in config reach the snapshot through `config` `effective`, only when advertised.
const effectiveCalls = (w) => w.calls.filter((c) => c.tool === 'config' && c.body.ops[0].op === 'effective');
function runStepsWorld(effective) {
  const w = parentWorld({ effective });
  const schema = defaultSchema();
  schema.data.features.push('runSteps');
  w.schemas[A] = schema;
  w.schemas[B] = schema;
  return w;
}

test('[a5ecf650] without the runSteps feature the snapshot never reads config effective and carries no runSteps', async () => {
  const w = parentWorld({ effective: { ok: true, runSteps: [{ step: 'a', when: 'accept', rule: 'r' }] } });
  const r = await run(w, { ancestor: P });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(effectiveCalls(w), []);
  assert.equal('runSteps' in r.snapshot, false);
});

test('[a5ecf650] with the feature the snapshot reads config effective once and carries the served list, an empty one included', async () => {
  for (const served of [[{ step: 'a', when: 'accept', rule: 'r', appliesTo: ['src/**'] }], []]) {
    const w = runStepsWorld({ ok: true, schemas: [], runSteps: served });
    const r = await run(w, { ancestor: P });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(effectiveCalls(w).map((c) => c.body), [{ ops: [{ op: 'effective', rootId: ROOT }] }]);
    assert.deepEqual(r.snapshot.runSteps, served);
  }
});

test('[a5ecf650] with the feature and no runSteps member the snapshot carries none', async () => {
  const w = runStepsWorld({ ok: true, schemas: [] });
  const r = await run(w, { ancestor: P });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(effectiveCalls(w).length, 1);
  assert.equal('runSteps' in r.snapshot, false);
});

test('[a5ecf650] a failed effective read and a served entry with a command are each refused with exit 3', async () => {
  const failed = await run(runStepsWorld({ ok: false, error: { code: 'forbidden' } }), { ancestor: P });
  assert.deepEqual([failed.ok, failed.exit, failed.detail], [false, 3, { read: 'config effective', code: 'forbidden' }]);

  const withCommand = await run(runStepsWorld({ ok: true, runSteps: [{ step: 'a', when: 'accept', rule: 'r', command: 'x' }] }), { ancestor: P });
  assert.deepEqual([withCommand.ok, withCommand.exit], [false, 3]);
  assert.deepEqual(withCommand.detail, ["runSteps[0].command is refused: a step's command stays in the checkout"]);
});
