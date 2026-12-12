// Item f78758f4: the orchestrator row of the seat rule table and the resolved rules and skills line at SessionStart.
// Oracles: the item's specification D1-D7 as amended by A1 (the D5 line text, the D4 degradation strings, the reader
// that copies only the root rules and skills, a row without a protocol dropping every protocol key) and record 0017.
// Every text assertion compares against a string written out below, never a module constant or a fragment of the
// module's output. The SessionStart cases target hooks/orchestrator-rules.mjs (item 4f146489), which gives the block only
// for an orchestration session with a project or personal root that is not suppressed and not a knowledge session, and
// makes no items_read or config request otherwise (a director session resolves it for its cache).
// Amended for decision 0024: the plugin keeps no orchestrator defaults; the row holds the protocol key only, a root that
// declares no list (or a binding that was not read) binds no project rule, and a list is a plain array.
// Forbidden-construct declaration: none.

import './hermetic-claude-config.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { loadSeatRules } from '../lib/seat-rules.mjs';
import { orchestratorKeysFor, orchestratorLineText, readRootOrchestratorBinding } from '../lib/orchestrator-binding.mjs';
import { directorMarkerPath } from '../execution-mode.mjs';

const HOOK = fileURLToPath(new URL('../orchestrator-rules.mjs', import.meta.url));
const ROOT = '11111111-1111-1111-1111-111111111111';
const TABLE = loadSeatRules();
// The keys the removed orchestrator defaults row named: no binding brings them now.
const DEFAULTS = ['orchestration-discipline', 'closure-notes', 'feature-closure'];
const FEATURE = 'orchestratorBinding';
const set = (...k) => new Set(k);

// SessionStart now injects rule text (item 4f146489): the fake serves rule keys only, no bodies, so the protocol key comes
// from its bundled copy and every project key is left on the pointer line.
const OWN = TABLE.roles.orchestrator.protocol;
const OWN_HASH8 = createHash('sha256')
  .update(readFileSync(new URL(`../../bundled-rules/${OWN}.md`, import.meta.url), 'utf8').replace(/\r\n/g, '\n'), 'utf8')
  .digest('hex')
  .slice(0, 8);
const TEXT_HEAD = `ORCHESTRATOR RULES: as this session's orchestrator, follow the rule text below, in this order: ${OWN} (bundled ${OWN_HASH8}).`;
const FETCH_HEAD = `Fetch each of these rule keys with config op "rules" (rootId ${ROOT}) and follow it, in this order: `;

// The D5 sentences, written out.
const HEAD = `ORCHESTRATOR RULES: as this session's orchestrator, fetch each of these rule keys with config op "rules" (rootId ${ROOT}) and follow it, in this order: `;
const SKILLS_HEAD = 'ORCHESTRATOR SKILLS: invoke each of these skills with the Skill tool before you act on any event, plan or dispatch work, in this order: ';
const NO_RULES = "ORCHESTRATOR RULES: no rule keys are bound to this session's orchestrator.";
const SKIP = ' A not_found answer for a key: skip that key.';
// the plugin's own skills, named by the SessionStart hook ahead of the bound ones
const OWN_SKILL_LINE = ` ${SKILLS_HEAD}task-orchestrator:breakdown, task-orchestrator:schema-workflow.`;
const NOT_READ =
  " The root's orchestrator binding was not read (no REST API, no answer, or a server without orchestratorBinding): only the protocol key is named, no project rule.";
const DEFAULTS_SENTENCE = `${HEAD}orchestration-discipline, closure-notes, feature-closure.`;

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

test('row: the orchestrator row holds protocol.orchestrator only (no defaults)', () => {
  assert.deepEqual(TABLE.roles.orchestrator, { protocol: 'protocol.orchestrator' });
});

test('keys: no binding gives the protocol key alone, named only when the served set holds it', () => {
  const all = set('protocol.orchestrator', ...DEFAULTS);
  assert.deepEqual(orchestratorKeysFor(TABLE, { binding: null, served: all, state: 'read' }).rules, ['protocol.orchestrator']);
  assert.deepEqual(orchestratorKeysFor(TABLE, { binding: null, served: set(...DEFAULTS), state: 'read' }).rules, [], 'protocol key not served');
  assert.deepEqual(orchestratorKeysFor(TABLE, { binding: null, served: null, state: 'read' }).rules, [], 'served set unknown');
  assert.deepEqual(orchestratorKeysFor(TABLE, { binding: null, served: set('closure-notes'), state: 'read' }).degradations, []);
  assert.equal(orchestratorKeysFor(TABLE, { binding: null, served: all, state: 'read' }).servedKnown, true);
  assert.equal(orchestratorKeysFor(TABLE, { binding: null, served: null, state: 'read' }).servedKnown, false);
});

test('keys: a root rules list is the whole binding, [] declares none, trait rules follow in order, duplicates collapse', () => {
  const served = set('protocol.orchestrator', 'a', 'b', 'c', ...DEFAULTS);
  const r = orchestratorKeysFor(TABLE, {
    binding: { rules: ['a', 'b'], traits: [{ name: 't1', rules: ['c', 'a'] }, { name: 't2', rules: ['b'] }] },
    served,
    state: 'read',
  });
  assert.deepEqual(r.rules, ['protocol.orchestrator', 'a', 'b', 'c']);
  assert.deepEqual(orchestratorKeysFor(TABLE, { binding: { rules: [] }, served, state: 'read' }).rules, ['protocol.orchestrator']);
  assert.deepEqual(orchestratorKeysFor(TABLE, { binding: { skills: ['x'] }, served, state: 'read' }).rules, ['protocol.orchestrator'], 'a binding without rules binds no rule');
  assert.deepEqual(orchestratorKeysFor(TABLE, { binding: { rules: { add: ['a'] } }, served, state: 'read' }).rules, ['protocol.orchestrator'], 'the withdrawn add form binds nothing');
});

test('keys: another protocol key is dropped and reported; an unserved declared key is reported; no served set filters nothing else', () => {
  const r = orchestratorKeysFor(TABLE, {
    binding: { rules: ['protocol.entry-seat', 'gone', 'kept'] },
    served: set('protocol.orchestrator', 'protocol.entry-seat', 'kept'),
    state: 'read',
  });
  assert.deepEqual(r.rules, ['protocol.orchestrator', 'kept']);
  assert.deepEqual(r.degradations, ['orchestrator rule protocol.entry-seat dropped: protocol rule of a seat', 'orchestrator rule gone not served']);
  const unknown = orchestratorKeysFor(TABLE, { binding: { rules: ['protocol.entry-seat', 'x'] }, served: null, state: 'read' });
  assert.deepEqual(unknown.rules, ['x']);
  assert.deepEqual(unknown.degradations, ['orchestrator rule protocol.entry-seat dropped: protocol rule of a seat']);
});

test('keys: a trait protocol key is dropped too; a trait key the root does not serve is reported', () => {
  const r = orchestratorKeysFor(TABLE, {
    binding: { traits: [{ name: 't', rules: ['protocol.in-phase-seat', 'nope2'] }] },
    served: set(...DEFAULTS),
    state: 'read',
  });
  assert.deepEqual(r.rules, []);
  assert.deepEqual(r.degradations, ['orchestrator rule protocol.in-phase-seat dropped: protocol rule of a seat', 'orchestrator rule nope2 not served']);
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

test('keys: a binding that was not read is ignored: only the protocol key, no project rule', () => {
  for (const state of ['not-advertised', 'unreachable', 'not-read']) {
    const r = orchestratorKeysFor(TABLE, { binding: { rules: ['a'], skills: ['s'] }, served: null, state });
    assert.deepEqual(r.rules, [], state);
    assert.deepEqual(orchestratorKeysFor(TABLE, { binding: { rules: ['a'] }, served: set('protocol.orchestrator', 'a'), state }).rules, ['protocol.orchestrator'], state);
    assert.deepEqual(r.skills, [], state);
  }
});

test('keys: a table without the row, or a row without a string protocol, names no protocol key and no defaults and drops every protocol key', () => {
  const all = set('protocol.orchestrator', ...DEFAULTS);
  assert.deepEqual(orchestratorKeysFor({ roles: {} }, { binding: null, served: all, state: 'read' }).rules, []);
  const noProtocol = { roles: { orchestrator: { pluginChosen: [], defaults: ['x'] } } };
  const r = orchestratorKeysFor(noProtocol, { binding: { rules: ['protocol.orchestrator', 'y'] }, served: null, state: 'read' });
  assert.deepEqual(r.rules, ['y']);
  assert.deepEqual(r.degradations, ['orchestrator rule protocol.orchestrator dropped: protocol rule of a seat']);
  const nonString = { roles: { orchestrator: { protocol: 7, pluginChosen: [], defaults: [] } } };
  assert.deepEqual(orchestratorKeysFor(nonString, { binding: null, served: null, state: 'read' }).rules, []);
});

test('keys: malformed input never throws and is read as absent', () => {
  const served = set('protocol.orchestrator', ...DEFAULTS);
  for (const table of [undefined, null, {}, { roles: null }]) {
    assert.deepEqual(orchestratorKeysFor(table, { binding: { rules: ['a'] }, served: null, state: 'read' }).rules, ['a']);
  }
  const r = orchestratorKeysFor(TABLE, { binding: { rules: 'x', skills: [1, '', 's'], traits: 'no' }, served, state: 'read' });
  assert.deepEqual(r.rules, ['protocol.orchestrator']);
  assert.deepEqual(r.skills, ['s']);
  assert.deepEqual(orchestratorKeysFor(TABLE, { binding: 'a string', served, state: 'read' }).rules, ['protocol.orchestrator']);
  assert.deepEqual(orchestratorKeysFor(TABLE, undefined).rules, []);
  assert.deepEqual(
    orchestratorKeysFor(TABLE, { binding: { traits: [null, 3, { rules: 'x' }] }, served, state: 'read' }).rules,
    ['protocol.orchestrator'],
  );
});

// ---- the text -----------------------------------------------------------------------------------------------------

test('text: rules and skills, served set known, binding read: exactly the two sentences, on one line', () => {
  const t = orchestratorLineText({ rules: ['protocol.orchestrator', 'closure-notes'], skills: ['my-skill'], rootId: ROOT, state: 'read', degradations: [], servedKnown: true });
  assert.equal(t, `${HEAD}protocol.orchestrator, closure-notes. ${SKILLS_HEAD}my-skill.`);
  assert.ok(!t.includes('\n'));
  assert.ok(!/\bseat\b/i.test(t), 'the orchestrator is not called a seat');
});

test('text: empty rules say so and add no skip sentence; no skills adds no skills sentence', () => {
  assert.equal(orchestratorLineText({ rules: [], skills: [], rootId: ROOT, state: 'read', servedKnown: false }), NO_RULES);
  assert.equal(orchestratorLineText({ rules: ['a'], skills: [], rootId: ROOT, state: 'read', servedKnown: true }), `${HEAD}a.`);
});

test('text: an unknown served set adds the not_found sentence (an absent servedKnown reads as unknown)', () => {
  assert.equal(orchestratorLineText({ rules: ['a', 'b'], skills: [], rootId: ROOT, state: 'read', servedKnown: false }), `${HEAD}a, b.${SKIP}`);
  assert.equal(orchestratorLineText({ rules: ['a'], skills: [], rootId: ROOT, state: 'read' }), `${HEAD}a.${SKIP}`);
});

test('text: every state other than read adds the one not-read sentence, after the skip sentence', () => {
  for (const state of ['not-advertised', 'unreachable', 'not-read']) {
    assert.equal(orchestratorLineText({ rules: DEFAULTS, skills: [], rootId: ROOT, state, servedKnown: true }), `${DEFAULTS_SENTENCE}${NOT_READ}`, state);
    assert.equal(orchestratorLineText({ rules: DEFAULTS, skills: [], rootId: ROOT, state, servedKnown: false }), `${DEFAULTS_SENTENCE}${SKIP}${NOT_READ}`, state);
  }
});

test('text: degradations follow the skills sentence as one Skipped sentence joined with semicolons', () => {
  const t = orchestratorLineText({
    rules: ['a'],
    skills: ['s'],
    rootId: ROOT,
    state: 'read',
    servedKnown: true,
    degradations: ['orchestrator rule gone not served', 'orchestrator rule protocol.entry-seat dropped: protocol rule of a seat'],
  });
  assert.equal(
    t,
    `${HEAD}a. ${SKILLS_HEAD}s. Skipped: orchestrator rule gone not served; orchestrator rule protocol.entry-seat dropped: protocol rule of a seat.`,
  );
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

test('read: the declared-types schema read gives state read with the root rules and skills, or null when none is declared', async () => {
  const s = await startServer({ features: ['seats', FEATURE], orchestrator: { rules: ['a'], skills: ['b'] }, rules: [] });
  try {
    process.env.TASK_ORCHESTRATOR_API_URL = s.url;
    assert.deepEqual(await readRootOrchestratorBinding({ rootId: ROOT }), { state: 'read', binding: { rules: ['a'], skills: ['b'] } });
    assert.ok(s.hits.some((h) => h.includes('/api/v1/ops/items_read') && h.includes('"select":"schema"') && h.includes(ROOT) && !h.includes('itemId')));
  } finally {
    delete process.env.TASK_ORCHESTRATOR_API_URL;
    await stop(s);
  }
  const s2 = await startServer({ features: [FEATURE], rules: [] });
  try {
    process.env.TASK_ORCHESTRATOR_API_URL = s2.url;
    assert.deepEqual(await readRootOrchestratorBinding({ rootId: ROOT }), { state: 'read', binding: null });
  } finally {
    delete process.env.TASK_ORCHESTRATOR_API_URL;
    await stop(s2);
  }
});

test('read: only the root rules and skills of the served member cross; the traits member and any other member stay behind', async () => {
  const member = { rules: ['a'], skills: ['b'], traits: [{ name: 't', rules: ['z'], skills: ['y'] }], extra: 1 };
  const s = await startServer({ features: [FEATURE], orchestrator: member, rules: [] });
  try {
    process.env.TASK_ORCHESTRATOR_API_URL = s.url;
    assert.deepEqual(await readRootOrchestratorBinding({ rootId: ROOT }), { state: 'read', binding: { rules: ['a'], skills: ['b'] } });
  } finally {
    delete process.env.TASK_ORCHESTRATOR_API_URL;
    await stop(s);
  }
  const traitsOnly = await startServer({ features: [FEATURE], orchestrator: { traits: [{ name: 't', rules: ['z'] }] }, rules: [] });
  try {
    process.env.TASK_ORCHESTRATOR_API_URL = traitsOnly.url;
    assert.deepEqual(await readRootOrchestratorBinding({ rootId: ROOT }), { state: 'read', binding: {} }, 'a member with no root list is read, nothing declared');
  } finally {
    delete process.env.TASK_ORCHESTRATOR_API_URL;
    await stop(traitsOnly);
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

// directorSession: plant the director marker for that session id where the spawned hook looks (its TEMP).
function runHook(dir, { apiUrl = '', input = '{"session_id":"s-orch"}', env = {}, directorSession = null } = {}) {
  const home = tmp('to-orch-home-');
  const temp = tmp('to-orch-tmp-');
  if (directorSession) {
    const saved = {};
    for (const k of ['TMPDIR', 'TEMP', 'TMP']) {
      saved[k] = process.env[k];
      process.env[k] = temp;
    }
    try {
      const marker = directorMarkerPath(directorSession);
      mkdirSync(dirname(marker), { recursive: true });
      writeFileSync(marker, '');
    } finally {
      for (const k of Object.keys(saved)) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  }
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
const ctxOf = (out) => JSON.parse(out).hookSpecificOutput?.additionalContext || '';
const requestsMade = (s) => s.hits.filter((h) => h.startsWith('POST /api/v1/ops/items_read') || h.startsWith('POST /api/v1/ops/config'));

test('orchestrator-rules: a served binding names its pointer keys and skills on the first line, no trait member, no scope-section bullet', async () => {
  const s = await startServer({
    features: ['seats', FEATURE],
    orchestrator: { rules: ['merge-gate', 'gone', 'protocol.entry-seat'], skills: ['house-style'], traits: [{ name: 't', rules: ['trait-only'], skills: ['trait-skill'] }] },
    rules: ['merge-gate', 'protocol.orchestrator', 'protocol.entry-seat', 'trait-only'],
  });
  try {
    const ctx = ctxOf(await runHook(project(), { apiUrl: s.url }));
    assert.equal(
      ctx.split('\n')[0],
      `${TEXT_HEAD} ${FETCH_HEAD}merge-gate, gone. ${SKILLS_HEAD}task-orchestrator:breakdown, task-orchestrator:schema-workflow, house-style. Skipped: orchestrator rule protocol.entry-seat dropped: protocol rule of a seat.`,
    );
    assert.ok(!ctx.includes('trait-only') && !ctx.includes('trait-skill'), 'a trait member never reaches SessionStart');
    assert.ok(!ctx.includes('## Project Scope'), 'its own block, not the scope section');
  } finally {
    await stop(s);
  }
});

test('orchestrator-rules: a root that declares nothing binds no project rule: the protocol text alone', async () => {
  for (const rules of [[...DEFAULTS], ['protocol.orchestrator', ...DEFAULTS]]) {
    const s = await startServer({ features: [FEATURE], rules });
    try {
      assert.equal(ctxOf(await runHook(project(), { apiUrl: s.url })).split('\n')[0], `${TEXT_HEAD}${OWN_SKILL_LINE}`);
    } finally {
      await stop(s);
    }
  }
});

test('orchestrator-rules: a server without the feature, an unreachable server and no REST API all say the binding was not read', async () => {
  const old = await startServer({ features: ['seats'], orchestrator: { rules: ['ignored'] }, rules: ['ignored', ...DEFAULTS] });
  try {
    const ctx = ctxOf(await runHook(project(), { apiUrl: old.url }));
    assert.equal(ctx.split('\n')[0], `${TEXT_HEAD}${OWN_SKILL_LINE}${NOT_READ}`);
    assert.ok(!ctx.includes('ignored'));
  } finally {
    await stop(old);
  }
  const dead = await startServer({ features: [], rules: [] });
  const deadUrl = dead.url;
  await stop(dead);
  assert.equal(ctxOf(await runHook(project(), { apiUrl: deadUrl })).split('\n')[0], `${TEXT_HEAD}${OWN_SKILL_LINE}${NOT_READ}`);
  assert.equal(ctxOf(await runHook(project(), { apiUrl: '' })).split('\n')[0], `${TEXT_HEAD}${OWN_SKILL_LINE}${NOT_READ}`);
});

// B6: every case that gets no line, against a fake the hook can reach, makes neither request.
test('orchestrator-rules: the no-block cases with the REST API at the fake make no items_read or config request (a director session reads them for its cache); an unsuppressed run does', async () => {
  const s = await startServer({ features: ['seats', FEATURE], orchestrator: { rules: ['x'] }, rules: ['x', ...DEFAULTS] });
  try {
    const cases = [
      ['headless iteration', { env: { TASK_ORCHESTRATOR_MODE: 'headless-iteration' } }, () => project()],
      ['subagent', { input: JSON.stringify({ session_id: 's-sub', agent_id: 'a1' }) }, () => project()],
      ['director', { input: JSON.stringify({ session_id: 's-dir' }), directorSession: 's-dir', cacheOnly: true }, () => project()],
      ['no config', {}, () => tmp('to-orch-noroot-')],
      [
        'no project.rootId',
        {},
        () => {
          const d = tmp('to-orch-noroot-cfg-');
          mkdirSync(join(d, '.taskorchestrator'), { recursive: true });
          writeFileSync(join(d, '.taskorchestrator', 'config.yaml'), 'project:\n  name: "No root"\n', 'utf8');
          return d;
        },
      ],
      [
        'knowledge registration',
        {},
        () => {
          const d = project();
          writeFileSync(
            join(d, '.mcp.json'),
            JSON.stringify({ mcpServers: { 'mcp-task-orchestrator-knowledge': { type: 'http', url: 'http://localhost:3001/mcp/knowledge' } } }),
            'utf8',
          );
          return d;
        },
      ],
      ['lifecycle-free config', {}, () => project('work_item_schemas:\n  note:\n    lifecycle: none\n')],
    ];
    for (const [name, { cacheOnly, ...opts }, mk] of cases) {
      const before = s.hits.length;
      const ctx = ctxOf(await runHook(mk(), { apiUrl: s.url, ...opts }));
      assert.ok(!ctx.includes('ORCHESTRATOR'), `${name}: no orchestrator text`);
      if (cacheOnly) assert.ok(requestsMade({ hits: s.hits.slice(before) }).length > 0, `${name}: resolved for the cache`);
      else assert.deepEqual(requestsMade({ hits: s.hits.slice(before) }), [], `${name}: no items_read or config request`);
    }
    // control: an unsuppressed project run on the same fake does make both requests, so the checks above can fail
    const before = s.hits.length;
    const ctx = ctxOf(await runHook(project(), { apiUrl: s.url }));
    assert.ok(ctx.includes('ORCHESTRATOR RULES:'), 'control: the line is given');
    const made = requestsMade({ hits: s.hits.slice(before) });
    assert.ok(made.some((h) => h.startsWith('POST /api/v1/ops/items_read')), 'control: items_read read');
    assert.ok(made.some((h) => h.startsWith('POST /api/v1/ops/config')), 'control: served rule keys read');
  } finally {
    await stop(s);
  }
});
