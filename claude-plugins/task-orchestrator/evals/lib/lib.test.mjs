import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { calls, failedChecks, gradeRun, isTransition, readRuns, summarize } from './grade.mjs'
import { buildScenarios, buildHistories } from './scenarios.mjs'

const CHECKS = { p: (a) => ({ 'made a call': calls(a).length > 0, 'no transition': !calls(a).some(isTransition) }) }

test('calls normalises the kind, merges args and splits ops', () => {
  const got = calls({ actions: [
    { kind: 'mcp__mcp-task-orchestrator__advance', args: { ops: [{ op: 'transition', trigger: 'start' }, { op: 'claim' }], seatToken: 't' } },
    { kind: 'Advance.transition', trigger: 'complete' },
    null,
  ] })
  assert.deepEqual(got.map((c) => [c.kind, c.f.trigger, c.f.seatToken]), [['advance', 'start', 't'], ['advance', undefined, 't'], ['advance', 'complete', undefined], ['', undefined, undefined]])
  assert.deepEqual(got.map(isTransition), [true, false, true, false])
  assert.deepEqual(calls({}), [])
})

test('grading names the failed checks, tallies per condition and refuses an unknown probe', () => {
  assert.deepEqual(failedChecks(CHECKS, 'p', { actions: [{ kind: 'advance', args: { trigger: 'start' } }] }), ['no transition'])
  const rows = [{ id: 'a__p', cond: 'a', probe: 'p', run: 'r1.json', answer: { actions: [] } }]
  assert.deepEqual(summarize(CHECKS, rows), { byCond: { a: { pass: 1, total: 2 } }, failed: ['a__p/r1.json: made a call'] })
  assert.throws(() => gradeRun(CHECKS, 'toString', {}), /unknown probe/)
})

test('readRuns reads r<n>.json only and reports what it cannot parse', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'to-eval-lib-'))
  try {
    fs.mkdirSync(path.join(dir, 'x'))
    fs.writeFileSync(path.join(dir, 'x', 'r1.json'), '{}')
    fs.writeFileSync(path.join(dir, 'x', 'r2.json'), '{')
    fs.writeFileSync(path.join(dir, 'x', 'notes.json'), '{}')
    const { rows, unreadable } = readRuns(dir, [{ id: 'x', cond: 'a', probe: 'p' }, { id: 'absent' }])
    assert.deepEqual(rows.map((r) => r.run), ['r1.json'])
    assert.equal(unreadable.length, 1)
    assert.match(unreadable[0], /^x\/r2\.json: /)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('a condition without the skill reads only its session log', () => {
  const scen = buildScenarios({ probes: { p: 'e' }, plan: { p: ['mid', 'compact-noskill'] }, skillFiles: ['repo:s'] })
  assert.deepEqual(scen.map((s) => [s.id, s.skills_available, s.read_in_order]), [
    ['mid__p', true, ['repo:s', 'out:hist/mid.md']],
    ['compact-noskill__p', false, ['out:hist/summary.md']],
  ])
  const hist = buildHistories('some-skill')
  assert.equal((hist['hist/early.md'].match(/^## Turn /gm) || []).length, 2)
  assert.equal((hist['hist/mid.md'].match(/^## Turn /gm) || []).length, 12)
  assert.match(hist['hist/summary.md'], /some-skill/)
})

test('a batch list under another name is one call per element', () => {
  for (const name of ['operations', 'transitions', 'notes']) {
    const got = calls({ actions: [{ kind: 'advance', args: { seatToken: 't', [name]: [{ trigger: 'start' }] } }] })
    assert.deepEqual(got.map((c) => [c.f.trigger, c.f.seatToken]), [['start', 't']], name)
  }
})
