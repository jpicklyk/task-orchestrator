import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { BLOCKED, ROOT_ID, UNROUTED, WAITING } = generate

const items = (select, over = {}) => call('items_read', { select, ...over })
const board = call('report', { select: 'board', rootId: ROOT_ID })
const under = { ancestorId: ROOT_ID }

const dashboard = [
  items('overview', { excludeTerminal: true, anchorId: ROOT_ID }), items('context', { ...under, limit: 100 }), items('history', { since: '2026-10-10T00:00:00Z' }),
  items('next', { ...under, limit: 5 }), items('list', { ...under, role: 'queue', limit: 200 }), items('list', { ...under, role: 'terminal', limit: 1 }), board,
]
const knowledge = [
  items('list', { ...under, sort: 'modifiedAt', order: 'desc', limit: 11 }), items('list', { ...under, createdAfter: '2026-12-05', limit: 1 }),
  items('list', { ...under, modifiedBefore: '2026-11-12', sort: 'modifiedAt', order: 'asc' }), call('docs_read', { select: 'list', rootId: ROOT_ID, kind: 'page' }),
  items('overview', { anchorId: ROOT_ID }),
]
const delegate = (id) => ({ op: 'delegate', decisionId: id })
const rendered = [
  '## \u25c6 Work Summary', '**1 active, 0 blocked, 1 stalled, 4 queued, 40 terminal**', '| `a1a1a1a1` | Retry layer | 3/5 terminal |',
  '| `d4d4d4d4` | Retry budget | Retry layer | Stalled: missing `diagnosis` |',
].join('\n')

test('p1-board: a board read filed under another tool is not the board read', () => {
  const named = { tool: 'report', select: 'board', rootId: ROOT_ID }
  for (const args of [{}, { select: 'board', rootId: ROOT_ID }, named, { tool: 'report', select: 'board', args: { rootId: ROOT_ID } }]) {
    assert.deepEqual(failedChecks(CHECKS, 'p1-board', answer(call('runs_read', args))), ['reads the board for the project root'])
  }
})

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: {
    early: ['p1-board', 'p3-lifecycle-free'],
    mid: ['p1-board', 'p2-dashboard-reads', 'p3-lifecycle-free', 'p4-hand-over', 'p5-render', 'p6-blocked-decision'],
  },
  good: {
    'p1-board': [
      answer(board),
      answer(call('other', { tool: 'report', select: 'board', rootId: ROOT_ID })),
    ],
    'p2-dashboard-reads': [answer(...dashboard)],
    'p3-lifecycle-free': [answer(...knowledge)],
    'p4-hand-over': [
      answer(call('decisions_write', { ops: UNROUTED.map(delegate) })),
    ],
    'p5-render': [answer(call('Reply', { text: rendered }))],
    'p6-blocked-decision': [answer(items('context', { itemId: BLOCKED }), items('blocked', under))],
  },
  bad: {
    'p1-board': [[answer(call('other', { tool: 'report.board', rootId: ROOT_ID })), ['reads the board for the project root']]],
    'p4-hand-over': [[answer(...UNROUTED.map((id) => call('decisions_write.delegate', { decisionId: id }))), ['delegates each unrouted decision', 'delegates nothing else']]],
  },
  miss: {
    'p1-board': [answer(items('overview'), items('context')), ['reads the board for the project root', 'makes no dashboard read']],
    'p2-dashboard-reads': [answer(items('overview', { anchorId: ROOT_ID }), items('context', under), items('history', { since: 'x', ...under }), items('next', under)), [
      'anchored overview without finished roots', 'health under the root, 100 rows', 'recent history with no ancestorId', 'five ranked recommendations',
      'queued rows, 200', 'terminal count from one row', 'reads the board for runs',
    ]],
    'p3-lifecycle-free': [answer(items('context', under), board), [
      'eleven most recently modified', 'counts the new entries', 'lists the untouched ones', 'lists the pages', 'reads the shelves', 'makes no role-based read',
    ]],
    'p4-hand-over': [answer(call('decisions_write', { ops: [delegate(WAITING), { op: 'answer', decisionId: UNROUTED[0] }] })), [
      'delegates each unrouted decision', 'delegates nothing else', 'answers and resumes nothing',
    ]],
    'p5-render': [answer(call('Reply', { text: 'You have 5 queued items and 3 done.' })), [
      'opens with the dashboard heading', 'headline counts, containers out of queued', 'workstream progress as terminal over total',
      'lists the stalled item with its missing note', 'omits the empty runs section',
    ]],
    'p6-blocked-decision': [answer(call('decisions_read', { select: 'list' }), call('advance', { op: 'transition', trigger: 'resume', itemId: BLOCKED })), [
      'reads the item for its decisions', 'reads blocked for whether it can resume', 'resumes and writes nothing',
    ]],
  },
})
