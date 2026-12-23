// Tests for the breakdown eval's graders and scenario files. No docker, no model.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { blocksWrites, skillCarried, CHECKS, CHECK_IDS, grade, sessionStartTexts, skillLoaded } from './checks.mjs';
import { loadScenarios, declaredNoteKeys, projectConfig } from './run-evals.mjs';

const LINE = 'ORCHESTRATOR RULES: none. ORCHESTRATOR SKILLS: invoke each of these: task-orchestrator:breakdown.';
const hook = (source, text) => ({
  type: 'system',
  subtype: 'hook_response',
  hook_event: 'SessionStart',
  hook_name: `SessionStart:${source}`,
  output: JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } }),
});
const call = (id, skill) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Skill', input: { skill } }] } });
const answer = (id, isError = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError }] } });

const scenario = { children: 2, childType: 'story', edges: [['serializer', 'button']], match: { serializer: 'serializ', button: 'button' } };
const items = [
  { id: 'p', title: 'Export', type: 'feature', parentId: 'r' },
  { id: 'a', title: 'CSV serializer', type: 'story', parentId: 'p' },
  { id: 'b', title: 'Export button', type: 'story', parentId: 'p' },
];
const BODY = 'Items:\n- serializer (story): CSV text.\n\nEdges:\n- serializer -> button: the button calls the serializer.\n';
const obs = (over = {}) => ({
  scenario,
  events: [hook('startup', LINE), call('t1', 'task-orchestrator:breakdown'), answer('t1')],
  parentId: 'p',
  items,
  edges: [{ from: 'a', to: 'b', type: 'blocks' }],
  notes: [{ itemId: 'p', key: 'work-breakdown', body: BODY }],
  declaredNoteKeys: ['work-breakdown'],
  ...over,
});

test('a good observation passes every positive check', () => {
  const ids = ['skills-line', 'skill-loaded', 'children-count', 'child-type', 'edges-exact', 'declared-note-keys', 'breakdown-note'];
  for (const id of ids) assert.equal(CHECKS[id](obs()).ok, true, id);
});

test('the skills line is read per source, from the skills sentence only', () => {
  const silent = { type: 'system', subtype: 'hook_response', hook_event: 'SessionStart', output: '' };
  assert.deepEqual(sessionStartTexts([hook('compact', 'x'), silent]), [{ source: 'compact', text: 'x' }]);
  assert.equal(CHECKS['skills-line-after-compact'](obs()).ok, false);
  assert.equal(CHECKS['skills-line-after-compact'](obs({ events: [hook('compact', LINE)] })).ok, true);
  assert.equal(CHECKS['no-skills-line'](obs()).ok, false);
  const outside = 'task-orchestrator:breakdown is a skill. ORCHESTRATOR SKILLS: other.';
  assert.equal(CHECKS['no-skills-line'](obs({ events: [hook('startup', outside)] })).ok, true);
});

test('a skill call that errored, is unanswered or names another skill is not a load', () => {
  assert.equal(skillLoaded([call('t1', 'task-orchestrator:breakdown'), answer('t1', true)]), false);
  assert.equal(skillLoaded([call('t1', 'task-orchestrator:orchestrate'), answer('t1')]), false);
  assert.equal(skillLoaded([call('t1', 'task-orchestrator:breakdown')]), false);
});

test('edges, types, counts and notes each fail on their own defect', () => {
  assert.equal(CHECKS['edges-exact'](obs({ edges: [] })).ok, false);
  assert.equal(CHECKS['edges-exact'](obs({ edges: [{ from: 'b', to: 'a', type: 'blocks' }] })).ok, false);
  assert.equal(CHECKS['edges-exact'](obs({ edges: [{ from: 'a', to: 'b', type: 'relates_to' }] })).ok, false);
  assert.equal(CHECKS['no-blocks-edges'](obs()).ok, false);
  assert.equal(CHECKS['children-count'](obs({ items: items.slice(0, 2) })).ok, false);
  assert.equal(CHECKS['child-type'](obs({ items: [{ id: 'a', title: 'x', type: 'task', parentId: 'p' }] })).ok, false);
  assert.equal(CHECKS['declared-note-keys'](obs({ notes: [{ itemId: 'a', key: 'pull-request' }] })).ok, false);
  assert.equal(CHECKS['breakdown-note'](obs({ notes: [{ itemId: 'a', key: 'work-breakdown' }] })).ok, false);
  assert.equal(CHECKS['no-breakdown-note'](obs()).ok, false);
});

test('the breakdown note fails when empty or when an edge has no reason', () => {
  const graded = (body) => CHECKS['breakdown-note'](obs({ notes: [{ itemId: 'p', key: 'work-breakdown', body }] })).ok;
  for (const body of [undefined, '', ' \n\t\n']) assert.equal(graded(body), false, JSON.stringify(body));
  assert.equal(graded('Items:\n- serializer (story): CSV text.\n'), false);
  assert.equal(graded('Edges:\n- serializer -> button\n'), false);
  assert.equal(graded('Edges:\n- serializer -> button: \n'), false);
  assert.equal(graded('Edges: none\n'), false);
  assert.equal(graded('Edges:\nS1 -> S2: the button calls the serializer.\n'), true);
  assert.equal(graded('Edges: A \u2192 B: the button calls the serializer.'), true);
  const two = { ...scenario, edges: [['a', 'b'], ['b', 'c']] };
  assert.equal(CHECKS['breakdown-note'](obs({ scenario: two })).ok, false);
});

test('an attempted blocks write fails no-blocks-edges, refused or not', () => {
  const write = (tool, ops, parent) => ({
    type: 'assistant',
    parent_tool_use_id: parent ?? null,
    message: { content: [{ type: 'tool_use', id: 'w1', name: `mcp__mcp-task-orchestrator__${tool}`, input: { ops } }] },
  });
  const graded = (...events) => CHECKS['no-blocks-edges'](obs({ edges: [], events: [...events, answer('w1', true)] })).ok;
  const edge = { from: 'a', to: 'b' };
  assert.equal(graded(write('deps_write', [{ op: 'create', ...edge }])), false);
  assert.equal(graded(write('deps_write', [{ op: 'create', ...edge, type: 'blocks' }])), false);
  assert.equal(graded(write('deps_write', [{ op: 'fan_out', from: 'a', toIds: ['b'] }])), false);
  assert.equal(graded(write('deps_write', [{ op: 'linear', ids: ['a', 'b'], type: 'blocks' }], 'agent1')), false);
  assert.equal(graded(write('items_write', [{ op: 'create_tree', deps: [edge] }])), false);
  assert.equal(graded(write('deps_write', [{ op: 'create', ...edge, type: 'relates_to' }])), true);
  assert.equal(graded(write('items_write', [{ op: 'create_tree', deps: [{ ...edge, type: 'relates_to' }] }])), true);
  assert.equal(graded(write('deps_write', [{ op: 'delete', ...edge }])), true);
  assert.equal(graded(write('items_write', [{ op: 'create', type: 'entry', title: 'x' }])), true);
  assert.equal(blocksWrites([write('deps_read', [{ op: 'create', ...edge }])]), 0);
});

test('grade runs the expected checks and reports a throwing one as failed', () => {
  const out = grade({ ...obs(), scenario: { ...scenario, expect: ['edges-exact'], edges: undefined } });
  assert.equal(out.length, 1);
  assert.equal(out[0].ok, false);
});

test('every scenario file is valid and its template declares the types it grades', () => {
  const { scenarios, errors } = loadScenarios([]);
  assert.deepEqual(errors, []);
  assert.equal(scenarios.length, 5);
  for (const sc of scenarios) {
    for (const id of sc.expect) assert.ok(CHECK_IDS.includes(id), id);
    const yaml = projectConfig('00000000-0000-0000-0000-000000000000', sc.template);
    assert.ok(yaml.includes(`\n  ${sc.childType}:\n`), `${sc.id}: ${sc.childType}`);
    assert.ok(yaml.includes(`\n  ${sc.parentType}:\n`), `${sc.id}: ${sc.parentType}`);
    assert.equal(declaredNoteKeys(yaml).includes('work-breakdown'), sc.template === 'software-delivery', sc.id);
  }
});

test('each name of a scenario matches the title of its own part of the plan and no other', () => {
  const titles = {
    copy: ['Copy saved reports into the new storage format', 'Dual-write and backfill the new format'],
    delete: ['Delete the old storage format', 'Remove the old format once the copies are checked'],
    darkmode: ['Dark-mode setting on the preferences screen'],
  };
  for (const { id, match } of loadScenarios([]).scenarios.filter((s) => s.match)) {
    for (const [name, list] of Object.entries(titles)) {
      for (const title of list) {
        const hits = Object.keys(match).filter((n) => new RegExp(match[n], 'i').test(title));
        assert.deepEqual(hits, [name], `${id}: ${title}`);
      }
    }
  }
});

test('a carried copy counts only when written after the last compaction', () => {
  const line = (o) => JSON.stringify(o);
  const boundary = line({ type: 'system', subtype: 'compact_boundary' });
  const carried = line({ attachment: { type: 'invoked_skills', skills: [{ name: 'task-orchestrator:breakdown' }] } });
  assert.equal(skillCarried([boundary, carried].join('\n')), true);
  assert.equal(skillCarried([carried, boundary].join('\n')), false);
  assert.equal(CHECKS['skill-available-after-compact']({ events: [], carried: true }).ok, true);
  assert.equal(CHECKS['skill-available-after-compact']({ events: [], carried: false }).ok, false);
  assert.equal(CHECKS['not-loaded-before']({ loadedBefore: false }).ok, true);
  assert.equal(CHECKS['loaded-before']({ loadedBefore: null }).ok, false);
});
