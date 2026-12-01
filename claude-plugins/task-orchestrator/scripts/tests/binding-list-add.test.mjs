// Item e2e5d87a: the run planner and the generated workflow regions resolve a { add: [...] } binding list onto the defaults
// (record 0022, plugin half). Scenarios S11, S12, S13 and S15 of the frozen test-plan note.
//
// Oracles: record 0022 and the item's task-scope D6, D8 and AC1-AC7. A seat's stage rules are the note rules, then the seat's
// declared list; with the bindingListAdd feature an add form is the table defaults then the add entries, an entry that
// duplicates a default appears once at the default's position, and without the feature the defaults apply as today. Expected
// lists are written out from the seat table rows (implementer defaults [closure-notes], reviewer defaults [review-scoping,
// review-cited-claims]) and the shipped skill defaults (implementer: task-orchestrator:implementation-standards), never from a
// resolver's output. The orchestrator line is compared against orchestratorLineText fed with the specified key lists
// (the convention of orchestrator-plan-line.test.mjs).
// BLIND test author: no implementation source was opened; the generator is only run.
// Fixture condition for each absence assertion: the twin in the same test carries the feature and the member then appears.
// Forbidden-construct declaration: none.

import '../../hooks/tests/hermetic-claude-config.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { deriveStages, validateSnapshot, buildPlanDoc, planOrchestratorLine } from '../run-planner-lib.mjs'
import { ORCHESTRATOR_BINDING_FEATURE, orchestratorLineText } from '../../hooks/lib/orchestrator-binding.mjs'
import { BINDING_LIST_ADD_FEATURE } from '../../hooks/lib/seat-rules.mjs'
import { loadCoreNamed } from './workflow-harness-ext.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = resolve(HERE, '..', '..')
const GEN = join(PLUGIN, 'scripts', 'gen-seat-rules.mjs')
const FIXTURES = join(HERE, 'fixtures', 'run-planner')
const SNAP = join(FIXTURES, 'independent-two.json')
const A = 'aaaaaaaa-1111-4111-8111-111111111111'
const B = 'bbbbbbbb-2222-4222-8222-222222222222'
const NOW = '2026-09-28T12:00:00Z'

const IMPL_SKILL = 'task-orchestrator:implementation-standards'
const SKILL_DEFAULTS = { implementer: [IMPL_SKILL] }
const WITH_ADD = ['seats', 'dispatchBySeat', 'rules', 'seatWrites', 'seatSkills', 'orchestratorNotes', BINDING_LIST_ADD_FEATURE]
const WITHOUT_ADD = WITH_ADD.filter((f) => f !== BINDING_LIST_ADD_FEATURE)
const served = (...keys) => keys.map((key) => ({ key, rulesVersion: '1' }))
const SERVED = served('protocol.commit', 'closure-notes', 'x', 'r', 'a', 'commit-discipline', 'planning-sweeps', 'review-scoping', 'review-cited-claims')

const candidate = () => ({
  id: 'b0000000-0000-4000-8000-000000000001', short: 'b0000000', title: 'Item b0000000', priority: 'high', complexity: 2,
  type: 'feature-task', role: 'queue', parentId: null, traits: [], hasChildren: false, source: 'ready',
})

const entryWith = (seats) => ({
  status: 'ok', type: 'feature-task', configFingerprint: 'fp-add', configSource: 'per-root',
  notes: [
    { key: 'specification', role: 'queue', required: true, owningSeat: 'planner' },
    { key: 'implementation-notes', role: 'work', required: true, owningSeat: 'implementer' },
    { key: 'review-checklist', role: 'review', required: true, owningSeat: 'reviewer' },
  ],
  seats,
})
const SEATS = (impl = {}, reviewer = {}) => [
  { name: 'planner', phase: 'queue', writes: false },
  { name: 'implementer', phase: 'work', enters: true, writes: true, ...impl },
  { name: 'reviewer', phase: 'review', writes: false, ...reviewer },
]
const derive = (entry, features, rulesServed = SERVED) =>
  deriveStages(candidate(), entry, { rulesServed, noteOwners: [], features, seatSkillDefaults: SKILL_DEFAULTS })
const stageOf = (result, seat) => result.stages.find((s) => s.seat === seat)

// ---- S11: deriveStages ----------------------------------------------------------------------------------------------

test('S11: implementer skills and rules add forms and a reviewer rules add form compose onto the defaults when the feature is advertised', () => {
  const entry = entryWith(SEATS({ skills: { add: ['ra'] }, rules: { add: ['x'] } }, { rules: { add: ['r'] } }))
  const result = derive(entry, WITH_ADD)
  const impl = stageOf(result, 'implementer')
  assert.deepEqual(impl.seatSkills, [IMPL_SKILL, 'ra'])
  assert.deepEqual(impl.rules, ['protocol.commit', 'closure-notes', 'x'])
  assert.deepEqual(result.reviewRules, { reviewer: ['review-scoping', 'review-cited-claims', 'r'] })
  assert.deepEqual(result.degradations.filter((d) => d.includes('seat rule')), [])
})

test('S11: without the feature the same schema gives the defaults exactly', () => {
  const entry = entryWith(SEATS({ skills: { add: ['ra'] }, rules: { add: ['x'] } }, { rules: { add: ['r'] } }))
  const result = derive(entry, WITHOUT_ADD)
  const impl = stageOf(result, 'implementer')
  assert.deepEqual(impl.seatSkills, [IMPL_SKILL])
  assert.deepEqual(impl.rules, ['protocol.commit', 'closure-notes'])
  assert.deepEqual(result.reviewRules, { reviewer: ['review-scoping', 'review-cited-claims'] })
  assert.deepEqual(result.degradations.filter((d) => d.includes('seat rule')), [], 'no degradation for a form the server does not serve')
})

test('S11 probes: a plain list replaces and [] is none (with the feature); an add entry duplicating a default appears once; an unserved add entry degrades; add [] is the defaults', () => {
  const plain = derive(entryWith(SEATS({ skills: ['only'], rules: ['x'] })), WITH_ADD)
  assert.deepEqual(stageOf(plain, 'implementer').seatSkills, ['only'])
  assert.deepEqual(stageOf(plain, 'implementer').rules, ['protocol.commit', 'x'])
  const none = derive(entryWith(SEATS({ skills: [], rules: [] })), WITH_ADD)
  assert.equal(Object.hasOwn(stageOf(none, 'implementer'), 'seatSkills'), false, '[] skills is no key')
  assert.deepEqual(stageOf(none, 'implementer').rules, ['protocol.commit'])
  const dup = derive(entryWith(SEATS({ skills: { add: [IMPL_SKILL, 'ra', 'ra'] }, rules: { add: ['closure-notes', 'x'] } })), WITH_ADD)
  assert.deepEqual(stageOf(dup, 'implementer').seatSkills, [IMPL_SKILL, 'ra'])
  assert.deepEqual(stageOf(dup, 'implementer').rules, ['protocol.commit', 'closure-notes', 'x'])
  const unserved = derive(entryWith(SEATS({ rules: { add: ['gone'] } })), WITH_ADD)
  assert.deepEqual(stageOf(unserved, 'implementer').rules, ['protocol.commit', 'closure-notes'])
  assert.ok(unserved.degradations.map(String).some((d) => d.includes('seat rule gone not served (implementer)')), JSON.stringify(unserved.degradations))
  const empty = derive(entryWith(SEATS({ skills: { add: [] }, rules: { add: [] } })), WITH_ADD)
  assert.deepEqual(stageOf(empty, 'implementer').seatSkills, [IMPL_SKILL])
  assert.deepEqual(stageOf(empty, 'implementer').rules, ['protocol.commit', 'closure-notes'])
  const malformed = derive(entryWith(SEATS({ skills: { add: 'ra' }, rules: { remove: ['closure-notes'] } })), WITH_ADD)
  assert.deepEqual(stageOf(malformed, 'implementer').seatSkills, [IMPL_SKILL])
  assert.deepEqual(stageOf(malformed, 'implementer').rules, ['protocol.commit', 'closure-notes'])
  assert.deepEqual(malformed.degradations.filter((d) => d.includes('seat rule')), [])
})

test('S11 probe: the seatSkills capability off ignores an add skills form even with the feature', () => {
  const features = WITH_ADD.filter((f) => f !== 'seatSkills')
  const result = derive(entryWith(SEATS({ skills: { add: ['ra'] } })), features)
  assert.deepEqual(stageOf(result, 'implementer').seatSkills, [IMPL_SKILL], 'defaults only, as for a list when seatSkills is off')
})

// ---- S12: the no-defaults-row advisory ------------------------------------------------------------------------------

const ADVISORY = 'seat drafter of feature-task has no defaults row: no rule or skill defaults (declare rules: and skills:)'
const drafterEntry = (drafter) => ({
  status: 'ok', type: 'feature-task', configFingerprint: 'fp-drafter', configSource: 'per-root',
  notes: [
    { key: 'draft', role: 'queue', required: true, owningSeat: 'drafter' },
    { key: 'session-tracking', role: 'work', required: true, owningSeat: 'implementer' },
  ],
  seats: [{ name: 'drafter', phase: 'queue', writes: false, ...drafter }, { name: 'implementer', phase: 'work', enters: true, writes: true }],
})

test('S12: a seat with no defaults row that declares add forms for rules and skills raises no advisory and carries its entries', () => {
  const both = derive(drafterEntry({ rules: { add: ['a'] }, skills: { add: ['b'] } }), WITH_ADD)
  assert.deepEqual(both.degradations.filter((d) => d.includes('drafter')), [])
  const drafter = stageOf(both, 'drafter')
  assert.deepEqual(drafter.rules, ['a'])
  assert.deepEqual(drafter.seatSkills, ['b'])
  // twin: skills absent leaves the advisory (the fixture is the advisory's own condition)
  const skillsAbsent = derive(drafterEntry({ rules: { add: ['a'] } }), WITH_ADD)
  assert.deepEqual(skillsAbsent.degradations.filter((d) => d.includes('drafter')), [ADVISORY])
  const neither = derive(drafterEntry({}), WITH_ADD)
  assert.deepEqual(neither.degradations.filter((d) => d.includes('drafter')), [ADVISORY])
})

test('S12 probe: without the feature an add form declares nothing, so the advisory stays', () => {
  const r = derive(drafterEntry({ rules: { add: ['a'] }, skills: { add: ['b'] } }), WITHOUT_ADD)
  assert.deepEqual(r.degradations.filter((d) => d.includes('drafter')), [ADVISORY])
})

// ---- S13: validateSnapshot and the orchestrator line ----------------------------------------------------------------

const BASE_SERVED = served('orchestration-discipline', 'closure-notes', 'x', 'y')

function snapWith({ aOrch, features = [ORCHESTRATOR_BINDING_FEATURE, BINDING_LIST_ADD_FEATURE] } = {}) {
  const snap = JSON.parse(readFileSync(SNAP, 'utf8'))
  snap.features = (snap.features || []).filter((f) => f !== ORCHESTRATOR_BINDING_FEATURE && f !== BINDING_LIST_ADD_FEATURE)
  snap.features.push(...features)
  snap.rulesServed = BASE_SERVED
  snap.candidates.find((c) => c.id === A).complexity = 1
  snap.candidates.find((c) => c.id === B).complexity = 3
  if (aOrch !== undefined) snap.schemas[A].orchestrator = aOrch
  return snap
}
const errorsOf = (orch) => validateSnapshot(snapWith({ aOrch: orch })).errors || []

test('S13: validateSnapshot accepts a root add form and keeps today\'s messages for the rest', () => {
  assert.deepEqual(errorsOf({ rules: { add: ['x'] } }), [])
  assert.deepEqual(errorsOf({ skills: { add: ['s'] } }), [])
  assert.deepEqual(errorsOf({ rules: { add: [] } }), [])
  assert.deepEqual(errorsOf({ rules: ['x'], skills: ['s'] }), [], 'a plain list still passes')
  assert.deepEqual(errorsOf({ rules: { add: 'x' } }), [`item ${A}: orchestrator.rules must be an array of strings`])
  assert.deepEqual(errorsOf({ rules: { add: [1] } }), [`item ${A}: orchestrator.rules must be an array of strings`])
  assert.deepEqual(errorsOf({ rules: { add: ['x'], other: 1 } }), [`item ${A}: orchestrator.rules must be an array of strings`])
  assert.deepEqual(errorsOf({ rules: { remove: ['x'] } }), [`item ${A}: orchestrator.rules must be an array of strings`])
  assert.deepEqual(errorsOf({ skills: { add: 's' } }), [`item ${A}: orchestrator.skills must be an array of strings`])
  assert.deepEqual(errorsOf({ rules: 'x' }), [`item ${A}: orchestrator.rules must be an array of strings`])
})

test('S13: a trait add form keeps today\'s error', () => {
  assert.deepEqual(errorsOf({ traits: [{ name: 't', rules: { add: ['x'] } }, { name: 'u', skills: { add: ['s'] } }] }), [
    `item ${A}: orchestrator.traits[0].rules must be an array of strings`,
    `item ${A}: orchestrator.traits[1].skills must be an array of strings`,
  ])
  // twin: plain trait lists pass
  assert.deepEqual(errorsOf({ traits: [{ name: 't', rules: ['x'], skills: ['s'] }] }), [])
})

const lineOf = (snap, o) => orchestratorLineText({ rootId: snap.rootId, degradations: [], servedKnown: true, state: 'read', ...o })
const ORCH = { rules: { add: ['x'] }, skills: { add: ['s1'] }, traits: [{ name: 't1', rules: ['y'], skills: ['s2'] }] }

test('S13: planOrchestratorLine with bindingListAdd composes the root add form in the order defaults, add, trait; the plan carries the same line', () => {
  const snap = snapWith({ aOrch: ORCH })
  const expected = lineOf(snap, { rules: ['orchestration-discipline', 'closure-notes', 'x', 'y'], skills: ['s1', 's2'] })
  assert.equal(planOrchestratorLine(snap, [A, B]), expected)
  const built = buildPlanDoc(snap, { now: NOW })
  assert.equal(built.ok, true, JSON.stringify(built.errors))
  assert.equal(built.doc.args.orchestratorLine, expected)
})

test('S13: without bindingListAdd in the snapshot features the add forms are absent and only the trait entries remain', () => {
  const snap = snapWith({ aOrch: ORCH, features: [ORCHESTRATOR_BINDING_FEATURE] })
  assert.equal(planOrchestratorLine(snap, [A, B]), lineOf(snap, { rules: ['orchestration-discipline', 'closure-notes', 'y'], skills: ['s2'] }))
})

test('S13 probes: a plain root list replaces; an add entry duplicating a default appears once; an unserved add entry is reported', () => {
  const plain = snapWith({ aOrch: { rules: ['x'] } })
  assert.equal(planOrchestratorLine(plain, [A]), lineOf(plain, { rules: ['x'], skills: [] }))
  const dup = snapWith({ aOrch: { rules: { add: ['closure-notes', 'x'] } } })
  assert.equal(planOrchestratorLine(dup, [A]), lineOf(dup, { rules: ['orchestration-discipline', 'closure-notes', 'x'], skills: [] }))
  const unserved = snapWith({ aOrch: { rules: { add: ['gone'] } } })
  assert.equal(planOrchestratorLine(unserved, [A]), lineOf(unserved, { rules: ['orchestration-discipline', 'closure-notes'], skills: [], degradations: ['orchestrator rule gone not served'] }))
})

// ---- S15: the generated regions --------------------------------------------------------------------------------------

test('S15: gen-seat-rules --check exits 0 on the repository', () => {
  const res = spawnSync(process.execPath, [GEN, '--check'], { encoding: 'utf8' })
  assert.equal(res.status, 0, `${res.stdout}${res.stderr}`)
})

for (const rel of ['workflows/implement-wave.js', 'workflows/review-wave.js']) {
  test(`S15: ${rel} generated seatRulesFor composes the add form like S1 and reads it as absent without the gate`, () => {
    const core = loadCoreNamed(join(PLUGIN, rel), ['SEAT_RULES', 'seatRulesFor'])
    const base = { role: 'implementer', seat: 'implementer', enters: true, noteRules: ['n'], served: null }
    assert.deepEqual(core.seatRulesFor(core.SEAT_RULES, { ...base, declared: { add: ['x'] }, addSupported: true }).rules, ['n', 'closure-notes', 'commit-message', 'seat-conduct', 'x'])
    assert.deepEqual(core.seatRulesFor(core.SEAT_RULES, { ...base, declared: { add: ['x'] } }).rules, ['n', 'closure-notes', 'commit-message', 'seat-conduct'], 'gate absent')
    assert.deepEqual(core.seatRulesFor(core.SEAT_RULES, { ...base, declared: ['x'], addSupported: true }).rules, ['n', 'x'], 'a list replaces')
    assert.deepEqual(core.seatRulesFor(core.SEAT_RULES, { ...base, declared: { add: ['closure-notes', 'x', 'x'] }, addSupported: true }).rules, ['n', 'closure-notes', 'commit-message', 'seat-conduct', 'x'])
  })
}
