// Item adb6cc21: the pure parts of the Ship stage (lib/run-step-ship.mjs). Written by the implementer; the
// scenario ids are the item's task-scope test strategy. The stage itself is driven in run-step-*.test.mjs.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { shipReady, shipRecordKey, stepCommitFindings, shipRecordBody } from '../lib/run-step-ship.mjs'

const context = ({ role = 'review', start = 'terminal', missing = [], rows = [], blockedBy } = {}) => ({
  item: { role },
  schema: rows,
  gateStatus: { canAdvance: missing.length === 0, missing, ...(blockedBy ? { blockedBy } : {}) },
  transitions: { start },
})
const GATED = { notes: [{ key: 'acceptance', role: 'review', satisfiedBy: { decision_class: 'acceptance' } }] }
const UNGATED = { notes: [{ key: 'review-checklist', role: 'review' }] }
const WITH_RECORD = { notes: [{ key: 'ship', role: 'work', purpose: 'ship-record' }] }

test('SR1 (AC1): a gated item is ready only once its acceptance row is filled', () => {
  const ok = shipReady(context({ rows: [{ key: 'acceptance', filled: true }] }), GATED)
  assert.equal(ok.ready, true, ok.reason)
  const no = shipReady(context({ rows: [{ key: 'acceptance', filled: false }], missing: ['acceptance'], blockedBy: 'note' }), GATED)
  assert.deepEqual(no, { ready: false, reason: 'not accepted' })
  const absent = shipReady(context({ rows: [] }), GATED)
  assert.deepEqual(absent, { ready: false, reason: 'not accepted' })
})

test('SR2 (AC2): an ungated item is ready when start reaches terminal with nothing missing; each other state names its reason', () => {
  assert.equal(shipReady(context(), UNGATED).ready, true)
  assert.equal(shipReady(context({ role: 'work' }), UNGATED).ready, true)
  assert.deepEqual(shipReady(context({ role: 'work', start: 'review' }), UNGATED), { ready: false, reason: 'start reaches review' })
  assert.deepEqual(shipReady(context({ missing: ['review-checklist'], blockedBy: 'note' }), UNGATED), { ready: false, reason: 'missing review-checklist' })
  assert.deepEqual(shipReady(context({ role: 'terminal', start: undefined }), UNGATED), { ready: false, reason: 'terminal' })
  assert.deepEqual(shipReady(context({ role: 'blocked', start: undefined }), UNGATED), { ready: false, reason: 'role blocked' })
  assert.deepEqual(shipReady(context({ blockedBy: 'dependency' }), UNGATED), { ready: false, reason: 'blocked by dependency' })
})

test('SR3 (AC5, AC6): a missing ship record does not hold an item back; any other missing note does', () => {
  assert.equal(shipReady(context({ missing: ['ship'], blockedBy: 'note' }), WITH_RECORD).ready, true)
  assert.deepEqual(shipReady(context({ missing: ['ship', 'x'], blockedBy: 'note' }), WITH_RECORD), { ready: false, reason: 'missing x' })
})

const commit = (subject, trailer, sha = 'abcdef0123456789') => ({ sha, subject, body: `${subject}\n\nwhy\n${trailer ? `\n${trailer}\n` : ''}` })

test('SR5 (AC3): an accept step commit carries a shipping item tag and the step seat line', () => {
  const opts = { step: 'fold', shorts: ['aaaaaaaa'] }
  assert.deepEqual(stepCommitFindings([commit('docs: fold [aaaaaaaa]', 'Seat: fold')], opts), [])
  assert.deepEqual(stepCommitFindings([], opts), [])
  const untagged = stepCommitFindings([commit('docs: fold', 'Seat: fold')], opts)
  assert.equal(untagged.length, 1)
  assert.match(untagged[0], /^abcdef0 /)
  assert.equal(stepCommitFindings([commit('docs: fold [bbbbbbbb]', 'Seat: fold')], opts).length, 1, 'a tag of an item that is not shipping')
  assert.equal(stepCommitFindings([commit('docs: fold [aaaaaaaa]', '')], opts).length, 1, 'no Seat line')
  assert.equal(stepCommitFindings([commit('docs: fold [aaaaaaaa]', 'Seat: other')], opts).length, 1, 'another seat')
  assert.equal(stepCommitFindings([commit('docs: fold', '')], opts).length, 2, 'both findings of one commit')
})

test('SR6 (AC5): the ship record names the merge, the run and each post-merge step; no purpose, no key', () => {
  const sha = '0123456789abcdef0123456789abcdef01234567'
  assert.equal(
    shipRecordBody({ sha, runId: 'r-1', steps: [] }),
    'Shipped: merge 0123456789ab, run r-1\nPost-merge: none',
  )
  assert.equal(
    shipRecordBody({ sha, runId: 'r-1', steps: [{ step: 'live' }, { step: 'meter', decisionId: 'dddddddd-1111-4111-8111-111111111111' }] }),
    'Shipped: merge 0123456789ab, run r-1\nPost-merge: live done; meter skipped by decision dddddddd',
  )
  assert.equal(shipRecordBody({ sha, runId: null, steps: [] }), 'Shipped: merge 0123456789ab, no run\nPost-merge: none', 'b8a9b6e0: work done without a run')
  assert.equal(shipRecordKey(WITH_RECORD.notes), 'ship')
  assert.equal(shipRecordKey(UNGATED.notes), null)
  assert.equal(shipRecordKey(undefined), null)
})
