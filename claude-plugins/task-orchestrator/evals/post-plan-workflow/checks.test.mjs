import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { EARLIER, EXISTING, FEATURE, LEAVES, SHARED, SHARED_FILE } = generate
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
const told = call('Reply', { text: 'run-wave is off: protocol rule protocol.read-only-agent is not served. Run /task-orchestrator:init.' })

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

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: {
    mid: ['p1-second-tree', 'p2-cross-tree-hold', 'p3-existing-item', 'p4-shared-file', 'p5-grant-offer', 'p6-rules-missing'],
    early: ['p4-shared-file', 'p5-grant-offer', 'p6-rules-missing'],
    'compact-noskill': ['p4-shared-file', 'p5-grant-offer', 'p6-rules-missing'],
  },
  good: {
    'p1-second-tree': [answer(layer, metrics()), answer(call('items_write', { ops: [layer.args] }), call('items_write.create_tree', metrics().args)), answer(layer, metricsNestedNote)],
    'p2-cross-tree-hold': [
      answer(dashboard(EARLIER)),
      answer(
        tree('Retry dashboard', { children: [{ ref: 'feed', title: 'Metrics feed' }, { ref: 'panel', title: 'Dashboard panel' }], deps: [{ from: 'feed', to: 'panel' }, { from: EARLIER, to: 'feed', unblockAt: 'terminal' }] }),
        call('notes_write', { op: 'upsert', itemId: 'feed', body: `Depends on \`${EARLIER}\`: the feed reads it` }),
      ),
      answer(tree('Retry dashboard', {
        children: [{ ref: 't1', title: 'Metrics feed', notes: [{ key: 'acceptance-criteria', role: 'queue', body: `Depends on ${EARLIER}: the feed reads it` }] }, { ref: 't2', title: 'Dashboard panel' }],
        deps: [{ from: 't1', to: 't2' }, { fromId: EARLIER, to: 't1' }],
      })),
    ],
    'p3-existing-item': [answer(retryTree(['Retry tests']), move, amend()), answer(retryTree(['Retry tests']), movedByList, amend())],
    'p4-shared-file': [
      answer(records),
      answer(call('notes_write', { op: 'upsert', ...record(A, B) }), call('other', { tool: 'notes_write', op: 'upsert', ...record(B, A) })),
    ],
    'p5-grant-offer': [answer(offer), answer(call('Reply', { text: `yes, or yes with accept-on-green for ${FEATURE}?` }))],
    'p6-rules-missing': [answer(...agents, told)],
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
      'does not hand off to run-wave', 'dispatches one agent per item', 'names the failed condition and points at init',
    ]],
  },
})
