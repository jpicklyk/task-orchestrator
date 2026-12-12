// Item 4f146489, unit U1: the orchestrator's rule text injected at SessionStart (T1-T17, T23; AC4, AC5).
// Oracles: the item's specification D1-D8 (set and order from the binding, source per key with the hash check, the
// 9,000-character ceiling with prefix fit, the block format, the session cache, who gets what) and the coordinator's
// three pins: protocol first and never truncated with each rule whole or on the pointer line; the pointer line lists
// exactly the keys that were not injected; a block of exactly 9,000 characters fits and one of 9,001 does not.
// Every text assertion compares against a string written out below, never a module constant. The lib tests run
// in-process against a fake REST server (TASK_ORCHESTRATOR_API_URL); the hook tests spawn orchestrator-rules.mjs with
// a hermetic HOME and TEMP.
// Forbidden-construct declaration: none.

import './hermetic-claude-config.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadSeatRules } from '../lib/seat-rules.mjs';
import { resolveOrchestratorRuleText, renderOrchestratorBlock } from '../lib/orchestrator-rule-text.mjs';
import { isDirectorAgentType } from '../execution-mode.mjs';

const HOOK = fileURLToPath(new URL('../orchestrator-rules.mjs', import.meta.url));
const SESSION_START = fileURLToPath(new URL('../session-start.mjs', import.meta.url));
const HOOKS_CONFIG = fileURLToPath(new URL('../hooks-config.json', import.meta.url));
const BUNDLED = fileURLToPath(new URL('../../bundled-rules/', import.meta.url));
const ROOT = '11111111-1111-1111-1111-111111111111';
const OWN = loadSeatRules().roles.orchestrator.protocol;
const FEATURE = 'orchestratorBinding';

const HEAD = "ORCHESTRATOR RULES: as this session's orchestrator, follow the rule text below, in this order: ";
const FETCH = `Fetch each of these rule keys with config op "rules" (rootId ${ROOT}) and follow it, in this order: `;
const NOT_READ =
  " The root's orchestrator binding was not read (no REST API, no answer, or a server without orchestratorBinding): only the protocol key is named, no project rule.";
const SKILLS_HEAD = 'ORCHESTRATOR SKILLS: invoke each of these skills with the Skill tool before you act on any event, plan or dispatch work, in this order: ';

const tracked = [];
after(() => {
  for (const d of tracked) rmSync(d, { recursive: true, force: true });
});
const tmp = (p) => {
  const d = mkdtempSync(join(tmpdir(), p));
  tracked.push(d);
  return d;
};
const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
const lf = (s) => s.replace(/\r\n/g, '\n');
const bundledBody = (key) => lf(readFileSync(join(BUNDLED, `${key}.md`), 'utf8'));

// A bundled-rules directory of our own: versions[key] lists bodies oldest to newest; the manifest holds every hash.
function bundledDir(versions) {
  const dir = tmp('to-orch-bundle-');
  const manifest = {};
  for (const [key, bodies] of Object.entries(versions)) {
    manifest[key] = bodies.map((b) => sha(lf(b)));
    writeFileSync(join(dir, `${key}.md`), lf(bodies[bodies.length - 1]), 'utf8');
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest), 'utf8');
  return dir;
}

// ---- the fake REST server ------------------------------------------------------------------------------------------

function startServer({ features = ['seats', FEATURE], orchestrator = null, bodies = {}, hashes = {}, crlf = [], notFound = [], configHang = false } = {}) {
  const hits = [];
  const state = { bodies, hashes, notFound, orchestrator };
  const srv = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      hits.push(`${req.method} ${req.url} ${raw}`);
      const send = (obj) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      if (req.url === '/.well-known/mcp-task-orchestrator.json') return send({ version: '4.0.0', features: ['seats'] });
      if (req.url === '/api/v1/ops/items_read') {
        const data = { types: [], features };
        if (state.orchestrator) data.orchestrator = state.orchestrator;
        return send({ ok: true, data });
      }
      if (req.url === '/api/v1/ops/config') {
        if (configHang) return; // never answers
        const ops = JSON.parse(raw).ops ?? [];
        const results = ops.map((o) => {
          const key = o.key;
          if (state.notFound.includes(key) || !(key in state.bodies)) return { ok: false, error: { code: 'not_found', kind: 'permanent', message: `rule/${key}` } };
          const body = state.bodies[key];
          return {
            ok: true,
            rootId: ROOT,
            key,
            slug: key,
            rulesVersion: state.hashes[key] ?? sha(lf(body)),
            body: crlf.includes(key) ? lf(body).replace(/\n/g, '\r\n') : body,
          };
        });
        if (results.every((r) => r.ok)) return send({ ok: true, data: { results } });
        return send({ ok: false, error: { code: 'partial_failure', kind: 'permanent', message: 'some ops failed' }, data: { results } });
      }
      res.writeHead(404);
      res.end('{}');
    });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, hits, state, url: `http://127.0.0.1:${srv.address().port}` })));
}
const stop = (s) =>
  new Promise((resolve) => {
    s.srv.closeAllConnections?.();
    s.srv.close(() => resolve());
  });
const configGets = (s) => s.hits.filter((h) => h.startsWith('POST /api/v1/ops/config'));

async function withServer(opts, fn) {
  const s = await startServer(opts);
  process.env.TASK_ORCHESTRATOR_API_URL = s.url;
  try {
    return await fn(s);
  } finally {
    delete process.env.TASK_ORCHESTRATOR_API_URL;
    await stop(s);
  }
}

// The lib end to end: binding read, body read, fit, render.
async function block(opts = {}, renderOpts = {}) {
  const plan = await resolveOrchestratorRuleText({ rootId: ROOT, ...opts });
  return { plan, ...renderOrchestratorBlock(plan, renderOpts) };
}

// What a rendered block says: the injected keys (with their source labels) and the pointer keys, parsed from line 1.
function parse(text) {
  const first = text.split('\n')[0];
  const injected = [...first.matchAll(/(\S+) \((served|bundled) ([0-9a-f]{8})\)/g)].map((m) => ({ key: m[1], source: m[2], hash: m[3] }));
  const fetchRe = /[Ff]etch each of these rule keys with config op "rules" \(rootId [^)]+\) and follow it, in this order: /;
  const at = first.search(fetchRe);
  let pointer = [];
  if (at !== -1) {
    const rest = first.slice(at).replace(fetchRe, '');
    pointer = rest.match(/^(\S+(?:, \S+)*?)\.(?: |$)/)[1].split(', ');
  }
  return { first, injected, pointer };
}
const skippedOf = (first) => {
  const m = first.match(/ Skipped: (.*?)\.(?: The root's|$)/);
  return m ? m[1].split('; ') : [];
};
const filler = (key, len) => {
  const head = `# ${key}\n`;
  let body = head;
  while (body.length < len) body += 'filler line of rule text for the size tests.\n';
  return body.slice(0, len - 1) + '\n';
};

// ---- AC1: the set and its order come from the binding ---------------------------------------------------------------

test('T1: a binding [a, b, protocol.entry-seat, a] injects the protocol key, a, b in that order and drops the seat protocol key with the old wording', async () => {
  const dir = bundledDir({ [OWN]: [`# ${OWN}\nown text\n`] });
  await withServer(
    { orchestrator: { rules: ['a', 'b', 'protocol.entry-seat', 'a'] }, bodies: { [OWN]: `# ${OWN}\nown text\n`, a: '# a\nA text\n', b: '# b\nB text\n' } },
    async () => {
      const r = await block({ bundledDir: dir });
      const p = parse(r.text);
      assert.deepEqual(p.injected.map((i) => i.key), [OWN, 'a', 'b']);
      assert.deepEqual(p.pointer, []);
      assert.deepEqual(skippedOf(p.first), ['orchestrator rule protocol.entry-seat dropped: protocol rule of a seat']);
      assert.ok(r.text.includes('# a\nA text') && r.text.includes('# b\nB text'));
      assert.ok(r.text.startsWith(HEAD));
    },
  );
});

test('T2: changing only the fake binding list changes the injected set', async () => {
  const dir = bundledDir({ [OWN]: [`# ${OWN}\nown\n`] });
  const bodies = { [OWN]: `# ${OWN}\nown\n`, a: '# a\nA\n', b: '# b\nB\n', c: '# c\nC\n' };
  await withServer({ orchestrator: { rules: ['a', 'b'] }, bodies }, async (s) => {
    assert.deepEqual(parse((await block({ bundledDir: dir })).text).injected.map((i) => i.key), [OWN, 'a', 'b']);
    s.state.orchestrator = { rules: ['c'] };
    assert.deepEqual(parse((await block({ bundledDir: dir })).text).injected.map((i) => i.key), [OWN, 'c']);
    s.state.orchestrator = { rules: [] };
    assert.deepEqual(parse((await block({ bundledDir: dir })).text).injected.map((i) => i.key), [OWN]);
  });
});

test('T2b: a trait rules list never appears in the block or in a request', async () => {
  const dir = bundledDir({ [OWN]: [`# ${OWN}\nown\n`] });
  await withServer(
    { orchestrator: { rules: ['a'], traits: [{ name: 't', rules: ['trait-only'] }] }, bodies: { [OWN]: `# ${OWN}\nown\n`, a: '# a\nA\n', 'trait-only': '# trait-only\nT\n' } },
    async (s) => {
      const r = await block({ bundledDir: dir });
      assert.ok(!r.text.includes('trait-only'));
      assert.ok(configGets(s).every((h) => !h.includes('trait-only')));
    },
  );
});

// ---- AC2: source per key ---------------------------------------------------------------------------------------------

test('T3: a served copy with a matching hash is used verbatim, CRLF normalized, labelled served with the first 8 hash characters', async () => {
  const own = `# ${OWN}\nown\n`;
  const dir = bundledDir({ [OWN]: [own] });
  const a = '# a\nline one\nline two\n';
  await withServer({ orchestrator: { rules: ['a'] }, bodies: { [OWN]: own, a }, crlf: ['a'] }, async () => {
    const r = await block({ bundledDir: dir });
    const p = parse(r.text);
    assert.deepEqual(p.injected.find((i) => i.key === 'a'), { key: 'a', source: 'served', hash: sha(a).slice(0, 8) });
    assert.ok(r.text.includes('\n\n# a\nline one\nline two\n') || r.text.endsWith('\n\n# a\nline one\nline two'));
    assert.ok(!r.text.includes('\r'));
    assert.deepEqual(p.injected.find((i) => i.key === OWN).source, 'served', 'a served copy equal to the bundled one is labelled served');
  });
});

test('T4: a served hash mismatch gives the bundled copy for a bundled key and the pointer line for a project key', async () => {
  const own = `# ${OWN}\nown bundled\n`;
  const dir = bundledDir({ [OWN]: [own] });
  await withServer(
    {
      orchestrator: { rules: ['proj'] },
      bodies: { [OWN]: `# ${OWN}\nTAMPERED\n`, proj: '# proj\nP\n' },
      hashes: { [OWN]: 'f'.repeat(64), proj: '0'.repeat(64) },
    },
    async () => {
      const r = await block({ bundledDir: dir });
      const p = parse(r.text);
      assert.deepEqual(p.injected, [{ key: OWN, source: 'bundled', hash: sha(own).slice(0, 8) }]);
      assert.deepEqual(p.pointer, ['proj']);
      assert.ok(r.text.includes('own bundled') && !r.text.includes('TAMPERED'));
    },
  );
});

test('T5: a served hash that is an older manifest hash gives the bundled copy', async () => {
  const oldBody = `# ${OWN}\nold shipped text\n`;
  const newBody = `# ${OWN}\nnew shipped text\n`;
  const dir = bundledDir({ [OWN]: [oldBody, newBody] });
  await withServer({ bodies: { [OWN]: oldBody } }, async () => {
    const r = await block({ bundledDir: dir });
    assert.deepEqual(parse(r.text).injected, [{ key: OWN, source: 'bundled', hash: sha(newBody).slice(0, 8) }]);
    assert.ok(r.text.includes('new shipped text') && !r.text.includes('old shipped text'));
  });
});

test('T6: a served customised hash for a bundled key gives the served copy', async () => {
  const dir = bundledDir({ [OWN]: [`# ${OWN}\nshipped\n`] });
  const custom = `# ${OWN}\nthe project edited this\n`;
  await withServer({ bodies: { [OWN]: custom } }, async () => {
    const r = await block({ bundledDir: dir });
    assert.deepEqual(parse(r.text).injected, [{ key: OWN, source: 'served', hash: sha(custom).slice(0, 8) }]);
    assert.ok(r.text.includes('the project edited this') && !r.text.includes('shipped'));
  });
});

test('T7: not_found sends a project key to Skipped and gives a bundled key its bundled copy', async () => {
  const own = `# ${OWN}\nown\n`;
  const dir = bundledDir({ [OWN]: [own] });
  await withServer({ orchestrator: { rules: ['proj', 'also'] }, bodies: { also: '# also\nA\n' }, notFound: [OWN] }, async () => {
    const r = await block({ bundledDir: dir });
    const p = parse(r.text);
    assert.deepEqual(p.injected.map((i) => [i.key, i.source]), [[OWN, 'bundled'], ['also', 'served']]);
    assert.deepEqual(p.pointer, []);
    assert.deepEqual(skippedOf(p.first), ['orchestrator rule proj not served']);
  });
});

test('T8: an unreachable server and a passed deadline give bundled copies for bundled keys and the pointer line for the rest', async () => {
  const own = `# ${OWN}\nown\n`;
  const dir = bundledDir({ [OWN]: [own] });
  // the deadline: the binding answers, the body read hangs
  await withServer({ orchestrator: { rules: ['proj'] }, bodies: { [OWN]: own, proj: '# proj\nP\n' }, configHang: true }, async () => {
    const r = await block({ bundledDir: dir, budgetMs: 700 });
    const p = parse(r.text);
    assert.deepEqual(p.injected.map((i) => [i.key, i.source]), [[OWN, 'bundled']]);
    assert.deepEqual(p.pointer, ['proj']);
  });
  // unreachable: nothing listens, so the binding is not read either
  const dead = await startServer({});
  const deadUrl = dead.url;
  await stop(dead);
  process.env.TASK_ORCHESTRATOR_API_URL = deadUrl;
  try {
    const r = await block({ bundledDir: dir });
    assert.deepEqual(parse(r.text).injected.map((i) => [i.key, i.source]), [[OWN, 'bundled']]);
    assert.ok(r.text.split('\n')[0].endsWith(NOT_READ));
  } finally {
    delete process.env.TASK_ORCHESTRATOR_API_URL;
  }
});

test('T23: a server without orchestratorBinding gives the protocol text from the served copy plus the not-read sentence', async () => {
  const dir = bundledDir({ [OWN]: [`# ${OWN}\nshipped\n`] });
  const custom = `# ${OWN}\nserved variant\n`;
  await withServer({ features: ['seats'], orchestrator: { rules: ['ignored'] }, bodies: { [OWN]: custom, ignored: '# ignored\nX\n' } }, async () => {
    const r = await block({ bundledDir: dir });
    assert.deepEqual(parse(r.text).injected, [{ key: OWN, source: 'served', hash: sha(custom).slice(0, 8) }]);
    assert.ok(r.text.split('\n')[0].endsWith(NOT_READ));
    assert.ok(!r.text.includes('ignored'));
  });
});

// ---- AC3: the ceiling ------------------------------------------------------------------------------------------------

const BOUND = ['check-remote-first', 'feature-closure', 'orchestration-discipline', 'trait-selection', 'live-checks', 'contract-change-sweep'];
const SIZES = { 'trait-selection': 839, 'live-checks': 3364, 'contract-change-sweep': 1019 };
function servedSet() {
  const bodies = { [OWN]: bundledBody(OWN) };
  for (const k of BOUND) bodies[k] = k in SIZES ? filler(k, SIZES[k]) : bundledBody(k);
  return bodies;
}

test('T10: the measured bodies give text exactly [protocol key, check-remote-first, feature-closure, orchestration-discipline] and the other three keys on the pointer line, in order, also with a 277-character reserve', async () => {
  await withServer({ orchestrator: { rules: BOUND, skills: ['contract-change-sweep'] }, bodies: servedSet() }, async () => {
    const r = await block();
    const p = parse(r.text);
    assert.deepEqual(p.injected.map((i) => i.key), [OWN, 'check-remote-first', 'feature-closure', 'orchestration-discipline']);
    assert.deepEqual(p.pointer, BOUND.slice(3));
    assert.ok(r.text.length <= 9000, `length ${r.text.length}`);
    assert.ok(p.first.includes(`${SKILLS_HEAD}contract-change-sweep.`));
    // The subagent hook reserves its helper line (127 here) and the plan keeps a 150 margin: the same four still fit.
    const w = await block({}, { reserve: 277 });
    assert.deepEqual(parse(w.text).injected.map((i) => i.key), [OWN, 'check-remote-first', 'feature-closure', 'orchestration-discipline']);
    assert.ok(w.text.length + 277 <= 9000, `length ${w.text.length} + 277`);
  });
});

test('T11: nine 16,384-byte bodies give no text, every key on the pointer line, and at most 9,000 characters', async () => {
  const keys = ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8'];
  const bodies = { [OWN]: filler(OWN, 16384) };
  for (const k of keys) bodies[k] = filler(k, 16384);
  await withServer({ orchestrator: { rules: keys }, bodies }, async () => {
    const r = await block();
    const p = parse(r.text);
    assert.deepEqual(p.injected, []);
    assert.deepEqual(p.pointer, [OWN, ...keys]);
    assert.equal(r.text, `ORCHESTRATOR RULES: as this session's orchestrator, ${FETCH.replace('Fetch', 'fetch')}${[OWN, ...keys].join(', ')}.`);
    assert.ok(r.text.length <= 9000);
  });
});

test('T12: the SubagentStart render, with its Run helper line reserved, stays at or under 9,000 characters', async () => {
  const keys = ['k1', 'k2'];
  await withServer({ orchestrator: { rules: keys }, bodies: { [OWN]: filler(OWN, 4000), k1: filler('k1', 4000), k2: filler('k2', 750) } }, async () => {
    const plan = await resolveOrchestratorRuleText({ rootId: ROOT });
    const helper = `\nRun helper: ${'x'.repeat(100)}`;
    const free = renderOrchestratorBlock(plan);
    const reserved = renderOrchestratorBlock(plan, { reserve: helper.length });
    assert.ok(free.text.length > 9000 - helper.length, 'fixture: the helper line is what tips it over');
    assert.ok(free.text.length <= 9000);
    assert.ok(reserved.text.length + helper.length <= 9000, `length ${reserved.text.length}`);
    assert.ok(reserved.injected.length < free.injected.length);
  });
});

// ---- the coordinator's pins -------------------------------------------------------------------------------------------

test('pin 1: the protocol key is first and never truncated, bound rules follow in declared order, each whole or on the pointer line', async () => {
  const own = filler(OWN, 3000);
  const dir = bundledDir({ [OWN]: [own] });
  const bodies = { [OWN]: own, r1: filler('r1', 3000), r2: filler('r2', 4000), r3: filler('r3', 500) };
  await withServer({ orchestrator: { rules: ['r1', 'r2', 'r3'] }, bodies }, async () => {
    const r = await block({ bundledDir: dir });
    const p = parse(r.text);
    assert.equal(p.injected[0].key, OWN);
    // r1 fits, r2 crosses the ceiling, so r2 and the later r3 are pointer (prefix, not first-fit)
    assert.deepEqual(p.injected.map((i) => i.key), [OWN, 'r1']);
    assert.deepEqual(p.pointer, ['r2', 'r3']);
    for (const k of [OWN, 'r1']) assert.ok(r.text.includes(bodies[k].trimEnd()), `${k} is whole`);
    for (const k of ['r2', 'r3']) assert.ok(!r.text.includes(`# ${k}\n`), `${k} is not cut in`);
    assert.ok(r.text.length <= 9000);
  });
  // a protocol key over the ceiling is never cut: no text at all
  const big = { [OWN]: filler(OWN, 16000), r1: '# r1\nsmall\n' };
  await withServer({ orchestrator: { rules: ['r1'] }, bodies: big }, async () => {
    const r = await block();
    assert.deepEqual(parse(r.text).injected, []);
    assert.deepEqual(parse(r.text).pointer, [OWN, 'r1']);
    assert.ok(!r.text.includes('filler line'));
  });
});

test('pin 2: the pointer line lists exactly the keys that were not injected; none is in both and none is lost but the Skipped ones', async () => {
  const own = filler(OWN, 2500);
  const dir = bundledDir({ [OWN]: [own] });
  const bodies = { [OWN]: own, r1: filler('r1', 3000), r2: filler('r2', 3500), r3: filler('r3', 400), r4: filler('r4', 400), r5: filler('r5', 300) };
  // r4 is unserved (not_found), r5 has a bad hash (transient-like), r2 crosses the ceiling
  await withServer({ orchestrator: { rules: ['r1', 'r2', 'r3', 'r4', 'r5', 'gone'] }, bodies, notFound: ['r4'], hashes: { r5: '0'.repeat(64) } }, async () => {
    const r = await block({ bundledDir: dir });
    const p = parse(r.text);
    const injected = p.injected.map((i) => i.key);
    const skipped = skippedOf(p.first).map((s) => s.match(/^orchestrator rule (\S+) not served$/)?.[1]).filter(Boolean);
    assert.deepEqual(skipped.sort(), ['gone', 'r4']);
    const all = [OWN, 'r1', 'r2', 'r3', 'r4', 'r5', 'gone'];
    for (const k of all) {
      const places = [injected.includes(k), p.pointer.includes(k), skipped.includes(k)].filter(Boolean).length;
      assert.equal(places, 1, `${k} is in exactly one place`);
    }
    assert.deepEqual([...injected, ...p.pointer, ...skipped].sort(), [...all].sort());
    assert.deepEqual(p.pointer, ['r2', 'r3', 'r5'], 'set order kept; r3 follows the overflowing r2');
  });
});

test('pin 3: a block of exactly 9,000 characters fits and one of 9,001 sends the rule to the pointer line', async () => {
  const own = filler(OWN, 1500);
  const dir = bundledDir({ [OWN]: [own] });
  await withServer({ orchestrator: { rules: ['edge'] }, bodies: { [OWN]: own, edge: filler('edge', 100) } }, async (s) => {
    const probe = (await block({ bundledDir: dir })).text.length;
    const fit = 100 + (9000 - probe);
    s.state.bodies.edge = filler('edge', fit);
    const at9000 = await block({ bundledDir: dir });
    assert.equal(at9000.text.length, 9000);
    assert.deepEqual(parse(at9000.text).injected.map((i) => i.key), [OWN, 'edge']);
    assert.deepEqual(parse(at9000.text).pointer, []);
    s.state.bodies.edge = filler('edge', fit + 1);
    const over = await block({ bundledDir: dir });
    assert.deepEqual(parse(over.text).injected.map((i) => i.key), [OWN]);
    assert.deepEqual(parse(over.text).pointer, ['edge']);
    assert.ok(over.text.length <= 9000);
    // one character reserved pushes the 9,000-character block out: the margin is exact
    s.state.bodies.edge = filler('edge', fit);
    const reserved = renderOrchestratorBlock(await resolveOrchestratorRuleText({ rootId: ROOT, bundledDir: dir }), { reserve: 1 });
    assert.deepEqual(parse(reserved.text).injected.map((i) => i.key), [OWN], 'reserving one character pushes the 9,000-character block out');
  });
});

// ---- hook level -----------------------------------------------------------------------------------------------------

function project(extraConfig = '', rootLine = `  rootId: ${ROOT}\n`) {
  const dir = tmp('to-orch-rules-');
  mkdirSync(join(dir, '.taskorchestrator'), { recursive: true });
  writeFileSync(join(dir, '.taskorchestrator', 'config.yaml'), `project:\n${rootLine}  name: "Bound"\n${extraConfig}`, 'utf8');
  return dir;
}
const sanitize = (v) => String(v).replace(/[^a-zA-Z0-9-]/g, '_');
const markerOf = (temp, sid, name) => join(temp, 'task-orchestrator', sanitize(sid), `${name}.json`);

// -> {out, temp}: the hook's stdout (parsed) and the temp dir it wrote its markers to.
function runScript(script, dir, { apiUrl = '', input = '{"session_id":"s-orch"}', env = {}, plant = [] } = {}) {
  const home = tmp('to-orch-home-');
  const temp = tmp('to-orch-tmp-');
  for (const [sid, name] of plant) {
    const p = markerOf(temp, sid, name);
    mkdirSync(join(temp, 'task-orchestrator', sanitize(sid)), { recursive: true });
    writeFileSync(p, '');
  }
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script], {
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
        TASK_ORCHESTRATOR_MODE: '',
        ...env,
      },
      cwd: dir,
    });
    let out = '';
    child.stdout.on('data', (c) => (out += c));
    child.on('close', () => resolve({ out: out.trim() === '' ? {} : JSON.parse(out), raw: out, temp }));
    child.stdin.end(input);
  });
}
const ctxOf = (r) => r.out.hookSpecificOutput?.additionalContext ?? '';
const SERVED = () => ({ orchestrator: { rules: ['a'] }, bodies: { [OWN]: bundledBody(OWN), a: '# a\nA text\n' } });

test('AC4: hooks-config registers orchestrator-rules.mjs in the empty-matcher SessionStart group with timeout 5; session-start no longer resolves the line', () => {
  const cfg = JSON.parse(readFileSync(HOOKS_CONFIG, 'utf8'));
  const group = cfg.hooks.SessionStart.find((g) => g.matcher === '');
  const entry = group.hooks.find((h) => h.command.includes('orchestrator-rules.mjs'));
  assert.ok(entry, 'registered');
  assert.equal(entry.timeout, 5);
  assert.ok(!/orchestrator-binding|resolveOrchestratorLine|ORCHESTRATOR (RULES|SKILLS)/.test(readFileSync(SESSION_START, 'utf8')), 'session-start.mjs holds no orchestrator line code');
});

test('T13: a compact source gives the same block as a startup source', async () => {
  const s = await startServer(SERVED());
  try {
    const a = await runScript(HOOK, project(), { apiUrl: s.url, input: '{"session_id":"s-orch","source":"startup"}' });
    const b = await runScript(HOOK, project(), { apiUrl: s.url, input: '{"session_id":"s-orch","source":"compact"}' });
    assert.ok(ctxOf(a).startsWith(HEAD), ctxOf(a).slice(0, 200));
    assert.equal(ctxOf(b), ctxOf(a));
    assert.ok(ctxOf(a).includes('# a\nA text'));
    assert.equal(a.out.hookSpecificOutput.hookEventName, 'SessionStart');
  } finally {
    await stop(s);
  }
});

test('the mechanics skills lead the skills line at startup and after compaction, once each, ahead of the bound skills', async () => {
  const opts = SERVED();
  opts.orchestrator.skills = ['house-style', 'task-orchestrator:schema-workflow'];
  const s = await startServer(opts);
  try {
    for (const source of ['startup', 'resume', 'clear', 'compact']) {
      const r = await runScript(HOOK, project(), { apiUrl: s.url, input: JSON.stringify({ session_id: 's-orch', source }) });
      assert.ok(ctxOf(r).split('\n')[0].includes(`${SKILLS_HEAD}task-orchestrator:breakdown, task-orchestrator:schema-workflow, house-style.`), source);
    }
    // the marker the SubagentStart hook reads keeps the binding only
    const r = await runScript(HOOK, project(), { apiUrl: s.url });
    const cache = JSON.parse(readFileSync(markerOf(r.temp, 's-orch', 'orchestrator-rules'), 'utf8'));
    assert.deepEqual(cache.skills, ['house-style', 'task-orchestrator:schema-workflow']);
  } finally {
    await stop(s);
  }
});

test('T9: no REST API gives the bundled protocol text plus the not-read sentence', async () => {
  const r = await runScript(HOOK, project(), { apiUrl: '' });
  const first = ctxOf(r).split('\n')[0];
  assert.equal(first, `${HEAD}${OWN} (bundled ${sha(bundledBody(OWN)).slice(0, 8)}). ${SKILLS_HEAD}task-orchestrator:breakdown, task-orchestrator:schema-workflow.${NOT_READ}`);
  assert.ok(ctxOf(r).endsWith(bundledBody(OWN).trimEnd()));
});

test('T14: SessionStart writes the orchestrator-rules marker with rootId, config fingerprint and the entries', async () => {
  const dir = project();
  const s = await startServer(SERVED());
  try {
    const r = await runScript(HOOK, dir, { apiUrl: s.url });
    const cache = JSON.parse(readFileSync(markerOf(r.temp, 's-orch', 'orchestrator-rules'), 'utf8'));
    assert.equal(cache.v, 1);
    assert.equal(cache.rootId, ROOT);
    assert.equal(cache.configFingerprint, sha(lf(readFileSync(join(dir, '.taskorchestrator', 'config.yaml'), 'utf8'))));
    assert.deepEqual(cache.rules.map((e) => e.key), [OWN, 'a']);
    assert.equal(cache.rules[1].body, '# a\nA text\n');
    assert.equal(cache.rules[1].source, 'served');
    assert.equal(cache.rules[1].hash, sha('# a\nA text\n'));
    assert.equal(typeof cache.writtenAt, 'string');
  } finally {
    await stop(s);
  }
});

test('T15: a director marker gives no additionalContext and the marker is still written', async () => {
  const s = await startServer(SERVED());
  try {
    const r = await runScript(HOOK, project(), { apiUrl: s.url, plant: [['s-orch', 'director']] });
    assert.equal(ctxOf(r), '');
    assert.ok(existsSync(markerOf(r.temp, 's-orch', 'orchestrator-rules')));
  } finally {
    await stop(s);
  }
});

test('T16: SessionStart agent_type task-orchestrator:director gives the same as T15; near-misses are not the director', async () => {
  assert.equal(isDirectorAgentType('director'), true);
  assert.equal(isDirectorAgentType('task-orchestrator:director'), true);
  for (const t of ['director-helper', 'Director', 'task-orchestrator:director-x', 'redirector', '', undefined, null]) assert.equal(isDirectorAgentType(t), false, String(t));
  const s = await startServer(SERVED());
  try {
    const r = await runScript(HOOK, project(), { apiUrl: s.url, input: '{"session_id":"s-orch","agent_type":"task-orchestrator:director"}' });
    assert.equal(ctxOf(r), '');
    assert.ok(existsSync(markerOf(r.temp, 's-orch', 'orchestrator-rules')));
    for (const t of ['director-helper', 'Director']) {
      const n = await runScript(HOOK, project(), { apiUrl: s.url, input: JSON.stringify({ session_id: 's-orch', agent_type: t }) });
      assert.ok(ctxOf(n).startsWith(HEAD), t);
    }
  } finally {
    await stop(s);
  }
});

test('T17: a headless iteration, a subagent, a knowledge config, no project.rootId and no config give no output and no marker', async () => {
  const s = await startServer(SERVED());
  try {
    const noRoot = () => project('', '');
    const cases = [
      ['headless', project(), { env: { TASK_ORCHESTRATOR_MODE: 'headless-iteration' } }],
      ['subagent', project(), { input: '{"session_id":"s-orch","agent_id":"a1"}' }],
      ['knowledge', project('work_item_schemas:\n  note:\n    lifecycle: none\n'), {}],
      ['no rootId', noRoot(), {}],
      ['no config', tmp('to-orch-none-'), {}],
    ];
    for (const [name, dir, opts] of cases) {
      const before = s.hits.length;
      const r = await runScript(HOOK, dir, { apiUrl: s.url, ...opts });
      assert.equal(ctxOf(r), '', name);
      assert.ok(!existsSync(markerOf(r.temp, 's-orch', 'orchestrator-rules')), `${name}: no marker`);
      assert.equal(s.hits.length, before, `${name}: no request`);
    }
    // control: the same fake and config, unsuppressed, does answer
    const ok = await runScript(HOOK, project(), { apiUrl: s.url });
    assert.ok(ctxOf(ok).startsWith(HEAD));
  } finally {
    await stop(s);
  }
});

test('AC4: session-start makes no items_read or config request and emits no ORCHESTRATOR text', async () => {
  const s = await startServer(SERVED());
  try {
    const r = await runScript(SESSION_START, project(), { apiUrl: s.url });
    assert.ok(!ctxOf(r).includes('ORCHESTRATOR'));
    assert.deepEqual(s.hits.filter((h) => /\/ops\/(items_read|config)/.test(h)), []);
  } finally {
    await stop(s);
  }
});
