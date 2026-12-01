// Item e2e5d87a: the plugin resolves a { add: [...] } binding list onto the plugin defaults (record 0022, plugin half).
// Scenarios S1-S10 and S14 of the frozen test-plan note, plus composer checks filed under S1 (the declared bindingListEntries)
// and the S8 session-start path through resolveOrchestratorLine (review finding O3).
//
// Oracles: record 0022 and the item's task-scope decisions D1-D7 and acceptance criteria AC1-AC6: a plain list replaces the
// defaults and [] means none; an add form is the defaults then the add entries, an entry that duplicates a default keeps the
// default's position, and the add form is read only when the caller passes the bindingListAdd gate (addSupported); with the
// gate, a malformed object is read as absent. Every expected list below is written out from the seat table rows
// (hooks/lib/seat-rules.json: implementer defaults [closure-notes, commit-message], planner defaults [planning-sweeps, review-cited-claims],
// orchestrator defaults [orchestration-discipline, closure-notes, feature-closure]; the served sets below omit feature-closure,
// so it is dropped as unserved and these lists hold the first two) and the shipped skill defaults table, never from a
// resolver's output.
// BLIND test author: no implementation source was opened; only the supplied declarations, data tables and existing tests.
// Fixture condition for each absence assertion: the twin in the same test passes the gate (or the plain list form) and the
// member then appears.
// Forbidden-construct declaration: none.

import './hermetic-claude-config.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

import { BINDING_LIST_ADD_FEATURE, loadSeatRules, seatRulesFor, bindingListEntries } from '../lib/seat-rules.mjs';
import { seatSkillsFor, resolveSeatSkills } from '../lib/seat-skills.mjs';
import { bindingSourceLabel, bindingSourceText } from '../lib/seat-skill-state.mjs';
import { orchestratorKeysFor, readRootOrchestratorBinding, resolveOrchestratorLine } from '../lib/orchestrator-binding.mjs';

const TABLE = loadSeatRules();
const HINT = fileURLToPath(new URL('../seat-skill-hint.mjs', import.meta.url));
const ROOT = '11111111-1111-1111-1111-111111111111';
const U1 = '4a468f6c-9434-4cbf-97e8-b6c546c1b112';
const set = (...k) => new Set(k);
const ORCH_DEFAULTS = ['orchestration-discipline', 'closure-notes'];
const ORCH_ALL = set('protocol.orchestrator', ...ORCH_DEFAULTS, 'x', 'y', 'z');

const tracked = [];
after(() => {
  for (const d of tracked) rmSync(d, { recursive: true, force: true });
});
const fresh = (p) => {
  const d = mkdtempSync(join(tmpdir(), p));
  tracked.push(d);
  return d;
};

const impl = (over) => seatRulesFor(TABLE, { role: 'implementer', seat: 'implementer', enters: true, declared: undefined, addSupported: true, noteRules: ['n'], served: null, ...over });

test('the feature constant names the server feature', () => {
  assert.equal(BINDING_LIST_ADD_FEATURE, 'bindingListAdd');
});

// ---- the composer (D1), filed under S1 -------------------------------------------------------------------------------

test('S1 composer: a list is the declared entries; an add form with the gate is the defaults then the add entries; anything else is the defaults', () => {
  const defaults = ['d1', 'd2'];
  assert.deepEqual(bindingListEntries(['a', 'b'], defaults, true), { entries: [{ k: 'a', from: 'declared' }, { k: 'b', from: 'declared' }], mode: 'declared' });
  assert.deepEqual(bindingListEntries(['a'], defaults, false), { entries: [{ k: 'a', from: 'declared' }], mode: 'declared' }, 'a list needs no gate');
  assert.deepEqual(bindingListEntries([], defaults, true), { entries: [], mode: 'declared' }, '[] declares none');
  assert.deepEqual(bindingListEntries({ add: ['a'] }, defaults, true), {
    entries: [{ k: 'd1', from: 'default' }, { k: 'd2', from: 'default' }, { k: 'a', from: 'declared' }],
    mode: 'added',
  });
  assert.deepEqual(bindingListEntries({ add: [] }, defaults, true), { entries: [{ k: 'd1', from: 'default' }, { k: 'd2', from: 'default' }], mode: 'added' });
  const asDefaults = { entries: [{ k: 'd1', from: 'default' }, { k: 'd2', from: 'default' }], mode: 'default' };
  for (const value of [undefined, null, { add: 'a' }, { remove: ['a'] }, { add: ['a'], other: 1 }, {}, 'a', 7]) {
    assert.deepEqual(bindingListEntries(value, defaults, true), asDefaults, JSON.stringify(value));
  }
  // The gate: the same add form without it is the defaults (twin of the added result above).
  for (const gate of [false, undefined]) assert.deepEqual(bindingListEntries({ add: ['a'] }, defaults, gate), asDefaults, String(gate));
  assert.deepEqual(bindingListEntries(undefined, 'not-an-array', true), { entries: [], mode: 'default' }, 'a non-array defaults reads as []');
  assert.deepEqual(bindingListEntries({ add: ['a'] }, undefined, true), { entries: [{ k: 'a', from: 'declared' }], mode: 'added' });
});

// ---- S1, S2: seatRulesFor with the add form --------------------------------------------------------------------------

test('S1: an implementer add form is the note rules, the defaults, then the add entries', () => {
  assert.deepEqual(impl({ declared: { add: ['x'] } }).rules, ['n', 'closure-notes', 'commit-message', 'seat-conduct', 'x']);
  assert.deepEqual(impl({ declared: { add: ['x'] } }).degradations, []);
});

test('S2: an unserved add entry is reported; an unserved default is dropped silently', () => {
  const noAdd = impl({ declared: { add: ['x'] }, served: set('n', 'closure-notes') });
  assert.deepEqual(noAdd.rules, ['n', 'closure-notes']);
  assert.deepEqual(noAdd.degradations, ['seat rule x not served (implementer)']);
  const noDefault = impl({ declared: { add: ['x'] }, served: set('n', 'x') });
  assert.deepEqual(noDefault.rules, ['n', 'x'], 'twin: the default closure-notes is the one dropped');
  assert.deepEqual(noDefault.degradations, []);
  const all = impl({ declared: { add: ['x'] }, served: set('n', 'closure-notes', 'x') });
  assert.deepEqual(all.rules, ['n', 'closure-notes', 'x']);
  assert.deepEqual(all.degradations, []);
});

// ---- S3: without the gate and plain lists ----------------------------------------------------------------------------

test('S3: without the gate an add form gives the defaults; a plain list replaces them; [] means none', () => {
  for (const gate of [undefined, false]) {
    assert.deepEqual(impl({ declared: { add: ['x'] }, addSupported: gate }).rules, ['n', 'closure-notes', 'commit-message', 'seat-conduct'], `gate ${gate}`);
    assert.deepEqual(impl({ declared: { add: ['x'] }, addSupported: gate }).degradations, [], `gate ${gate}`);
  }
  // twin: the gate on composes the same value
  assert.deepEqual(impl({ declared: { add: ['x'] } }).rules, ['n', 'closure-notes', 'commit-message', 'seat-conduct', 'x']);
  for (const gate of [undefined, false, true]) {
    assert.deepEqual(impl({ declared: ['x'], addSupported: gate }).rules, ['n', 'x'], `list, gate ${gate}`);
    assert.deepEqual(impl({ declared: [], addSupported: gate }).rules, ['n'], `[], gate ${gate}`);
  }
});

// ---- S4: duplicates and empty add ------------------------------------------------------------------------------------

test('S4: an add entry that duplicates a default appears once at the default position; a repeated add entry once; add [] is the defaults', () => {
  assert.deepEqual(impl({ declared: { add: ['closure-notes', 'x', 'x'] } }).rules, ['n', 'closure-notes', 'commit-message', 'seat-conduct', 'x']);
  assert.deepEqual(impl({ declared: { add: [] } }).rules, ['n', 'closure-notes', 'commit-message', 'seat-conduct']);
  // order sensitivity: the default keeps its place even when the add lists it after another entry
  assert.deepEqual(impl({ declared: { add: ['x', 'closure-notes'] } }).rules, ['n', 'closure-notes', 'commit-message', 'seat-conduct', 'x']);
  // a note rule that is also an add entry is kept at the note rule's position
  assert.deepEqual(impl({ declared: { add: ['n'] }, noteRules: ['n'] }).rules, ['n', 'closure-notes', 'commit-message', 'seat-conduct']);
});

// ---- S5: protocol keys of another role -------------------------------------------------------------------------------

test('S5: an add entry that is the protocol key of another role is dropped with today\'s text', () => {
  const r = seatRulesFor(TABLE, { role: 'planner', seat: 'planner', declared: { add: ['protocol.entry-seat'] }, addSupported: true, noteRules: [], served: null });
  assert.deepEqual(r.rules, ['planning-sweeps', 'review-cited-claims', 'seat-conduct']);
  assert.deepEqual(r.degradations, ['seat rule protocol.entry-seat dropped: protocol rule of another role (planner)']);
  // twin: the planner's own protocol key in the add form is kept once
  const own = seatRulesFor(TABLE, { role: 'planner', seat: 'planner', declared: { add: ['protocol.in-phase-seat'] }, addSupported: true, noteRules: [], served: null });
  assert.deepEqual(own.rules, ['planning-sweeps', 'review-cited-claims', 'seat-conduct', 'protocol.in-phase-seat']);
  assert.deepEqual(own.degradations, []);
});

// ---- S6: malformed objects with the gate -----------------------------------------------------------------------------

test('S6: with the gate a malformed object is read as absent: the defaults, no degradation', () => {
  for (const bad of [{ add: 'x' }, { remove: ['x'] }, { add: ['x'], other: 1 }, {}, null]) {
    const r = impl({ declared: bad, served: set('n', 'closure-notes', 'x') });
    assert.deepEqual(r.rules, ['n', 'closure-notes'], JSON.stringify(bad));
    assert.deepEqual(r.degradations, [], JSON.stringify(bad));
  }
  assert.deepEqual(impl({ declared: { add: ['x'] }, served: set('n', 'closure-notes', 'x') }).rules, ['n', 'closure-notes', 'x'], 'twin: the well-formed object composes');
});

// ---- S7: seat skills -------------------------------------------------------------------------------------------------

test('S7: seatSkillsFor composes the add form onto the seat defaults when the capability and the gate are on', () => {
  const defaults = { implementer: ['d'] };
  assert.deepEqual(seatSkillsFor({ add: ['ra'] }, 'implementer', { supported: true, addSupported: true, defaults }), ['d', 'ra']);
  assert.deepEqual(seatSkillsFor({ add: ['ra'] }, 'implementer', { supported: false, addSupported: true, defaults }), ['d'], 'seatSkills off: the defaults apply');
  assert.deepEqual(seatSkillsFor({ add: ['ra'] }, 'implementer', { supported: true, addSupported: false, defaults }), ['d'], 'no gate: the defaults');
  assert.deepEqual(seatSkillsFor({ add: ['ra'] }, 'implementer', { supported: true, defaults }), ['d'], 'gate absent: the defaults');
  assert.deepEqual(seatSkillsFor({ add: ['d', 'ra', 'ra'] }, 'implementer', { supported: true, addSupported: true, defaults }), ['d', 'ra'], 'duplicates once');
  assert.deepEqual(seatSkillsFor({ add: ['ra'] }, 'planner', { supported: true, addSupported: true, defaults }), ['ra'], 'a seat with no defaults row gets the add entries');
  assert.deepEqual(seatSkillsFor(['x'], 'implementer', { supported: true, addSupported: true, defaults }), ['x'], 'a plain list replaces');
  assert.deepEqual(seatSkillsFor([], 'implementer', { supported: true, addSupported: true, defaults }), [], '[] is none');
  assert.deepEqual(seatSkillsFor({ add: 'ra' }, 'implementer', { supported: true, addSupported: true, defaults }), ['d'], 'malformed: the defaults');
});

test('S7: resolveSeatSkills reports source added for the add form; the label reads plugin default and schema', () => {
  const defaults = { implementer: ['d'] };
  const seats = [{ name: 'implementer', phase: 'work', skills: { add: ['ra'] } }];
  assert.deepEqual(resolveSeatSkills({ seats, supported: true, addSupported: true, phase: 'work', defaults }), { seat: 'implementer', skills: ['d', 'ra'], source: 'added' });
  const noGate = resolveSeatSkills({ seats, supported: true, phase: 'work', defaults });
  assert.deepEqual(noGate, { seat: 'implementer', skills: ['d'], source: 'default' });
  const list = resolveSeatSkills({ seats: [{ name: 'implementer', phase: 'work', skills: ['x'] }], supported: true, addSupported: true, phase: 'work', defaults });
  assert.deepEqual(list, { seat: 'implementer', skills: ['x'], source: 'declared' });
  assert.equal(bindingSourceLabel('added'), 'plugin default and schema');
  assert.equal(bindingSourceLabel('declared'), 'schema');
  assert.equal(bindingSourceLabel('default'), 'plugin default');
  assert.equal(bindingSourceText('plugin default and schema'), 'Binding source: plugin default and schema.');
});

// ---- S8, S9: the orchestrator row ------------------------------------------------------------------------------------

test('S8: a root add form composes onto the orchestrator defaults, trait rules and skills follow; without the gate it is the defaults', () => {
  const binding = { rules: { add: ['x'] }, skills: { add: ['s'] }, traits: [{ name: 't', rules: ['y'], skills: ['u'] }] };
  const on = orchestratorKeysFor(TABLE, { binding, served: ORCH_ALL, state: 'read', addSupported: true });
  assert.deepEqual(on.rules, ['protocol.orchestrator', 'orchestration-discipline', 'closure-notes', 'x', 'y']);
  assert.deepEqual(on.skills, ['s', 'u']);
  const off = orchestratorKeysFor(TABLE, { binding, served: ORCH_ALL, state: 'read' });
  assert.deepEqual(off.rules, ['protocol.orchestrator', 'orchestration-discipline', 'closure-notes', 'y']);
  assert.deepEqual(off.skills, ['u']);
  const explicitOff = orchestratorKeysFor(TABLE, { binding, served: ORCH_ALL, state: 'read', addSupported: false });
  assert.deepEqual(explicitOff.rules, off.rules);
  assert.deepEqual(explicitOff.skills, off.skills);
});

test('S8: a trait add form adds nothing, with the gate on', () => {
  const binding = { traits: [{ name: 't', rules: { add: ['z'] }, skills: { add: ['w'] } }] };
  const r = orchestratorKeysFor(TABLE, { binding, served: ORCH_ALL, state: 'read', addSupported: true });
  assert.deepEqual(r.rules, ['protocol.orchestrator', 'orchestration-discipline', 'closure-notes']);
  assert.deepEqual(r.skills, []);
  // twin: the trait's plain list does add
  const plain = orchestratorKeysFor(TABLE, { binding: { traits: [{ name: 't', rules: ['z'], skills: ['w'] }] }, served: ORCH_ALL, state: 'read', addSupported: true });
  assert.deepEqual(plain.rules, ['protocol.orchestrator', 'orchestration-discipline', 'closure-notes', 'z']);
  assert.deepEqual(plain.skills, ['w']);
});

test('S8 probes: a root add entry duplicating a default appears once; a malformed root object is the defaults; a plain root list replaces', () => {
  const dup = orchestratorKeysFor(TABLE, { binding: { rules: { add: ['closure-notes', 'x'] } }, served: ORCH_ALL, state: 'read', addSupported: true });
  assert.deepEqual(dup.rules, ['protocol.orchestrator', 'orchestration-discipline', 'closure-notes', 'x']);
  const bad = orchestratorKeysFor(TABLE, { binding: { rules: { add: 'x' }, skills: { remove: ['s'] } }, served: ORCH_ALL, state: 'read', addSupported: true });
  assert.deepEqual(bad.rules, ['protocol.orchestrator', ...ORCH_DEFAULTS]);
  assert.deepEqual(bad.skills, []);
  const list = orchestratorKeysFor(TABLE, { binding: { rules: ['y'] }, served: ORCH_ALL, state: 'read', addSupported: true });
  assert.deepEqual(list.rules, ['protocol.orchestrator', 'y']);
  const unserved = orchestratorKeysFor(TABLE, { binding: { rules: { add: ['gone'] } }, served: ORCH_ALL, state: 'read', addSupported: true });
  assert.deepEqual(unserved.rules, ['protocol.orchestrator', ...ORCH_DEFAULTS]);
  assert.deepEqual(unserved.degradations, ['orchestrator rule gone not served']);
  // not-read states ignore the binding, add form included
  assert.deepEqual(orchestratorKeysFor(TABLE, { binding: { rules: { add: ['x'] } }, served: ORCH_ALL, state: 'unreachable', addSupported: true }).rules, ['protocol.orchestrator', ...ORCH_DEFAULTS]);
});

test('S9: a plain root list is never composed again, including one a server composed', () => {
  const r = orchestratorKeysFor(TABLE, { binding: { rules: ['a', 'x'] }, served: set('protocol.orchestrator', 'a', 'x', ...ORCH_DEFAULTS), state: 'read', addSupported: true });
  assert.deepEqual(r.rules, ['protocol.orchestrator', 'a', 'x']);
  const noGate = orchestratorKeysFor(TABLE, { binding: { rules: ['a', 'x'] }, served: set('protocol.orchestrator', 'a', 'x', ...ORCH_DEFAULTS), state: 'read' });
  assert.deepEqual(noGate.rules, ['protocol.orchestrator', 'a', 'x']);
});

// ---- S10: the reader -------------------------------------------------------------------------------------------------

function startServer({ features, orchestrator, rules = [] }) {
  const srv = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const send = (code, obj) => {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      if (req.url === '/.well-known/mcp-task-orchestrator.json') return send(200, { version: '4.0.0', features: ['seats'] });
      if (req.url === '/api/v1/ops/items_read') {
        const data = { types: [], features };
        if (orchestrator) data.orchestrator = orchestrator;
        return send(200, { ok: true, data });
      }
      if (req.url === '/api/v1/ops/config') return send(200, { ok: true, data: { results: [{ ok: true, rootId: ROOT, rules: rules.map((key) => ({ key, rulesVersion: '1' })) }] } });
      return send(404, {});
    });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, url: `http://127.0.0.1:${srv.address().port}` })));
}
const stop = (s) => new Promise((resolve) => s.srv.close(() => resolve()));
async function readWith(opts) {
  const s = await startServer(opts);
  try {
    process.env.TASK_ORCHESTRATOR_API_URL = s.url;
    return await readRootOrchestratorBinding({ rootId: ROOT });
  } finally {
    delete process.env.TASK_ORCHESTRATOR_API_URL;
    await stop(s);
  }
}

test('S10: with bindingListAdd advertised a root add form crosses; without it the add-form value is dropped, the return shape is unchanged', async () => {
  const member = { rules: { add: ['x'] } };
  assert.deepEqual(await readWith({ features: ['orchestratorBinding', 'bindingListAdd'], orchestrator: member }), { state: 'read', binding: { rules: { add: ['x'] } } });
  assert.deepEqual(await readWith({ features: ['orchestratorBinding'], orchestrator: member }), { state: 'read', binding: {} });
});

test('S10 probes: skills add form follows the same gate; a plain list crosses with or without it; a mixed member keeps only the plain list without the gate', async () => {
  const both = { rules: { add: ['x'] }, skills: { add: ['s'] } };
  assert.deepEqual(await readWith({ features: ['orchestratorBinding', 'bindingListAdd'], orchestrator: both }), { state: 'read', binding: { rules: { add: ['x'] }, skills: { add: ['s'] } } });
  assert.deepEqual(await readWith({ features: ['orchestratorBinding'], orchestrator: both }), { state: 'read', binding: {} });
  const plain = { rules: ['a'], skills: ['b'] };
  assert.deepEqual(await readWith({ features: ['orchestratorBinding'], orchestrator: plain }), { state: 'read', binding: { rules: ['a'], skills: ['b'] } });
  assert.deepEqual(await readWith({ features: ['orchestratorBinding', 'bindingListAdd'], orchestrator: plain }), { state: 'read', binding: { rules: ['a'], skills: ['b'] } });
  const mixed = { rules: ['a'], skills: { add: ['s'] } };
  assert.deepEqual(await readWith({ features: ['orchestratorBinding'], orchestrator: mixed }), { state: 'read', binding: { rules: ['a'] } });
  assert.deepEqual(await readWith({ features: ['orchestratorBinding', 'bindingListAdd'], orchestrator: mixed }), { state: 'read', binding: { rules: ['a'], skills: { add: ['s'] } } });
});

// ---- S8 at the session-start path: resolveOrchestratorLine (finding O3) -----------------------------------------------
// Oracle: record 0022 and the item's D1-D7: the root add form is the orchestrator defaults then the add entries, read only
// when the server advertises bindingListAdd. The sentences are written out as the existing orchestrator-binding tests write
// them (hooks/tests/orchestrator-binding.test.mjs); the key order is the seat-rules.json orchestrator row: protocol.orchestrator,
// then the defaults orchestration-discipline, closure-notes, feature-closure (outside the served set here, so absent), then the
// add entries.
// Fixture condition for the absence assertions: the twin with bindingListAdd advertised passes the same member and adds x.

const LINE_HEAD = `ORCHESTRATOR RULES: as this session's orchestrator, fetch each of these rule keys with config op "rules" (rootId ${ROOT}) and follow it, in this order: `;
const LINE_SKILLS_HEAD = 'ORCHESTRATOR SKILLS: invoke each of these skills with the Skill tool before you plan or dispatch work, in this order: ';
const LINE_SERVED = ['protocol.orchestrator', ...ORCH_DEFAULTS, 'x', 'y', 'a'];
const GATE = ['orchestratorBinding', 'bindingListAdd'];

async function lineWith(opts) {
  const s = await startServer({ rules: LINE_SERVED, ...opts });
  try {
    process.env.TASK_ORCHESTRATOR_API_URL = s.url;
    return await resolveOrchestratorLine(TABLE, { rootId: ROOT, sessionId: `o3-${randomUUID()}` });
  } finally {
    delete process.env.TASK_ORCHESTRATOR_API_URL;
    await stop(s);
  }
}

test('S8 session start: a served root rules add form resolves to the defaults followed by the added entries', async () => {
  const line = await lineWith({ features: GATE, orchestrator: { rules: { add: ['x'] } } });
  assert.equal(line, `${LINE_HEAD}protocol.orchestrator, orchestration-discipline, closure-notes, x.`);
  // twin: the same member from a server that does not advertise bindingListAdd is the defaults only
  const noGate = await lineWith({ features: ['orchestratorBinding'], orchestrator: { rules: { add: ['x'] } } });
  assert.equal(noGate, `${LINE_HEAD}protocol.orchestrator, orchestration-discipline, closure-notes.`);
});

test('S8 session start probes: skills add, duplicate and unserved entries, a plain list and a malformed object', async () => {
  const both = await lineWith({ features: GATE, orchestrator: { rules: { add: ['x', 'y'] }, skills: { add: ['s'] } } });
  assert.equal(both, `${LINE_HEAD}protocol.orchestrator, orchestration-discipline, closure-notes, x, y. ${LINE_SKILLS_HEAD}s.`);
  const dup = await lineWith({ features: GATE, orchestrator: { rules: { add: ['closure-notes', 'x', 'x'] } } });
  assert.equal(dup, `${LINE_HEAD}protocol.orchestrator, orchestration-discipline, closure-notes, x.`);
  const gone = await lineWith({ features: GATE, orchestrator: { rules: { add: ['gone'] } } });
  assert.equal(gone, `${LINE_HEAD}protocol.orchestrator, orchestration-discipline, closure-notes. Skipped: orchestrator rule gone not served.`);
  const empty = await lineWith({ features: GATE, orchestrator: { rules: { add: [] } } });
  assert.equal(empty, `${LINE_HEAD}protocol.orchestrator, orchestration-discipline, closure-notes.`);
  const plain = await lineWith({ features: GATE, orchestrator: { rules: ['a'] } });
  assert.equal(plain, `${LINE_HEAD}protocol.orchestrator, a.`, 'a plain list replaces the defaults');
  const bad = await lineWith({ features: GATE, orchestrator: { rules: { add: 'x' } } });
  assert.equal(bad, `${LINE_HEAD}protocol.orchestrator, orchestration-discipline, closure-notes.`, 'malformed reads as absent');
});

// ---- S14: the spawned seat hint --------------------------------------------------------------------------------------

const okEnvelope = (data) => ({ status: 200, body: { ok: true, data, meta: { reqId: 'req00001' } } });
const errEnvelope = (status, code) => ({ status, body: { ok: false, error: { code, kind: 'permanent', message: `${code} fixture` }, meta: { reqId: 'req00002' } } });
const rulesOk = (keys) => okEnvelope({ results: [{ ok: true, rootId: ROOT, rules: keys.map((key) => ({ key, rulesVersion: 'v1', updatedAt: '2026-01-01T00:00:00Z' })) }], summary: { ok: 1, failed: 0 } });
const SERVED_RULES = ['protocol.commit', 'commit-message', 'commit-discipline', 'closure-notes', 'x', 'protocol.entry-seat', 'protocol.in-phase-seat', 'protocol.read-only-agent', 'planning-sweeps', 'review-cited-claims'];
const SHIPPED_IMPL = 'task-orchestrator:implementation-standards';
const EXTRA_SKILL = 'repo:extra-skill';

function schemaView(features, implOver) {
  return okEnvelope({
    type: 'feature-task',
    configFingerprint: 'fp',
    configSource: 'per-root',
    notes: [],
    seats: [
      { name: 'planner', phase: 'queue', writes: false },
      { name: 'implementer', phase: 'work', enters: true, writes: true, ...implOver },
    ],
    features,
  });
}

async function startStub(schema) {
  const sockets = new Set();
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {
        /* leave empty */
      }
      let reply = errEnvelope(404, 'not_found');
      if (req.method === 'POST' && req.url === '/api/v1/ops/items_read' && body.select === 'schema') reply = schema;
      if (req.method === 'POST' && req.url === '/api/v1/ops/config' && body?.ops?.[0]?.op === 'rules') reply = rulesOk(SERVED_RULES);
      res.writeHead(reply.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(reply.body));
    });
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  server.origin = `http://127.0.0.1:${server.address().port}`;
  server.stop = () => {
    for (const s of sockets) s.destroy();
    return new Promise((r) => server.close(r));
  };
  return server;
}

function runHint(payload, dir, tmp, apiUrl) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, TEMP: tmp, TMP: tmp, TMPDIR: tmp, TASK_ORCHESTRATOR_HOME: join(dir, 'to-home-empty'), TASK_ORCHESTRATOR_CEILING: dir, AGENT_CONFIG_DIR: dir };
    delete env.TASK_ORCHESTRATOR_API_URL;
    delete env.TASK_ORCHESTRATOR_API_TOKEN;
    delete env.TASK_ORCHESTRATOR_MODE;
    delete env.CLAUDE_PROJECT_DIR;
    env.TASK_ORCHESTRATOR_API_URL = apiUrl;
    const child = spawn(process.execPath, [HINT], { env, cwd: dir });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
    child.stdin.end(JSON.stringify(payload));
  });
}

async function hintFor(features, implOver) {
  const server = await startStub(schemaView(features, implOver));
  try {
    const dir = fresh('to-binding-add-');
    mkdirSync(join(dir, '.taskorchestrator'), { recursive: true });
    writeFileSync(join(dir, '.taskorchestrator', 'config.yaml'), `project:\n  rootId: ${ROOT}\n`, 'utf-8');
    const tmp = fresh('to-binding-add-tmp-');
    const payload = {
      session_id: `s14-${randomUUID()}`,
      agent_id: 'agent-1',
      agent_type: 'task-orchestrator:implementer',
      tool_name: 'mcp__mcp-task-orchestrator__items_read',
      tool_input: { select: 'context', itemId: U1 },
      tool_response: {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { ok: true, data: { item: { id: 'c0ffee00', title: 'Widget', role: 'work' }, callerSeat: 'implementer' }, meta: { reqId: 'req00001' } },
      },
    };
    const res = await runHint(payload, dir, tmp, server.origin);
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout.trim() === '' ? '{}' : res.stdout).hookSpecificOutput?.additionalContext ?? '';
  } finally {
    await server.stop();
  }
}
const listedKeys = (text) => {
  const m = text.match(/in this order: (.*?)\. A not_found answer for /);
  assert.ok(m, `no SEAT RULES key list in:\n${text}`);
  return m[1].split(', ');
};

test('S14: with bindingListAdd served the hint lists the defaults then the add skills, names the combined source, and the rules end commit-message, x', async () => {
  const text = await hintFor(['seats', 'dispatchBySeat', 'seatSkills', 'seatWrites', 'bindingListAdd'], { skills: { add: [EXTRA_SKILL] }, rules: { add: ['x'] } });
  assert.ok(text.startsWith('SEAT SKILLS:'), text);
  const a = text.indexOf(SHIPPED_IMPL);
  const b = text.indexOf(EXTRA_SKILL);
  assert.ok(a !== -1 && b !== -1 && a < b, `default skill then the added one:\n${text}`);
  assert.ok(text.includes('Binding source: plugin default and schema.'), text);
  assert.deepEqual(listedKeys(text), ['protocol.entry-seat', 'protocol.commit', 'closure-notes', 'commit-message', 'x']);
  assert.ok(text.includes('commit-message, x. A not_found answer for'), text);
});

test('S14 twin: without bindingListAdd the same schema gives the defaults only and the plugin default source', async () => {
  const text = await hintFor(['seats', 'dispatchBySeat', 'seatSkills', 'seatWrites'], { skills: { add: [EXTRA_SKILL] }, rules: { add: ['x'] } });
  assert.ok(text.includes(SHIPPED_IMPL), text);
  assert.equal(text.includes(EXTRA_SKILL), false, text);
  assert.ok(text.includes('Binding source: plugin default.'), text);
  assert.equal(text.includes('plugin default and schema'), false, text);
  assert.deepEqual(listedKeys(text), ['protocol.entry-seat', 'protocol.commit', 'closure-notes', 'commit-message']);
});

test('S14 probe: a plain list in the same schema replaces the defaults and names the schema source', async () => {
  const text = await hintFor(['seats', 'dispatchBySeat', 'seatSkills', 'seatWrites', 'bindingListAdd'], { skills: [EXTRA_SKILL], rules: ['x'] });
  assert.ok(text.includes(EXTRA_SKILL), text);
  assert.equal(text.includes(SHIPPED_IMPL), false, text);
  assert.ok(text.includes('Binding source: schema.'), text);
  assert.deepEqual(listedKeys(text), ['protocol.entry-seat', 'protocol.commit', 'x']);
});
