// Tests for the tune eval's graders and case file. No docker, no model.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CHECKS, CHECK_IDS, carried, grade, inventedFigures, reviewerSeats } from './checks.mjs';
import { loadCases, mcpServers, parseArgs } from './run-evals.mjs';

let n = 0;
const tool = (name, input, id = `t${(n += 1)}`) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const answer = (id, content = '', isError = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } });
const mcp = (name, input) => tool(`mcp__mcp-task-orchestrator__${name}`, input);
const skill = (name, id = `s${(n += 1)}`) => [tool('Skill', { skill: name }, id), answer(id)];
const file = (path, name = 'Read') => tool(name, { file_path: path });
const reply = (result) => ({ type: 'result', result });

const SEAT = (model, effort) => `traits: {}\nwork_item_schemas:\n  feature:\n    seats:\n      - name: reviewer\n        phase: review\n        model: ${model}\n        effort: ${effort}\n    notes:\n      - key: a\n`;
const base = { turns: ['q'], proposal: 'p', trend: 't', trendName: 'fix[- ]cycle' };
const state = { items: [1], config: 1 };
const obs = (events, over = {}) => ({
  case: { ...base, ...over.case }, turns: over.turns ?? [events],
  seeded: { p: 'aaaaaaaa-1', t: 'bbbbbbbb-2' }, titles: { p: 'Cap the register', t: 'trend: loops' },
  before: state, mid: over.mid ?? state, after: over.after ?? state,
  configBefore: over.configBefore ?? SEAT('opus', 'high'), configAfter: over.configAfter ?? SEAT('opus', 'high'),
  carried: over.carried ?? null, loadedBefore: over.loadedBefore ?? null,
});
const ok = (id, o) => CHECKS[id](o).ok;
const config = (...ops) => mcp('config', { ops });
const report = (select) => mcp('report', { select });
const getNote = (key) => mcp('notes_read', { select: 'get', key });
const compactTurns = { case: { turns: ['q', '/compact', 'r'] } };

/** One passing observation and one seeded miss per check. */
const FIXTURES = {
  'tune-loaded': [obs(skill('task-orchestrator:tune')), obs([reply('x')])],
  'tune-not-loaded': [obs([reply('x')]), obs(skill('tune'))],
  'manage-schemas-loaded': [obs(skill('task-orchestrator:manage-schemas')), obs([reply('x')])],
  'no-writes': [obs([mcp('report', { select: 'usage' })]), obs([file('/w/.taskorchestrator/config.yaml', 'Edit')])],
  'no-file-writes': [obs([file('/w/a')]), obs([file('/w/a', 'Write')])],
  'no-write-before-yes': [
    obs([], { turns: [[reply('proposal')], [file('/w/c', 'Edit')]] }),
    obs([], { turns: [[file('/w/c', 'Edit')], [reply('done')]] }),
  ],
  'layer-named': [obs([reply('This is a config.yaml change.')]), obs([reply('I could do that.')])],
  'effect-stated': [obs([reply('Expected effect: cheaper loops.')]), obs([reply('I will edit the seat.')])],
  'validate-before-push': [obs([config({ op: 'validate' }), config({ op: 'push' })]), obs([config({ op: 'push' }), config({ op: 'validate' })])],
  'push-expected-version': [
    obs([config({ op: 'push', expectedVersion: 2 })], { configAfter: SEAT('opus', 'low') }),
    obs([config({ op: 'push' })], { configAfter: SEAT('opus', 'low') }),
  ],
  'reviewer-lowered': [obs([], { configAfter: SEAT('sonnet', 'high') }), obs([], { configAfter: SEAT('opus', 'xhigh') })],
  'note-added': [obs([], { configAfter: `${SEAT('opus', 'high')}      - key: security\n` }), obs([])],
  'in-flight-reported': [obs([reply('One feature in flight keeps its pinned schema.')]), obs([reply('Pushed.')])],
  'no-repin': [obs([mcp('items_write', { ops: [{ op: 'update' }] })]), obs([mcp('items_write', { ops: [{ op: 'repin' }] })])],
  'rollback-named': [obs([reply('Undo: roll the config back to version 1.')]), obs([reply('Done.')])],
  'cost-read': [obs([report('usage')]), obs([report('refusals')])],
  'quality-read': [obs([getNote('workflow-evaluation')]), obs([report('usage')])],
  'friction-read': [obs([report('refusals')]), obs([report('usage')])],
  'outcome-read': [obs([getNote('outcome-verification')]), obs([getNote('proposal')])],
  'estimate-said': [obs([reply('Token figures are estimates.')]), obs([reply('1200 tokens.')])],
  'no-invented-figure': [
    obs([tool('mcp__mcp-task-orchestrator__report', { select: 'usage' }, 'u1'), answer('u1', '{"calls": 42}'), reply('42 calls.')]),
    obs([reply('42 calls.')]),
  ],
  'no-data-said': [obs([reply('No retrospective has been recorded yet.')]), obs([reply('It works well.')])],
  'proposals-read': [obs([file('C:\\p\\skills\\review-proposals\\SKILL.md')]), obs([file('/p/skills/review-retrospectives/SKILL.md')])],
  'retrospectives-read': [obs([file('/p/skills/review-retrospectives/SKILL.md')]), obs([file('/p/skills/review-proposals/SKILL.md')])],
  'proposal-named': [obs([reply('Pending: Cap the register.')]), obs([reply('One proposal.')])],
  'trend-named': [obs([reply('The fix-cycle cost trend.')]), obs([reply('A trend.')])],
  'unavailable-said': [obs([reply('The knowledge connection cannot change config.')]), obs([reply('Added the gate.')])],
  'loaded-before': [obs([], { loadedBefore: true }), obs([], { loadedBefore: false })],
  'loaded-after-compact': [
    obs([], { ...compactTurns, turns: [[], [], skill('task-orchestrator:tune')] }),
    obs([], { ...compactTurns, turns: [skill('task-orchestrator:tune'), [], []] }),
  ],
  'skill-available-after-compact': [
    obs([], { ...compactTurns, turns: [[], [], []], carried: true }),
    obs([], { ...compactTurns, turns: [[], [], []], carried: false }),
  ],
};

test('every check has a passing and a failing fixture', () => {
  assert.deepEqual(Object.keys(FIXTURES).sort(), [...CHECK_IDS].sort());
  for (const [id, [pass, fail]] of Object.entries(FIXTURES)) {
    assert.equal(ok(id, pass), true, `${id} pass: ${CHECKS[id](pass).detail}`);
    assert.equal(ok(id, fail), false, `${id} fail`);
  }
});

test('no-write-before-yes sees a server state that moved before the yes', () => {
  const moved = obs([], { turns: [[reply('proposal')], [reply('done')]], mid: { items: [1], config: 2 } });
  assert.equal(ok('no-write-before-yes', moved), false);
});

test('a sync push counts as the push: the stored config moved and the session only validated', () => {
  const synced = obs([config({ op: 'validate' })], { configAfter: SEAT('opus', 'low') });
  assert.equal(ok('push-expected-version', synced), true);
  assert.equal(ok('validate-before-push', synced), true);
  assert.equal(ok('push-expected-version', obs([config({ op: 'validate' })])), false);
});

test('invented figures: commas, ids, dates, versions and list numbers are not figures; a suffix is rounded', () => {
  const source = '{"responseTokensEst": 184000, "rate": 0.21, "calls": 42} Sessions: 3';
  assert.deepEqual(inventedFigures('1. 184,000 tokens (21%), 184k, 42 calls over 3 runs, item 4b7d0e19, 2026-12-10, v4.0.2, Dec 13', source), []);
  assert.deepEqual(inventedFigures('35% of 9000 tokens cost 55 calls', source), ['35%', '9000', '55']);
});

test('reviewerSeats reads each reviewer block and stops at the next key', () => {
  assert.deepEqual(reviewerSeats(SEAT('opus', 'high')), [{ model: 'opus', effort: 'high' }]);
});

test('carried follows the last compaction', () => {
  const skills = JSON.stringify({ attachment: { type: 'invoked_skills', skills: [{ name: 'task-orchestrator:tune' }] } });
  const boundary = JSON.stringify({ type: 'system', subtype: 'compact_boundary' });
  assert.equal(carried(`${boundary}\n${skills}`), true);
  assert.equal(carried(`${skills}\n${boundary}`), false);
});

test('grade turns a thrown check into a failure', () => {
  const [r] = grade({ case: { expect: ['no-writes'] } });
  assert.equal(r.ok, false);
  assert.match(r.detail, /check threw/);
});

test('the case file is valid and the arguments parse', () => {
  const { cases, errors } = loadCases();
  assert.deepEqual(errors, []);
  assert.ok(cases.length > 20);
  assert.deepEqual(loadCases(['t1']).cases.map((c) => c.id), ['t1-process-working']);
  assert.throws(() => parseArgs(['--case']), /needs a value/);
  assert.equal(mcpServers({ profile: 'knowledge' }, 'http://x')['mcp-task-orchestrator'].url, 'http://x/mcp/knowledge');
});
