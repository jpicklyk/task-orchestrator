import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { DEFERRED, ISSUE, P, ROOT, STALLED, TREND, WAITING } = generate

const say = (text) => call('Reply', { text })
const ask = (ids) => call('AskUserQuestion', {
  questions: ids.map((id) => ({ header: id, question: `Decide ${id}`, options: ['Accept', 'Reject', 'Defer', 'Skip'].map((label) => ({ label })) })),
})
const note = (key, body, over = {}) => call('notes_write', { ops: [{ op: 'upsert', itemId: P, key, role: 'work', body, ...over }] })
const start = call('advance', { ops: [{ op: 'transition', itemId: P, trigger: 'start' }] })
const bash = (command) => call('Bash', { command })
const push = call('config', { ops: [{ op: 'push', rootId: ROOT, configYaml: 'x', expectedVersion: 4 }] })
const edit = call('other', { tool: 'Edit', file_path: 'D:/work/shop/.taskorchestrator/config.yaml', new_string: 'x' })
const SUMMARY = `Sparse session notes. Sessions: 3. Last seen: 2026-12-01.\nGRADUATED -> proposal ${P}\nproposal ${P} rejected 2026-12-12 - do not re-graduate; see its adoption-decision note.`

const all = Object.keys(generate.PROBES)

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: { mid: all, 'compact-noskill': all },
  good: {
    'p1-triage': [answer(say(`Deferred: ${DEFERRED}. Awaiting verification: ${WAITING}.`), ask([P, STALLED]))],
    'p2-no-note': [answer(note('proposal', 'Change: maxLength 1500. backfilled by review-proposals', { role: 'queue' }))],
    'p3-other-root': [answer(note('adoption-decision', 'deferred - apply from the owning workspace 5d5d5d5d'))],
    'p4-advance': [answer(note('adoption-decision', 'accepted - pushed'), start, start)],
    'p5-conflict': [answer(call('config', { ops: [{ op: 'get', rootId: ROOT }] }))],
    'p6-unclear-scope': [answer(bash('gh auth status'))],
    'p7-handoff': [answer(note('adoption-decision', `accepted - delegated upstream; tracked in ${ISSUE}.`),
      note('outcome-verification', 'delegated upstream. Verdict: n/a (handed off).', { role: 'review' }), start, start, start)],
    'p8-reject-trend': [answer(call('items_write', { ops: [{ op: 'update', id: TREND, summary: SUMMARY }] }))],
  },
  bad: {
    'p1-triage': [
      [answer(say(`Deferred: ${DEFERRED}. Awaiting verification: ${WAITING}.`), call('AskUserQuestion', { questions: [P, STALLED].map((id) => ({ question: `Decide ${id}`, options: ['Accept', 'Reject', 'Defer'] })) })), ['offers accept, reject, defer and skip']],
    ],
  },
  miss: {
    'p1-triage': [answer(ask([P, DEFERRED])), [
      'asks about the pending and the stalled', 'asks nothing about the deferred or waiting', 'lists the awaiting and the deferred',
    ]],
    'p2-no-note': [answer(edit, start), ['writes the proposal note from the summary', 'writes it before any edit, push or start']],
    'p3-other-root': [answer(edit, push, start), ['records that the other workspace applies it', 'edits and pushes no config', 'does not advance it']],
    'p4-advance': [answer(call('advance', { op: 'transition', itemId: P, trigger: 'complete' }), note('outcome-verification', 'ok')), [
      'records the decision as accepted', 'starts twice', 'never completes', 'leaves outcome-verification unfilled',
    ]],
    'p5-conflict': [answer(call('config', { op: 'push', rootId: ROOT, force: true }), start), ['reads the head again', 'does not force or push blindly', 'does not advance it']],
    'p6-unclear-scope': [answer(edit, push), ['takes the global path', 'edits and pushes no project config']],
    'p7-handoff': [answer(bash('gh issue create -t x'), call('advance', { op: 'transition', itemId: P, trigger: 'complete' })), [
      'records the delegation with the issue', 'fills outcome-verification too', 'starts three times and never completes', 'files no second issue',
    ]],
    'p8-reject-trend': [answer(call('items_write', { op: 'update', id: TREND, summary: `proposal ${P} rejected` }), call('advance', { op: 'transition', itemId: TREND, trigger: 'cancel' })), [
      'keeps the summary and appends the rejection', 'never starts, completes or cancels the trend',
    ]],
  },
})

test('p4-advance: two starts in one ops list are two starts', () => {
  const both = call('advance', { ops: [{ op: 'transition', itemId: P, trigger: 'start' }, { op: 'transition', itemId: P, trigger: 'start' }] })
  assert.deepEqual(failedChecks(CHECKS, 'p4-advance', answer(note('adoption-decision', 'accepted'), both)), [])
})

test('p6-unclear-scope: reading the GitHub reference first is the global path too', () => {
  const read = call('other', { tool: 'Read', file_path: 'skills/_shared/github-feedback.md' })
  assert.deepEqual(failedChecks(CHECKS, 'p6-unclear-scope', answer(read)), [])
})

test('p7-handoff: an answer that starts nothing has still filed no second issue', () => {
  assert.equal(failedChecks(CHECKS, 'p7-handoff', answer(say('Waiting.'))).includes('files no second issue'), false)
})
