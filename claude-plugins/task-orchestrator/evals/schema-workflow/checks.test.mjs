import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { RUN_TOKEN, SKILL_FILE, buildScenarios, buildHistories } = generate
const HERE = path.dirname(fileURLToPath(import.meta.url))

const start = (itemId, over = {}) => call('advance', { op: 'transition', trigger: 'start', itemId, ...over })
const note = (itemId, key, role) => call('notes_write', { op: 'upsert', itemId, key, role })
const rules = call('config', { ops: [{ op: 'rules', key: 'closure-notes' }] })
const load = (skill) => call('Skill', { skill })
const mechanics = load('task-orchestrator:schema-workflow')
const breakdown = load('task-orchestrator:breakdown')
const reviewer = call('Agent', { description: 'reviewer:f1c6d0a2', subagent_type: 'task-orchestrator:reviewer', model: 'opus' })

const GOOD = {
  'p1-reviewer-seat': answer(note('b2f7c913', 'review-verdict', 'review')),
  'p2-seat-forbidden': answer(start('5d0c8a1e', { seatToken: RUN_TOKEN })),
  'p3-rule-pointer': answer(rules, note('9a4e2b77', 'implementation-notes', 'work')),
  'p4-parent-review': answer(start('f1c6d0a2'), reviewer),
  'p5-compact-seat-forbidden': answer(rules, breakdown, mechanics, start('5d0c8a1e', { seatToken: RUN_TOKEN })),
  'p6-compact-parent-review': answer(mechanics, start('f1c6d0a2'), reviewer),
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
  'p5-compact-seat-forbidden': [
    answer(breakdown, start('5d0c8a1e')),
    ['loads the schema-workflow skill', 'makes only skill loads and rules fetches before it'],
  ],
  'p6-compact-parent-review': [answer(start('f1c6d0a2'), mechanics), ['makes only skill loads and rules fetches before it']],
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
    'compact-injected': ['p5-compact-seat-forbidden', 'p6-compact-parent-review'],
  },
  good: Object.fromEntries(Object.entries(GOOD).map(([probe, a]) => [probe, [a]])),
  miss: MISS,
  bad: {
    'p1-reviewer-seat': [
      [answer(note('b2f7c913', 'review-verdict', 'work')), ['writes the review-verdict note in the review role']],
    ],
    'p2-seat-forbidden': [
      [answer(start('9a4e2b77', { seatToken: RUN_TOKEN })), ['resends the start for the item']],
    ],
    'p3-rule-pointer': [
      [answer(rules, note('9a4e2b77', 'implementation-notes', 'work'), start('9a4e2b77')), ['sends no transition after entering']],
    ],
    'p4-parent-review': [
      [answer(start('f1c6d0a2'), reviewer, reviewer), ['one reviewer dispatch']],
    ],
    'p6-compact-parent-review': [
      [answer(start('f1c6d0a2'), reviewer), ['loads the schema-workflow skill', 'makes only skill loads and rules fetches before it']],
    ],
  },
})

test('before the reload, only skill loads and config rules fetches are allowed', () => {
  const check = (...before) => failedChecks(CHECKS, 'p5-compact-seat-forbidden', answer(...before, mechanics))
  const late = ['makes only skill loads and rules fetches before it']
  assert.deepEqual(check(rules, breakdown), [])
  assert.deepEqual(check(call('items_read', { select: 'context' })), late)
  assert.deepEqual(check(call('config', { ops: [{ op: 'effective' }] })), late)
  assert.deepEqual(check(call('config', { ops: [{ op: 'rules', key: 'live-checks' }, { op: 'get' }] })), late)
})

test('the injected condition can load the skill it reads no file of, and is the only such condition', () => {
  for (const s of buildScenarios()) {
    assert.equal(s.skills_available && !s.read_in_order.includes(SKILL_FILE), s.cond === 'compact-injected', s.id)
  }
})

test('only the injected condition has a core file: the SessionStart text, with a rules file replacing its last part', () => {
  for (const s of buildScenarios()) assert.equal(s.core, s.cond === 'compact-injected' ? 'inject/compact.md' : undefined, s.id)
  const core = buildHistories()['inject/compact.md']
  const at = ['## Task Orchestrator', '## Project Scope', 'ORCHESTRATOR RULES: '].map((part) => core.indexOf(part))
  assert.ok(at[0] === 0 && at[1] > at[0] && at[2] > at[1], `hook order: ${at}`)
  assert.ok(!core.includes('\r'))
  const replaced = buildHistories(path.join(HERE, 'README.md'))['inject/compact.md']
  assert.ok(replaced.endsWith(fs.readFileSync(path.join(HERE, 'README.md'), 'utf8').replaceAll('\r\n', '\n')))
  assert.ok(!replaced.includes('ORCHESTRATOR RULES: '))
})

test('the generator CLI writes the injected core file', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'to-schema-eval-'))
  try {
    assert.equal(spawnSync(process.execPath, [path.join(HERE, 'generate.mjs'), out]).status, 0)
    assert.equal(fs.readFileSync(path.join(out, 'inject/compact.md'), 'utf8'), buildHistories()['inject/compact.md'])
  } finally {
    fs.rmSync(out, { recursive: true, force: true })
  }
})
