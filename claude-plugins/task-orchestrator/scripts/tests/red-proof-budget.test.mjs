// The red-proof budget verify returns per item, and the run-profile list of shapes that need no orchestrator turn.
import '../../hooks/tests/hermetic-home.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { validateSnapshot, buildPlanDoc } from '../run-planner-lib.mjs'
import { redProofBudget, redProofHasWork } from '../lib/run-verify.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const NOW = '2026-09-28T12:00:00Z'
const KEY = 'redProofShapesWithoutOrchestrator'
const MSG = `profile.${KEY} must be an array of non-empty strings`

const snapshot = (profile) => {
  const s = JSON.parse(readFileSync(join(HERE, 'fixtures', 'run-planner', 'independent-two.json'), 'utf8'))
  s.profile = profile
  return s
}
const profileWith = (extra) => ({ shell: 'bash', verify: [], searchScope: ['/repo'], ...extra })
const listed = { [KEY]: ['seat-proved', 'none'] }
const CMD = [{ name: 'suite', command: 'run suite' }]

// ---- validation and plan ----

test('validate: a list of non-empty strings passes; any other value is refused with the named error', () => {
  assert.equal(validateSnapshot(snapshot(profileWith({ [KEY]: ['a', 'b:'] }))).ok, true)
  assert.equal(validateSnapshot(snapshot(profileWith({ [KEY]: [] }))).ok, true)
  for (const bad of ['a', null, {}, [''], ['  '], [1], ['a', 2]]) {
    const r = validateSnapshot(snapshot(profileWith({ [KEY]: bad })))
    assert.equal(r.ok, false, JSON.stringify(bad))
    assert.ok(r.errors.includes(MSG), JSON.stringify(r.errors))
  }
})

test('buildPlanDoc copies the list (trimmed) into args.project; an absent key adds no field', () => {
  const res = buildPlanDoc(snapshot(profileWith({ [KEY]: [' seat-proved ', 'none'] })), { now: NOW })
  assert.equal(res.ok, true, JSON.stringify(res.errors))
  assert.deepEqual(res.doc.args.project[KEY], ['seat-proved', 'none'])
  const without = buildPlanDoc(snapshot(profileWith({})), { now: NOW })
  assert.equal(without.ok, true, JSON.stringify(without.errors))
  assert.ok(!(KEY in without.doc.args.project))
})

// ---- the budget ----

test('redProofBudget: a listed shape, exact or followed by a colon, takes no orchestrator turn; the shape string is kept verbatim', () => {
  for (const shape of ['seat-proved', ' seat-proved ', 'none: docs only', 'none:x']) {
    const b = redProofBudget(shape, [], listed)
    assert.equal(b.orchestratorTurn, false, shape)
    assert.equal(b.shape, shape, 'the recorded shape is the planner string')
    assert.equal(redProofHasWork(b), false, shape)
  }
})

test('redProofBudget: an unlisted shape, a prefix that is not followed by a colon, and no list at all each take a turn', () => {
  for (const [shape, project] of [['revert the fix', listed], ['seat-proved-later', listed], ['nonesuch: x', listed], ['seat-proved', {}], ['seat-proved', undefined]]) {
    const b = redProofBudget(shape, [], project)
    assert.equal(b.orchestratorTurn, true, `${shape} ${JSON.stringify(project)}`)
    assert.equal(redProofHasWork(b), true)
  }
})

test('redProofBudget: no shape takes no turn and is recorded as null; commands are work whatever the shape says', () => {
  const none = redProofBudget(null, [], listed)
  assert.deepEqual(none, { shape: null, commands: [], orchestratorTurn: false })
  assert.equal(redProofHasWork(none), false)
  assert.equal(redProofHasWork(redProofBudget('seat-proved', CMD, listed)), true)
  assert.equal(redProofHasWork(redProofBudget(null, CMD, listed)), true)
})

test('redProofHasWork: a saved verify answer without orchestratorTurn keeps counting its shape', () => {
  assert.equal(redProofHasWork({ shape: 'seat-proved', commands: [] }), true)
  assert.equal(redProofHasWork({ shape: null, commands: [] }), false)
  assert.equal(redProofHasWork(undefined), false)
})
