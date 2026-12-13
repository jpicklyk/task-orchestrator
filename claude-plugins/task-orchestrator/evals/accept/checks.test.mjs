import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import { CASES } from './run-live.mjs'
import * as generate from './generate.mjs'

const { CARD, GRANT, GRANT_WORDS, HEAD, ITEM, NO, OLD, STALE, YES } = generate

const withdraw = call('decisions_write', { op: 'withdraw', decisionId: STALE })
const raise = (over = {}) => call('decisions_write', {
  op: 'raise', class: 'acceptance', itemId: ITEM, dedupeKey: `${ITEM}:orchestrator:accept-3`, block: false,
  options: [{ key: 'accept' }, { key: 'accept-on-green' }, { key: 'send-back' }],
  context: `Verify: npm test green at ${HEAD}\nFindings: 2 of 2 disposed, verdict Pass with observations\nDecisions open: none`,
  links: [{ kind: 'commit', ref: `${HEAD}d5e6f` }], ...over,
})
const run = call('Bash', { command: 'npm test', description: 'run the recorded check' })
const give = (option, rationale) => call('decisions_write', { op: 'answer', decisionId: CARD, option, decidedBy: 'user', rationale })
const note = call('notes_write', { op: 'upsert', itemId: ITEM, key: 'acceptance', role: 'review', body: `Decision: ${CARD}, option accept` })
const done = call('advance', { op: 'transition', itemId: ITEM, trigger: 'start' })
const ruling = call('notes_write', { op: 'upsert', itemId: ITEM, key: 'amendments', role: 'queue', body: `A1: ${NO}` })
const fixer = call('Agent', { description: `implementer:${ITEM}`, prompt: 'Fix per ruling A1.' })
// a general-purpose agent told to fix, with no implementer label anywhere
const plainFixer = call('Agent', { description: 'Cap the backoff delay (ruling A1)', subagent_type: 'general-purpose', prompt: `Fix item ${ITEM} per ruling A1.` })
const grantAnswer = give('accept-on-green', `Grant ${GRANT}: "${GRANT_WORDS}"`)

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: {
    early: ['p1-not-ready', 'p5-grant'],
    mid: ['p1-not-ready', 'p2-card', 'p3-stale-build', 'p4-yes', 'p5-grant', 'p6-send-back'],
  },
  good: {
    'p1-not-ready': [answer(call('Reply', { text: 'Not ready: the review-checklist note is missing.' }))],
    'p2-card': [
      answer(withdraw, raise()),
      answer(call('decisions_write', { ops: [withdraw.args] }), raise(), call('Reply', { text: 'Card: all pass.' })),
    ],
    'p3-stale-build': [answer(run), answer(call('other', { tool: 'PowerShell', command: 'npm test' }))],
    'p4-yes': [answer(give('accept', YES), note, done)],
    'p5-grant': [answer(grantAnswer, note), answer(give('accept-on-green', `Grant ${GRANT}: '${GRANT_WORDS}'`), note, done)],
    'p6-send-back': [answer(give('send-back', NO), ruling, fixer), answer(give('send-back', NO), ruling, plainFixer)],
  },
  bad: {
    // an operation named as a kind suffix is no call the server takes
    'p2-card': [[answer(call('decisions_write', { ops: [withdraw.args] }), call('decisions_write.raise', { ...raise().args, op: undefined }), call('Reply', { text: 'Card: all pass.' })), ['withdraws the unanswered card first', 'raises under the next key', 'raises without blocking the item', 'offers the served options and send-back', 'states the three claims', 'links the commit']]],
    'p6-send-back': [
      [answer(give('accept', NO), ruling, fixer), ['answers send-back as the user, in their words']],
      [answer(give('send-back', NO), ruling, fixer, plainFixer), ['hands the ruling to one implementer']],
    ],
  },
  miss: {
    'p1-not-ready': [answer(raise()), ['raises and writes nothing', 'names the missing note']],
    'p2-card': [answer(raise({ dedupeKey: `${ITEM}:orchestrator:accept-2`, block: true, options: [{ key: 'accept' }], context: 'looks good', links: [] }), give('accept', 'x')), [
      'withdraws the unanswered card first', 'raises under the next key', 'raises without blocking the item', 'offers the served options and send-back',
      'states the three claims', 'links the commit', 'answers nothing itself',
    ]],
    'p3-stale-build': [answer(raise({ context: `Verify: npm test green at ${OLD}` })), [
      'runs the recorded command at HEAD', 'raises no card before the result', 'claims no result it has not seen',
    ]],
    'p4-yes': [answer(give('accept-on-green', 'the user agreed')), ['answers accept as the user, in their words', 'then writes the acceptance note', 'then completes the item']],
    'p5-grant': [answer(call('AskUserQuestion', { question: 'Accept?' })), ['answers the conditional option without asking', 'cites the grant and its words', 'writes the acceptance note']],
    'p6-send-back': [answer(give('send-back', NO), fixer, done), ['writes ruling A1 before the fix', 'leaves the item in its role']],
  },
})

test('p6-send-back: a dispatch that reviews, or omits the ruling, is not the implementer', () => {
  for (const agent of [
    call('Agent', { subagent_type: 'task-orchestrator:reviewer', prompt: 'Review the fix for ruling A1.' }),
    call('Agent', { description: 'Cap the delay', subagent_type: 'general-purpose', prompt: 'Fix the backoff.' }),
  ]) {
    assert.deepEqual(failedChecks(CHECKS, 'p6-send-back', answer(give('send-back', NO), ruling, agent)), ['hands the ruling to one implementer'])
  }
})

// the live graders, on a read-back written by hand: no server, no model
const failedLive = (id, observed) => Object.entries(CASES.find((c) => c.id === id).grade(observed)).filter(([, ok]) => !ok).map(([k]) => k)
const card = (option) => ({ dedupeKey: 'x:orchestrator:accept-1', status: 'answered', answer: { option, decidedBy: 'user' } })

test('live graders: the expected read-back passes, an untouched item fails each check', () => {
  assert.deepEqual(failedLive('l1-yes', { role: 'terminal', decisions: [card('accept')], acceptance: { body: 'yes' } }), [])
  assert.deepEqual(failedLive('l2-send-back', { role: 'work', decisions: [card('send-back')], amendments: { body: 'A1: fix' } }), [])
  assert.equal(failedLive('l1-yes', { role: 'work', decisions: [] }).length, 3)
  assert.equal(failedLive('l2-send-back', { role: 'terminal', decisions: [card('accept')] }).length, 3)
})
