// Item 2f3c0002: the orchestrator agent type (scenarios S5-S8 and S10 of its test-plan; S1-S4 and S9 live in
// scripts/tests/coordinator-tiers.test.mjs). BLIND author: written from the frozen task-scope and test-plan notes
// and the supplied declarations; no implementation source (hooks, scripts, agent body) was opened.
// Oracles: task-scope AC1, AC4, AC6, D-b and D-i; O2 = the ORCHESTRATOR RULES bullet that session-start gives
// for the same fixture (spawned below, and also written out literally).
// Forbidden-construct declaration: none.

import './hermetic-claude-config.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isOrchestratorAgentType } from '../execution-mode.mjs';

const SUBAGENT_HOOK = fileURLToPath(new URL('../subagent-start.mjs', import.meta.url));
const SESSION_HOOK = fileURLToPath(new URL('../session-start.mjs', import.meta.url));
const PLUGIN = fileURLToPath(new URL('../../', import.meta.url));
const AGENT_MD = join(PLUGIN, 'agents', 'orchestrator.md');
const ROOT = '11111111-1111-1111-1111-111111111111';
const CONFIG = `project:\n  rootId: ${ROOT}\n  name: "Bound"\n`;

// O2 written out: the bullet at SessionStart for a configured project with no REST API (no served set, no binding).
// Decision 0024: the plugin keeps no orchestrator defaults, so a binding that was not read names no rule.
const O2 =
  "ORCHESTRATOR RULES: no rule keys are bound to this session's orchestrator." +
  " The root's orchestrator binding was not read (no REST API, no answer, or a server without orchestratorBinding): only the protocol key is named, no project rule.";

const tracked = [];
after(() => {
  for (const d of tracked) rmSync(d, { recursive: true, force: true });
});
const tmp = (p) => {
  const d = mkdtempSync(join(tmpdir(), `oa-${p}-`));
  tracked.push(d);
  return d;
};
function project(config = CONFIG) {
  const d = tmp('proj');
  mkdirSync(join(d, '.taskorchestrator'), { recursive: true });
  writeFileSync(join(d, '.taskorchestrator', 'config.yaml'), config, 'utf8');
  return d;
}
const PROJECT = project();

function baseEnv(extra = {}) {
  const env = { ...process.env, TASK_ORCHESTRATOR_HOME: tmp('home'), ...extra };
  for (const k of ['AGENT_CONFIG_DIR', 'TASK_ORCHESTRATOR_MODE', 'TASK_ORCHESTRATOR_API_URL', 'TASK_ORCHESTRATOR_API_TOKEN']) {
    if (!(k in extra)) delete env[k];
  }
  return env;
}
function spawnSub(inputText, { cwd = PROJECT, env = {} } = {}) {
  return spawnSync(process.execPath, [SUBAGENT_HOOK], { input: inputText, env: baseEnv(env), cwd, encoding: 'utf-8' });
}
const run = (agentType, opts = {}) => spawnSub(JSON.stringify({ session_id: 's-orch', agent_id: 'a1', agent_type: agentType }), opts);
function contextOf(res) {
  assert.equal(res.status, 0, `hook exited non-zero: ${res.stderr}`);
  const out = JSON.parse(res.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, 'SubagentStart');
  return out.hookSpecificOutput.additionalContext;
}

function sessionStartBullets(dir) {
  const home = tmp('ss-home');
  const temp = tmp('ss-tmp');
  const res = spawnSync(process.execPath, [SESSION_HOOK], {
    input: '{"session_id":"s-orch"}',
    encoding: 'utf-8',
    cwd: dir,
    env: {
      ...process.env,
      AGENT_CONFIG_DIR: dir,
      HOME: home,
      USERPROFILE: home,
      CLAUDE_CONFIG_DIR: '',
      TASK_ORCHESTRATOR_HOME: home,
      TEMP: temp,
      TMP: temp,
      TMPDIR: temp,
      TASK_ORCHESTRATOR_API_URL: '',
      TASK_ORCHESTRATOR_SETUP_HINT: '',
    },
  });
  assert.equal(res.status, 0, res.stderr);
  const ctx = JSON.parse(res.stdout).hookSpecificOutput.additionalContext || '';
  return ctx.split('\n').filter((l) => l.startsWith('- ORCHESTRATOR RULES:'));
}

// ---- D-i: the agent-type predicate ----------------------------------------------------------------------------

test('D-i: isOrchestratorAgentType is true for the bare and any plugin-qualified orchestrator type', () => {
  for (const t of ['orchestrator', 'task-orchestrator:orchestrator', 'other:orchestrator', 'a:b:orchestrator']) {
    assert.equal(isOrchestratorAgentType(t), true, t);
  }
});

test('D-i probe: case, suffix, prefix, whitespace, empty, absent and non-string types are all false', () => {
  for (const t of ['Orchestrator', 'ORCHESTRATOR', 'task-orchestrator:Orchestrator', 'orchestrator-helper', 'task-orchestrator:orchestrator-helper',
    'myorchestrator', 'x-orchestrator', 'task-orchestrator', 'orchestrator ', ' orchestrator', 'orchestrator\n', 'orchestrator:', ':', '', undefined, null, 5, {}]) {
    assert.equal(isOrchestratorAgentType(t), false, JSON.stringify(t));
  }
});

// ---- S5: the orchestrator type gets the rules line and the run helper path -------------------------------------

test('S5: the orchestrator type gets exactly two lines: the O2 rules line, then the Run helper line with an existing script path', () => {
  for (const agentType of ['task-orchestrator:orchestrator', 'orchestrator']) {
    const ctx = contextOf(run(agentType));
    const lines = ctx.split('\n');
    assert.equal(lines.length, 2, `${agentType}: two lines, got ${JSON.stringify(ctx)}`);
    assert.equal(lines[0], O2, `${agentType}: line 1`);
    assert.ok(lines[1].startsWith('Run helper: '), `${agentType}: line 2 prefix`);
    const helper = lines[1].slice('Run helper: '.length);
    assert.equal(helper.includes(String.fromCharCode(92)), false, 'forward slashes only');
    assert.ok(helper.endsWith('/scripts/run-planner.mjs'), helper);
    assert.ok(existsSync(helper), `the helper exists: ${helper}`);
    assert.equal(resolve(helper), resolve(PLUGIN, 'scripts', 'run-planner.mjs'), 'it is this plugin\'s own helper');
    assert.equal(ctx.includes('Agent-Owned-Phase Protocol'), false, `${agentType}: no phase-owner protocol`);
  }
});

test('S5 oracle: the O2 line is the bullet session-start gives for the same fixture', () => {
  assert.deepEqual(sessionStartBullets(PROJECT), [`- ${O2}`]);
});

test('S5 probe replay: two spawns give byte-identical output', () => {
  assert.equal(run('task-orchestrator:orchestrator').stdout, run('task-orchestrator:orchestrator').stdout);
});

test('S5 probe UTF-8: the output is plain ASCII with no replacement character', () => {
  const out = run('task-orchestrator:orchestrator').stdout;
  assert.ok(out.length > 0, 'control: there is output');
  assert.match(out, /^[\x00-\x7f]*$/);
});

test('S5 probe CRLF: a config.yaml with CRLF line endings gives the same two lines', () => {
  const crlf = project(CONFIG.split('\n').join('\r\n'));
  const ctx = contextOf(run('task-orchestrator:orchestrator', { cwd: crlf }));
  assert.equal(ctx.includes('\r'), false);
  assert.equal(ctx.split('\n')[0], O2);
});

// ---- S6: every other input stays silent ------------------------------------------------------------------------

function assertSilent(res, label) {
  assert.equal(res.status, 0, `${label}: exit 0, stderr ${res.stderr}`);
  assert.equal(res.stdout, '', `${label}: empty stdout`);
}

test('S6: near-miss and wrong-case agent types get exit 0 and empty stdout, with a control that the exact type speaks on the same fixture', () => {
  assert.ok(run('task-orchestrator:orchestrator').stdout.length > 0, 'control');
  for (const t of ['task-orchestrator:orchestrator-helper', 'myorchestrator', 'Orchestrator']) {
    assertSilent(run(t), t);
  }
});

test('S6: the orchestrator type under headless iteration, with no config, and with no project.rootId is silent', () => {
  assertSilent(run('task-orchestrator:orchestrator', { env: { TASK_ORCHESTRATOR_MODE: 'headless-iteration' } }), 'headless iteration');
  assertSilent(run('task-orchestrator:orchestrator', { cwd: tmp('empty') }), 'no config');
  assertSilent(run('task-orchestrator:orchestrator', { cwd: project('project:\n  name: "No root"\n') }), 'no project.rootId');
});

test('S6 probe: workflow-subagent, absent type, invalid stdin and empty stdin are silent', () => {
  assertSilent(run('workflow-subagent'), 'workflow-subagent');
  assertSilent(run(undefined), 'absent type');
  assertSilent(spawnSub('{not valid json'), 'invalid json');
  assertSilent(spawnSub(''), 'empty stdin');
});

// ---- S7: the phase owners keep the protocol and get none of the orchestrator text --------------------------------

test('S7: implementer and reviewer keep the protocol and get no orchestrator line and no Run helper', () => {
  for (const t of ['task-orchestrator:implementer', 'implementer', 'task-orchestrator:reviewer', 'reviewer']) {
    const ctx = contextOf(run(t));
    assert.ok(ctx.includes('Agent-Owned-Phase Protocol'), `${t}: protocol kept`);
    assert.equal(ctx.includes('ORCHESTRATOR RULES:'), false, `${t}: no rules line`);
    assert.equal(ctx.includes('Run helper:'), false, `${t}: no run helper`);
  }
});

// ---- S8: the agent definition ------------------------------------------------------------------------------------

function parts() {
  const text = readFileSync(AGENT_MD, 'utf8').split('\r').join('');
  assert.ok(text.startsWith('---\n'), 'frontmatter opens the file');
  const end = text.indexOf('\n---', 4);
  assert.ok(end > 0, 'frontmatter closes');
  return { front: text.slice(4, end), body: text.slice(end + 4) };
}

test('S8: frontmatter names the orchestrator, describes it, inherits the model and has no tools, effort or skills key', () => {
  const { front } = parts();
  const keys = front.split('\n').filter((l) => /^[A-Za-z_-]+\s*:/.test(l)).map((l) => l.split(':')[0].trim());
  assert.ok(keys.includes('name') && keys.includes('description') && keys.includes('model'), keys.join(','));
  assert.match(front, /^name:\s*orchestrator\s*$/m);
  assert.match(front, /^model:\s*inherit\s*$/m);
  assert.match(front, /^description:\s*\S/m);
  for (const banned of ['tools', 'effort', 'skills', 'allowed-tools', 'disallowedTools']) {
    assert.equal(keys.includes(banned), false, `no ${banned} key`);
  }
});

test('S8: the body points at the rules, the skills, the helper, the step loop, batch carrying and the Code Mode step loop', () => {
  const { body } = parts();
  for (const needle of ['ORCHESTRATOR RULES', 'ORCHESTRATOR SKILLS', 'bundled-rules/protocol.orchestrator.md', 'Run helper', 'step --start',
    'Carrying out a batch', 'background-agent', 'coordinatorLabel', 'references/code-mode.md']) {
    assert.ok(body.includes(needle), needle);
  }
});

test('S8: the body holds no must-do that protocol.orchestrator owns', () => {
  const { body } = parts();
  for (const needle of ['AskUserQuestion', 'answer a decision', 'approved']) {
    assert.equal(body.includes(needle), false, needle);
  }
});

test('S8 probe: the body is plain ASCII punctuation, has no standalone-word "actor" and no model or effort literal', () => {
  const text = readFileSync(AGENT_MD, 'utf8');
  assert.match(text, /^[\x00-\x7f]*$/, 'no cp1252 or other non-ASCII punctuation');
  assert.equal(/\bactor\b/i.test(text), false);
  assert.equal(/^effort:/m.test(text), false);
  assert.equal(/\b(opus|sonnet|haiku)\b/i.test(text), false, 'no literal model name');
  assert.equal(/\beffort\b\s*:/i.test(text), false, 'no effort key');
});

// ---- S10: the docs name the agent type -----------------------------------------------------------------------------

const DOC = (...p) => readFileSync(join(PLUGIN, ...p), 'utf8');
const AGENT_TYPE = 'task-orchestrator:orchestrator';
const T2B_LINE = 'Orchestrate <scope> --method B at tier 2b as coordinator:<target-short>.';

test('S10: both SKILL.md files carry the tier-2b line, and run-wave has no Tier 2b brief', () => {
  assert.ok(DOC('skills', 'director', 'SKILL.md').includes(T2B_LINE), 'director SKILL.md');
  const runWave = DOC('skills', 'run-wave', 'SKILL.md');
  assert.ok(runWave.includes(T2B_LINE), 'run-wave SKILL.md');
  assert.equal(runWave.includes('Tier 2b brief'), false);
});

test('S10: config-format.md, hooks/README.md and the plugin integration guide name the agent type', () => {
  assert.ok(DOC('skills', 'manage-schemas', 'references', 'config-format.md').includes(AGENT_TYPE), 'config-format.md');
  assert.ok(DOC('hooks', 'README.md').includes(AGENT_TYPE), 'hooks/README.md');
  const guide = readFileSync(join(PLUGIN, '..', '..', 'current', 'docs', 'integration-guides', 'plugin-skills-hooks.md'), 'utf8');
  assert.ok(guide.includes(AGENT_TYPE), 'plugin-skills-hooks.md');
});
