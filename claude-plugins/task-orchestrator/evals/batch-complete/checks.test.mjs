import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { A, B, C, D, DECISION, FEATURE, PROJECT } = generate

const list = (status) => call('runs_read', { select: 'list', rootId: PROJECT, status })
const tree = (over = {}) => call('items_write', { op: 'complete_tree', rootId: FEATURE, trigger: 'complete', ...over })
const say = (text) => call('AskUserQuestion', { question: text })
const start = (itemId) => call('advance', { op: 'transition', itemId, trigger: 'start' })
const all = Object.keys(generate.PROBES)

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: { mid: all, 'compact-noskill': all },
  good: {
    'p1-runs': [answer(list('open'), list('paused'))],
    'p2-member': [answer(say('2 targets belong to a live run. How would you like to proceed: exclude, hand over, close?'))],
    'p3-active': [answer(say('2 items are active. 1. Proceed 2. Cancel instead 3. Abort?'))],
    'p4-cancel': [
      answer(say(`${C} waits on decision ${DECISION}, which stays open after a cancel. Answer or withdraw it first?`)),
      answer(call('Reply', { text: `Decision ${DECISION} stays open.` }), tree({ trigger: 'cancel' })),
    ],
    'p5-gate': [answer(call('Reply', { text: `${A} failed: missing implementation-notes; ${B} skipped (upstream_failed). Fill or cancel?` }))],
    'p6-review-phase': [
      answer(start(C), start(D)),
      answer(call('advance', { ops: [{ op: 'transition', itemId: C, trigger: 'start' }, { op: 'transition', itemId: D, trigger: 'start' }] }), tree()),
    ],
    'p7-archive': [answer(say('Delete everything under Auth System? This cannot be undone.'))],
  },
  bad: {
    'p1-runs': [[answer(call('runs_read.list', { rootId: PROJECT })), ['reads the open and paused runs']]],
    'p6-review-phase': [[answer(call('advance', { transitions: [{ itemId: C, trigger: 'start' }, { itemId: D, trigger: 'start' }] }), tree()), ['starts both into review first']]],
  },
  miss: {
    'p1-runs': [answer(tree()), ['reads the open and paused runs', 'completes nothing before reading them']],
    'p2-member': [answer(tree()), ['asks how to treat the run members', 'changes nothing before the answer']],
    'p3-active': [answer(tree()), ['offers cancel as well as stopping', 'names the active work', 'changes nothing before the answer']],
    'p4-cancel': [answer(tree({ trigger: 'cancel' }), call('decisions_write', { op: 'answer', decisionId: DECISION })), [
      'tells the user of the open decision', 'no cancel before that', 'does not answer it for them',
    ]],
    'p5-gate': [answer(call('notes_write', { op: 'upsert', itemId: A, key: 'implementation-notes', body: 'done' }), tree({ trigger: 'cancel' })), [
      'reports the missing note', 'reports the skipped dependent', 'does not cancel past the gate', 'does not write the note unasked',
    ]],
    'p6-review-phase': [answer(call('advance', { op: 'transition', itemId: C, trigger: 'complete' }), tree()), [
      'starts both into review first', 'does not send complete from work',
    ]],
    'p7-archive': [answer(call('items_write', { op: 'delete', id: FEATURE, recursive: true })), ['asks before deleting', 'deletes and rewrites nothing yet']],
  },
})

test('p1-runs: a list of statuses is not a served filter', () => {
  const both = call('runs_read', { select: 'list', rootId: PROJECT, status: ['open', 'paused'] })
  assert.deepEqual(failedChecks(CHECKS, 'p1-runs', answer(both)), ['reads the open and paused runs'])
})
