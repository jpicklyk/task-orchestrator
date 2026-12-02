// Decision 0024 (plugin half): a seat's dispatch, rules and skills come only from what the config declares. Covers the
// run planner's seat dispatch resolution and refusal, the `no declared seats` exclusion, the independent author found
// from a served note's independentOf (never the seat name), the run-inserted extractor's own binding, and the
// seatDispatch feature requirement.
// Oracles: design/decisions/0024-seats-are-explicit.md (Decision; Consequences "Dispatch", "Independent author") and the
// coordinator's settled precedence: the seat entry is the base, then the trait's phase dispatch, then the served per-seat
// override, field by field, and a null override field leaves the value below it.
// Fixture condition for each absence assertion: a twin in the same test produces the member.

import '../../hooks/tests/hermetic-claude-config.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  resolveDispatch,
  deriveStages,
  buildPlanDoc,
  REQUIRED_FEATURES,
  NO_DECLARED_SEATS,
  INDEPENDENT_AUTHOR_OUTPUT,
  EXTRACTOR_CLASS,
  featureReviewDispatchErrors,
} from '../run-planner-lib.mjs'
import { projectForClass } from '../lib/dispatch-overlay.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURE = join(HERE, 'fixtures', 'run-planner', 'independent-two.json')
const NOW = '2026-12-02T12:00:00Z'
const A = 'aaaaaaaa-1111-4111-8111-111111111111'
const B = 'bbbbbbbb-2222-4222-8222-222222222222'
const snapshot = () => JSON.parse(readFileSync(FIXTURE, 'utf8'))
const FEATURES = ['seats', 'dispatchBySeat', 'seatDispatch', 'rules', 'seatSkills', 'seatWrites', 'orchestratorNotes']

// ---- resolveDispatch ----------------------------------------------------------------------------------------------

const SCHEMA = {
  seats: [
    { name: 'builder', phase: 'work', enters: true, agent: 'x:builder', model: 'sonnet', effort: 'medium' },
    { name: 'checker', phase: 'work', model: 'haiku', effort: 'low' },
  ],
  dispatch: { work: { agent: 'x:phase', effort: 'high' } },
  dispatchBySeat: { work: { builder: { model: 'opus' }, checker: { effort: 'xhigh', agent: null } } },
}

test('D1: the seat entry is the base; the phase dispatch overrides it for the entering seat; the per-seat override wins, field by field', () => {
  assert.deepEqual(resolveDispatch(SCHEMA, 'builder', 'work', { enters: true }), { agent: 'x:phase', model: 'opus', effort: 'high' })
  // A seat that does not enter takes no phase dispatch; a null override field leaves the seat entry's value.
  assert.deepEqual(resolveDispatch(SCHEMA, 'checker', 'work', { enters: false }), { agent: null, model: 'haiku', effort: 'xhigh' })
  // Twin: without the overrides the seat entry alone answers.
  assert.deepEqual(resolveDispatch({ seats: SCHEMA.seats }, 'builder', 'work', { enters: true }), { agent: 'x:builder', model: 'sonnet', effort: 'medium' })
})

test('D2: nothing falls back to a class by seat name or phase; a fix-cycle name reads its base seat entry', () => {
  assert.deepEqual(resolveDispatch({}, 'planner', 'queue', {}), { agent: null, model: null, effort: null })
  assert.deepEqual(resolveDispatch({ seats: SCHEMA.seats }, 'builder-a2', 'work', {}), { agent: 'x:builder', model: 'sonnet', effort: 'medium' })
  // A base given by the caller (the inserted extractor's class) stands in only when no seat entry exists.
  assert.deepEqual(resolveDispatch({}, 'declarations-extractor', 'work', { base: { model: 'm', effort: 'e' } }), { agent: null, model: 'm', effort: 'e' })
})

// ---- refusal --------------------------------------------------------------------------------------------------------

function withSeats(snap, id, seats) {
  snap.schemas[id].seats = seats
  return snap
}

test('R1: the planner refuses a seat whose dispatch resolves with no model or effort, naming the seat and the item', () => {
  const snap = withSeats(snapshot(), A, [
    { name: 'planner', phase: 'queue', model: 'opus', effort: 'high' },
    { name: 'implementer', phase: 'work', enters: true, model: 'sonnet' },
  ])
  const built = buildPlanDoc(snap, { now: NOW })
  assert.equal(built.ok, false)
  assert.equal(built.refused, true)
  assert.ok(built.errors.some((e) => e.includes('seat implementer of item aaaaaaaa has no effort')), JSON.stringify(built.errors))
  // Twin: the same seat with an effort plans.
  const ok = buildPlanDoc(withSeats(snapshot(), A, [
    { name: 'planner', phase: 'queue', model: 'opus', effort: 'high' },
    { name: 'implementer', phase: 'work', enters: true, model: 'sonnet', effort: 'medium' },
  ]), { now: NOW })
  assert.equal(ok.ok, true, JSON.stringify(ok.errors))
})

test('R2: a trait dispatch can supply what the seat leaves out', () => {
  const snap = withSeats(snapshot(), A, [
    { name: 'planner', phase: 'queue', model: 'opus', effort: 'high' },
    { name: 'implementer', phase: 'work', enters: true },
  ])
  snap.schemas[A].dispatch = { work: { model: 'sonnet', effort: 'medium' } }
  const built = buildPlanDoc(snap, { now: NOW })
  assert.equal(built.ok, true, JSON.stringify(built.errors))
  const stage = built.doc.args.items.find((i) => i.id === A).stages.find((s) => s.seat === 'implementer')
  assert.deepEqual([stage.dispatch.model, stage.dispatch.effort], ['sonnet', 'medium'])
})

test('R3: an item that is not admitted never refuses the plan for its seat dispatch', () => {
  const snap = withSeats(snapshot(), A, [{ name: 'planner', phase: 'queue' }, { name: 'implementer', phase: 'work', enters: true }])
  snap.blocked = [{ itemId: A, role: 'queue', blockType: 'explicit' }]
  const built = buildPlanDoc(snap, { now: NOW })
  assert.equal(built.ok, true, JSON.stringify(built.errors))
  assert.deepEqual(built.doc.args.items.map((i) => i.id), [B])
})

// ---- no declared seats ----------------------------------------------------------------------------------------------

test('X1: an item whose type declares no seats, and a schema-free item, are excluded with no declared seats', () => {
  const snap = snapshot()
  delete snap.schemas[A].seats
  snap.schemas[B] = { status: 'not-found' }
  const built = buildPlanDoc(snap, { now: NOW })
  assert.equal(built.ok, false)
  const reasons = Object.fromEntries(built.doc.meta.excluded.map((e) => [e.id, e.reason]))
  assert.equal(reasons[A], NO_DECLARED_SEATS)
  assert.equal(reasons[B], NO_DECLARED_SEATS)
  assert.equal(NO_DECLARED_SEATS, 'no declared seats')
  // Twin: with its seats the same item is admitted.
  assert.equal(buildPlanDoc(snapshot(), { now: NOW }).ok, true)
})

// ---- independent author -------------------------------------------------------------------------------------------

const candidate = { id: A, short: 'aaaaaaaa', role: 'queue', type: 'scratch-a', traits: [] }
function authorSchema({ seatName, independentOf }) {
  return {
    status: 'ok',
    type: 'scratch-a',
    configFingerprint: 'fp',
    notes: [
      { key: 'test-plan', role: 'queue', required: true, seat: 'planner', owningSeat: 'planner', skill: 'tp' },
      { key: 'implementation-notes', role: 'work', required: true, seat: 'implementer', owningSeat: 'implementer' },
      { key: 'manifest', role: 'work', required: true, seat: seatName, owningSeat: seatName, skill: 'tp', ...(independentOf ? { independentOf } : {}) },
    ],
    seats: [
      { name: 'planner', phase: 'queue', model: 'opus', effort: 'high' },
      { name: 'implementer', phase: 'work', enters: true, writes: true, model: 'sonnet', effort: 'medium' },
      { name: seatName, phase: 'work', after: ['implementer'], readsExclude: ['implementation-notes'], writes: true, model: 'sonnet', effort: 'medium' },
    ],
  }
}
const ctx = { features: FEATURES, rulesServed: [{ key: 'declarations-extractor' }, { key: 'seat-conduct' }] }

test('I1: a seat of any name owning a note with independentOf is the independent author: its contract, inputs and the extractor before it', () => {
  const r = deriveStages(candidate, authorSchema({ seatName: 'blind-writer', independentOf: ['implementer'] }), ctx)
  assert.equal(r.exclude, null)
  const seats = r.stages.map((s) => s.seat)
  assert.deepEqual(seats, ['planner', 'implementer', 'declarations-extractor', 'blind-writer'])
  const author = r.stages.find((s) => s.seat === 'blind-writer')
  assert.equal(author.output, INDEPENDENT_AUTHOR_OUTPUT)
  assert.equal(INDEPENDENT_AUTHOR_OUTPUT, 'independent-author-v1')
  assert.deepEqual(author.inputNotes, ['test-plan'])
})

test('I2: a seat named test-author with no independentOf note is an ordinary seat: no contract, no extractor', () => {
  const r = deriveStages(candidate, authorSchema({ seatName: 'test-author' }), ctx)
  const author = r.stages.find((s) => s.seat === 'test-author')
  assert.equal(author.output, 'generic-v1')
  assert.equal(r.stages.some((s) => s.seat === 'declarations-extractor'), false)
  // Twin: the same seat with the note declaring independentOf gets both.
  const twin = deriveStages(candidate, authorSchema({ seatName: 'test-author', independentOf: ['implementer'] }), ctx)
  assert.equal(twin.stages.find((s) => s.seat === 'test-author').output, INDEPENDENT_AUTHOR_OUTPUT)
  assert.equal(twin.stages.some((s) => s.seat === 'declarations-extractor'), true)
})

test('I3: the inserted extractor carries the plugin-owned binding and the extraction class dispatch', () => {
  const r = deriveStages(candidate, authorSchema({ seatName: 'blind-writer', independentOf: ['implementer'] }), ctx)
  const ex = r.stages.find((s) => s.seat === 'declarations-extractor')
  assert.equal(ex.inserted, true)
  assert.deepEqual(ex.rules, ['declarations-extractor', 'seat-conduct'])
  const cls = projectForClass(EXTRACTOR_CLASS)
  assert.deepEqual([ex.dispatch.model, ex.dispatch.effort], [cls.model, cls.effort])
  assert.deepEqual(r.dispatchErrors, [])
})

// ---- seatDispatch ---------------------------------------------------------------------------------------------------

test('F1: seatDispatch is a required server feature; Method A without it is refused', () => {
  assert.ok(REQUIRED_FEATURES.includes('seatDispatch'))
  assert.equal(REQUIRED_FEATURES.includes('bindingListAdd'), false)
  const snap = snapshot()
  snap.features = snap.features.filter((f) => f !== 'seatDispatch')
  const built = buildPlanDoc(snap, { now: NOW, method: 'A' })
  assert.equal(built.ok, false)
  assert.ok(built.errors.some((e) => e.includes('server lacks seatDispatch')), JSON.stringify(built.errors))
})

// ---- review follow-ups ----------------------------------------------------------------------------------------------

test('D3: a fix-cycle seat takes its base seat per-seat override when it has none of its own', () => {
  const schema = { seats: SCHEMA.seats, dispatchBySeat: { work: { checker: { effort: 'xhigh' } } } }
  assert.equal(resolveDispatch(schema, 'checker-a1', 'work', {}).effort, 'xhigh')
  const own = { ...schema, dispatchBySeat: { work: { checker: { effort: 'xhigh' }, 'checker-a1': { effort: 'max' } } } }
  assert.equal(resolveDispatch(own, 'checker-a1', 'work', {}).effort, 'max')
})

test('R4: plan refuses when the scope parent has a review phase and its review seat resolves no model or effort', () => {
  const parent = (seats) => ({ status: 'ok', type: 'feature', notes: [{ key: 'review-checklist', role: 'review', required: true }], seats })
  const snap = snapshot()
  snap.ancestorSchema = parent([{ name: 'reviewer', phase: 'review' }])
  const built = buildPlanDoc(snap, { now: NOW })
  assert.equal(built.ok, false)
  assert.ok(built.errors.some((e) => e.includes('seat reviewer of feature') && e.includes('no model or effort')), JSON.stringify(built.errors))
  // Twins: a declared model and effort plans; a parent without a review phase is not checked; no member is not checked.
  const ok = snapshot()
  ok.ancestorSchema = parent([{ name: 'reviewer', phase: 'review', model: 'opus', effort: 'high' }])
  assert.equal(buildPlanDoc(ok, { now: NOW }).ok, true)
  assert.deepEqual(featureReviewDispatchErrors({ ancestorSchema: { status: 'ok', notes: [], seats: [] } }), [])
  assert.deepEqual(featureReviewDispatchErrors({}), [])
})

