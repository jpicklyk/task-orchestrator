// Item 21608a30: a type whose schema declares no planner seat has no declared files, so verify does not
// check file ownership for its items. An item whose planner stage is only absent from this plan (resumed
// or retried) still fails closed.

import '../../hooks/tests/hermetic-claude-config.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildPlanDoc } from '../run-planner-lib.mjs'
import { verify } from '../lib/run-verify.mjs'

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'run-planner')
const BASE = 'a'.repeat(40)
const POST = 'b'.repeat(40)
const OTHER_POST = 'c'.repeat(40)

const snapshot = (name) => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'))
const planOf = (snap) => {
  const built = buildPlanDoc(snap, { now: '2026-09-28T12:00:00Z', scratchpad: '/sp', method: 'B' })
  assert.equal(built.ok, true, JSON.stringify(built.errors))
  return built.doc
}
const itemOf = (doc, short) => doc.args.items.find((i) => i.short === short)
const resumed = (snap) => {
  for (const c of snap.candidates) c.role = 'work'
  return snap
}

// One item (aaaaaaaa) whose implementer committed `files`; every other plan item has no result.
function verifyCommit(doc, files, { priorPlannerFor } = {}) {
  const item = itemOf(doc, 'aaaaaaaa')
  const stage = { seat: 'implementer', status: 'done', reason: 'ok', notes: [], commits: { pre: BASE, post: POST }, files }
  const items = [{ id: item.id, short: item.short, status: 'done', reason: 'ok', stages: [stage], outputs: {} }]
  const commits = [{ sha: POST, subject: 'feat: x [aaaaaaaa]', body: 'why\n\nSeat: implementer', files }]
  if (priorPlannerFor) {
    const other = itemOf(doc, 'bbbbbbbb')
    items.push({
      id: other.id, short: other.short, status: 'done', reason: 'ok',
      stages: [{ ...stage, commits: { pre: BASE, post: OTHER_POST } }],
      outputs: { planner: { mainFiles: [priorPlannerFor], docFiles: [], testFiles: [], existingTestEdits: [], sweep: [] } },
    })
    commits.push({ sha: OTHER_POST, subject: 'feat: y [bbbbbbbb]', body: 'why\n\nSeat: implementer', files: [priorPlannerFor] })
  }
  const result = { contract: 'implement-wave/result-v1', started: true, runId: doc.args.runId, items }
  const out = verify(doc, result, { exists: { [BASE]: true, [POST]: true, [OTHER_POST]: true }, commits })
  return { out, row: out.items.find((i) => i.short === 'aaaaaaaa') }
}

const UNCHECKED = 'aaaaaaaa no planner seat: file ownership not checked'

test('plan: an item of a type with no planner seat carries noPlannerSeat, resumed or not', () => {
  assert.equal(itemOf(planOf(snapshot('no-planner-seat.json')), 'aaaaaaaa').noPlannerSeat, true)
  assert.equal(itemOf(planOf(resumed(snapshot('no-planner-seat.json'))), 'aaaaaaaa').noPlannerSeat, true)
})

test('plan: an item of a type with a planner seat does not, also when resumed past its planner', () => {
  const fresh = itemOf(planOf(snapshot('independent-two.json')), 'aaaaaaaa')
  assert.equal('noPlannerSeat' in fresh, false)
  const item = itemOf(planOf(resumed(snapshot('independent-two.json'))), 'aaaaaaaa')
  assert.equal(item.stages.some((s) => s.output === 'planner-v1'), false, 'fixture: no planner stage')
  assert.equal('noPlannerSeat' in item, false)
})

test('verify: with no planner seat the implementer writes pass, with a warning that ownership was not checked', () => {
  const { out, row } = verifyCommit(planOf(snapshot('no-planner-seat.json')), ['docs/a.md'])
  assert.deepEqual(row.findings, [])
  assert.equal(row.ok, true)
  assert.equal(row.status, 'done')
  assert.ok(out.warnings.includes(UNCHECKED), JSON.stringify(out.warnings))
})

test('verify: an item resumed past its planner still reports its writes unowned', () => {
  const { out, row } = verifyCommit(planOf(resumed(snapshot('independent-two.json'))), ['docs/a.md'])
  assert.deepEqual(row.findings, ['implementer wrote unowned docs/a.md'])
  assert.equal(out.warnings.includes(UNCHECKED), false)
})

test('verify: with no planner seat, writing a file another item declares is still a finding', () => {
  const doc = planOf(snapshot('no-planner-seat.json'))
  // the sibling has a planner stage and declares the file
  itemOf(doc, 'bbbbbbbb').stages.unshift({ seat: 'planner', phase: 'queue', writes: false, notes: [], dispatch: {}, output: 'planner-v1' })
  delete itemOf(doc, 'bbbbbbbb').noPlannerSeat
  const { row } = verifyCommit(doc, ['src/b.js'], { priorPlannerFor: 'src/b.js' })
  assert.deepEqual(row.findings, ['implementer wrote src/b.js owned by item bbbbbbbb'])
})
