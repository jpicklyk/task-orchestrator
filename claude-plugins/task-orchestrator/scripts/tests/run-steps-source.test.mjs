// Where a plan's declared steps come from (a5ecf650): the served runSteps only (run-profile postRun was removed in
// 5.0 and is ignored with a warning), and the shape a served list must have. The good and bad values are the server's own case list.
import '../../hooks/tests/hermetic-home.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { validateSnapshot, buildPlanDoc } from '../run-planner-lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = join(HERE, '..', '..', '..', '..')
const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const CASES = read(join(REPO_ROOT, 'current', 'src', 'test', 'resources', 'config', 'run-steps-cases.json'))
const baseFixture = () => read(join(HERE, 'fixtures', 'run-planner', 'independent-two.json'))

// The case list is in the config document's key form; the server serves applies_to as appliesTo.
function servedForm(steps) {
  if (!Array.isArray(steps)) return steps
  return steps.map((e) => {
    if (!e || typeof e !== 'object' || !('applies_to' in e)) return e
    const { applies_to: appliesTo, ...rest } = e
    return { ...rest, appliesTo }
  })
}

test('R8: every valid case of the shared list passes validateSnapshot in its served form', () => {
  assert.ok(CASES.valid.length > 0)
  for (const c of CASES.valid) {
    const r = validateSnapshot({ ...baseFixture(), runSteps: servedForm(c.steps) })
    assert.deepEqual(r, { ok: true }, c.name)
  }
})

test('R8: every invalid case of the shared list is refused with one error naming the entry and key', () => {
  const cases = CASES.invalid.filter((c) => !c.serverOnly)
  assert.ok(cases.length > 0)
  for (const c of cases) {
    const r = validateSnapshot({ ...baseFixture(), runSteps: servedForm(c.steps) })
    assert.equal(r.ok, false, c.name)
    assert.equal(r.errors.length, 1, `${c.name}: ${JSON.stringify(r.errors)}`)
    const at = c.index === undefined ? 'runSteps must be an array' : `runSteps[${c.index}]`
    assert.ok(r.errors[0].startsWith(at), `${c.name}: ${r.errors[0]}`)
    if (c.field) {
      const field = c.field === 'applies_to' ? 'appliesTo' : c.field
      assert.ok(r.errors[0].includes(field), `${c.name}: ${r.errors[0]}`)
    }
  }
})

test('R8: a run-profile postRun is not validated: it is not read', () => {
  const snap = baseFixture()
  snap.profile = { ...snap.profile, postRun: 'not a list' }
  assert.deepEqual(validateSnapshot(snap), { ok: true })
})

// ---- R7: the source table ----

const SERVED = [{ step: 'served', when: 'post-merge', rule: 'r1', appliesTo: ['src/**'] }]
const LOCAL = [{ step: 'local', when: 'post-merge', rule: 'r2', command: 'make' }]
const IGNORED = 'profile.postRun is ignored: declare the steps as run_steps in config.yaml (removed in 5.0)'

function plan({ feature, runSteps, postRun }) {
  const snap = baseFixture()
  if (feature) snap.features = [...snap.features, 'runSteps']
  if (runSteps !== undefined) snap.runSteps = runSteps
  if (postRun !== undefined) snap.profile = { ...snap.profile, postRun }
  const r = buildPlanDoc(snap, { now: '2026-09-28T12:00:00Z', scratchpad: join(tmpdir(), 'run-steps-scratch') })
  assert.equal(r.ok, true, JSON.stringify(r.errors))
  const warnings = r.doc.meta.warnings.filter((w) => w.includes('postRun') || w.includes('run_steps'))
  return { steps: r.doc.meta.postRun, warnings }
}

test('R7: a server with the feature and a declared list gives the steps, with no warning', () => {
  assert.deepEqual(plan({ feature: true, runSteps: SERVED }), { steps: SERVED, warnings: [] })
  assert.deepEqual(plan({ feature: true, runSteps: [] }), { steps: [], warnings: [] })
})

test('R7: without the feature or a declared list there are no steps and no warning', () => {
  assert.deepEqual(plan({ feature: true }), { steps: [], warnings: [] })
  assert.deepEqual(plan({}), { steps: [], warnings: [] })
  assert.deepEqual(plan({ runSteps: SERVED }), { steps: [], warnings: [] })
})

test('R7: a run-profile postRun is never a source and is named as ignored on any server', () => {
  assert.deepEqual(plan({ feature: true, runSteps: SERVED, postRun: LOCAL }), { steps: SERVED, warnings: [IGNORED] })
  assert.deepEqual(plan({ feature: true, postRun: LOCAL }), { steps: [], warnings: [IGNORED] })
  assert.deepEqual(plan({ postRun: LOCAL }), { steps: [], warnings: [IGNORED] })
  assert.deepEqual(plan({ runSteps: SERVED, postRun: [] }), { steps: [], warnings: [IGNORED] })
})
