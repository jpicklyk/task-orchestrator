import './hermetic-claude-config.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOOK = fileURLToPath(new URL('../dispatch-hint.mjs', import.meta.url));
const HOOKS_CONFIG = fileURLToPath(new URL('../hooks-config.json', import.meta.url));

const tracked = [];
function tmp(prefix) {
  const d = mkdtempSync(join(tmpdir(), prefix));
  tracked.push(d);
  return d;
}
after(() => {
  for (const d of tracked) rmSync(d, { recursive: true, force: true });
});

function writeConfig(dir, content) {
  const cfgDir = join(dir, '.taskorchestrator');
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(join(cfgDir, 'config.yaml'), content, 'utf-8');
}

function run(config, stdin, extraEnv = {}) {
  const dir = tmp('to-dispatch-hint-');
  if (config !== null) writeConfig(dir, config);
  const toHome = tmp('to-dispatch-hint-home-');
  const tmpDir = tmp('to-dispatch-hint-tmp-');
  const r = spawnSync(process.execPath, [HOOK], {
    env: {
      ...process.env,
      AGENT_CONFIG_DIR: dir,
      HOME: dir,
      USERPROFILE: dir,
      CLAUDE_CONFIG_DIR: '',
      TASK_ORCHESTRATOR_HOME: toHome,
      TASK_ORCHESTRATOR_MODE: '',
      TEMP: tmpDir,
      TMP: tmpDir,
      TMPDIR: tmpDir,
      ...extraEnv,
    },
    encoding: 'utf-8',
    cwd: dir,
    input: typeof stdin === 'string' ? stdin : JSON.stringify(stdin),
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

const BASE = 'project:\n  rootId: 11111111-1111-1111-1111-111111111111\n';
const TOOL = 'mcp__mcp-task-orchestrator__advance';
const A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const D = 'dddddddd-dddd-dddd-dddd-dddddddddddd';

const call = (results, extra = {}) => ({
  tool_name: TOOL,
  tool_input: { ops: results.map((r) => ({ op: 'transition', itemId: r.itemId, trigger: 'start' })) },
  tool_response: {
    content: [{ type: 'text', text: 'ok' }],
    structuredContent: {
      ok: true,
      data: { results, summary: { ok: results.length, failed: 0 } },
      meta: { reqId: 'r1' },
    },
  },
  ...extra,
});
const ok = (itemId, newRole, dispatch) => ({
  ok: true,
  itemId,
  newRole,
  ...(dispatch ? { dispatch } : {}),
});

function ctx(out) {
  assert.equal(out.hookSpecificOutput.hookEventName, 'PostToolUse');
  return out.hookSpecificOutput.additionalContext;
}

test('single work transition with agent+model -> one line', () => {
  const out = run(BASE, call([ok(A, 'work', { agent: 'task-orchestrator:implementer', model: 'sonnet' })]));
  assert.equal(
    ctx(out),
    `↳ ${A} now in work; dispatch profile: agent=task-orchestrator:implementer model=sonnet effort=class default - pass model and effort explicitly`,
  );
});

test('batch -> only work and review lines, in result order', () => {
  const out = run(
    BASE,
    call([
      ok(A, 'work', { agent: 'x', model: 'haiku' }),
      ok(B, 'terminal'),
      ok(C, 'review', { agent: 'y' }),
      ok(D, 'queue'),
    ]),
  );
  const lines = ctx(out).split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].includes(A) && lines[0].includes('now in work'));
  assert.ok(lines[1].includes(C) && lines[1].includes('now in review'));
});

test('terminal-only -> {}', () => {
  assert.deepEqual(run(BASE, call([ok(A, 'terminal')])), {});
});

test('S4: an ok:false result element and a tool-level error envelope -> {}', () => {
  const failed = { ok: false, error: { code: 'gate_blocked', kind: 'permanent', message: 'missing notes' } };
  assert.deepEqual(run(BASE, call([failed])), {});
  const errResp = {
    tool_name: TOOL,
    tool_response: {
      content: [{ type: 'text', text: 'boom' }],
      isError: true,
      structuredContent: { ok: false, error: { code: 'internal', kind: 'permanent', message: 'boom' } },
    },
  };
  assert.deepEqual(run(BASE, errResp), {});
});

test('S4: ok:true element whose newRole is queue or terminal, or that has no string itemId, -> {}', () => {
  assert.deepEqual(run(BASE, call([ok(A, 'queue')])), {});
  assert.deepEqual(run(BASE, call([ok(A, 'terminal')])), {});
  assert.deepEqual(run(BASE, call([{ ok: true, newRole: 'work', dispatch: { agent: 'x' } }])), {});
  assert.deepEqual(run(BASE, call([{ ok: true, itemId: 42, newRole: 'work' }])), {});
});

test('S4: a mixed batch keeps only the ok:true work/review elements, in result order', () => {
  const failed = { ok: false, error: { code: 'not_claim_holder', kind: 'permanent', message: 'm' } };
  const out = run(BASE, call([failed, ok(A, 'work', { agent: 'x', model: 'haiku' }), failed, ok(B, 'review', { agent: 'y' })]));
  const lines = ctx(out).split(String.fromCharCode(10));
  assert.equal(lines.length, 2);
  assert.ok(lines[0].includes(A) && lines[0].includes('now in work'));
  assert.ok(lines[1].includes(B) && lines[1].includes('now in review'));
});

test('S4: a partial_failure envelope (top-level ok:false) still hints the ok:true work element', () => {
  const resp = {
    tool_name: TOOL,
    tool_input: { ops: [{ op: 'transition', itemId: A, trigger: 'start' }, { op: 'transition', itemId: B, trigger: 'start' }] },
    tool_response: {
      structuredContent: {
        ok: false,
        error: { code: 'partial_failure', kind: 'permanent', message: '1 of 2 failed' },
        data: {
          results: [
            ok(A, 'work', { agent: 'x', model: 'sonnet' }),
            { ok: false, error: { code: 'not_found', kind: 'permanent', message: 'gone' } },
          ],
          summary: { ok: 1, failed: 1 },
        },
      },
    },
  };
  const lines = ctx(run(BASE, resp)).split(String.fromCharCode(10));
  assert.equal(lines.length, 1);
  assert.ok(lines[0].includes(A) && lines[0].includes('now in work'));
});

test('S4 probe: results absent, null or [] -> {}', () => {
  const mk = (data) => ({
    tool_name: TOOL,
    tool_input: { ops: [{ op: 'transition', itemId: A, trigger: 'start' }] },
    tool_response: { structuredContent: { ok: true, data } },
  });
  assert.deepEqual(run(BASE, mk({})), {});
  assert.deepEqual(run(BASE, mk({ results: null })), {});
  assert.deepEqual(run(BASE, mk({ results: [] })), {});
  assert.deepEqual(run(BASE, mk(undefined)), {});
});

test('no dispatch key -> agent=none and mode-aware model fallback', () => {
  const wf = ctx(run(BASE, call([ok(A, 'work')])));
  assert.match(wf, /agent=none model=class default effort=class default - pass model and effort explicitly$/);
  const sc = ctx(run(`${BASE}extensions:\n  claude-code:\n    orchestration:\n      mode: schema\n`, call([ok(A, 'work')])));
  assert.match(sc, /agent=none model=unset effort=unset - pass model and effort explicitly$/);
  assert.ok(!sc.includes('class default'));
});

test('effort is always shown: the profile value, else the mode-aware fallback', () => {
  const withE = ctx(run(BASE, call([ok(A, 'review', { agent: 'r', model: 'opus', effort: 'high' })])));
  assert.match(withE, /model=opus effort=high - pass model and effort explicitly$/);
  const without = ctx(run(BASE, call([ok(A, 'review', { agent: 'r', model: 'opus' })])));
  assert.match(without, /model=opus effort=class default - pass model and effort explicitly$/);
});

test('mode off, headless, no config -> {}', () => {
  const c = call([ok(A, 'work')]);
  assert.deepEqual(run(`${BASE}extensions:\n  claude-code:\n    orchestration:\n      mode: off\n`, c), {});
  assert.deepEqual(run(BASE, c, { TASK_ORCHESTRATOR_MODE: 'headless-iteration' }), {});
  assert.deepEqual(run(null, c), {});
});

test('agent_id present (subagent/seat) -> {}', () => {
  assert.deepEqual(run(BASE, call([ok(A, 'work')], { agent_id: 'agent-123' })), {});
});

test('malformed stdin and non-JSON content-only response -> {}', () => {
  assert.deepEqual(run(BASE, 'not json'), {});
  assert.deepEqual(run(BASE, ''), {});
  const textOnly = {
    tool_name: TOOL,
    tool_response: { content: [{ type: 'text', text: 'Transitioned 1 item(s)' }] },
  };
  assert.deepEqual(run(BASE, textOnly), {});
});

test('S4: tools other than advance -> {} (the 3.x advance_item name, other casing, other tools)', () => {
  const c = call([ok(A, 'work', { agent: 'x' })]);
  assert.deepEqual(run(BASE, { ...c, tool_name: 'mcp__mcp-task-orchestrator__advance_item' }), {});
  assert.deepEqual(run(BASE, { ...c, tool_name: 'mcp__mcp-task-orchestrator__Advance' }), {});
  assert.deepEqual(run(BASE, { ...c, tool_name: 'mcp__mcp-task-orchestrator__notes_write' }), {});
  assert.ok(ctx(run(BASE, c)).includes(A), 'the same payload under the advance tool name does hint');
});

test('S11: a 3.x {success} payload hints nothing; the legacy-shape warning is emitted once per session, then {}', () => {
  const legacyResp = (sessionId) => ({
    tool_name: TOOL,
    session_id: sessionId,
    tool_input: { ops: [{ op: 'transition', itemId: A, trigger: 'start' }] },
    tool_response: {
      content: [{ type: 'text', text: 'Transitioned 1 item(s)' }],
      structuredContent: {
        success: true,
        message: 'Transitioned 1 item(s)',
        data: { results: [{ itemId: A, newRole: 'work', applied: true, dispatch: { agent: 'x' } }] },
      },
    },
  });
  const shared = tmp('to-dispatch-hint-shared-');
  const env = { TEMP: shared, TMP: shared, TMPDIR: shared };
  const first = run(BASE, legacyResp('sess-legacy-dh'), env);
  assert.equal(first.hookSpecificOutput, undefined, 'no dispatch line from a legacy payload');
  assert.equal(typeof first.systemMessage, 'string');
  assert.ok(first.systemMessage.length > 0);
  assert.ok(!first.systemMessage.includes(A));
  assert.deepEqual(run(BASE, legacyResp('sess-legacy-dh'), env), {});
  // a different session gets its own warning
  const other = run(BASE, legacyResp('sess-legacy-dh-2'), env);
  assert.equal(typeof other.systemMessage, 'string');
});

test('hooks-config registers a PostToolUse advance group running dispatch-hint', () => {
  const cfg = JSON.parse(readFileSync(HOOKS_CONFIG, 'utf-8'));
  const groups = cfg.hooks.PostToolUse.filter((g) => g.matcher === '^mcp__.*task-orchestrator.*__advance$');
  assert.ok(groups.some((g) => g.hooks.some((h) => /dispatch-hint\.mjs/.test(h.command))));
  const n = (JSON.stringify(cfg).match(/dispatch-hint\.mjs/g) || []).length;
  assert.equal(n, 1);
});

// ---- 0024: the hint names the phase owner's seat dispatch from the item's served schema ---------------------

function startSchemaStub(schemas) {
  return new Promise((resolveListen) => {
    const requests = [];
    const server = createServer((req, res) => {
      let raw = '';
      req.on('data', (d) => { raw += d; });
      req.on('end', () => {
        let body = {};
        try { body = JSON.parse(raw); } catch { body = {}; }
        requests.push({ url: req.url, body });
        const data = req.method === 'POST' && req.url === '/api/v1/ops/items_read' && body.select === 'schema' ? schemas[body.itemId] : undefined;
        if (data === undefined) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: { code: 'not_found', kind: 'permanent', message: 'no item' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, data, meta: { reqId: 'r2' } }));
      });
    });
    server.requests = requests;
    server.listen(0, '127.0.0.1', () => resolveListen(server));
  });
}

// The stub answers on this process's event loop, so the hook runs through an async spawn.
function runAsync(config, stdin, apiUrl) {
  const dir = tmp('to-dispatch-hint-');
  writeConfig(dir, config);
  const toHome = tmp('to-dispatch-hint-home-');
  const tmpDir = tmp('to-dispatch-hint-tmp-');
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [HOOK], {
      env: {
        ...process.env, AGENT_CONFIG_DIR: dir, HOME: dir, USERPROFILE: dir, CLAUDE_CONFIG_DIR: '', TASK_ORCHESTRATOR_HOME: toHome,
        TASK_ORCHESTRATOR_MODE: '', TEMP: tmpDir, TMP: tmpDir, TMPDIR: tmpDir, TASK_ORCHESTRATOR_API_URL: apiUrl,
      },
      cwd: dir,
    });
    let stdout = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.on('error', rejectRun);
    child.on('close', (status) => {
      assert.equal(status, 0);
      resolveRun(JSON.parse(stdout));
    });
    child.stdin.end(JSON.stringify(stdin));
  });
}

// A story-like type after the delegated trait lost its dispatch block: the agents are on the seats only.
const STORY = {
  seats: [
    { name: 'implementer', phase: 'work', enters: true, agent: 'task-orchestrator:implementer', model: 'sonnet', effort: 'medium' },
    { name: 'test-author', phase: 'work', model: 'sonnet', effort: 'medium' },
    { name: 'reviewer', phase: 'review', agent: 'task-orchestrator:reviewer', model: 'opus', effort: 'high' },
  ],
  dispatch: {},
};

test('0024: work and review lines name the seat that owns the phase with its own agent, model and effort, one schema read per item', async () => {
  const server = await startSchemaStub({ [A]: STORY, [B]: STORY });
  try {
    const out = await runAsync(BASE, call([ok(A, 'work', {}), ok(B, 'review')]), `http://127.0.0.1:${server.address().port}`);
    assert.equal(ctx(out), [
      `↳ ${A} now in work; seat implementer dispatch: agent=task-orchestrator:implementer model=sonnet effort=medium - pass model and effort explicitly`,
      `↳ ${B} now in review; seat reviewer dispatch: agent=task-orchestrator:reviewer model=opus effort=high - pass model and effort explicitly`,
    ].join('\n'));
    assert.ok(!ctx(out).includes('agent=none'));
    assert.equal(server.requests.length, 2);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('0024: the seat entry, then the trait phase dispatch, then the per-seat override, field by field; an unset field reads unset', async () => {
  const schema = {
    seats: [{ name: 'builder', phase: 'work', enters: true, agent: 'x:builder', model: 'sonnet' }],
    dispatch: { work: { model: 'haiku', effort: 'low' } },
    dispatchBySeat: { work: { builder: { model: 'opus' } } },
  };
  const noEffort = { seats: [{ name: 'checker', phase: 'review', model: 'opus' }] };
  const server = await startSchemaStub({ [A]: schema, [B]: noEffort });
  try {
    const out = await runAsync(BASE, call([ok(A, 'work'), ok(B, 'review')]), `http://127.0.0.1:${server.address().port}`);
    assert.equal(ctx(out), [
      `↳ ${A} now in work; seat builder dispatch: agent=x:builder model=opus effort=low - pass model and effort explicitly`,
      `↳ ${B} now in review; seat checker dispatch: agent=none model=opus effort=unset - pass model and effort explicitly`,
    ].join('\n'));
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('0024: a failed schema read or a schema with no seat for the phase falls back to the trait-level profile line', async () => {
  const server = await startSchemaStub({ [B]: { seats: [{ name: 'planner', phase: 'queue', model: 'opus', effort: 'high' }] } });
  try {
    const out = await runAsync(BASE, call([ok(A, 'work', { agent: 'a:impl', model: 'sonnet' }), ok(B, 'review')]), `http://127.0.0.1:${server.address().port}`);
    assert.equal(ctx(out), [
      `↳ ${A} now in work; dispatch profile: agent=a:impl model=sonnet effort=class default - pass model and effort explicitly`,
      `↳ ${B} now in review; dispatch profile: agent=none model=class default effort=class default - pass model and effort explicitly`,
    ].join('\n'));
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('0024: the trait phase dispatch reaches a work owner only when it enters the phase, and every review seat', async () => {
  const schema = (enters) => ({
    seats: [{ name: 'w', phase: 'work', ...(enters ? { enters: true } : {}), model: 'sonnet', effort: 'low' }, { name: 'r', phase: 'review', model: 'opus', effort: 'high' }],
    dispatch: { work: { model: 'haiku' }, review: { agent: 'x:reviewer' } },
  })
  const server = await startSchemaStub({ [A]: schema(false), [B]: schema(true) })
  try {
    const out = await runAsync(BASE, call([ok(A, 'work'), ok(B, 'work'), ok(A, 'review')]), `http://127.0.0.1:${server.address().port}`)
    const lines = ctx(out).split(String.fromCharCode(10))
    assert.match(lines[0], /seat w dispatch: agent=none model=sonnet effort=low/)
    assert.match(lines[1], /seat w dispatch: agent=none model=haiku effort=low/)
    assert.match(lines[2], /seat r dispatch: agent=x:reviewer model=opus effort=high/)
  } finally {
    await new Promise((r) => server.close(r))
  }
})
