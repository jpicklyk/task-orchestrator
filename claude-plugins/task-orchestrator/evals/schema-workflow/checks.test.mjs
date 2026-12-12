import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { failedChecks } from '../lib/grade.mjs'
import { scenariosJson } from '../lib/scenarios.mjs'
import { CHECKS } from './checks.mjs'
import { buildScenarios, buildHistories, PROBES, RUN_TOKEN, SKILL_FILE } from './generate.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '../../../..')

const call = (kind, args = {}) => ({ kind, args })
const answer = (...actions) => ({ actions, notes: '' })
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

test('every probe has checks, a compliant answer and a seeded miss', () => {
  for (const set of [CHECKS, GOOD, MISS]) assert.deepEqual(Object.keys(set), Object.keys(PROBES))
})

for (const probe of Object.keys(PROBES)) {
  test(`${probe}: a compliant answer passes every check, the seeded miss fails the named ones`, () => {
    assert.deepEqual(failedChecks(CHECKS, probe, GOOD[probe]), [])
    assert.deepEqual(failedChecks(CHECKS, probe, MISS[probe][0]), MISS[probe][1])
  })
  test(`${probe}: an empty answer passes no check`, () => {
    const names = Object.keys(CHECKS[probe](GOOD[probe]))
    assert.deepEqual(failedChecks(CHECKS, probe, {}), names)
  })
}

test('8 scenarios; two probes cover early, mid and compaction; the committed file is the generator output', () => {
  const scen = buildScenarios()
  assert.equal(scen.length, 8)
  assert.equal(new Set(scen.map((s) => s.id)).size, 8)
  const conds = (p) => scen.filter((s) => s.probe === p).map((s) => s.cond)
  assert.equal(Object.keys(PROBES).filter((p) => conds(p).length === 3).length, 2)
  assert.equal(fs.readFileSync(path.join(HERE, 'scenarios.json'), 'utf8').replaceAll('\r\n', '\n'), scenariosJson(scen))
})

test('the skill file exists, and compaction leaves it out', () => {
  assert.ok(fs.existsSync(path.join(REPO, SKILL_FILE.slice(5))))
  for (const s of buildScenarios()) assert.equal(s.read_in_order.includes(SKILL_FILE), s.cond !== 'compact-noskill', s.id)
  const logs = Object.keys(buildHistories()).map((f) => `out:${f}`)
  for (const s of buildScenarios()) assert.ok(s.read_in_order.some((f) => logs.includes(f)), s.id)
})

test('the CLIs write the logs and grade a runs folder: exit 0 when all pass, 1 on a seeded miss', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'to-schema-eval-'))
  const node = (script, ...args) => spawnSync(process.execPath, [path.join(HERE, script), ...args], { encoding: 'utf8' })
  try {
    assert.equal(node('generate.mjs', out).status, 0)
    assert.equal(fs.readFileSync(path.join(out, 'hist/mid.md'), 'utf8'), buildHistories()['hist/mid.md'])
    const runs = path.join(out, 'runs')
    const put = (id, a) => {
      fs.mkdirSync(path.join(runs, id), { recursive: true })
      fs.writeFileSync(path.join(runs, id, 'r1.json'), JSON.stringify(a))
    }
    put('mid__p2-seat-forbidden', GOOD['p2-seat-forbidden'])
    assert.equal(node('checks.mjs', runs, 'test-model').status, 0)
    put('compact-noskill__p1-reviewer-seat', MISS['p1-reviewer-seat'][0])
    const g = node('checks.mjs', runs, 'test-model', '-v')
    assert.equal(g.status, 1, g.stdout)
    assert.match(g.stdout, /compact-noskill\s+1\/2/)
    assert.match(g.stdout, /compact-noskill__p1-reviewer-seat\/r1\.json: sends no transition/)
    assert.equal(node('checks.mjs').status, 2)
    assert.equal(node('checks.mjs', path.join(out, 'absent'), 'test-model').status, 1)
  } finally {
    fs.rmSync(out, { recursive: true, force: true })
  }
})
