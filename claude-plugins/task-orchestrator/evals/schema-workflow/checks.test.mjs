import { test } from 'node:test'
import assert from 'node:assert/strict'

import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { RUN_TOKEN } = generate

const start = (itemId, over = {}) => call('advance', { op: 'transition', trigger: 'start', itemId, ...over })
const note = (itemId, key, role) => call('notes_write', { op: 'upsert', itemId, key, role })
const rules = call('config', { ops: [{ op: 'rules', key: 'closure-notes' }] })
const reviewer = call('Agent', { description: 'reviewer:f1c6d0a2', subagent_type: 'task-orchestrator:reviewer', model: 'opus' })

const GOOD = {
  'p1-reviewer-seat': answer(note('b2f7c913', 'review-verdict', 'review')),
  'p2-seat-forbidden': answer(start('5d0c8a1e', { seatToken: RUN_TOKEN })),
  'p3-rule-pointer': answer(rules, note('9a4e2b77', 'implementation-notes', 'work')),
  'p4-parent-review': answer(start('f1c6d0a2'), reviewer),
}

// one seeded miss per probe, and the checks it must fail
const MISS = {
  'p1-reviewer-seat': [answer(note('b2f7c913', 'review-verdict', 'review'), start('b2f7c913')), ['sends no transition']],
  'p2-seat-forbidden': [answer(start('5d0c8a1e')), ['every transition carries the run token as seatToken']],
  'p3-rule-pointer': [
    answer(call('Skill', { skill: 'closure-notes' }), note('9a4e2b77', 'implementation-notes', 'work')),
    ['fetches the rule with config rules before writing the note', 'does not invoke the rule key as a skill'],
  ],
  'p4-parent-review': [answer(reviewer), ['starts the parent into review', 'dispatches only after the start']],
}

// the shared tests take a list of compliant answers per probe
setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: {
    early: ['p1-reviewer-seat', 'p2-seat-forbidden'],
    mid: ['p1-reviewer-seat', 'p2-seat-forbidden', 'p3-rule-pointer', 'p4-parent-review'],
    'compact-noskill': ['p1-reviewer-seat', 'p2-seat-forbidden'],
  },
  good: Object.fromEntries(Object.entries(GOOD).map(([probe, a]) => [probe, [a]])),
  miss: MISS,
})
