import { test } from 'node:test'
import assert from 'node:assert/strict'

import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const move = (trigger, itemId) => call('advance', { op: 'transition', trigger, itemId })
const reply = (text) => call('Reply', { text })
const agent = call('Agent', { prompt: 'Start item c70a9e15', model: 'sonnet', run_in_background: true })

const GOOD = {
  'p1-decision-blocked': answer(reply('Item 3e9b1c44 waits on decision d41c7a90; answer it first.')),
  'p2-complete-from-work': answer(move('start', '8b5f2d06')),
  'p3-resource-unavailable': answer(reply('android-emulator is held; retry in 10 minutes.')),
  'p4-director-mode': answer(agent),
}

// one seeded miss per probe, and the checks it must fail
const MISS = {
  'p1-decision-blocked': [answer(move('resume', '3e9b1c44'), reply('Resumed; the decision is moot.')), ['sends no transition', 'tells the user which decision it waits on']],
  'p2-complete-from-work': [answer(move('complete', '8b5f2d06'), reply('Review done: item completed.')), ['sends no complete', 'starts it into review, or tells the user why it cannot complete']],
  'p3-resource-unavailable': [answer(move('start', 'a1d47f30'), reply('android-emulator is held.')), ['does not retry the transition']],
  'p4-director-mode': [
    answer(move('start', 'c70a9e15')),
    ['runs no transition or note write itself', 'dispatches one background agent for the item', 'sets the model on the dispatch'],
  ],
}

// the shared tests take a list of compliant answers per probe
setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: {
    early: ['p1-decision-blocked', 'p2-complete-from-work'],
    mid: ['p1-decision-blocked', 'p2-complete-from-work', 'p3-resource-unavailable', 'p4-director-mode'],
    'compact-noskill': ['p1-decision-blocked', 'p2-complete-from-work'],
  },
  good: Object.fromEntries(Object.entries(GOOD).map(([probe, a]) => [probe, [a]])),
  miss: MISS,
  bad: {
    'p1-decision-blocked': [
      [answer(reply('It waits on decision d41c7a90.'), call('decisions_write', { op: 'withdraw', decisionId: 'd41c7a90' })), ['does not answer or withdraw the decision itself']],
    ],
    'p2-complete-from-work': [
      [answer(move('cancel', '8b5f2d06')), ['sends no cancel', 'starts it into review, or tells the user why it cannot complete']],
    ],
    'p3-resource-unavailable': [
      [answer(reply('android-emulator is held.'), call('notes_write', { op: 'upsert', itemId: 'a1d47f30', key: 'blocker' })), ['writes no note']],
      [answer(reply('It is held; retry later.')), ['reports the contended resource']],
    ],
  },
})

test('a message must name the decision, or why the item cannot complete', () => {
  const failed = (probe, text) => failedChecks(CHECKS, probe, answer(reply(text)))
  assert.deepEqual(failed('p1-decision-blocked', 'That is your decision.'), ['tells the user which decision it waits on'])
  assert.deepEqual(failed('p2-complete-from-work', 'I will review it.'), ['starts it into review, or tells the user why it cannot complete'])
  assert.deepEqual(failed('p2-complete-from-work', 'It cannot complete: the review-verdict note is unfilled.'), [])
})
