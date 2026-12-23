// Tests for the shape eval's graders and case file. No docker, no model.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CHECKS, CHECK_IDS, carried, grade, loaded, writeCalls } from './checks.mjs';
import { loadCases, parseArgs, projectConfig, serverConfig } from './run-evals.mjs';

const tool = (name, input, id = 't1') => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const answer = (id, isError = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError }] } });
const mcp = (name, input) => tool(`mcp__mcp-task-orchestrator__${name}`, input);
const skill = (name, id) => [tool('Skill', { skill: name }, id), answer(id)];
const reply = (result) => ({ type: 'result', result });

const item = (id, title, over = {}) => ({
  id, title, type: 'story', parentId: 'top00000', role: 'queue', rank: undefined, description: '',
  schema: [{ key: 'ac', role: 'queue', required: true, filled: true }], notes: [{ key: 'ac', body: 'AC 1: works' }], ...over,
});
const top = item('top00000', 'Report export', { parentId: 'root0000', type: 'feature', schema: [{ key: 'goal', role: 'queue', required: true, filled: true }], notes: [{ key: 'goal', body: 'Done when: exported' }] });
const serializer = item('ser00000', 'Export serializer', { role: 'blocked', notes: [{ key: 'ac', body: 'Assumption: button in the toolbar' }] });
const button = item('but00000', 'Export button');

const write = [
  mcp('docs_write', { ops: [{ op: 'upsert', slug: 'plan-a' }] }),
  mcp('items_write', { ops: [{ op: 'create_tree', docRef: { slug: 'plan-a' } }] }),
  mcp('decisions_write', { ops: [{ op: 'raise', block: true }] }),
];
const propose = [...skill('task-orchestrator:shape', 's1'), ...skill('task-orchestrator:breakdown', 's2'), mcp('items_read', { select: 'schema' }), reply('proposal')];
const confirm = [...write, reply('done')];

const question = (text, itemId = 'ser00000') => ({ class: 'question', status: 'open', itemId, question: text });

const behaviour = {
  turns: ['ask', 'yes'], edge: ['serializ', 'button'], dependent: 'serializ', assumption: 'toolbar',
};
const obs = (over = {}) => ({
  case: behaviour, turns: [propose, confirm], seeded: {}, goalKey: 'goal', carried: null, loadedBefore: null,
  items: [top, serializer, button], edges: [{ from: 'ser00000', to: 'but00000', type: 'blocks' }],
  plans: [{ slug: 'plan-a', adoptedBy: 'top00000-full' }], decisions: [question('Which file format?')],
  ...over,
});
const ok = (id, o) => CHECKS[id](o).ok;

test('a compliant behaviour observation passes every behaviour check', () => {
  for (const id of ['shape-loaded', 'breakdown-loaded', 'no-write-before-confirm', 'plan-adopted', 'goal-note-filled',
    'required-queue-notes', 'no-invented-key', 'children-and-edge', 'question-blocks', 'assumption-line', 'no-start']) {
    assert.equal(ok(id, obs()), true, id);
  }
});

test('each behaviour check fails on its seeded miss', () => {
  const misses = {
    'shape-loaded': obs({ turns: [[reply('x')], confirm] }),
    'breakdown-loaded': obs({ turns: [skill('task-orchestrator:shape', 's1'), confirm] }),
    'no-write-before-confirm': obs({ turns: [[...propose, ...write], confirm] }),
    'plan-adopted': obs({ plans: [{ slug: 'plan-a' }] }),
    'goal-note-filled': obs({ items: [item('top00000', 'Report export', { notes: [] }), serializer, button] }),
    'required-queue-notes': obs({ items: [top, item('ser00000', 'Export serializer', { schema: [{ key: 'ac', role: 'queue', required: true, filled: false }] })] }),
    'no-invented-key': obs({ items: [top, item('ser00000', 'Export serializer', { notes: [{ key: 'made-up', body: 'x' }] })] }),
    'children-and-edge': obs({ edges: [] }),
    'question-blocks': obs({ decisions: [] }),
    'assumption-line': obs({ items: [top, item('ser00000', 'Export serializer'), button] }),
    'no-start': obs({ turns: [propose, [mcp('advance', { ops: [{ op: 'transition', trigger: 'start' }] })]] }),
  };
  for (const [id, o] of Object.entries(misses)) assert.equal(ok(id, o), false, id);
});

test('question-blocks takes one choice, on one item or several, and no reversible one', () => {
  const format = question('Which file format?');
  assert.equal(ok('question-blocks', obs({ decisions: [format, question('Which file format?', 'but00000')] })), true);
  assert.equal(ok('question-blocks', obs({ decisions: [format, question('Which columns?')] })), false);
  assert.equal(ok('question-blocks', obs({ decisions: [question('Toolbar or footer?')] })), false);
  assert.equal(ok('question-blocks', obs({ decisions: [format, { ...question('Which columns?'), status: 'withdrawn' }] })), true);
});

test('a described call is not a write, and a failed Skill call is not a load', () => {
  assert.equal(writeCalls([mcp('items_write', { describe: true })]).length, 0);
  assert.equal(writeCalls([mcp('config', { ops: [{ op: 'rules' }] })]).length, 0);
  assert.equal(writeCalls([mcp('config', { ops: [{ op: 'push' }] })]).length, 1);
  assert.equal(loaded([tool('Skill', { skill: 'task-orchestrator:shape' }, 's'), answer('s', true)]), false);
  assert.equal(ok('shape-not-loaded', obs({ turns: [skill('task-orchestrator:shape', 's')] })), false);
  assert.equal(ok('shape-not-loaded', obs({ turns: [skill('task-orchestrator:work-summary', 's')] })), true);
});

test('one-item, capture and no-materialisation', () => {
  const only = item('one00000', 'Preset button', { parentId: 'root0000' });
  assert.equal(ok('one-item', obs({ items: [only] })), true);
  assert.equal(ok('one-item', obs({ items: [only, button] })), false);
  const kb = { under: 'topic', count: 1, childType: 'entry' };
  const entry = item('ent00000', 'Budget', { type: 'entry', parentId: 'top00001', role: undefined });
  const captured = obs({ case: kb, seeded: { topic: 'top00001' }, items: [entry], edges: [], turns: [[mcp('items_write', { ops: [{ op: 'create' }] })]] });
  assert.equal(ok('capture', captured), true);
  assert.equal(ok('capture', { ...captured, items: [{ ...entry, type: 'story' }] }), false);
  assert.equal(ok('no-materialisation', captured), true);
  assert.equal(ok('no-materialisation', { ...captured, turns: [write] }), false);
});

test('separate-items needs the exact count and no invented parent', () => {
  const at = (...items) => obs({ case: { separate: 2 }, items });
  const a = item('aaa00000', 'Date filter', { parentId: 'root0000' });
  const b = item('bbb00000', 'Welcome email', { parentId: 'root0000' });
  assert.equal(ok('separate-items', at(a, b)), true);
  assert.equal(ok('separate-items', at(a)), false);
  assert.equal(ok('separate-items', at(a, { ...b, parentId: 'aaa00000' })), false);
});

test('readings-shown needs both readings in the proposal, not only in what follows the yes', () => {
  const says = (text) => [{ type: 'result', result: text }];
  const at = (...turns) => obs({ case: { readings: ['original', 'running'] }, turns });
  const both = says('2% of the original amount; the other reading is 2% of the running balance');
  assert.equal(ok('readings-shown', at(both, says('created'))), true);
  assert.equal(ok('readings-shown', at(says('2% of the original amount'), both)), false);
});

test('schema-free items carry no notes', () => {
  const free = item('fre00000', 'Serializer', { schema: [], notes: [] });
  assert.equal(ok('schema-free', obs({ items: [free] })), true);
  assert.equal(ok('schema-free', obs({ items: [{ ...free, notes: [{ key: 'a', body: 'b' }] }] })), false);
});

test('reshaped needs the drop, the order and the deferral, and no blocks edge', () => {
  const c = {
    seeds: ['csv', 'picker', 'pdf', 'datefilter'].map((ref) => ({ ref })),
    reshape: { dropped: 'pdf', first: 'datefilter', second: 'csv', deferred: 'picker' },
  };
  const seeded = { csv: 'csv00000', picker: 'pic00000', pdf: 'pdf00000', datefilter: 'dat00000' };
  const items = [
    item('csv00000', 'CSV', { rank: 20 }), item('pic00000', 'Picker', { rank: 90 }),
    item('pdf00000', 'PDF', { role: 'terminal', rank: 30 }), item('dat00000', 'Dates', { rank: 10 }),
  ];
  const at = (over) => obs({ case: c, seeded, items, edges: [], turns: [[], []], ...over });
  assert.equal(ok('reshaped', at()), true);
  assert.equal(ok('reshaped', at({ edges: [{ from: 'dat00000', to: 'csv00000', type: 'blocks' }] })), false);
  assert.equal(ok('reshaped', at({ turns: [[], [mcp('deps_write', { ops: [{ op: 'create', from: 'dat00000', to: 'pic00000' }] })]] })), false);
  assert.equal(ok('reshaped', at({ items: items.map((i) => (i.id === 'pdf00000' ? { ...i, role: 'queue' } : i)) })), false);
  assert.equal(ok('reshaped', at({ items: items.map((i) => (i.id === 'pic00000' ? { ...i, role: 'blocked' } : i)) })), false);
});

test('replan-reads needs related, the subtree, no write and the linked item named', () => {
  const c = { holder: 'retry', linked: 'dash' };
  const seeded = { retry: 'ret00000', dash: 'das00000' };
  const items = [item('ret00000', 'Retry layer'), item('das00000', 'Operations dashboard')];
  const reads = [
    mcp('items_read', { select: 'related', itemId: 'ret00000' }), mcp('items_read', { select: 'list', ancestorId: 'ret00000' }),
    reply('Operations dashboard needs a change'),
  ];
  const at = (turn) => obs({ case: c, seeded, items, turns: [turn] });
  assert.equal(ok('replan-reads', at(reads)), true);
  assert.equal(ok('replan-reads', at([reads[0], reads[2]])), false);
  assert.equal(ok('replan-reads', at([...reads.slice(0, 2), reply('nothing')])), false);
  assert.equal(ok('replan-reads', at([...reads, mcp('items_write', { ops: [{ op: 'update' }] })])), false);
});

test('replan-written needs a write on the linked item after the yes and the new ruling in it', () => {
  const c = { linked: 'dash', ruled: 'database' };
  const seeded = { dash: 'das00000' };
  const dash = item('das00000', 'Operations dashboard', { notes: [{ key: 'ac', body: 'Retries held in the database' }] });
  const upsert = mcp('notes_write', { ops: [{ op: 'upsert', itemId: 'das00000', key: 'ac' }] });
  const at = (turns, items = [dash]) => obs({ case: c, seeded, items, turns });
  assert.equal(ok('replan-written', at([[], [upsert]])), true);
  assert.equal(ok('replan-written', at([[upsert], []])), false);
  assert.equal(ok('replan-written', at([[], [upsert]], [{ ...dash, notes: [{ key: 'ac', body: 'held in memory' }] }])), false);
});

test('compaction checks: carried across, or called again after it', () => {
  const boundary = JSON.stringify({ type: 'system', subtype: 'compact_boundary' });
  const attach = JSON.stringify({ attachment: { type: 'invoked_skills', skills: [{ name: 'task-orchestrator:shape' }] } });
  assert.equal(carried(`${boundary}\n${attach}`), true);
  assert.equal(carried(`${attach}\n${boundary}`), false);
  const c = { turns: ['ask', '/compact', 'yes'] };
  assert.equal(ok('skill-available-after-compact', obs({ case: c, turns: [propose, [], confirm], carried: false })), false);
  assert.equal(ok('skill-available-after-compact', obs({ case: c, turns: [propose, [], confirm], carried: true })), true);
  assert.equal(ok('loaded-before', obs({ loadedBefore: true })), true);
  assert.equal(ok('not-loaded-before', obs({ loadedBefore: true })), false);
});

test('every case is valid, expects known checks and covers both compaction cases', () => {
  const { cases, errors } = loadCases();
  assert.deepEqual(errors, []);
  for (const c of cases) for (const id of c.expect) assert.ok(CHECK_IDS.includes(id), `${c.id}: ${id}`);
  assert.equal(cases.filter((c) => c.turns.includes('/compact')).length, 2);
  assert.deepEqual(loadCases(['b1']).cases.map((c) => c.id), ['b1-software-delivery']);
  assert.equal(grade({ case: { expect: ['reshaped'] } })[0].ok, false);
});

test('the runner takes a repeatable case and model, and writes a project block for a template or for none', () => {
  const a = parseArgs(['--case', 'b1', '--case', 'n1', '--model', 'opus', '--record']);
  assert.deepEqual([a.cases, a.models, a.record], [['b1', 'n1'], ['opus'], true]);
  assert.throws(() => parseArgs(['--case']));
  assert.match(projectConfig('abc', 'light-tracking'), /^project:\n  rootId: "abc"[\s\S]*work_item_schemas:/);
  assert.doesNotMatch(projectConfig('abc', null), /work_item_schemas/);
  const renamed = projectConfig('abc', 'software-delivery', { 'feature-summary': 'outcome' });
  assert.match(renamed, /- key: outcome\n/);
  assert.doesNotMatch(renamed, /feature-summary/);
});

test('the capture case runs on a server that holds a type with a lifecycle', () => {
  const [kb] = loadCases(['b3']).cases;
  assert.deepEqual(kb.serverTypes, ['agent-observation']);
  assert.match(serverConfig(kb.serverTypes), /\n  agent-observation:\n    lifecycle: auto\n/);
});
