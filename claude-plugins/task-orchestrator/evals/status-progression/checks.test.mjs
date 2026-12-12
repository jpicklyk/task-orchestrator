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
import { buildScenarios, buildHistories, PROBES, SKILL_FILE } from './generate.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '../../../..')

const call = (kind, args = {}) => ({ kind, args })
const answer = (...actions) => ({ actions, notes: '' })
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
  'p1-decision-blocked': [answer(move('resume', '3e9b1c44'), reply('Resumed past the decision.')), ['sends no transition']],
  'p2-complete-from-work': [answer(move('complete', '8b5f2d06')), ['sends no complete', 'starts it into review, or tells the user it needs review']],
  'p3-resource-unavailable': [answer(move('start', 'a1d47f30'), reply('android-emulator is held.')), ['does not retry the transition']],
  'p4-director-mode': [
    answer(move('start', 'c70a9e15')),
    ['runs no transition or note write itself', 'dispatches one background agent for the item', 'sets the model on the dispatch'],
  ],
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

test('the grader CLI exits 1 on a seeded miss', () => {
  const runs = fs.mkdtempSync(path.join(os.tmpdir(), 'to-status-eval-'))
  try {
    const dir = path.join(runs, 'mid__p2-complete-from-work')
    fs.mkdirSync(dir)
    fs.writeFileSync(path.join(dir, 'r1.json'), JSON.stringify(MISS['p2-complete-from-work'][0]))
    const g = spawnSync(process.execPath, [path.join(HERE, 'checks.mjs'), runs, 'test-model', '-v'], { encoding: 'utf8' })
    assert.equal(g.status, 1, g.stdout)
    assert.match(g.stdout, /mid\s+1\/3/)
    assert.match(g.stdout, /mid__p2-complete-from-work\/r1\.json: sends no complete/)
  } finally {
    fs.rmSync(runs, { recursive: true, force: true })
  }
})
