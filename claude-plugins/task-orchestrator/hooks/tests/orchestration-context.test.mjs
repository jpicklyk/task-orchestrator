// Tests for hooks/orchestration-context.mjs (item 8cd79bc0, scenarios S4 and S5 of the frozen test-plan).
// The hook is a stdin-driven script, so every case runs it as a child process.
//
// Oracles (never "what the hook prints today"):
//   - S4 gating, task-scope AC5/AC3: gates in order, each answering `{}`: suppression (headless, then
//     subagent via stdin agent_id, then director marker), then no located config, then mode `off`.
//     Config is read per fire (a hot-reloaded config.yaml changes the next fire). Plugin keys live under
//     extensions.claude-code; a top-level `orchestration:` is ignored.
//   - S5 content, task-scope AC5/AC9 and the carry-ins: no bare 3.x tool names; advance `transition`
//     `start` by the entry seat only; `seatToken` top-level; `resource_unavailable` transient with
//     `retryAfterMs`; blocked items carry `blockedReason` (`awaiting_decision` + `decisionId`, decisions
//     via `decisions_write` `raise`); `items_write` `create_tree`; `items_read` `context`; cascade lifecycle
//     rules (auto parents only; a parent in review is never cascaded, reported `review-pending`; blocked
//     items never move); last numbered principle is the one-line pointer to the rule `feature-closure`; at least one fenced
//     to-call block and every block passes checkToCall against the tool catalog; each variant < 9000 chars.
//   - tool names and arg shapes: hooks/lib/tool-catalog.json and current/docs/api-reference.md.

import './hermetic-claude-config.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { directorMarkerPath } from '../execution-mode.mjs';
import { RETIRED_3X_TOOLS, parseToCallBlocks, checkToCall } from '../../scripts/lib/contract-checks.mjs';

const HOOK = fileURLToPath(new URL('../orchestration-context.mjs', import.meta.url));
const HOOKS_CONFIG = fileURLToPath(new URL('../hooks-config.json', import.meta.url));
const CATALOG = JSON.parse(readFileSync(fileURLToPath(new URL('../lib/tool-catalog.json', import.meta.url)), 'utf-8'));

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

// A hermetic fixture: its own project dir, user home and temp root (the marker root follows TEMP).
function fixture(config) {
  const fx = { dir: tmp('to-orch-ctx-'), toHome: tmp('to-orch-ctx-home-'), tmpDir: tmp('to-orch-ctx-tmp-') };
  if (config !== null && config !== undefined) writeConfig(fx.dir, config);
  return fx;
}

// Plant a director marker where the hook (running with this fixture's TEMP) will look for it.
function plantDirector(fx, sessionId) {
  const saved = {};
  for (const k of ['TMPDIR', 'TEMP', 'TMP']) {
    saved[k] = process.env[k];
    process.env[k] = fx.tmpDir;
  }
  try {
    const p = directorMarkerPath(sessionId);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, '');
  } finally {
    for (const k of Object.keys(saved)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

function exec(fx, stdin, extraEnv = {}) {
  const r = spawnSync(process.execPath, [HOOK], {
    env: {
      ...process.env,
      AGENT_CONFIG_DIR: fx.dir,
      HOME: fx.dir,
      USERPROFILE: fx.dir,
      CLAUDE_CONFIG_DIR: '',
      TASK_ORCHESTRATOR_HOME: fx.toHome,
      TASK_ORCHESTRATOR_MODE: '',
      CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '',
      TEMP: fx.tmpDir,
      TMP: fx.tmpDir,
      TMPDIR: fx.tmpDir,
      ...extraEnv,
    },
    input: stdin === undefined ? '' : typeof stdin === 'string' ? stdin : JSON.stringify(stdin),
    encoding: 'utf-8',
    cwd: fx.dir,
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

function run(config, stdin, extraEnv) {
  return exec(fixture(config), stdin, extraEnv);
}

function ctxOf(out) {
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  const c = out.hookSpecificOutput.additionalContext;
  assert.equal(typeof c, 'string');
  assert.ok(c.length < 9000, `additionalContext too long: ${c.length}`);
  return c;
}

const BASE = 'project:\n  rootId: 11111111-1111-1111-1111-111111111111\n';
const ext = (mode) => `${BASE}extensions:\n  claude-code:\n    steering: ${mode}\n`;
const oldExt = (mode) => `${BASE}extensions:\n  claude-code:\n    orchestration:\n      mode: ${mode}\n`;
const SCHEMA_CFG = ext('schema');
const WORKFLOW_CFG = ext('workflow');

// ---- S4: gating --------------------------------------------------------------------------------

test('S4: no config -> {}', () => {
  assert.deepEqual(run(null, { session_id: 's1' }), {});
  assert.deepEqual(run(null), {});
});

test('S4: headless iteration -> {}, whatever stdin says', () => {
  const env = { TASK_ORCHESTRATOR_MODE: 'headless-iteration' };
  assert.deepEqual(run(BASE, { session_id: 's1' }, env), {});
  assert.deepEqual(run(BASE, '', env), {});
  assert.deepEqual(run(SCHEMA_CFG, { session_id: 's1' }, env), {});
});

test('S4: only the exact headless sentinel suppresses', () => {
  assert.ok(ctxOf(run(BASE, { session_id: 's1' }, { TASK_ORCHESTRATOR_MODE: 'HEADLESS-ITERATION' })).length > 0);
  assert.ok(ctxOf(run(BASE, { session_id: 's1' }, { TASK_ORCHESTRATOR_MODE: 'interactive' })).length > 0);
});

test('S4: a subagent (non-empty agent_id on stdin) gets {} in every mode', () => {
  for (const cfg of [BASE, WORKFLOW_CFG, SCHEMA_CFG]) {
    assert.deepEqual(run(cfg, { session_id: 's1', agent_id: 'agent-7' }), {});
  }
});

test('S4: an empty or non-string agent_id is not a subagent', () => {
  for (const agent_id of ['', 123, null]) {
    ctxOf(run(BASE, { session_id: 's1', agent_id }));
  }
});

test('S4: a director session (marker at directorMarkerPath) gets {}', () => {
  const fx = fixture(BASE);
  plantDirector(fx, 'dir-session');
  assert.deepEqual(exec(fx, { session_id: 'dir-session' }), {});
  // The same fixture without the marker for this session injects, so the marker is what suppressed it.
  ctxOf(exec(fx, { session_id: 'someone-else' }));
});

test('S4: the director gate also holds after /compact (SessionStart source compact) and for every mode', () => {
  for (const cfg of [BASE, SCHEMA_CFG]) {
    const fx = fixture(cfg);
    plantDirector(fx, 'dir-session');
    assert.deepEqual(exec(fx, { session_id: 'dir-session', source: 'compact' }), {});
    assert.deepEqual(exec(fx, { session_id: 'dir-session', source: 'resume' }), {});
  }
});

test('S4: missing, empty, malformed or non-object stdin is a main session and injects', () => {
  for (const stdin of [undefined, '', 'not json', '[]', 'null', '42']) {
    ctxOf(run(BASE, stdin));
  }
});

test('S4: a session_id without a marker, or empty/absent, injects', () => {
  for (const stdin of [{ session_id: 'plain' }, { session_id: '' }, {}, { source: 'startup' }]) {
    ctxOf(run(BASE, stdin));
  }
});

test('S4: steering off, in any case -> {}', () => {
  assert.deepEqual(run(ext('off'), { session_id: 's1' }), {});
  assert.deepEqual(run(ext('OFF'), { session_id: 's1' }), {});
});

test('S4: a top-level orchestration block is ignored - mode off there does NOT silence the hook', () => {
  ctxOf(run(`${BASE}orchestration:\n  mode: off\n`, { session_id: 's1' }));
  ctxOf(run(`${BASE}orchestration: { mode: off }\n`, { session_id: 's1' }));
});

test('S4: the extensions value wins when both placements are present', () => {
  assert.deepEqual(run(`${BASE}orchestration:\n  mode: schema\n${ext('off').slice(BASE.length)}`, { session_id: 's1' }), {});
  const out = ctxOf(run(`${BASE}orchestration:\n  mode: off\n${ext('schema').slice(BASE.length)}`, { session_id: 's1' }));
  assert.match(out, /task-orchestrator:schema-workflow/);
});

test('S4: absent block and invalid mode -> workflow variant', () => {
  assert.match(ctxOf(run(BASE, { session_id: 's1' })), /task-orchestrator:orchestrate/);
  assert.match(ctxOf(run(ext('bogus'), { session_id: 's1' })), /task-orchestrator:orchestrate/);
  assert.equal(ctxOf(run(ext('bogus'), { session_id: 's1' })), ctxOf(run(BASE, { session_id: 's1' })));
});

test('S4: config without project.rootId still injects', () => {
  const cfg = 'extensions:\n  claude-code:\n    steering: workflow\n';
  assert.match(ctxOf(run(cfg, { session_id: 's1' })), /task-orchestrator:orchestrate/);
});

test('S4: schema variant differs: no tier sizing route, but phase-owner dispatch still routes to orchestrate', () => {
  const schema = ctxOf(run(SCHEMA_CFG, { session_id: 's1' }));
  const workflow = ctxOf(run(WORKFLOW_CFG, { session_id: 's1' }));
  assert.match(schema, /task-orchestrator:schema-workflow/);
  assert.ok(!schema.includes('Before sizing or dispatching implementation work'));
  assert.ok(!schema.includes('Direct work you implement yourself'));
  assert.match(schema, /phase owner[^\n]*`task-orchestrator:orchestrate`/);
  assert.match(workflow, /Before sizing or dispatching implementation work \| `task-orchestrator:orchestrate`/);
  assert.notEqual(schema, workflow);
});

test('S4: config is read per fire - editing config.yaml between runs changes the next output', () => {
  const fx = fixture(WORKFLOW_CFG);
  const first = ctxOf(exec(fx, { session_id: 's1' }));
  writeConfig(fx.dir, SCHEMA_CFG);
  const second = ctxOf(exec(fx, { session_id: 's1' }));
  assert.notEqual(first, second);
  assert.match(second, /task-orchestrator:schema-workflow/);
  writeConfig(fx.dir, ext('off'));
  assert.deepEqual(exec(fx, { session_id: 's1' }), {});
  writeConfig(fx.dir, WORKFLOW_CFG);
  assert.equal(ctxOf(exec(fx, { session_id: 's1' })), first);
});

test('S4: replay - the same input twice gives the same output', () => {
  const fx = fixture(SCHEMA_CFG);
  assert.equal(ctxOf(exec(fx, { session_id: 's1' })), ctxOf(exec(fx, { session_id: 's1' })));
});

test('S4: hooks-config.json lists orchestration-context.mjs exactly once in SessionStart', () => {
  const cfg = JSON.parse(readFileSync(HOOKS_CONFIG, 'utf-8'));
  const cmds = cfg.hooks.SessionStart.flatMap((g) => g.hooks.map((h) => h.command));
  assert.equal(cmds.filter((c) => c.includes('orchestration-context.mjs')).length, 1);
  // 8aee9676: director-context.mjs adds one non-catch-all group (matcher compact); no other group may appear.
  assert.equal(cfg.hooks.SessionStart.filter((g) => g.matcher === '').length, 1);
  assert.deepEqual(cfg.hooks.SessionStart.filter((g) => g.matcher !== '').map((g) => g.matcher), ['compact']);
});

// ---- S5: content, both variants ----------------------------------------------------------------

const VARIANTS = [
  ['workflow', WORKFLOW_CFG],
  ['schema', SCHEMA_CFG],
];
const textOf = (cfg) => ctxOf(run(cfg, { session_id: 's1' }));

test('S5: both variants carry the core rules and omit excluded sections', () => {
  for (const [name, cfg] of VARIANTS) {
    const c = textOf(cfg);
    for (const s of ['resource_unavailable', 'orchestration-discipline', 'task-orchestrator:run-wave', 'task-orchestrator:create-item', 'explicitly']) {
      assert.ok(c.includes(s), `${name}: missing ${s}`);
    }
    assert.ok(!c.includes('## Project Scope'), name);
    assert.ok(!c.includes('| Criteria | Tier |'), name);
    assert.ok(!c.includes('GENERATED:tier-classification'), name);
  }
});

test('7fe1ba71 D4: principle 2 points at orchestration-discipline instead of restating its clauses, and keeps the resume and resource_unavailable text', () => {
  const BASE = "**A queue->work `advance` can fail transiently** with `resource_unavailable` (a resource-bearing trait's lease is held elsewhere; `retryAfterMs`, when set, says when) - distinct from a gate block; do not fill more notes or retry immediately, work a different item and retry later. **A blocked item carries `blockedReason`**: `awaiting_decision` with a `decisionId` means a decision is open (raise one with `decisions_write` `raise`). An answer never resumes the item: once `items_read` `context` shows the decision no longer pending, the orchestrator resumes it with one `advance` `transition` with `trigger: \"resume\"`; never while it is pending, and a seat never resumes it.";
  for (const [name, cfg] of VARIANTS) {
    const c = textOf(cfg);
    const at = c.indexOf('**Agent-owned phases**');
    assert.ok(at !== -1, name);
    const para = c.slice(at, c.indexOf(String.fromCharCode(10), at));
    assert.ok(para.includes('orchestration-discipline'), name + ': no pointer to the rule');
    for (const gone of ['orchestrator-confirmation', 'original reviewer', 'Never rewrite']) assert.ok(!para.includes(gone), name + ': still restates ' + gone);
    const from = para.indexOf('**A queue->work');
    const to = para.indexOf('a seat never resumes it.') + 'a seat never resumes it.'.length;
    assert.equal(para.slice(from, to), BASE, name);
  }
});

test('S5: no bare 3.x tool name in either variant (the 4.0 op complete_tree is allowed)', () => {
  const retired = RETIRED_3X_TOOLS.filter((n) => n !== 'complete_tree');
  assert.ok(retired.length >= 16, 'the retired-name list is the 17 names minus complete_tree');
  for (const [name, cfg] of VARIANTS) {
    const c = textOf(cfg);
    for (const tool of retired) {
      assert.ok(!new RegExp('\\b' + tool + '\\b').test(c), `${name}: bare retired name ${tool}`);
    }
  }
});

// Boundary pass 1 (P5): the seat-facing sentences (in-phase and read-only seats never advance, seatToken
// top-level) left the orchestrator core; the protocol rules own them (pinned in subagent-start.test.mjs).
test('S5: 4.0 vocabulary - advance transition start, items_read context, create_tree; no seat-facing protocol', () => {
  for (const [name, cfg] of VARIANTS) {
    const c = textOf(cfg);
    assert.match(c, /`advance`/, name);
    assert.match(c, /`transition`/, name);
    assert.match(c, /trigger: "start"/, name);
    assert.ok(!/seatToken/.test(c), `${name}: seatToken belongs to the protocol rules`);
    assert.ok(!/in-phase and read-only seats never advance/.test(c), name);
    assert.match(c, /`items_read`/, name);
    assert.match(c, /`context`/, name);
    assert.match(c, /`items_write`/, name);
    assert.match(c, /`create_tree`/, name);
  }
});

test('S5: resource_unavailable is transient with retryAfterMs; blocked items carry blockedReason awaiting_decision + decisionId; decisions via decisions_write raise', () => {
  for (const [name, cfg] of VARIANTS) {
    const c = textOf(cfg);
    assert.match(c, /resource_unavailable/, name);
    assert.match(c, /transient/i, name);
    assert.match(c, /retryAfterMs/, name);
    assert.match(c, /blockedReason/, name);
    assert.match(c, /awaiting_decision/, name);
    assert.match(c, /decisionId/, name);
    assert.match(c, /`decisions_write`/, name);
    assert.match(c, /`raise`/, name);
  }
});

test('S5: lifecycle - cascade applies to auto parents only; manual, permanent, none never cascade; review parent is review-pending; blocked never moves', () => {
  for (const [name, cfg] of VARIANTS) {
    const c = textOf(cfg);
    assert.match(c, /cascade/i, name);
    assert.match(c, /\bauto\b/, name);
    assert.match(c, /\bmanual\b/, name);
    assert.match(c, /\bpermanent\b/, name);
    assert.match(c, /\bnone\b/, name);
    assert.match(c, /review-pending/, name);
    // a sentence ties blocked items to the cascade never moving them
    const sentences = c.split(/(?<=[.!?])\s+|\n/);
    assert.ok(sentences.some((s) => /blocked/i.test(s) && /cascade/i.test(s) && /\b(never|not|no)\b/i.test(s)), `${name}: no sentence says a cascade never moves a blocked item`);
    // a sentence ties the review-pending report to a parent in review
    assert.ok(sentences.some((s) => /review-pending/.test(s) && /review/.test(s.replace('review-pending', ''))), `${name}: review-pending is not tied to a parent in review`);
  }
});

test('S5: schema resolution is by type only - no tag resolution wording', () => {
  for (const [name, cfg] of VARIANTS) {
    const c = textOf(cfg);
    assert.ok(!/first matching tag/i.test(c), name);
  }
});

test('S5: no sentence says trait order selects the dispatch model (model-selecting traits outrank delegated whatever the order)', () => {
  for (const [name, cfg] of VARIANTS) {
    const c = textOf(cfg);
    const sentences = c.split(/(?<=[.!?])\s+|\n/);
    const offenders = sentences.filter((s) => /trait/i.test(s) && /\border\b/i.test(s) && /(model|dispatch)/i.test(s));
    assert.deepEqual(offenders, [], `${name}: ${offenders.join(' | ')}`);
  }
});

test('S5: the last numbered principle is a one-line pointer to the rule `feature-closure`, in both variants', () => {
  for (const [name, cfg] of VARIANTS) {
    const c = textOf(cfg);
    const starts = [...c.matchAll(/^[ \t]*\d+\.[ \t]/gm)].map((m) => m.index);
    assert.ok(starts.length >= 2, `${name}: expected a numbered list of principles`);
    const tail = c.slice(starts[starts.length - 1]).split('\n')[0];
    assert.ok(tail.includes('`feature-closure`'), `${name}: last numbered principle lacks the rule name: ${tail}`);
    for (const needle of ['orchestrator-confirmation', 'orchestration-discipline', 'cascade', 'terminal', 're-check']) {
      assert.ok(!tail.includes(needle), `${name}: last numbered principle holds "${needle}", the policy lives in the rule: ${tail}`);
    }
  }
});

test('S5: at least one fenced to-call block, and every block passes checkToCall against the tool catalog', () => {
  for (const [name, cfg] of VARIANTS) {
    const blocks = parseToCallBlocks(textOf(cfg));
    assert.ok(blocks.length >= 1, `${name}: no to-call block`);
    for (const b of blocks) {
      assert.ok(!('error' in b), `${name}:${b.line} ${b.error}`);
      assert.deepEqual(checkToCall(b.value, CATALOG), [], `${name}:${b.line}`);
    }
  }
});

test('S5: each variant stays under 9000 characters (ctxOf asserts it); the two variants are distinct', () => {
  const [w, s] = VARIANTS.map(([, cfg]) => textOf(cfg));
  assert.ok(w.length < 9000 && s.length < 9000);
  assert.notEqual(w, s);
});
// a8b9ebfb S1 (AC1), revised by boundary pass 1 (P8): the server instructions own the load-together
// sentence ("load the tools a task needs together, in one step"), so the core no longer repeats it.
const LOAD_TOGETHER = 'load every tool a step needs in one ToolSearch call';

test('a8b9ebfb S1: neither variant repeats the load-together sentence (server instructions own it); both stay under 9000 characters', () => {
  for (const [name, cfg] of VARIANTS) {
    const c = textOf(cfg);
    assert.ok(c.length < 9000, `${name}: ${c.length}`);
    assert.ok(!c.includes(LOAD_TOGETHER), `${name}: the server instructions own this sentence`);
    assert.ok(!c.includes('## Retrospective'), `${name}: the retrospective hooks carry their own directive (P10)`);
    assert.ok(!c.includes('Cross-session'), `${name}: create-item routing lives in Skill Routing (P11)`);
    assert.ok(!c.includes('## Action Items'), `${name}: the host owns its todo tool`);
    assert.ok(!c.includes('## Visual Conventions'), `${name}: work-summary owns the visual conventions`);
  }
});

// ---- CM: Code Mode routing hint ---------------------------------------------------------------

const CM_ENV = { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '1' };
const CM_HEADING = '## Code Mode';
const CM_FILES = ['references/code-mode.md', 'skills/_generated/call-shapes-js.md'];
const PLUGIN_ROOT = fileURLToPath(new URL('../..', import.meta.url));

function cmText(cfg, env) {
  return ctxOf(run(cfg, { session_id: 's1' }, env));
}

test('CM1: with the variable at 1 each variant carries the section once and names both files', () => {
  for (const [name, cfg] of VARIANTS) {
    const c = cmText(cfg, CM_ENV);
    assert.equal(c.split(CM_HEADING).length - 1, 1, name);
    for (const f of CM_FILES) assert.ok(c.includes(f), `${name}: ${f}`);
  }
});

test('CM1b: the section is conditional on a REPL tool and says what to do without one', () => {
  for (const [name, cfg] of VARIANTS) {
    const section = cmText(cfg, CM_ENV).split(CM_HEADING)[1];
    assert.ok(!section.includes('This session runs in Code Mode'), name);
    assert.ok(section.includes('With a `REPL` tool'), name);
    assert.ok(section.includes('Without one, call tools directly'), name);
  }
});

test('CM2: unset or any other value leaves the output byte-equal to the plain output', () => {
  for (const [name, cfg] of VARIANTS) {
    const plain = cmText(cfg, {});
    assert.ok(!plain.includes(CM_HEADING), name);
    for (const v of ['', '0', 'true', ' 1', 'yes']) {
      assert.equal(cmText(cfg, { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: v }), plain, `${name}: ${JSON.stringify(v)}`);
    }
  }
});

test('CM3: with the variable at 1 the output is the plain output plus an appended section only', () => {
  for (const [name, cfg] of VARIANTS) {
    const plain = cmText(cfg, {});
    const cm = cmText(cfg, CM_ENV);
    assert.ok(cm.startsWith(plain + '\n\n' + CM_HEADING + '\n'), name);
    assert.ok(cm.length - plain.length < 700, name);
  }
});

test('CM4: the variable never lifts a gate', () => {
  for (const cfg of [BASE, SCHEMA_CFG]) {
    assert.deepEqual(run(cfg, { session_id: 's1', agent_id: 'sub' }, CM_ENV), {});
    assert.deepEqual(run(cfg, { session_id: 's1' }, { ...CM_ENV, TASK_ORCHESTRATOR_MODE: 'headless-iteration' }), {});
    const fx = fixture(cfg);
    plantDirector(fx, 'dir-session');
    assert.deepEqual(exec(fx, { session_id: 'dir-session' }, CM_ENV), {});
  }
  assert.deepEqual(run(null, { session_id: 's1' }, CM_ENV), {});
  assert.deepEqual(run(ext('off'), { session_id: 's1' }, CM_ENV), {});
});

test('CM5: the section keeps the to-call, retired-name and last-numbered-principle checks passing', () => {
  for (const [name, cfg] of VARIANTS) {
    const c = cmText(cfg, CM_ENV);
    const section = c.slice(c.indexOf(CM_HEADING));
    for (const b of parseToCallBlocks(c)) {
      assert.ok(!('error' in b), `${name}:${b.line}`);
      assert.deepEqual(checkToCall(b.value, CATALOG), [], `${name}:${b.line}`);
    }
    for (const t of RETIRED_3X_TOOLS) {
      assert.ok(!new RegExp('(?<![A-Za-z0-9_])' + t + '(?![A-Za-z0-9_])').test(section), `${name}: ${t}`);
    }
    const starts = [...c.matchAll(/^[ \t]*\d+\.[ \t]/gm)].map((m) => m.index);
    assert.ok(c.slice(starts[starts.length - 1]).includes('`feature-closure`'), name);
    assert.ok(!section.includes('mcp__'), name);
    for (const ch of section) assert.ok(ch.charCodeAt(0) < 128, `${name}: non-ASCII`);
  }
});

test('CM6: both routed files exist under the plugin root', () => {
  assert.ok(existsSync(join(PLUGIN_ROOT, 'skills', 'run-wave', 'references', 'code-mode.md')));
  assert.ok(existsSync(join(PLUGIN_ROOT, 'skills', '_generated', 'call-shapes-js.md')));
});

// ---- the removed orchestration.mode key (5.0) ------------------------------------------------------
// The old key under extensions.claude-code selects nothing and prints no line: steering alone decides.

test('5.0: orchestration.mode under claude-code is ignored and prints no system message', () => {
  for (const cfg of [oldExt('off'), oldExt('schema'), `${BASE}extensions:\n  claude-code:\n    orchestration: { mode: off }\n`]) {
    const out = run(cfg, { session_id: 'sess-old' });
    assert.match(ctxOf(out), /task-orchestrator:orchestrate/);
    assert.equal(out.systemMessage, undefined);
  }
  const both = run(`${BASE}extensions:\n  claude-code:\n    steering: schema\n    orchestration:\n      mode: off\n`, { session_id: 'sess-both' });
  assert.match(ctxOf(both), /task-orchestrator:schema-workflow/);
  assert.equal(both.systemMessage, undefined);
});

test('00f1dd53: steering only - selects the mode and prints no system message', () => {
  const out = run(ext('schema'), { session_id: 'sess-new' });
  assert.match(ctxOf(out), /task-orchestrator:schema-workflow/);
  assert.equal(out.systemMessage, undefined);
});

// a877f204 T5: a knowledge session (specification D1, D3) gets `{}` whatever the steering; an
// orchestration registration with a role-bearing config keeps the core.
const KNOWLEDGE_MCP = { mcpServers: { 'mcp-task-orchestrator-knowledge': { type: 'http', url: 'http://localhost:3001/mcp/knowledge' } } };
const ORCHESTRATION_MCP = { mcpServers: { 'mcp-task-orchestrator': { type: 'http', url: 'http://localhost:3001/mcp' } } };
const LIFECYCLE_FREE = `${BASE}work_item_schemas:\n  page:\n    lifecycle: none\n`;
const ROLE_BEARING = `${BASE}work_item_schemas:\n  bug:\n    lifecycle: auto\n`;
const withMcp = (config, mcp) => {
  const fx = fixture(config);
  writeFileSync(join(fx.dir, '.mcp.json'), JSON.stringify(mcp), 'utf-8');
  return fx;
};

test('a877f204 T5: knowledge registration -> {} under workflow, schema and absent steering, on startup and compact', () => {
  for (const config of [ext('workflow'), ext('schema'), BASE]) {
    for (const source of ['startup', 'compact']) {
      assert.deepEqual(exec(withMcp(config, KNOWLEDGE_MCP), { session_id: 'k', source }), {}, `${config} ${source}`);
    }
  }
});

test('a877f204 T5: lifecycle-free config with an orchestration registration -> {}', () => {
  assert.deepEqual(exec(withMcp(LIFECYCLE_FREE, ORCHESTRATION_MCP), { session_id: 'k', source: 'startup' }), {});
});

test('a877f204 T5: orchestration registration and a role-bearing config -> the core is injected', () => {
  const out = exec(withMcp(ROLE_BEARING, ORCHESTRATION_MCP), { session_id: 'k', source: 'startup' });
  assert.ok(ctxOf(out).includes('## Core Calls'));
});

test('d5beda74 AC5: the visual conventions live in work-summary', () => {
  const skill = readFileSync(new URL('../../skills/work-summary/SKILL.md', import.meta.url), 'utf8');
  for (const needle of ['no emoji unless the user asks', 'unicode anchors', 'Design API schema -> completed']) {
    assert.ok(skill.includes(needle), needle);
  }
});

// ---- c85cadf7: the quick-fix path (one item for work the session does itself) ----------------------

const COMPACT_MARK = '**After compaction.**';
const CODE_MODE_ENV = { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '1' };

test('c85cadf7 C1: source compact puts the after-compaction line once ahead of either variant, under 9000 characters', () => {
  for (const cfg of [WORKFLOW_CFG, SCHEMA_CFG]) {
    const plain = ctxOf(run(cfg, { session_id: 's1', source: 'startup' }));
    for (const env of [{}, CODE_MODE_ENV]) {
      const c = ctxOf(run(cfg, { session_id: 's1', source: 'compact' }, env));
      assert.ok(c.startsWith(COMPACT_MARK), 'the line leads the core');
      assert.equal(c.split(COMPACT_MARK).length - 1, 1);
      assert.match(c.split('\n\n')[0], /board, not the compaction summary[^\n]*items_read[^\n]*create-item/);
      assert.ok(c.endsWith(plain) || env.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE, 'the rest is the plain variant');
    }
  }
});

test('c85cadf7 C2: no other source, and an absent source, carries the line', () => {
  for (const cfg of [WORKFLOW_CFG, SCHEMA_CFG]) {
    for (const stdin of [{ session_id: 's1', source: 'startup' }, { session_id: 's1', source: 'resume' }, { session_id: 's1', source: 'clear' }, { session_id: 's1' }, 'not json', undefined]) {
      assert.ok(!ctxOf(run(cfg, stdin)).includes(COMPACT_MARK), JSON.stringify(stdin));
    }
  }
});

test('c85cadf7 C3: steering off and no located config stay {} on compact', () => {
  assert.deepEqual(run(ext('off'), { session_id: 's1', source: 'compact' }), {});
  assert.deepEqual(run(null, { session_id: 's1', source: 'compact' }), {});
});

test('c85cadf7 C4: Skill Routing follows the opening paragraph, ahead of Note Schema Workflow, in both variants', () => {
  for (const cfg of [WORKFLOW_CFG, SCHEMA_CFG]) {
    const c = ctxOf(run(cfg, { session_id: 's1', source: 'startup' }));
    const routing = c.indexOf('## Skill Routing');
    assert.ok(routing > 0 && routing < c.indexOf('## Note Schema Workflow'));
    assert.match(c, /worth tracking across sessions, or one fix or chore you are about to do yourself \| `task-orchestrator:create-item`/);
  }
});

test('c85cadf7 C5: the workflow variant states the one-item Direct sentence; the schema variant has none of it', () => {
  const workflow = ctxOf(run(WORKFLOW_CFG, { session_id: 's1' }));
  const schema = ctxOf(run(SCHEMA_CFG, { session_id: 's1' }));
  assert.ok(workflow.includes('Direct work you implement yourself, in one item: before the first edit create one item of the lightest declared type that fits (no seats and no required queue note; `default` where declared), `start` it, work inline, fill the notes its schema requires and advance it to terminal. This holds when the user dictates the steps or calls the fix quick.'));
  assert.ok(!schema.includes('Direct work you implement yourself'));
  assert.match(schema, /\*\*Materialize before implement\*\*/);
});
