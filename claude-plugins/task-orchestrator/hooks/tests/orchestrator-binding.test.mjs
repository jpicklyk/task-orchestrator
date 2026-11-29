// Item f78758f4: the orchestrator row of the seat rule table and the resolved rules and skills line at SessionStart.
// Oracles: the item's frozen description (row shape, line order RULES = protocol key, then root rules or else row
// defaults, then each trait's rules; SKILLS = root skills then each trait's skills; filtering as the seat resolver:
// another protocol key dropped, an unserved key dropped with a declared one reported, the protocol key only when proven
// served; the line says the project binding was not read when the feature is not advertised or the server is
// unreachable; SessionStart only for an orchestration session with a project or personal root, not suppressed, not a
// knowledge session).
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

import { loadSeatRules } from '../lib/seat-rules.mjs';
import {
  orchestratorKeysFor,
  orchestratorLineText,
  readRootOrchestratorBinding,
  ORCHESTRATOR_RULES_PREFIX,
  ORCHESTRATOR_SKILLS_PREFIX,
  ORCHESTRATOR_BINDING_FEATURE,
} from '../lib/orchestrator-binding.mjs';

const HOOK = fileURLToPath(new URL('../session-start.mjs', import.meta.url));
const ROOT = '11111111-1111-1111-1111-111111111111';
const TABLE = loadSeatRules();
const DEFAULTS = ['orchestration-discipline', 'closure-notes'];
const set = (...k) => new Set(k);

const tracked = [];
after(() => {
  for (const d of tracked) rmSync(d, { recursive: true, force: true });
});
const tmp = (p) => {
  const d = mkdtempSync(join(tmpdir(), p));
  tracked.push(d);
  return d;
};

// ---- the key resolver ---------------------------------------------------------------------------------------------

test('row: the orchestrator row holds protocol.orchestrator and the defaults, and is not a seat row', () => {
  assert.deepEqual(TABLE.roles.orchestrator, { protocol: 'protocol.orchestrator', pluginChosen: [], defaults: DEFAULTS });
  assert.equal(TABLE.capabilities.seatRows.includes('orchestrator'), false);
});

test('keys: no binding gives the row defaults; the protocol key is named only when the served set holds it', () => {
  const all = set('protocol.orchestrator', ...DEFAULTS);
  assert.deepEqual(orchestratorKeysFor(TABLE, { binding: null, served: all, state: 'read' }).rules, ['protocol.orchestrator', ...DEFAULTS]);
  assert.deepEqual(orchestratorKeysFor(TABLE, { binding: null, served: set(...DEFAULTS), state: 'read' }).rules, DEFAULTS, 'protocol key not served');
  assert.deepEqual(orchestratorKeysFor(TABLE, { binding: null, served: null, state: 'read' }).rules, DEFAULTS, 'served set unknown');
  assert.deepEqual(orchestratorKeysFor(TABLE, { binding: null, served: set('closure-notes'), state: 'read' }).rules, ['closure-notes'], 'an unserved default is dropped silently');
  assert.deepEqual(orchestratorKeysFor(TABLE, { binding: null, served: set('closure-notes'), state: 'read' }).degradations, []);
});

test('keys: a root rules list replaces the defaults, [] declares none, trait rules follow in order, duplicates collapse', () => {
  const served = set('protocol.orchestrator', 'a', 'b', 'c', ...DEFAULTS);
  const r = orchestratorKeysFor(TABLE, {
    binding: { rules: ['a', 'b'], traits: [{ name: 't1', rules: ['c', 'a'] }, { name: 't2', rules: ['b'] }] },
    served,
    state: 'read',
  });
  assert.deepEqual(r.rules, ['protocol.orchestrator', 'a', 'b', 'c']);
  assert.deepEqual(orchestratorKeysFor(TABLE, { binding: { rules: [] }, served, state: 'read' }).rules, ['protocol.orchestrator']);
  assert.deepEqual(orchestratorKeysFor(TABLE, { binding: { skills: ['x'] }, served, state: 'read' }).rules, ['protocol.orchestrator', ...DEFAULTS], 'a binding without rules keeps the defaults');
});

test('keys: another protocol key is dropped and reported; an unserved declared key is reported; no served set filters nothing else', () => {
  const r = orchestratorKeysFor(TABLE, {
    binding: { rules: ['protocol.entry-seat', 'gone', 'kept'] },
    served: set('protocol.orchestrator', 'protocol.entry-seat', 'kept'),
    state: 'read',
  });
  assert.deepEqual(r.rules, ['protocol.orchestrator', 'kept']);
  assert.equal(r.degradations.length, 2);
  assert.ok(r.degradations.some((d) => d.includes('protocol.entry-seat')));
  assert.ok(r.degradations.some((d) => d.includes('gone')));
  const unknown = orchestratorKeysFor(TABLE, { binding: { rules: ['protocol.entry-seat', 'x'] }, served: null, state: 'read' });
  assert.deepEqual(unknown.rules, ['x']);
});

test('keys: skills are the root skills then each trait skills, distinct, none by default', () => {
  assert.deepEqual(orchestratorKeysFor(TABLE, { binding: null, served: null, state: 'read' }).skills, []);
  const r = orchestratorKeysFor(TABLE, {
    binding: { skills: ['s1', 's2'], traits: [{ name: 't', skills: ['s2', 's3'] }] },
    served: null,
    state: 'read',
  });
  assert.deepEqual(r.skills, ['s1', 's2', 's3']);
});

test('keys: a binding that was not read is ignored: the defaults apply', () => {
  for (const state of ['not-advertised', 'unreachable', 'not-read']) {
    const r = orchestratorKeysFor(TABLE, { binding: { rules: ['a'], skills: ['s'] }, served: null, state });
    assert.deepEqual(r.rules, DEFAULTS, state);
    assert.deepEqual(r.skills, [], state);
  }
});

// ---- the text -----------------------------------------------------------------------------------------------------

test('text: names the keys and skills after their prefixes, the root id, and no note when the binding was read', () => {
  const t = orchestratorLineText({ rules: ['protocol.orchestrator', 'closure-notes'], skills: ['my-skill'], rootId: ROOT, state: 'read', degradations: [] });
  const lines = t.split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].startsWith(`${ORCHESTRATOR_RULES_PREFIX} protocol.orchestrator, closure-notes.`), lines[0]);
  assert.ok(lines[0].includes(ROOT), lines[0]);
  assert.ok(lines[1].startsWith(`${ORCHESTRATOR_SKILLS_PREFIX} my-skill.`), lines[1]);
  assert.ok(!/\bseat\b/i.test(t), 'the orchestrator is not called a seat');
});

test('text: empty lists say none; a binding not read adds the note; a degradation adds a line', () => {
  const none = orchestratorLineText({ rules: [], skills: [], state: 'read' });
  assert.deepEqual(none.split('\n'), [`${ORCHESTRATOR_RULES_PREFIX} none.`, `${ORCHESTRATOR_SKILLS_PREFIX} none.`]);
  for (const state of ['not-advertised', 'unreachable', 'not-read']) {
    const t = orchestratorLineText({ rules: DEFAULTS, skills: [], state });
    assert.ok(t.split('\n')[2].includes('binding was not read'), state);
  }
  const d = orchestratorLineText({ rules: DEFAULTS, skills: [], state: 'read', degradations: ['rule gone not served'] });
  assert.ok(d.split('\n')[2].includes('rule gone not served'));
});

// ---- a fake REST server -------------------------------------------------------------------------------------------

function startServer({ features, orchestrator, rules, failItems = false }) {
  const hits = [];
  const srv = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      hits.push(`${req.method} ${req.url} ${body}`);
      const send = (code, obj) => {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      if (req.url === '/.well-known/mcp-task-orchestrator.json') return send(200, { version: '4.0.0', features: ['seats'] });
      if (req.url === '/api/v1/ops/items_read') {
        if (failItems) return send(500, { nope: true });
        const data = { types: [], features };
        if (orchestrator) data.orchestrator = orchestrator;
        return send(200, { ok: true, data });
      }
      if (req.url === '/api/v1/ops/config') {
        return send(200, { ok: true, data: { results: [{ ok: true, rootId: ROOT, rules: rules.map((key) => ({ key, rulesVersion: '1' })) }] } });
      }
      return send(404, {});
    });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, hits, url: `http://127.0.0.1:${srv.address().port}` })));
}
const stop = (s) => new Promise((resolve) => s.srv.close(() => resolve()));

test('read: the declared-types schema read gives state read with the served member, or null when none is declared', async () => {
  const s = await startServer({ features: ['seats', ORCHESTRATOR_BINDING_FEATURE], orchestrator: { rules: ['a'], skills: ['b'] }, rules: [] });
  try {
    process.env.TASK_ORCHESTRATOR_API_URL = s.url;
    assert.deepEqual(await readRootOrchestratorBinding({ rootId: ROOT }), { state: 'read', binding: { rules: ['a'], skills: ['b'] } });
    assert.ok(s.hits.some((h) => h.includes('/api/v1/ops/items_read') && h.includes('"select":"schema"') && h.includes(ROOT) && !h.includes('itemId')));
  } finally {
    delete process.env.TASK_ORCHESTRATOR_API_URL;
    await stop(s);
  }
  const s2 = await startServer({ features: [ORCHESTRATOR_BINDING_FEATURE], rules: [] });
  try {
    process.env.TASK_ORCHESTRATOR_API_URL = s2.url;
    assert.deepEqual(await readRootOrchestratorBinding({ rootId: ROOT }), { state: 'read', binding: null });
  } finally {
    delete process.env.TASK_ORCHESTRATOR_API_URL;
    await stop(s2);
  }
});

test('read: no feature is not-advertised, an error answer is unreachable, no root is not-read', async () => {
  const s = await startServer({ features: ['seats'], orchestrator: { rules: ['ignored'] }, rules: [] });
  try {
    process.env.TASK_ORCHESTRATOR_API_URL = s.url;
    assert.deepEqual(await readRootOrchestratorBinding({ rootId: ROOT }), { state: 'not-advertised', binding: null });
  } finally {
    delete process.env.TASK_ORCHESTRATOR_API_URL;
    await stop(s);
  }
  const bad = await startServer({ features: [], rules: [], failItems: true });
  try {
    process.env.TASK_ORCHESTRATOR_API_URL = bad.url;
    assert.equal((await readRootOrchestratorBinding({ rootId: ROOT })).state, 'unreachable');
  } finally {
    delete process.env.TASK_ORCHESTRATOR_API_URL;
    await stop(bad);
  }
  // no REST API is covered through session-start below, where HOME and the client files are isolated
  assert.equal((await readRootOrchestratorBinding({})).state, 'not-read', 'no root');
});

// ---- SessionStart -------------------------------------------------------------------------------------------------

function project(extraConfig = '') {
  const dir = tmp('to-orch-binding-');
  mkdirSync(join(dir, '.taskorchestrator'), { recursive: true });
  writeFileSync(join(dir, '.taskorchestrator', 'config.yaml'), `project:\n  rootId: ${ROOT}\n  name: "Bound"\n${extraConfig}`, 'utf8');
  return dir;
}

function runHook(dir, { apiUrl = '', input = '{"session_id":"s-orch"}', env = {} } = {}) {
  const home = tmp('to-orch-home-');
  const temp = tmp('to-orch-tmp-');
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [HOOK], {
      env: {
        ...process.env,
        AGENT_CONFIG_DIR: dir,
        HOME: dir,
        USERPROFILE: dir,
        CLAUDE_CONFIG_DIR: '',
        TASK_ORCHESTRATOR_HOME: home,
        TEMP: temp,
        TMP: temp,
        TMPDIR: temp,
        TASK_ORCHESTRATOR_API_URL: apiUrl,
        TASK_ORCHESTRATOR_SETUP_HINT: '',
        ...env,
      },
      cwd: dir,
    });
    let out = '';
    child.stdout.on('data', (c) => (out += c));
    child.on('close', () => resolve(out));
    child.stdin.end(input);
  });
}
const ctxOf = (out) => JSON.parse(out).hookSpecificOutput.additionalContext || '';
const bullets = (ctx) => ctx.split('\n').filter((l) => l.startsWith(`- ${ORCHESTRATOR_RULES_PREFIX}`) || l.startsWith(`- ${ORCHESTRATOR_SKILLS_PREFIX}`));

test('session-start: a served binding is resolved into the Project Scope section, with no new section', async () => {
  const s = await startServer({
    features: ['seats', ORCHESTRATOR_BINDING_FEATURE],
    orchestrator: { rules: ['merge-gate', 'gone'], skills: ['house-style'] },
    rules: ['merge-gate', 'protocol.orchestrator'],
  });
  try {
    const ctx = ctxOf(await runHook(project(), { apiUrl: s.url }));
    const lines = bullets(ctx);
    assert.equal(lines.length, 2, ctx);
    assert.ok(lines[0].startsWith(`- ${ORCHESTRATOR_RULES_PREFIX} protocol.orchestrator, merge-gate.`), lines[0]);
    assert.ok(lines[1].startsWith(`- ${ORCHESTRATOR_SKILLS_PREFIX} house-style.`), lines[1]);
    assert.ok(ctx.includes('Orchestrator rule gone not served.'), 'a declared unserved key is reported');
    assert.equal(ctx.split(/\n\n(?=## )/).length, 2, 'guidance plus the one scope section');
    assert.ok(ctx.indexOf('## Project Scope') < ctx.indexOf(ORCHESTRATOR_RULES_PREFIX), 'the line sits inside the scope section');
    assert.ok(!ctx.includes('binding was not read'));
  } finally {
    await stop(s);
  }
});

test('session-start: a root that declares nothing gets the defaults, with the protocol key only when served', async () => {
  const s = await startServer({ features: [ORCHESTRATOR_BINDING_FEATURE], rules: [...DEFAULTS] });
  try {
    const lines = bullets(ctxOf(await runHook(project(), { apiUrl: s.url })));
    assert.ok(lines[0].startsWith(`- ${ORCHESTRATOR_RULES_PREFIX} orchestration-discipline, closure-notes.`), lines[0]);
    assert.ok(lines[1].startsWith(`- ${ORCHESTRATOR_SKILLS_PREFIX} none.`), lines[1]);
  } finally {
    await stop(s);
  }
});

test('session-start: a server without the feature, an unreachable server and no REST API all say the binding was not read', async () => {
  const old = await startServer({ features: ['seats'], orchestrator: { rules: ['ignored'] }, rules: ['ignored', ...DEFAULTS] });
  try {
    const ctx = ctxOf(await runHook(project(), { apiUrl: old.url }));
    assert.ok(ctx.includes(`- ${ORCHESTRATOR_RULES_PREFIX} orchestration-discipline, closure-notes.`), ctx);
    assert.ok(ctx.includes('does not advertise the orchestrator binding'), ctx);
    assert.ok(!ctx.includes('ignored'));
  } finally {
    await stop(old);
  }
  const dead = await startServer({ features: [], rules: [] });
  const deadUrl = dead.url;
  await stop(dead);
  const down = ctxOf(await runHook(project(), { apiUrl: deadUrl }));
  assert.ok(down.includes(`- ${ORCHESTRATOR_RULES_PREFIX} orchestration-discipline, closure-notes.`), down);
  assert.ok(down.includes('the server did not answer'), down);
  const none = ctxOf(await runHook(project(), { apiUrl: '' }));
  assert.ok(none.includes(`- ${ORCHESTRATOR_RULES_PREFIX} orchestration-discipline, closure-notes.`), none);
  assert.ok(none.includes('no REST API is configured'), none);
});

test('session-start: no line without a root, in a suppressed session or in a knowledge session', async () => {
  const noRoot = tmp('to-orch-noroot-');
  assert.ok(!ctxOf(await runHook(noRoot)).includes(ORCHESTRATOR_RULES_PREFIX), 'no config');
  const dir = project();
  const out = await runHook(dir, { env: { TASK_ORCHESTRATOR_MODE: 'headless-iteration' } });
  assert.ok(!(JSON.parse(out).hookSpecificOutput.additionalContext || '').includes(ORCHESTRATOR_RULES_PREFIX), 'headless iteration');
  const sub = await runHook(dir, { input: JSON.stringify({ session_id: 's-sub', agent_id: 'a1' }) });
  assert.ok(!(JSON.parse(sub).hookSpecificOutput.additionalContext || '').includes(ORCHESTRATOR_RULES_PREFIX), 'subagent');
  const knowledge = project('work_item_schemas:\n  note:\n    lifecycle: none\n');
  assert.ok(!ctxOf(await runHook(knowledge)).includes(ORCHESTRATOR_RULES_PREFIX), 'knowledge session');
});
