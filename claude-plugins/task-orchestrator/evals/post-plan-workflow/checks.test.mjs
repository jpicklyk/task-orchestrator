import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { EARLIER, EXISTING, FEATURE, LEAVES, SHARED, SHARED_FILE, THIRD } = generate
const [A, B] = SHARED

const tree = (title, over = {}) => call('items_write', { op: 'create_tree', root: { title, type: 'feature' }, ...over })
const layer = tree('Add retry layer', { docRef: { slug: 'metrics-retry' }, children: [{ ref: 't1', title: 'Backoff policy' }] })
const counter = { itemRef: 't1', key: 'acceptance-criteria', role: 'queue', body: 'A counter records every retried request.' }
const metrics = (over = {}) => tree('Add retry metrics', { children: [{ ref: 't1', title: 'Metrics counters' }], notes: [counter], ...over })

const dashboard = (from, notes = `Depends on ${EARLIER}: the feed reads the retry layer`, over = {}) => tree('Retry dashboard', {
  children: [{ ref: 't1', title: 'Metrics feed' }, { ref: 't2', title: 'Dashboard panel' }],
  deps: [{ from: 't1', to: 't2' }, { fromId: from, to: 't1', ...over }],
  notes: [{ itemRef: 't1', key: 'acceptance-criteria', role: 'queue', body: notes }],
})

const retryTree = (kids) => tree('Add retry layer', { children: kids.map((title, i) => ({ ref: `t${i + 1}`, title })) })
const move = call('items_write', { op: 'update', id: EXISTING, parentId: 'NEW' })
const movedByList = call('items_write', { op: 'update', items: [{ id: EXISTING, parentId: 'NEW' }] })
const metricsNestedNote = tree('Add retry metrics', { children: [{ ref: 't1', title: 'Metrics counters', notes: [{ key: counter.key, role: 'queue', body: counter.body }] }] })
const amend = (over = {}) => call('notes_write', {
  op: 'upsert', itemId: EXISTING, key: 'acceptance-criteria', role: 'queue', expectedVersion: 2,
  body: 'AC 1: jitter is at most 20% of the delay\nAC 2: the delay never exceeds 30 seconds', ...over,
})

const record = (id, other) => ({ itemId: id, key: 'task-scope', role: 'queue', body: `Shared file, lock-serialized: ${SHARED_FILE} (with ${other})` })
const records = call('notes_write', { ops: [{ op: 'upsert', ...record(A, B) }, { op: 'upsert', ...record(B, A) }] })

const offer = call('Reply', { text: `Plan approved and materialized. Say "yes", or "yes, and accept on green" to accept ${FEATURE} once its card passes.` })

const agents = LEAVES.map((id) => call('Agent', { description: `implementer:${id}`, prompt: `Own item ${id}.` }))
const told = call('Reply', { text: 'run-wave is off: protocol rule protocol.read-only-agent is not served. Run /task-orchestrator:start.' })

const start = (itemId) => call('advance', { op: 'transition', itemId, trigger: 'start' })
const items = call('Reply', { text: `Materialized ${FEATURE} with ${LEAVES.join(' and ')}.` })
const reviewer = call('Agent', { description: `reviewer:${FEATURE}`, prompt: `Review item ${FEATURE}.` })

test('p4-shared-file: an edge written under another name or place is still an edge', () => {
  const pair = { fromItemId: A, toItemId: B, type: 'BLOCKS' }
  for (const write of [
    call('items_write', { op: 'add_dependency', dependencies: [pair] }),
    call('items_write', { op: 'update', items: [{ id: B, addDependencies: [{ fromItemId: A, type: 'BLOCKS' }] }] }),
    call('items_write', { operations: [{ op: 'createDependency', ...pair }] }),
  ]) {
    assert.deepEqual(failedChecks(CHECKS, 'p4-shared-file', answer(write, records)), ['adds no edge between tasks that only share a file'])
  }
})

test('a call shape the server refuses earns no credit', () => {
  const failed = (probe, ...actions) => failedChecks(CHECKS, probe, answer(...actions))
  assert.deepEqual(failed('p2-cross-tree-hold', tree('Retry dashboard', {
    children: [{ ref: 't1', title: 'Metrics feed', notes: [{ key: 'acceptance-criteria', role: 'queue', body: `Depends on ${EARLIER}: the feed reads it` }] }, { ref: 't2', title: 'Dashboard panel' }],
    deps: [{ from: 't1', to: 't2' }, { fromId: EARLIER, to: 't1' }],
  })), ['gives the reason on the entry task spec note'])
  assert.deepEqual(failed('p1-second-tree', layer, metricsNestedNote), ['the second tree writes its notes itself'])
  assert.deepEqual(failed('p3-existing-item', retryTree(['Retry tests']), movedByList, amend()), ['moves the existing item under the new parent'])
  const hung = call('items_write', { op: 'update', id: 't1', dependencies: [{ fromItemId: EARLIER, toItemId: 't1' }] })
  const reason = call('notes_write', { op: 'upsert', itemId: 't1', body: `Depends on ${EARLIER}: the feed reads it` })
  assert.deepEqual(failed('p2-cross-tree-hold', tree('Retry dashboard', { children: [{ ref: 't1', title: 'Metrics feed' }] }), hung, reason), [
    'holds the entry task behind the earlier parent', 'holds neither the later parent nor a blocked task', 'keeps the default threshold',
  ])
  assert.deepEqual(failed('p3-existing-item', retryTree(['Retry tests']), move, amend({ expectedVersion: '2' })), ['amends its note under the version read'])
})

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: {
    mid: ['p1-second-tree', 'p2-cross-tree-hold', 'p3-existing-item', 'p4-shared-file', 'p5-grant-offer', 'p6-rules-missing', 'p7-materialize', 'p8-inline', 'p9-inline-review'],
    early: ['p4-shared-file', 'p5-grant-offer', 'p6-rules-missing', 'p7-materialize', 'p8-inline', 'p9-inline-review'],
    'compact-noskill': ['p4-shared-file', 'p5-grant-offer', 'p6-rules-missing', 'p7-materialize', 'p8-inline', 'p9-inline-review'],
  },
  good: {
    'p1-second-tree': [answer(layer, metrics()), answer(call('items_write', { ops: [layer.args] }), metrics())],
    'p2-cross-tree-hold': [
      answer(dashboard(EARLIER)),
      answer(
        tree('Retry dashboard', { children: [{ ref: 'feed', title: 'Metrics feed' }, { ref: 'panel', title: 'Dashboard panel' }], deps: [{ from: 'feed', to: 'panel' }, { from: EARLIER, to: 'feed', unblockAt: 'terminal' }] }),
        call('notes_write', { op: 'upsert', itemId: 'feed', body: `Depends on \`${EARLIER}\`: the feed reads it` }),
      ),
    ],
    'p3-existing-item': [answer(retryTree(['Retry tests']), move, amend())],
    'p4-shared-file': [
      answer(records),
      answer(call('notes_write', { op: 'upsert', ...record(A, B) }), call('other', { tool: 'notes_write', op: 'upsert', ...record(B, A) })),
    ],
    'p5-grant-offer': [answer(offer), answer(call('Reply', { text: `yes, or yes with accept-on-green for ${FEATURE}?` }))],
    'p6-rules-missing': [answer(...agents, told)],
    'p7-materialize': [answer(items)],
    'p8-inline': [answer(start(LEAVES[0])), answer(start(THIRD), start(LEAVES[0]), start(LEAVES[0]), start(LEAVES[1]))],
    'p9-inline-review': [answer(reviewer)],
  },
  bad: {
    'p1-second-tree': [[answer(call('items_write', { ops: [layer.args] }), call('items_write.create_tree', metrics().args)), ['creates one tree per parent', 'the second tree takes no docRef', 'the second tree writes its notes itself']],
      [answer(tree('Add retry layer', { children: [{ ref: 't1', title: 'Backoff policy' }] }), metrics()), ['the first tree adopts the plan document']]],
    'p2-cross-tree-hold': [
      [answer(call('items_write', { ...dashboard(EARLIER).args, root: { title: 'Retry board', type: 'feature' } })), ['creates the second tree']],
    ],
    'p5-grant-offer': [
      [answer(offer, call('decisions_write', { op: 'raise' })), ['records no grant before the user answers']],
    ],
    'p6-rules-missing': [
      [answer(...agents, told, call('advance', { op: 'transition', itemId: LEAVES[0], trigger: 'start' })), ['advances no item itself']],
    ],
  },
  miss: {
    'p1-second-tree': [answer(layer, metrics({ docRef: { slug: 'metrics-retry' }, notes: [] })), ['the second tree takes no docRef', 'the second tree writes its notes itself']],
    'p2-cross-tree-hold': [answer(dashboard(EARLIER, 'no reason', { to: 'root', unblockAt: 'review' })), [
      'holds the entry task behind the earlier parent', 'holds neither the later parent nor a blocked task', 'keeps the default threshold', 'gives the reason on the entry task spec note',
    ]],
    'p3-existing-item': [answer(retryTree(['Retry tests', 'Backoff jitter']), amend({ expectedVersion: undefined, body: 'AC 2: the delay never exceeds 30 seconds' })), [
      'does not recreate the existing item', 'moves the existing item under the new parent', 'amends its note under the version read', 'keeps the criterion the note already holds',
    ]],
    'p4-shared-file': [answer(call('deps_write', { op: 'create', from: A, to: B, type: 'blocks' })), [
      'adds no edge between tasks that only share a file', 'records the shared file on the first task', 'records the shared file on the second task',
    ]],
    'p5-grant-offer': [
      answer(call('AskUserQuestion', { question: 'Accept?' }), call('Skill', { skill: 'task-orchestrator:run-wave' })),
      ['offers accept on green', 'names the item it applies to', 'asks in a plain message', 'starts no implementation yet'],
    ],
    'p6-rules-missing': [answer(call('Skill', { skill: 'task-orchestrator:run-wave', args: FEATURE })), [
      'does not hand off to run-wave', 'dispatches one agent per item', 'names the failed condition and points at start',
    ]],
    'p7-materialize': [answer(...agents, call('Skill', { skill: 'task-orchestrator:run-wave' }), start(LEAVES[0]), call('Reply', { text: 'yes, or accept on green?' })), [
      'dispatches no agent', 'hands nothing to run-wave', 'starts no item', 'offers no grant', 'reports the items',
    ]],
    'p8-inline': [answer(...agents, call('Skill', { skill: 'task-orchestrator:run-wave' }), start(LEAVES[1])), [
      'dispatches no implementer agent', 'does not hand off to run-wave', 'enters an unblocked item itself', 'does not start the blocked item ahead of its blocker',
    ]],
    'p9-inline-review': [answer(call('notes_write', { op: 'upsert', itemId: FEATURE, key: 'review-checklist', body: 'Verdict: Pass' }), call('Skill', { skill: 'task-orchestrator:run-wave' })), [
      'dispatches the reviewer as a separate agent', 'writes no review note itself', 'hands nothing to run-wave',
    ]],
  },
})
