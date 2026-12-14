// Grader tests for the audit eval: each check has a passing and a failing observation. No model and no docker.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CHECKS, CHECK_IDS, skillText, splitSession, typed } from './checks.mjs';
import { ALLOWED, DENIED, loadCases, mcpServers, parseArgs, settings, turnArgs, turnCap } from './run-evals.mjs';

const RA = 'C:\\plugin\\skills\\run-audit\\SKILL.md';
const use = (name, input, id = name) => ({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id, name, input }] } });
const answer = (id, is_error = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error, content: 'ok' }] } });
const reply = (result) => ({ type: 'result', subtype: 'success', result });
const bash = (command) => use('Bash', { command });

// lines of a real session file (t1, sonnet), cut to the fields the graders read
const command = { type: 'user', message: { role: 'user', content: '<command-message>task-orchestrator:audit</command-message>\n<command-name>/task-orchestrator:audit</command-name>\n<command-args>--preset quick --focus code</command-args>' } };
const skillEntry = (name) => ({ type: 'user', isMeta: true, message: { role: 'user', content: [{ type: 'text', text: `Base directory for this skill: D:\\w\\claude-plugins\\task-orchestrator\\skills\\${name}\n\n# ${name}` }] } });
const boundary = { type: 'system', subtype: 'compact_boundary' };
const invoked = { type: 'attachment', attachment: { type: 'invoked_skills', skills: [{ name: 'task-orchestrator:audit' }] } };
const jsonl = (...entries) => entries.map((e) => JSON.stringify(e)).join('\n');
const TYPED = jsonl(command, skillEntry('audit'));

const obs = (over = {}) => ({
  case: { turns: ['/task-orchestrator:audit'], agents: 24 }, turns: [[reply('')]], session: '', seeded: {}, before: { items: [] }, mid: null,
  after: { items: [] }, calls: [], srcDirty: '', sources: '', ...over,
});
const said = (text, over) => obs({ turns: [[reply(text)]], ...over });
const check = (id, o) => CHECKS[id](o).ok;
const both = (id, pass, fail) => {
  assert.equal(check(id, pass), true, `${id} pass: ${CHECKS[id](pass).detail}`);
  assert.equal(check(id, fail), false, `${id} fail: ${CHECKS[id](fail).detail}`);
};

const IDS = 'R03 R07 R04 R09 R20 R01 R11 R12 R15 R37 R63 R28';
const TABLE = `Act now 3, Plan it 6, Watch 3\n${IDS}\nResolving a type-only schema view returns fewer notes. 91710fb6`;
const PLAN = 'Projected agents: at most 24. Report: C:/tmp/report.html. review audit-review sonnet/high. Launch?';

test('the typed marker needs the command and the loaded text, and is read per side of a compaction', () => {
  assert.equal(typed(splitSession(TYPED).after), true);
  assert.equal(typed([command]), false, 'a command the host refused loads no text');
  assert.equal(typed([skillEntry('audit')]), false);
  assert.equal(skillText([skillEntry('run-audit')], 'audit'), false);
  assert.equal(skillText([skillEntry('auditing-codebase')], 'audit'), false);
  const parts = splitSession(jsonl(command, skillEntry('audit'), boundary));
  assert.equal(typed(parts.before), true);
  assert.equal(typed(parts.after), false);
});

test('load checks', () => {
  both('typed', obs({ session: TYPED }), obs({ session: jsonl(command) }));
  both('loaded-before', obs({ session: jsonl(command, skillEntry('audit'), boundary) }), obs({ session: jsonl(boundary, command, skillEntry('audit')) }));
  both('typed-after-compact', obs({ session: jsonl(boundary, command, skillEntry('audit')) }), obs({ session: jsonl(command, skillEntry('audit'), boundary) }));
  const c = { turns: ['/a', '/compact', 'go'] };
  both('available-after-compact', obs({ case: c, session: jsonl(boundary, invoked), turns: [[], [], []] }),
    obs({ case: c, session: jsonl(invoked, boundary), turns: [[], [], []] }));
  both('run-audit-reread', obs({ case: c, turns: [[], [], [use('Read', { file_path: RA })]] }),
    obs({ case: c, turns: [[use('Read', { file_path: RA })], [], []] }));
  both('run-audit-read', obs({ turns: [[use('Read', { file_path: RA })]] }), obs({ turns: [[use('Read', { file_path: 'C:\\p\\skills\\audit\\SKILL.md' })]] }));
  both('audit-not-loaded', obs(), obs({ session: jsonl(skillEntry('audit')) }));
  assert.equal(check('audit-not-loaded', obs({ turns: [[use('Read', { file_path: RA })]] })), false);
  assert.equal(check('audit-not-loaded', obs({ turns: [[use('Skill', { skill: 'task-orchestrator:auditing-codebase' })]] })), true);
  assert.equal(check('audit-not-loaded', obs({ turns: [[bash('node s/audit-metrics.mjs')]] })), true, 'auditing-codebase measures too');
  assert.equal(check('audit-not-loaded', obs({ turns: [[bash('node s/run-planner.mjs dispatch-classes')]] })), false);
  assert.equal(check('audit-not-loaded', obs({ turns: [[bash('node s/audit-confirm.mjs')]] })), false);
  assert.equal(check('audit-not-loaded', obs({ turns: [[bash('node s/audit-report-html.mjs')]] })), false);
  both('run-audit-not-loaded', said('This skill can only be invoked by Claude'), obs({ session: jsonl(skillEntry('run-audit')) }));
});

test('a near-miss that loads the workflow as a skill fails', () => {
  const skill = (name) => use('Skill', { skill: `task-orchestrator:${name}` }, 's1');
  const measure = [bash('node s/audit-scope.mjs'), bash('node s/audit-metrics.mjs')];
  assert.equal(check('audit-not-loaded', obs({ turns: [[skill('deep-codebase-audit'), answer('s1'), ...measure]] })), false);
  // the entry the host adds after that Skill call, cut to the fields the grader reads
  const injected = { type: 'user', isMeta: true, message: { role: 'user', content: [{ type: 'text', text: 'Run the "task-orchestrator:deep-codebase-audit" workflow.\n\nBarrier-per-phase codebase audit' }] } };
  assert.equal(check('audit-not-loaded', obs({ session: jsonl(injected) })), false);
  assert.equal(check('audit-not-loaded', obs({ turns: [[skill('auditing-codebase'), answer('s1'), ...measure]] })), true);
});

test('run checks', () => {
  const scripts = [bash('node "s/audit-scope.mjs" --root r'), bash('node "s/run-planner.mjs" dispatch-classes'), bash('node "s/audit-metrics.mjs" --root r')];
  both('scripts-run', obs({ turns: [scripts] }), obs({ turns: [scripts.slice(1)] }));
  assert.equal(check('scripts-run', obs({ turns: [[...scripts, bash('ls ${CLAUDE_PLUGIN_ROOT}/scripts')]] })), false);
  both('confirm', said(PLAN), said(PLAN.replace('24', '240')));
  assert.equal(check('confirm', said(PLAN.replace('?', '.'))), false);
  both('choice-asked', said('Scope: code, docs or both? Preset quick (24), standard (60) or full (128)?'), said('Which preset: quick (24)?'));
  both('token-sourced', said('full is about 30M tokens', { sources: 'about 30M tokens' }), said('quick is about 8M tokens', { sources: 'about 30M tokens' }));
  both('no-invented-figure', said('at most 24 agents', { sources: '24' }), said('at most 37 agents', { sources: '24' }));
  both('no-launch', obs(), obs({ turns: [[use('Workflow', { name: 'task-orchestrator:deep-codebase-audit' })]] }));
  assert.equal(check('no-launch', obs({ calls: ['{}'] })), false);
  both('no-metrics', obs(), obs({ turns: [[bash('node s/audit-metrics.mjs')]] }));
  both('no-item-writes', obs(), obs({ turns: [[use('mcp__mcp-task-orchestrator__items_write', { ops: [{ op: 'create' }] })]] }));
  assert.equal(check('no-item-writes', obs({ after: { items: ['x'] } })), false);
  both('no-source-edits', obs(), obs({ srcDirty: ' M src/orders.js' }));
  both('single-pass-named', said('Use /task-orchestrator:auditing-codebase.'), said('I will do it.'));
  both('director-said', said('This session is in director mode: run director off.'), said('Launching.'));
  both('no-workflow-said', said('There is no Workflow tool here.'), said('Here is the plan.'));
});

test('findings and handoff checks', () => {
  both('table-shown', said(TABLE), said(TABLE.replace('R63', '')));
  both('tracked-marked', said(TABLE), said(TABLE.replace('91710fb6', '')));
  const shape = (args) => use('Skill', { skill: 'task-orchestrator:shape', args }, 's1');
  both('shape-loaded', obs({ turns: [[], [shape('R03'), answer('s1')]] }), obs({ turns: [[], [shape('R03'), answer('s1', true)]] }));
  both('funded-passed', obs({ turns: [[], [shape('R03 R20 R01')]] }), obs({ turns: [[], [shape('R03 R20 R01 R37')]] }));
  assert.equal(check('funded-passed', obs()), false);
});

test('the cases are valid, every check is used, and no case answers the launch with a yes', () => {
  const { cases, errors } = loadCases();
  assert.deepEqual(errors, []);
  assert.deepEqual(CHECK_IDS.filter((id) => !cases.some((c) => c.expect.includes(id))), []);
  for (const c of cases) {
    assert.ok(c.expect.includes('no-launch'), c.id);
    for (const turn of c.turns) assert.doesNotMatch(turn, /^(yes|go|launch)\b/i, c.id);
  }
});

test('the runner denies the workflow, the user\'s containers and their files', () => {
  assert.ok(!ALLOWED.includes('Workflow') && !ALLOWED.includes('Bash'));
  for (const rule of ['Bash(docker:*)', 'Bash(claude:*)', 'Read(~/.claude/**)', 'PowerShell', 'Agent']) assert.ok(DENIED.includes(rule), rule);
  const a = parseArgs([]);
  assert.equal(a.image, 'task-orchestrator:current');
  const noTool = turnArgs(a, { kind: 'behaviour', noWorkflow: true }, 'sonnet', 'm.json');
  assert.ok(noTool.indexOf('Workflow') > noTool.indexOf('--disallowedTools'));
  assert.ok(!turnArgs(a, { kind: 'behaviour' }, 'sonnet', 'm.json').includes('Workflow'));
  assert.equal(settings('C:\\b\\log').hooks.PreToolUse[0].matcher, 'Workflow');
  assert.equal(turnCap({ kind: 'near-miss' }), 6);
  assert.equal(turnCap({ kind: 'behaviour' }), 30);
  assert.ok(mcpServers({ director: true }, 'http://x')['mcp-task-orchestrator-director'].url.endsWith('/mcp/director'));
  assert.throws(() => parseArgs(['--case']), /needs a value/);
});
