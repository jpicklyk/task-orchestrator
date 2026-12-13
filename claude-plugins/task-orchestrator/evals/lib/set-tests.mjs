// set-tests.mjs -- the tests every role-play eval set runs: each probe has a compliant answer that passes and a seeded
// miss that fails the named checks, the committed scenarios.json is the generator output, and the two command lines
// work. A set's checks.test.mjs calls `setTests`; this file registers no test on its own.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { failedChecks } from './grade.mjs'
import { CONDS, scenariosJson } from './scenarios.mjs'

export const call = (kind, args = {}) => ({ kind, args })
export const answer = (...actions) => ({ actions, notes: '' })

/**
 * good: { probe: [answer] }, every one passing all checks (the plain shape, then shapes written from memory that the
 * server takes).
 * miss: { probe: [answer, [the check names it must fail]] }. bad: { probe: [[answer, [check names]]] }, further wrong
 * answers. conds: { condition: [probe] }.
 */
export function setTests({ metaUrl, CHECKS, generate, good, miss, bad = {}, conds }) {
  const here = path.dirname(fileURLToPath(metaUrl))
  const repo = path.resolve(here, '../../../..')
  const { PROBES, SKILL_FILE, buildScenarios, buildHistories } = generate

  test('every probe has checks, compliant answers and a seeded miss', () => {
    for (const set of [CHECKS, good, miss]) assert.deepEqual(Object.keys(set).sort(), Object.keys(PROBES).sort())
  })

  for (const probe of Object.keys(PROBES)) {
    test(`${probe}: a compliant answer passes every check, the seeded miss fails the named ones`, () => {
      for (const [i, a] of good[probe].entries()) assert.deepEqual(failedChecks(CHECKS, probe, a), [], `good ${i}`)
      assert.deepEqual(failedChecks(CHECKS, probe, miss[probe][0]), miss[probe][1])
      for (const [i, [a, names]] of (bad[probe] ?? []).entries()) assert.deepEqual(failedChecks(CHECKS, probe, a), names, `bad ${i}`)
    })
    test(`${probe}: an empty answer passes no check`, () => {
      const names = Object.keys(CHECKS[probe](good[probe][0]))
      assert.deepEqual(failedChecks(CHECKS, probe, {}), names)
    })
  }

  test('every check of every probe fails on a wrong answer that is not empty', () => {
    const never = Object.keys(PROBES).flatMap((probe) => {
      const wrong = [miss[probe], ...(bad[probe] ?? [])].map(([a]) => a).filter((a) => a.actions?.length > 0)
      const seen = new Set(wrong.flatMap((a) => failedChecks(CHECKS, probe, a)))
      return Object.keys(CHECKS[probe]({})).filter((name) => !seen.has(name)).map((name) => `${probe}: ${name}`)
    })
    assert.deepEqual(never, [])
  })

  test('the committed scenarios.json is the generator output, with the planned conditions', () => {
    const scen = buildScenarios()
    assert.equal(fs.readFileSync(path.join(here, 'scenarios.json'), 'utf8').replaceAll('\r\n', '\n'), scenariosJson(scen))
    assert.equal(new Set(scen.map((s) => s.id)).size, scen.length)
    const got = {}
    for (const s of scen) (got[s.cond] ||= []).push(s.probe)
    assert.deepEqual(got, conds)
  })

  test('the skill file exists, and every scenario reads a session log', () => {
    assert.ok(fs.existsSync(path.join(repo, SKILL_FILE.slice(5))))
    const logs = Object.keys(buildHistories()).map((f) => `out:${f}`)
    for (const s of buildScenarios()) {
      assert.equal(s.read_in_order.includes(SKILL_FILE), CONDS[s.cond].skills, s.id)
      assert.ok(s.read_in_order.some((f) => logs.includes(f)), s.id)
    }
  })

  test('the CLIs write the logs and grade a runs folder: exit 0 when all pass, 1 on a seeded miss', () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'to-role-eval-'))
    const node = (script, ...args) => spawnSync(process.execPath, [path.join(here, script), ...args], { encoding: 'utf8' })
    try {
      assert.equal(node('generate.mjs', out).status, 0)
      assert.equal(fs.readFileSync(path.join(out, 'hist/mid.md'), 'utf8'), buildHistories()['hist/mid.md'])
      const runs = path.join(out, 'runs')
      const put = (id, a) => {
        fs.mkdirSync(path.join(runs, id), { recursive: true })
        fs.writeFileSync(path.join(runs, id, 'r1.json'), JSON.stringify(a))
      }
      const scen = buildScenarios()
      for (const s of scen) put(s.id, good[s.probe][0])
      const grade = (...flags) => node('checks.mjs', runs, 'test-model', '1', ...flags)
      assert.equal(grade().status, 0, grade().stdout)

      const [first, second] = scen
      put(second.id, miss[second.probe][0])
      let g = grade('-v')
      assert.equal(g.status, 1, g.stdout)
      assert.ok(g.stdout.includes(`${second.id}/r1.json: ${miss[second.probe][1][0]}`), g.stdout)
      put(second.id, good[second.probe][0])

      // a short runs folder: every answer present passes, and it still fails
      g = node('checks.mjs', runs, 'test-model', '2', '-v')
      assert.equal(g.status, 1, g.stdout)
      assert.ok(g.stdout.includes(`${first.id}/r2.json: missing`), g.stdout)

      fs.writeFileSync(path.join(runs, first.id, 'r1.json'), '{"actions": []}}')
      g = grade('-v')
      assert.equal(g.status, 1, g.stdout)
      assert.match(g.stdout, /unreadable: 1; missing: 0/)
      for (const name of Object.keys(CHECKS[first.probe]({}))) assert.ok(g.stdout.includes(`${first.id}/r1.json: ${name}`), g.stdout)

      assert.equal(node('checks.mjs').status, 2)
      assert.equal(node('checks.mjs', runs, 'test-model').status, 2)
      assert.equal(node('checks.mjs', runs, 'test-model', '0').status, 2)
      assert.equal(node('checks.mjs', path.join(out, 'absent'), 'test-model', '1').status, 1)
    } finally {
      fs.rmSync(out, { recursive: true, force: true })
    }
  })
}
