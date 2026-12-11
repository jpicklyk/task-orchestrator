// Tests for the director-guard coverage gaps closed in item ef84a1eb (scenarios S1-S11 and probes).
// BLIND author: written from the frozen diagnosis and test-plan notes, the supplied declarations and the
// existing director-guard tests. Oracles: O1 skills/director SKILL.md altitude rule, O2 the item's Done
// clause (every shell-capable tool covered under the marker; notes_read and non-altitude-safe Workflow denied),
// O3 api-reference.md director profile (items_read selects get|list|overview|blocked), O4 coordinator-tiers.md
// and run-wave SKILL.md (altitudeSafe object arg), O5 the registration.mjs builder shape via checkMatchers,
// O6 the guard contract (subagent, headless and no-marker calls are exempt). The E2E tests run the hook as a
// subprocess against a synthetic temp root, so no real marker path is touched.

import './hermetic-claude-config.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, readdirSync, symlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep, relative, isAbsolute } from 'node:path';

import { directorMarkerPath } from '../execution-mode.mjs';
import { orchestratorToolMatcher, hostToolMatcher } from '../registration.mjs';
import { checkMatchers } from '../../scripts/lib/contract-checks.mjs';
import { REASON_PREFIX, SHELL_TOOLS, DIRECTOR_ITEMS_READ_SELECTS, DIRECTOR_NOTES_READ_SELECTS, DIRECTOR_DOCS_READ_SELECTS, bashAllowed, guardDecision, isSkillFile, isPluginFile, workTreeRoots } from '../director-guard.mjs';

const HOOK = fileURLToPath(new URL('../director-guard.mjs', import.meta.url));
const PLUGIN = fileURLToPath(new URL('../../', import.meta.url)).replace(/[/]$/, '');
const HOOKS_CONFIG_PATH = join(PLUGIN, 'hooks', 'hooks-config.json');
const GOLDEN_DIR = join(PLUGIN, '..', '..', 'current', 'src', 'test', 'resources', 'golden', 'tools');
const ORCHESTRATION_TOOLS = readdirSync(GOLDEN_DIR)
  .filter((f) => f.endsWith('.orchestration.json'))
  .map((f) => f.split('.')[0])
  .sort();

const NOTES_READ = 'mcp__mcp-task-orchestrator__notes_read';
const DOCS_READ = 'mcp__mcp-task-orchestrator__docs_read';
const ITEMS_READ = 'mcp__mcp-task-orchestrator__items_read';
const ITEMS_READ_DIRECTOR = 'mcp__mcp-task-orchestrator-director__items_read';
const PLUGIN_DOCS_READ = 'mcp__plugin_x_task-orchestrator__docs_read';
const IMPLEMENT_WAVE = 'task-orchestrator:implement-wave';

// One registration: the exact native tool names the guard decides on, plus every MCP tool (the guard allows an MCP tool
// it has no rule for, so the Task Orchestrator tools outside the guarded set and the host tools pass through it).
const GUARD_MATCHER = '^(?:Skill|Read|Edit|Write|Bash|PowerShell|Monitor|Agent|Grep|Glob|NotebookEdit|Workflow|WebFetch|WebSearch|ReadMcpResourceTool|ReadMcpResourceDirTool|Artifact|ArtifactData|ArtifactComments|TaskOutput|LSP|REPL|mcp__.*)$';
const GROUP2_TOOLS = ['config', 'docs_read', 'items_read', 'notes_read', 'runs_read', 'advance', 'items_write', 'notes_write', 'deps_write', 'docs_write', 'runs_write', 'decisions_write'];
const GROUP2_MATCHER = orchestratorToolMatcher(GROUP2_TOOLS);

const tracked = [];
function tmp(prefix) {
  const d = mkdtempSync(join(tmpdir(), prefix));
  tracked.push(d);
  return d;
}
after(() => {
  for (const d of tracked) rmSync(d, { recursive: true, force: true });
});

const call = (tool_name, tool_input = {}, extra = {}) => ({ tool_name, tool_input, session_id: 's', ...extra });
const decide = (input, { env = {}, director = true } = {}) => guardDecision(input, { env, director });
const isDeny = (r) => typeof r === 'string' && r.startsWith(REASON_PREFIX);
const denies = (input, label) => assert.ok(isDeny(decide(input)), `${label ?? JSON.stringify(input)} should deny, got ${JSON.stringify(decide(input))}`);
const allows = (input, label) => assert.equal(decide(input), null, label ?? JSON.stringify(input));
const matcherRe = (m) => new RegExp('^(?:' + m + ')$');

// ---- S1-S3: shell tools other than Bash ---------------------------------------------------

test('S1: PowerShell reading a file is denied under the director marker', () => {
  denies(call('PowerShell', { command: 'Get-Content README.md' }));
});

test('S2: PowerShell git status is denied too (no Bash allow-list carry-over)', () => {
  denies(call('PowerShell', { command: 'git status' }));
  denies(call('PowerShell', { command: 'git log --oneline -5' }));
  denies(call('PowerShell', { command: 'git log (Get-Content x)' }));
});

test('S3: Monitor running a shell command is denied under the director marker', () => {
  denies(call('Monitor', { command: 'cat x' }));
  denies(call('Monitor', { command: 'git status' }));
});

// ---- S4: note and document reads ---------------------------------------------------------

test('S4: notes_read and docs_read get (a body) and an absent or unknown select are denied', () => {
  for (const tool of [NOTES_READ, DOCS_READ, PLUGIN_DOCS_READ]) {
    denies(call(tool, { select: 'get' }), `${tool} get`);
    denies(call(tool, {}), `${tool} absent select`);
    denies(call(tool, { select: 'search' }), `${tool} unknown select`);
  }
  denies(call(NOTES_READ, { select: 'get', ifVersion: 1 }), 'notes get with ifVersion is still a body read');
});

test('S4: the metadata selects run: notes_read list, docs_read list, history and links, and describe', () => {
  allows(call(NOTES_READ, { select: 'list' }));
  for (const select of ['list', 'history', 'links']) {
    allows(call(DOCS_READ, { select }), `docs ${select}`);
    allows(call(PLUGIN_DOCS_READ, { select }), `plugin docs ${select}`);
  }
  allows(call(NOTES_READ, { describe: true }));
  allows(call(DOCS_READ, { describe: true }));
  assert.deepEqual([...DIRECTOR_NOTES_READ_SELECTS], ['list']);
  assert.deepEqual([...DIRECTOR_DOCS_READ_SELECTS].sort(), ['history', 'links', 'list']);
  assert.ok(Object.isFrozen(DIRECTOR_NOTES_READ_SELECTS) && Object.isFrozen(DIRECTOR_DOCS_READ_SELECTS));
});

// ---- S5: items_read select allow-list ------------------------------------------------------

test('S5: items_read get|list|overview|blocked are allowed on both connections', () => {
  for (const tool of [ITEMS_READ, ITEMS_READ_DIRECTOR]) {
    for (const select of ['get', 'list', 'overview', 'blocked']) allows(call(tool, { select }), `${tool} ${select}`);
  }
});

test('S5: items_read search with snippets, schema with guidance, and an absent select are denied on both connections', () => {
  for (const tool of [ITEMS_READ, ITEMS_READ_DIRECTOR]) {
    for (const ti of [{ select: 'search' }, { select: 'search', snippet: true }, { select: 'search', snippet: 'false' },
      { select: 'schema', fields: ['guidance'] }, { select: 'schema', fields: ['x', 'guidance'] }, {}, { select: 'nope' }]) {
      denies(call(tool, ti), `${tool} ${JSON.stringify(ti)}`);
    }
  }
});

test('S5: items_read context, next, history and related, search with snippet:false and schema without guidance run', () => {
  for (const tool of [ITEMS_READ, ITEMS_READ_DIRECTOR]) {
    for (const select of ['context', 'next', 'history', 'related']) allows(call(tool, { select }), `${tool} ${select}`);
    allows(call(tool, { select: 'search', snippet: false }), `${tool} search snippet:false`);
    allows(call(tool, { select: 'schema' }), `${tool} schema`);
    allows(call(tool, { select: 'schema', fields: [] }), `${tool} schema fields []`);
  }
});

test('S5: items_read with describe:true is allowed on both connections', () => {
  for (const tool of [ITEMS_READ, ITEMS_READ_DIRECTOR]) allows(call(tool, { describe: true }), tool);
});

test('S5: DIRECTOR_ITEMS_READ_SELECTS is the frozen set of selects that return no note body', () => {
  assert.deepEqual([...DIRECTOR_ITEMS_READ_SELECTS].sort(), ['blocked', 'context', 'get', 'history', 'list', 'next', 'overview', 'related']);
  assert.ok(Object.isFrozen(DIRECTOR_ITEMS_READ_SELECTS));
});

// ---- S6: Workflow ------------------------------------------------------------------------

test('S6: Workflow implement-wave with args.altitudeSafe === true is allowed', () => {
  allows(call('Workflow', { name: IMPLEMENT_WAVE, args: { altitudeSafe: true } }));
});

test('S6: Workflow without the flag, with a non-true flag, with non-object args or another workflow is denied', () => {
  const cases = [
    { name: IMPLEMENT_WAVE },
    { name: IMPLEMENT_WAVE, args: {} },
    { name: IMPLEMENT_WAVE, args: { other: true } },
    { name: IMPLEMENT_WAVE, args: { altitudeSafe: false } },
    { name: IMPLEMENT_WAVE, args: { altitudeSafe: 'true' } },
    { name: IMPLEMENT_WAVE, args: { altitudeSafe: 1 } },
    { name: IMPLEMENT_WAVE, args: '{"altitudeSafe":true}' },
    { name: IMPLEMENT_WAVE, args: null },
    { name: 'task-orchestrator:retro-analysis', args: { altitudeSafe: true } },
    { name: 'task-orchestrator:deep-codebase-audit', args: { altitudeSafe: true } },
    { scriptPath: 'x.js', resumeFromRunId: 'r-1' },
  ];
  for (const c of cases) denies(call('Workflow', c), JSON.stringify(c));
});

// ---- S7: regression ---------------------------------------------------------------------

test('S7: Bash git status is still allowed and SendMessage / ListAgents are never denied', () => {
  allows(call('Bash', { command: 'git status' }));
  allows(call('SendMessage', {}));
  allows(call('ListAgents', {}));
  assert.equal(bashAllowed('git status'), true);
  assert.equal(bashAllowed('cat f'), false);
  denies(call('Bash', { command: 'cat f' }));
});

// ---- S8: exemptions --------------------------------------------------------------------

const NEW_DENY_INPUTS = [
  call('PowerShell', { command: 'Get-Content README.md' }),
  call('PowerShell', { command: 'git status' }),
  call('Monitor', { command: 'cat x' }),
  call(NOTES_READ, { select: 'get' }),
  call(DOCS_READ, { select: 'get' }),
  call(ITEMS_READ, { select: 'search' }),
  call(ITEMS_READ_DIRECTOR, { select: 'search' }),
  call('mcp__mcp-task-orchestrator__advance', { ops: [{ op: 'transition' }] }),
  call('mcp__mcp-task-orchestrator__runs_write', { ops: [{ op: 'open' }] }),
  call(ITEMS_READ, {}),
  call('Workflow', { name: IMPLEMENT_WAVE }),
  call('Workflow', { name: IMPLEMENT_WAVE, args: { altitudeSafe: false } }),
  call('Workflow', { name: 'task-orchestrator:retro-analysis', args: { altitudeSafe: true } }),
];

test('S8: control, every S8 input denies under the marker with no exemption', () => {
  for (const i of NEW_DENY_INPUTS) denies(i);
});

test('S8: no marker, a subagent (agent_id) or the headless env makes every new deny input pass', () => {
  for (const i of NEW_DENY_INPUTS) {
    assert.equal(decide(i, { director: false }), null, 'no marker ' + JSON.stringify(i));
    assert.equal(decide({ ...i, agent_id: 'a1' }), null, 'agent_id ' + JSON.stringify(i));
    assert.equal(decide(i, { env: { TASK_ORCHESTRATOR_MODE: 'headless-iteration' } }), null, 'headless ' + JSON.stringify(i));
  }
});

// ---- S9: SHELL_TOOLS ratchet -----------------------------------------------------------------

test('S9: SHELL_TOOLS includes Bash, PowerShell and Monitor and is frozen', () => {
  for (const t of ['Bash', 'PowerShell', 'Monitor']) assert.ok(SHELL_TOOLS.includes(t), t);
  assert.ok(Object.isFrozen(SHELL_TOOLS));
});

test('S9 ratchet: every SHELL_TOOLS member is matched by the guard group and every non-Bash member denies git status', () => {
  const cfg = JSON.parse(readFileSync(HOOKS_CONFIG_PATH, 'utf8'));
  const groups = cfg.hooks.PreToolUse.filter((g) => g.hooks.some((h) => h.command.includes('director-guard.mjs')));
  assert.equal(groups.length, 1, 'one guard registration');
  const re = matcherRe(groups[0].matcher);
  for (const tool of SHELL_TOOLS) {
    assert.ok(re.test(tool), `${tool} is not matched by the guard matcher "${groups[0].matcher}"`);
    if (tool === 'Bash') {
      allows(call(tool, { command: 'git status' }), 'Bash keeps the allow-list');
    } else {
      denies(call(tool, { command: 'git status' }), `${tool} git status`);
      denies(call(tool, { command: 'cat x' }), `${tool} cat x`);
    }
  }
});

// ---- S10: hooks-config registration ----------------------------------------------------------

test('S10: hooks-config registers exactly one guard group, fail-closed, with the declared matcher', () => {
  const cfg = JSON.parse(readFileSync(HOOKS_CONFIG_PATH, 'utf8'));
  const groups = cfg.hooks.PreToolUse.filter((g) => g.hooks.some((h) => h.command.includes('director-guard.mjs')));
  assert.equal(groups.length, 1);
  for (const g of groups) {
    assert.equal(g.hooks.length, 1);
    assert.equal(g.hooks[0].onFailure, 'block');
    assert.equal(g.hooks[0].timeout, 5);
  }
  assert.deepEqual(groups.map((g) => g.matcher), [GUARD_MATCHER]);
  assert.equal((JSON.stringify(cfg).match(/director-guard\.mjs/g) || []).length, 1);
});

test('S10: the guard matcher matches the file, shell, agent and workflow tools and not SendMessage or ListAgents', () => {
  const cfg = JSON.parse(readFileSync(HOOKS_CONFIG_PATH, 'utf8'));
  const group1 = cfg.hooks.PreToolUse.find((g) => g.matcher === GUARD_MATCHER);
  assert.ok(group1, 'the guard group is present');
  assert.ok(group1.hooks.some((h) => h.command.includes('director-guard.mjs')));
  const re = matcherRe(group1.matcher);
  for (const t of ['Skill', 'Read', 'Edit', 'Write', 'Bash', 'PowerShell', 'Monitor', 'Agent', 'Grep', 'Glob', 'NotebookEdit', 'Workflow', 'WebFetch', 'WebSearch', 'ReadMcpResourceTool', 'ReadMcpResourceDirTool', 'REPL']) {
    assert.ok(re.test(t), t);
  }
  assert.ok(!re.test('SendMessage'));
  assert.ok(!re.test('ListAgents'));
});

test('S10: the guard matcher still matches every guarded read and write tool on any task-orchestrator server, and the host tools', () => {
  const cfg = JSON.parse(readFileSync(HOOKS_CONFIG_PATH, 'utf8'));
  const group2 = cfg.hooks.PreToolUse.find((g) => g.matcher === GUARD_MATCHER && g.hooks.some((h) => h.command.includes('director-guard.mjs')));
  assert.ok(group2, 'the guard group is present');
  const guarded = new RegExp(GROUP2_MATCHER);
  const hostTools = new RegExp(hostToolMatcher());
  const re = matcherRe(group2.matcher);
  // everything the two former mcp registrations matched is matched here
  for (const t of [NOTES_READ, 'mcp__other__notes_read', 'mcp__computer-use__screenshot', ...GROUP2_TOOLS.map((n) => `mcp__mcp-task-orchestrator__${n}`)]) {
    assert.ok(guarded.test(t) || hostTools.test(t), `${t} was matched by a former registration`);
    assert.ok(re.test(t), t);
  }
  const positives = [NOTES_READ, DOCS_READ, ITEMS_READ, PLUGIN_DOCS_READ, ITEMS_READ_DIRECTOR,
    'mcp__mcp-task-orchestrator__notes_write', 'mcp__mcp-task-orchestrator__advance', 'mcp__mcp-task-orchestrator-director__runs_write'];
  for (const t of positives) assert.ok(re.test(t), t);
  // the Task Orchestrator tools outside the guarded set are matched too, and the guard lets them through
  for (const t of ['mcp__mcp-task-orchestrator__report', 'mcp__mcp-task-orchestrator__deps_read', 'mcp__mcp-task-orchestrator__decisions_read']) {
    assert.ok(re.test(t), t);
    allows(call(t, { select: 'list' }), t);
  }
  assert.ok(!re.test('SendMessage') && !re.test('ListAgents') && !re.test('ToolSearch'));
});

// ---- W: the director never drives (Task Orchestrator writes) ---------------------------------

const TO = (name) => `mcp__mcp-task-orchestrator__${name}`;
const TO_DIR = (name) => `mcp__mcp-task-orchestrator-director__${name}`;

test('W1: advance, items_write, notes_write, deps_write and docs_write deny under the marker; describe:true is allowed', () => {
  for (const name of ['advance', 'items_write', 'notes_write', 'deps_write', 'docs_write']) {
    const r = decide(call(TO(name), { ops: [{ op: 'x' }] }));
    assert.ok(typeof r === 'string' && r.startsWith(REASON_PREFIX) && r.includes('drives work'), name);
    allows(call(TO(name), { describe: true }), `${name} describe`);
  }
});

test('W2: runs_write run control is allowed, alone or batched, on both connections', () => {
  for (const tool of [TO('runs_write'), TO_DIR('runs_write')]) {
    for (const op of ['pause', 'resume', 'close', 'reissue']) allows(call(tool, { ops: [{ op }] }), `${tool} ${op}`);
    allows(call(tool, { ops: [{ op: 'pause' }, { op: 'close' }] }), `${tool} batch`);
    allows(call(tool, { describe: true }), `${tool} describe`);
  }
});

test('W3: runs_write ops that drive a run deny, and one such op denies the whole batch', () => {
  for (const tool of [TO('runs_write'), TO_DIR('runs_write')]) {
    for (const op of ['open', 'update', 'mark', 'assign', 'end_seat', 'raise', 'ack', 'answer', 'withdraw', 'unknown']) denies(call(tool, { ops: [{ op }] }), `${tool} ${op}`);
    denies(call(tool, { ops: [{ op: 'pause' }, { op: 'open' }] }), `${tool} mixed batch`);
    for (const ti of [{}, { ops: [] }, { ops: 'pause' }, { ops: [null] }, { ops: [{}] }]) denies(call(tool, ti), `${tool} ${JSON.stringify(ti)}`);
  }
});

test('W4: without the marker, from a subagent or headless, every write passes the guard', () => {
  for (const i of [call(TO('advance'), { ops: [] }), call(TO('runs_write'), { ops: [{ op: 'open' }] }), call(TO('notes_write'), {})]) {
    assert.equal(decide(i, { director: false }), null, 'no marker');
    assert.equal(decide({ ...i, agent_id: 'a1' }), null, 'agent_id');
    assert.equal(decide(i, { env: { TASK_ORCHESTRATOR_MODE: 'headless-iteration' } }), null, 'headless');
  }
});

test('S10: checkMatchers over the real hooks-config against the orchestration tool set reports nothing', () => {
  const cfg = JSON.parse(readFileSync(HOOKS_CONFIG_PATH, 'utf8'));
  assert.deepEqual(checkMatchers(cfg, ORCHESTRATION_TOOLS), []);
});

// ---- S11: end to end through the hook process --------------------------------------------------

function e2e() {
  const tmpDir = tmp('to-dcov-tmp-');
  const cwd = tmp('to-dcov-cwd-');
  const saved = {};
  for (const k of ['TMPDIR', 'TEMP', 'TMP']) {
    saved[k] = process.env[k];
    process.env[k] = tmpDir;
  }
  let marker;
  try {
    marker = directorMarkerPath('cov-session');
  } finally {
    for (const k of Object.keys(saved)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
  const exec = (input) => {
    const r = spawnSync(process.execPath, [HOOK], {
      env: { ...process.env, TASK_ORCHESTRATOR_MODE: '', TEMP: tmpDir, TMP: tmpDir, TMPDIR: tmpDir, HOME: tmpDir, USERPROFILE: tmpDir, CLAUDE_CONFIG_DIR: tmpDir, TASK_ORCHESTRATOR_HOME: join(tmpDir, 'to-home-empty'), TASK_ORCHESTRATOR_API_URL: '' },
      cwd,
      input: JSON.stringify(input),
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const plant = () => {
    mkdirSync(dirname(marker), { recursive: true });
    writeFileSync(marker, '');
  };
  return { exec, plant };
}

const e2eCall = (tool_name, tool_input) => ({ tool_name, tool_input, session_id: 'cov-session' });

test('S11: through the hook process, PowerShell and notes_read emit a deny under the marker and {} without it', () => {
  const { exec, plant } = e2e();
  const inputs = [
    e2eCall('PowerShell', { command: 'Get-Content README.md' }),
    e2eCall(NOTES_READ, { select: 'get' }),
    e2eCall('Workflow', { name: IMPLEMENT_WAVE }),
  ];
  for (const i of inputs) assert.deepEqual(exec(i), {}, 'control, no marker: ' + i.tool_name);
  plant();
  for (const i of inputs) {
    const out = exec(i);
    assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse', i.tool_name);
    assert.equal(out.hookSpecificOutput.permissionDecision, 'deny', i.tool_name);
    assert.ok(out.hookSpecificOutput.permissionDecisionReason.startsWith(REASON_PREFIX), i.tool_name);
  }
  assert.deepEqual(exec(e2eCall(ITEMS_READ, { select: 'get' })), {}, 'allowed select passes under the marker');
  assert.deepEqual(exec(e2eCall('Workflow', { name: IMPLEMENT_WAVE, args: { altitudeSafe: true } })), {}, 'altitude-safe workflow passes');
});

// ---- probes ------------------------------------------------------------------------------------

test('probe: select spelled Get or given as an array is denied', () => {
  denies(call(ITEMS_READ, { select: 'Get' }));
  denies(call(ITEMS_READ, { select: ['get'] }));
  denies(call(ITEMS_READ, { select: 5 }));
  denies(call(ITEMS_READ, { select: null }));
});

test('probe: a Workflow name with a leading or trailing space does not count as implement-wave', () => {
  denies(call('Workflow', { name: ' ' + IMPLEMENT_WAVE, args: { altitudeSafe: true } }));
  denies(call('Workflow', { name: IMPLEMENT_WAVE + ' ', args: { altitudeSafe: true } }));
});

test('probe: a task-orchestrator tool whose name only starts like notes_read is not guarded; a host server tool of that name is denied', () => {
  allows(call(NOTES_READ + '_x', { select: 'get' }));
  denies(call('mcp__other__notes_read', { select: 'get' }));
});

test('probe: unusable tool_input (null or a string) denies for each new tool, fail closed', () => {
  for (const tool of ['PowerShell', 'Monitor', NOTES_READ, DOCS_READ, ITEMS_READ, 'Workflow']) {
    for (const ti of [null, 'x']) denies({ tool_name: tool, tool_input: ti, session_id: 's' }, `${tool} ${JSON.stringify(ti)}`);
  }
});

test('probe: replay of the same call gives the same decision', () => {
  for (const i of NEW_DENY_INPUTS) assert.equal(decide(i), decide(i));
  const ok = call('Workflow', { name: IMPLEMENT_WAVE, args: { altitudeSafe: true } });
  assert.equal(decide(ok), decide(ok));
});

test('probe: PowerShell and Monitor with a missing or non-string command still deny', () => {
  for (const tool of ['PowerShell', 'Monitor']) {
    denies(call(tool, {}));
    denies(call(tool, { command: 5 }));
  }
});

// ---- M: denial wording (item d98e684b, F5) ------------------------------------------------------

test('M1: the Bash denial does not claim a chain is refused, since a chain of allow-listed commands runs', () => {
  const r = decide(call('Bash', { command: 'cat f' }));
  assert.ok(r.startsWith(REASON_PREFIX));
  assert.ok(!r.includes('unchained'), r);
  assert.ok(r.includes('every command segment must start with'), r);
  assert.equal(decide(call('Bash', { command: 'git status -s && git log --oneline -n 1' })), null);
});

test('M2: the note and document body-read denial has no nested brackets and names the delegate', () => {
  for (const tool of [NOTES_READ, DOCS_READ]) {
    const r = decide(call(tool, { select: 'get' }));
    const detail = r.slice(r.indexOf('(') + 1, r.indexOf(')'));
    assert.ok(!detail.includes('('), `${tool}: ${r}`);
    assert.ok(r.includes('a background agent reads a body and returns a short summary'), r);
  }
});

// ---- K: a director may Read a skill's Markdown (item d98e684b) -----------------------------------------

function skillTree() {
  const root = tmp('dg-skills-');
  const skills = join(root, 'skills');
  mkdirSync(join(skills, 'alpha', 'references'), { recursive: true });
  mkdirSync(join(skills, '_generated'), { recursive: true });
  mkdirSync(join(skills, 'not-a-skill'), { recursive: true });
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(join(skills, 'alpha', 'SKILL.md'), '# alpha\n');
  writeFileSync(join(skills, 'alpha', 'references', 'r.md'), '# r\n');
  writeFileSync(join(skills, 'alpha', 'references', 'tool.mjs'), 'export {}\n');
  writeFileSync(join(skills, '_generated', 'shapes.md'), '# shapes\n');
  writeFileSync(join(skills, 'not-a-skill', 'x.md'), '# x\n');
  writeFileSync(join(root, 'docs', 'guide.md'), '# guide\n');
  return { root, skills };
}

test('K1: Read of a skill SKILL.md and its references is allowed under the marker', () => {
  const { skills } = skillTree();
  for (const p of [join(skills, 'alpha', 'SKILL.md'), join(skills, 'alpha', 'references', 'r.md')]) {
    assert.equal(isSkillFile(p), true, p);
    allows(call('Read', { file_path: p }), p);
  }
});

test('K2: Read of a folder with no SKILL.md, a non-skill file, a _ folder outside a plugin, a .. escape (either separator), Skills casing or no path is denied; a script in a skill is allowed', () => {
  const { root, skills } = skillTree();
  allows(call('Read', { file_path: join(skills, 'alpha', 'references', 'tool.mjs') }), 'a script in a skill folder');
  for (const ti of [{ file_path: join(skills, 'not-a-skill', 'x.md') },
    { file_path: join(root, 'docs', 'guide.md') }, { file_path: join(skills, '_generated', 'shapes.md') },
    { file_path: [skills, 'alpha', '..', '..', 'docs', 'guide.md'].join('/') }, { file_path: [skills, 'alpha', '..', '..', 'docs', 'guide.md'].join(sep) },
    { file_path: join(root, 'Skills', 'alpha', 'SKILL.md') }, {}, { file_path: 5 }]) {
    denies(call('Read', ti), JSON.stringify(ti));
  }
});

test('K3: the skill exception is Read only: Edit, Write, Grep and Glob on a skill file still deny', () => {
  const { skills } = skillTree();
  const p = join(skills, 'alpha', 'SKILL.md');
  for (const tool of ['Edit', 'Write', 'Grep', 'Glob', 'NotebookEdit']) denies(call(tool, { file_path: p, path: p }), tool);
});

test('K4: isSkillFile fails closed when the file system check throws', () => {
  const { skills } = skillTree();
  assert.equal(isSkillFile(join(skills, 'alpha', 'SKILL.md'), { exists: () => { throw new Error('boom'); } }), false);
});

// ---- P: a director may read and run an installed plugin's scripts (item d98e684b) ---------------------

function pluginTree() {
  const root = tmp('dg-plugin-');
  const plugin = join(root, 'my-plugin');
  mkdirSync(join(plugin, '.claude-plugin'), { recursive: true });
  mkdirSync(join(plugin, 'scripts', 'lib'), { recursive: true });
  mkdirSync(join(root, 'repo', 'src'), { recursive: true });
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), '{"name":"my-plugin"}');
  writeFileSync(join(plugin, 'scripts', 'route.mjs'), 'console.log(1);');
  writeFileSync(join(plugin, 'scripts', 'lib', 'deep.mjs'), 'export {};');
  writeFileSync(join(root, 'repo', 'src', 'app.mjs'), 'console.log(2);');
  const fwd = (p) => p.split(sep).join('/');
  return { root, plugin, fwd };
}

test('P1: isPluginFile is true for a file under a folder holding .claude-plugin/plugin.json, nested or not', () => {
  const { root, plugin } = pluginTree();
  assert.equal(isPluginFile(join(plugin, 'scripts', 'route.mjs')), true);
  assert.equal(isPluginFile(join(plugin, 'scripts', 'lib', 'deep.mjs')), true);
  for (const p of [join(root, 'repo', 'src', 'app.mjs'), join(plugin, 'scripts', 'missing.mjs'), join(plugin, 'scripts', '..', '..', 'repo', 'src', 'app.mjs'), '', 5]) {
    assert.equal(isPluginFile(p), false, String(p));
  }
  assert.equal(isPluginFile(join(plugin, 'scripts', 'route.mjs'), { exists: () => { throw new Error('boom'); } }), false, 'fails closed');
});

test('P2: Bash runs node on a plugin script, with arguments and in a chain of allowed segments, under the marker', () => {
  const { plugin, fwd } = pluginTree();
  const s = fwd(join(plugin, 'scripts', 'route.mjs'));
  for (const c of [`node ${s}`, `node "${s}" probe --tier 1`, `git status -s && node ${s} report --event planned`]) allows(call('Bash', { command: c }), c);
});

test('P3: Bash denies node on a non-plugin file, node -e, a .. escape, and a plugin script with redirection or substitution', () => {
  const { root, plugin, fwd } = pluginTree();
  const s = fwd(join(plugin, 'scripts', 'route.mjs'));
  for (const c of [`node ${fwd(join(root, 'repo', 'src', 'app.mjs'))}`, 'node -e 1', `node ${fwd(join(plugin, 'scripts', '..', '..', 'repo', 'src', 'app.mjs'))}`,
    `node ${s} > out.txt`, `node ${s} $(whoami)`, 'node']) denies(call('Bash', { command: c }), c);
});

test('P4: Read of a plugin script is allowed; Read of a non-plugin script is denied', () => {
  const { root, plugin } = pluginTree();
  allows(call('Read', { file_path: join(plugin, 'scripts', 'lib', 'deep.mjs') }));
  denies(call('Read', { file_path: join(root, 'repo', 'src', 'app.mjs') }));
});

test('K5: a link inside a skill folder cannot reach a file outside it', (t) => {
  const { root, skills } = skillTree();
  const link = join(skills, 'alpha', 'link');
  try {
    symlinkSync(join(root, 'docs'), link, 'junction');
  } catch {
    t.skip('this host cannot create a directory link');
    return;
  }
  assert.equal(isSkillFile(join(link, 'guide.md')), false);
  denies(call('Read', { file_path: join(link, 'guide.md') }));
});

// P6: a working tree whose own source carries a plugin manifest (a plugin's development repo) is work content, not an
// installed plugin. The session's working tree is the hook input's `cwd`; an installed copy outside it stays open.
function workTreeWithPlugin() {
  const root = tmp('dg-worktree-');
  const repo = join(root, 'repo');
  const src = join(repo, 'plugins', 'wip');
  mkdirSync(join(repo, '.git'), { recursive: true });
  mkdirSync(join(src, '.claude-plugin'), { recursive: true });
  mkdirSync(join(src, 'scripts'), { recursive: true });
  writeFileSync(join(src, '.claude-plugin', 'plugin.json'), '{"name":"wip"}');
  writeFileSync(join(src, 'scripts', 'route.mjs'), 'console.log(1);');
  const installed = join(root, 'home', 'plugins', 'cache', 'wip');
  mkdirSync(join(installed, '.claude-plugin'), { recursive: true });
  mkdirSync(join(installed, 'scripts'), { recursive: true });
  writeFileSync(join(installed, '.claude-plugin', 'plugin.json'), '{"name":"wip"}');
  writeFileSync(join(installed, 'scripts', 'route.mjs'), 'console.log(1);');
  return { repo, src, installed, fwd: (p) => p.split(sep).join('/') };
}

test('P6: a plugin manifest inside the session working tree opens neither Read nor node; an installed copy outside it does', () => {
  const { repo, src, installed, fwd } = workTreeWithPlugin();
  const wip = join(src, 'scripts', 'route.mjs');
  const inst = join(installed, 'scripts', 'route.mjs');
  for (const cwd of [repo, join(repo, 'plugins')]) {
    denies(call('Read', { file_path: wip }, { cwd }), `Read of working-tree plugin source from cwd ${cwd}`);
    denies(call('Bash', { command: `node ${fwd(wip)}` }, { cwd }), `node on working-tree plugin script from cwd ${cwd}`);
    allows(call('Read', { file_path: inst }, { cwd }), 'Read of the installed copy');
    allows(call('Bash', { command: `node ${fwd(inst)}` }, { cwd }), 'node on the installed copy');
  }
});

test('P7: from a linked worktree, plugin source in the main checkout is closed too; CLAUDE_PROJECT_DIR adds its tree', () => {
  const { repo, src } = workTreeWithPlugin();
  const linked = join(repo, '.claude', 'worktrees', 'w1');
  mkdirSync(join(repo, '.git', 'worktrees', 'w1'), { recursive: true });
  mkdirSync(linked, { recursive: true });
  writeFileSync(join(linked, '.git'), `gitdir: ${join(repo, '.git', 'worktrees', 'w1')}\n`);
  const wip = join(src, 'scripts', 'route.mjs');
  const roots = workTreeRoots([linked]).map((r) => r.toLowerCase());
  assert.ok(roots.includes(realpathSync(repo).toLowerCase()), `main checkout among ${roots}`);
  denies(call('Read', { file_path: wip }, { cwd: linked }), 'main checkout plugin source from a linked worktree');
  const outside = tmp('dg-outside-');
  assert.equal(guardDecision(call('Read', { file_path: wip }, { cwd: outside }), { env: { CLAUDE_PROJECT_DIR: repo }, director: true }) === null, false, 'CLAUDE_PROJECT_DIR tree is closed');
});

test('P8: the plugin the guard was loaded from stays open even inside the work tree (a --plugin-dir checkout)', () => {
  const script = fileURLToPath(new URL('../../scripts/coordinator-tiers.mjs', import.meta.url));
  const tree = workTreeRoots([dirname(script)]);
  assert.equal(isPluginFile(script, { workTrees: tree }), true, 'own root');
  assert.equal(isPluginFile(script, { workTrees: tree, ownRoot: '' }), tree.length === 0, 'without the own-root exception the work tree closes it');
});

// O13: a `..` that resolves back INTO a skill or plugin is still refused, so only the `..` check denies these.
// O18: a relative script path is refused, since the hook would resolve it against its own working directory.
test('K6/P5: a literal .. that lands inside a skill or plugin is denied; a relative node script path is denied', (t) => {
  const { skills } = skillTree();
  const { plugin, fwd } = pluginTree();
  const intoSkill = [skills, 'alpha', 'references', '..', 'SKILL.md'];
  for (const p of [intoSkill.join('/'), intoSkill.join(sep)]) {
    assert.equal(isSkillFile(p), false, p);
    denies(call('Read', { file_path: p }), p);
  }
  const intoPlugin = fwd(plugin) + '/scripts/lib/../route.mjs';
  assert.equal(isPluginFile(intoPlugin), false, intoPlugin);
  denies(call('Bash', { command: `node ${intoPlugin}` }), intoPlugin);
  // A relative path to a real plugin script (this plugin's, from the repo root the suite runs in).
  const rel = relative(process.cwd(), fileURLToPath(new URL('../../scripts/coordinator-tiers.mjs', import.meta.url))).split(sep).join('/');
  if (isAbsolute(rel)) {
    t.diagnostic('the suite runs from another drive than the plugin, so no relative path exists; the relative case is skipped');
    return;
  }
  assert.equal(isPluginFile(rel), true, 'the file itself is a plugin file');
  denies(call('Bash', { command: `node ${rel}` }), rel);
});

test('G1: decisions_write raise denies under the marker, on both connections', () => {
  for (const tool of [TO('decisions_write'), TO_DIR('decisions_write')]) denies(call(tool, { ops: [{ op: 'raise' }] }), tool);
});

test('G2: the five decisions_write ops, a batch and describe are allowed; decisions_read list is allowed', () => {
  for (const tool of [TO('decisions_write'), TO_DIR('decisions_write')]) {
    for (const op of ['ack', 'answer', 'delegate', 'escalate', 'withdraw']) allows(call(tool, { ops: [{ op }] }), `${tool} ${op}`);
    allows(call(tool, { ops: [{ op: 'ack' }, { op: 'answer' }] }), `${tool} batch`);
    allows(call(tool, { describe: true }), `${tool} describe`);
  }
  allows(call(TO('decisions_read'), { select: 'list' }), 'decisions_read list');
});

test('G3: a decisions_write batch mixing raise with an allowed op, or an empty one, denies', () => {
  denies(call(TO('decisions_write'), { ops: [{ op: 'answer' }, { op: 'raise' }] }), 'raise+answer');
  for (const ti of [{}, { ops: [] }, { ops: [null] }]) denies(call(TO('decisions_write'), ti), JSON.stringify(ti));
});
