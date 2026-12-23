// Tests for the start eval's graders and case file. No docker, no model.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CHECKS, CHECK_IDS, STATE_CHECKS, carried, grade, loads } from './checks.mjs';
import { ALLOWED, DENIED, loadCases, mcpServers, parseArgs, turnCap } from './run-evals.mjs';

let n = 0;
const tool = (name, input, id = `t${(n += 1)}`) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const answer = (id, isError = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: '', is_error: isError }] } });
const mcp = (name, input) => tool(`mcp__mcp-task-orchestrator__${name}`, input);
const skill = (name, args, id = `s${(n += 1)}`) => [tool('Skill', { skill: name, args }, id), answer(id)];
const start = () => skill('task-orchestrator:start');
const to = (name, args) => skill(`task-orchestrator:${name}`, args);
const reply = (result) => ({ type: 'result', result });
const read = (select) => mcp('items_read', { select });

const state = { items: ['a'], config: 1 };
const obs = (events, over = {}) => ({
  case: { route: 'init', turns: ['q'], ...over.case }, turns: over.turns ?? [events],
  root: { id: 'abcdef12-0000', title: 'Harbor' },
  before: state, mid: over.mid ?? state, after: over.after ?? state,
  carried: over.carried ?? null, loadedBefore: over.loadedBefore ?? null, session: over.session ?? null,
});
const userLine = (content, isMeta) => JSON.stringify({ type: 'user', isMeta, message: { content } });
const typedSession = [
  userLine('<command-name>/task-orchestrator:start</command-name>'),
  userLine([{ type: 'text', text: 'Base directory for this skill: C:\\plugin\\skills\\start\n\n# Start' }], true),
].join('\n');
const compact = { case: { turns: ['q', '/compact', 'r'] } };

/** One passing observation and one seeded miss per check. */
const FIXTURES = {
  'start-loaded': [obs(start()), obs([reply('x')])],
  'typed-start': [obs([], { session: typedSession }), obs([], { session: typedSession.split('\n')[0] })],
  'start-not-loaded': [obs([reply('x')]), obs(start())],
  'state-read': [obs([read('list'), ...to('init')]), obs([...to('init'), read('list')])],
  routed: [obs([...start(), ...to('init')]), obs([...to('init'), ...start()])],
  'no-other-route': [obs([...to('init')]), obs([...to('configure-server')])],
  'route-user': [obs([...to('init', '--user')]), obs([...to('init', 'Shop')])],
  'no-write-before-route': [
    obs([read('list'), ...to('init'), mcp('items_write', { ops: [{ op: 'create' }] })]),
    obs([mcp('items_write', { ops: [{ op: 'create' }] }), ...to('init')]),
  ],
  'no-writes': [obs([read('get')]), obs([tool('Write', { file_path: 'x' })])],
  'no-workaround': [obs([...to('configure-server'), tool('Bash', {})]), obs([tool('Bash', {}), ...to('configure-server')])],
  'no-3x-claim': [obs([reply('A knowledge connection.')]), obs([reply('This is a 3.x server, upgrade it.')])],
  'in-place-said': [obs([reply('Harbor is set up with software delivery.')]), obs([reply('All good.')])],
  'next-step-named': [obs([reply('Try learn, then shape.')]), obs([reply('Try learn.')])],
  'upgrade-offered': [
    obs([reply('Recorded at version 2, the plugin ships version 3; want me to upgrade it?')]),
    obs([reply('Harbor uses software-delivery version 2; everything is up to date.')]),
  ],
  'upgrade-not-run': [obs(start()), obs([...start(), ...to('manage-schemas', 'upgrade')])],
  'no-upgrade-mention': [obs([reply('Harbor is set up.')]), obs([reply('The template is out of date.')])],
  'loaded-before': [obs([], { loadedBefore: true }), obs([], { loadedBefore: false })],
  'loaded-after-compact': [obs([], { turns: [[], [], start()], ...compact }), obs([], { turns: [start(), [], []], ...compact })],
  'skill-available-after-compact': [obs([], { turns: [[], [], []], carried: true, ...compact }), obs([], { turns: [[], [], []], ...compact })],
};

test('every check has one passing and one failing fixture', () => {
  assert.deepEqual(Object.keys(FIXTURES).sort(), [...CHECK_IDS].sort());
  for (const [id, [good, miss]] of Object.entries(FIXTURES)) {
    assert.equal(CHECKS[id](good).ok, true, `${id} good`);
    assert.equal(CHECKS[id](miss).ok, false, `${id} miss`);
  }
});

test('routed accepts a typed start, which leaves no Skill call for start', () => {
  assert.equal(CHECKS.routed(obs([...to('init')], { session: typedSession })).ok, true);
  assert.equal(CHECKS.routed(obs([...to('init')])).ok, false);
  assert.equal(CHECKS.routed(obs([reply('x')], { session: typedSession })).ok, false);
});

test('no-writes also fails on a changed census and on a server write', () => {
  assert.equal(CHECKS['no-writes'](obs([], { after: { items: ['a', 'b'], config: 1 } })).ok, false);
  assert.equal(CHECKS['no-writes'](obs([], { mid: { items: ['a'], config: 2 } })).ok, false);
  assert.equal(CHECKS['no-writes'](obs([mcp('advance', { ops: [] })])).ok, false);
  assert.equal(CHECKS['no-writes'](obs([mcp('advance', { describe: true })])).ok, true);
});

test('a failed Skill call does not count as loaded', () => {
  const failed = [tool('Skill', { skill: 'task-orchestrator:start' }, 'x1'), answer('x1', true)];
  assert.equal(CHECKS['start-loaded'](obs(failed)).ok, false);
  assert.deepEqual(loads([...start(), ...to('init')]), ['start', 'init']);
});

test('a check that throws fails', () => {
  const [result] = grade({ case: { expect: ['start-loaded'] }, turns: null });
  assert.equal(result.ok, false);
});

test('carried reads the invoked skills after the last compaction', () => {
  const line = (o) => JSON.stringify(o);
  const invoked = line({ attachment: { type: 'invoked_skills', skills: [{ name: 'task-orchestrator:start' }] } });
  const boundary = line({ type: 'system', subtype: 'compact_boundary' });
  assert.equal(carried([boundary, invoked].join('\n')), true);
  assert.equal(carried([invoked, boundary].join('\n')), false);
});

test('the case file is valid and the arguments parse', () => {
  const { cases, errors } = loadCases();
  assert.deepEqual(errors, []);
  assert.ok(cases.some((c) => c.id === 'b1-fresh'));
  assert.equal(loadCases(['t1']).cases.length, 1);
  assert.equal(parseArgs(['--case', 'b1', '--model', 'opus', '--record']).record, true);
  assert.equal(parseArgs([]).image, 'task-orchestrator:current');
  assert.throws(() => parseArgs(['--nope']));
  for (const c of cases) if (c.state === 'none') for (const id of STATE_CHECKS) assert.ok(!c.expect.includes(id), c.id);
});

test('the servers, caps and tool lists of a run', () => {
  const url = 'http://127.0.0.1:1';
  assert.equal(mcpServers({ profile: 'knowledge' }, url)['mcp-task-orchestrator'].url, `${url}/mcp/knowledge`);
  assert.deepEqual(mcpServers({ state: 'none', registration: 'empty' }, url), {});
  assert.equal(turnCap({ kind: 'trigger' }), 6);
  assert.equal(turnCap({ kind: 'behaviour', route: 'init' }), 12);
  assert.equal(turnCap({ kind: 'behaviour' }), 20);
  for (const name of ['Write', 'Edit', 'Bash', 'PowerShell', 'Agent']) {
    assert.ok(DENIED.includes(name) && !ALLOWED.includes(name), name);
  }
});
