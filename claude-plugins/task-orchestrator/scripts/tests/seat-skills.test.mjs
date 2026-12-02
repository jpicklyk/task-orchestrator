// Item 679fcaeb (F3-B): seat skill resolver, defaults table, planner/exec/workflow wiring. Scenarios S1-S17 of the frozen
// test-plan note (blind test-author seat; no production .mjs or .js file was opened, only exported surfaces).
//
// Amended for decision 0024: a seat that declares no list is bound to none (no plugin defaults), and seat identity reads
// only served facts (callerSeat, then the agent type among the declared or default seat names, then in the main session
// the seat that enters the phase).
// Oracles: task-scope AC1-AC5 and D1-D5 (resolution: a declared list is used as is, [] means none; stage seatSkills set only when
// non-empty and only when features lists seatSkills; reviewSeatSkills over review lane seats, orchestrator excluded;
// the SEAT SKILLS prompt line, literal text), plan Decision 4 (P4) and carry-in-f3a-server-contract (CI, AC5).
// Fixture condition for each absence assertion: a twin fixture in the same test carries the member.
// Forbidden-construct declaration: none.

import '../../hooks/tests/hermetic-claude-config.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  SEAT_SKILLS_FEATURE,
  seatSkillsFor,
  seatNameFor,
  seatEntryFor,
  phaseEntrySeat,
  resolveSeatSkills,
} from '../../hooks/lib/seat-skills.mjs'
import { deriveStages, buildPlanDoc } from '../run-planner-lib.mjs'
import * as execLib from '../run-exec-lib.mjs'
import { loadWaveCore } from '../lib/wave-core.mjs'
import { loadCore, planFixture, itemFixture, stages as stageFixtures } from './workflow-harness.mjs'
import { loadCoreNamed } from './workflow-harness-ext.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = resolve(HERE, '..', '..')
const IMPLEMENT_PATH = join(PLUGIN, 'workflows', 'implement-wave.js')
const REVIEW_PATH = join(PLUGIN, 'workflows', 'review-wave.js')
const CLI = join(PLUGIN, 'scripts', 'run-planner.mjs')
const FIXTURES = join(HERE, 'fixtures', 'run-planner')
const DEFAULTS_JSON = join(PLUGIN, 'hooks', 'lib', 'seat-skill-defaults.json')
const { existsSync } = await import('node:fs')
const NOW = '2026-09-28T12:00:00Z'
const ITEM = 'aaaaaaaa-1111-4111-8111-111111111111'
const SERVER_RUN = '8f14e45f-ceea-4672-8a3e-5e8f4a9b7c10'

const RW = loadCoreNamed(REVIEW_PATH, ['normalizeArgs', 'preflight', 'lanePrompt'])

const LINE = (keys) =>
  `SEAT SKILLS: invoke each skill below with the Skill tool, in this order, before your seat's first file edit or note write: ${keys}.`

// ---- S1-S5: seatSkillsFor ------------------------------------------------------------------------

test('S1: a declared list is used as is', () => {
  assert.deepEqual(seatSkillsFor(['p:a', 'b']), ['p:a', 'b'])
})

test('S2/S3: a declared empty list, an absent list and null all mean none (no plugin default by seat name)', () => {
  assert.deepEqual(seatSkillsFor([]), [])
  assert.deepEqual(seatSkillsFor(undefined), [])
  assert.deepEqual(seatSkillsFor(null), [])
})

test('S5: blank, duplicate and non-string entries are dropped, names verbatim; a non-array declared is none', () => {
  assert.deepEqual(seatSkillsFor(['a', '', '  ', 'a', 3, null, 'B']), ['a', 'B'])
  assert.deepEqual(seatSkillsFor({ add: ['a'] }), [])
  assert.deepEqual(seatSkillsFor('a'), [])
})

test('SEAT_SKILLS_FEATURE names the server feature', () => {
  assert.equal(SEAT_SKILLS_FEATURE, 'seatSkills')
})

// ---- S6: seatNameFor -----------------------------------------------------------------------------

const DECLARED = [
  { name: 'drafter', phase: 'queue' },
  { name: 'builder', phase: 'work', enters: true, skills: ['b:1'] },
  { name: 'checker', phase: 'review', skills: ['c:1'] },
]
const DEFAULTS = [
  { name: 'planner', phase: 'queue', declared: false },
  { name: 'implementer', phase: 'work', enters: true, declared: false },
]

test('S6: callerSeat beats the agent type and the phase', () => {
  assert.equal(seatNameFor({ callerSeat: 'builder', agentType: 'p:drafter', phase: 'queue', seats: DECLARED, mainSession: true }), 'builder')
})

test('S6: the agent type last segment names a seat only when the served seats declare that name', () => {
  assert.equal(seatNameFor({ agentType: 'my:drafter', seats: DECLARED }), 'drafter')
  assert.equal(seatNameFor({ agentType: 'task-orchestrator:implementer', seats: DECLARED }), null, 'no seat-name list: implementer is not declared')
  assert.equal(seatNameFor({ agentType: 'task-orchestrator:implementer', seats: [], defaultSeats: DEFAULTS }), 'implementer', 'a seat-less item reads the default seat names')
  assert.equal(seatNameFor({ agentType: 'task-orchestrator:implementer', seats: DECLARED, defaultSeats: DEFAULTS }), null, 'declared seats win over default seats')
})

test('S6: only the main session falls back to the seat that enters the phase, else the phase one seat', () => {
  assert.equal(seatNameFor({ phase: 'work', seats: DECLARED }), null, 'a subagent never takes the phase seat')
  assert.equal(seatNameFor({ phase: 'work', seats: DECLARED, mainSession: true }), 'builder')
  assert.equal(seatNameFor({ phase: 'review', seats: DECLARED, mainSession: true }), 'checker')
  assert.equal(seatNameFor({ phase: 'blocked', seats: DECLARED, mainSession: true }), null)
  assert.equal(phaseEntrySeat([{ name: 'a', phase: 'review' }, { name: 'b', phase: 'review' }], 'review'), null, 'two non-entering seats: none')
})

test('S6: a blank callerSeat is skipped', () => {
  assert.equal(seatNameFor({ callerSeat: '  ', agentType: 'x:builder', seats: DECLARED }), 'builder')
})

// ---- S7: resolveSeatSkills -----------------------------------------------------------------------

test('S7: a fix-cycle seat reads its base seat entry; a full-name entry wins', () => {
  assert.equal(seatEntryFor(DECLARED, 'builder-a2', 'work').name, 'builder')
  assert.deepEqual(resolveSeatSkills({ seats: DECLARED, callerSeat: 'builder-a1', phase: 'work' }).skills, ['b:1'])
  const own = [...DECLARED, { name: 'builder-a1', phase: 'work', skills: ['own'] }]
  assert.deepEqual(resolveSeatSkills({ seats: own, callerSeat: 'builder-a1', phase: 'work' }).skills, ['own'])
})

test('S7: a seat-less item resolves a default seat, which carries no skills', () => {
  const r = resolveSeatSkills({ seats: [], defaultSeats: DEFAULTS, agentType: 'task-orchestrator:implementer', phase: 'work' })
  assert.equal(r.seat, 'implementer')
  assert.deepEqual(r.skills, [])
})

test('S7: no seat resolvable gives seat null and no skills', () => {
  assert.deepEqual(resolveSeatSkills({ seats: DECLARED, agentType: 'general-purpose', phase: 'work' }), { seat: null, entry: null, skills: [] })
})

test('S7: among same-named seat entries the one whose phase matches wins, else the first', () => {
  const seats = [{ name: 'x', phase: 'queue', skills: ['q'] }, { name: 'x', phase: 'work', skills: ['w'] }]
  assert.deepEqual(resolveSeatSkills({ seats, callerSeat: 'x', phase: 'work' }).skills, ['w'])
  assert.deepEqual(resolveSeatSkills({ seats, callerSeat: 'x', phase: 'review' }).skills, ['q'])
})

// ---- S8: no defaults table --------------------------------------------------------------------------

test('S8: the plugin ships no seat skill defaults table (decision 0024)', () => {
  assert.equal(existsSync(DEFAULTS_JSON), false)
})

// ---- planner fixtures ------------------------------------------------------------------------------

function candidate(extra = {}) {
  return {
    id: 'b0000000-0000-4000-8000-000000000001',
    short: 'b0000000',
    title: 'Item b0000000',
    priority: 'high',
    complexity: 2,
    type: 'scratch-seat',
    role: 'queue',
    parentId: null,
    traits: [],
    hasChildren: false,
    source: 'ready',
    ...extra,
  }
}

function schema({ seats, notes } = {}) {
  return {
    status: 'ok',
    type: 'scratch-seat',
    configFingerprint: 'fp-seat-skills',
    configSource: 'per-root',
    notes: notes ?? [
      { key: 'diagnosis', role: 'queue', required: true, seat: 'planner' },
      { key: 'implementation-notes', role: 'work', required: true, seat: 'implementer' },
    ],
    seats: seats ?? [
      { name: 'planner', phase: 'queue', model: 'opus', effort: 'high' },
      { name: 'implementer', phase: 'work', model: 'sonnet', effort: 'medium', enters: true },
    ],
  }
}

const FEATURES = ['seats', 'dispatchBySeat', 'seatDispatch', 'independent_of', 'rules', 'seatSkills']
const derive = (entry, ctx = {}, cand = candidate()) => deriveStages(cand, entry, { rulesServed: [], noteOwners: [], ...ctx })
const stageOf = (result, seat) => result.stages.find((s) => s.seat === seat)
const hasSkills = (stage) => Object.hasOwn(stage, 'seatSkills')

// ---- S9: deriveStages with the feature --------------------------------------------------------------

test('S9: a declared list reaches the stage, an undeclared seat gets none', () => {
  const entry = schema({
    seats: [
      { name: 'planner', phase: 'queue', model: 'opus', effort: 'high', skills: ['p:a'] },
      { name: 'implementer', phase: 'work', model: 'sonnet', effort: 'medium', enters: true },
    ],
  })
  const result = derive(entry, { features: FEATURES })
  assert.deepEqual(stageOf(result, 'planner').seatSkills, ['p:a'])
  assert.equal(hasSkills(stageOf(result, 'implementer')), false)
})

test('S9: a seat-less schema and a schema-free item are excluded with no declared seats', () => {
  const entry = {
    status: 'ok',
    type: 'scratch-seat',
    configFingerprint: 'fp-seatless',
    configSource: 'per-root',
    notes: [
      { key: 'specification', role: 'queue', required: true, seat: null },
      { key: 'session-tracking', role: 'work', required: true, seat: null },
    ],
  }
  for (const e of [entry, { status: 'not-found' }]) {
    const result = derive(e, { features: FEATURES })
    assert.equal(result.exclude, 'no declared seats')
    assert.deepEqual(result.stages, [])
  }
})

test('S9: the inserted declarations-extractor stage carries no seatSkills', () => {
  const entry = schema({
    notes: [
      { key: 'test-plan', role: 'queue', required: true, seat: 'planner', skill: 'test-author' },
      { key: 'implementation-notes', role: 'work', required: true, seat: 'implementer' },
      { key: 'test-manifest', role: 'work', required: true, seat: 'test-author', skill: 'test-author', independentOf: ['implementer'] },
    ],
    seats: [
      { name: 'planner', phase: 'queue', model: 'opus', effort: 'high' },
      { name: 'implementer', phase: 'work', model: 'sonnet', effort: 'medium', enters: true, skills: ['d'] },
      { name: 'orchestrator', phase: 'work', model: 'sonnet', effort: 'medium' },
      { name: 'test-author', phase: 'work', model: 'sonnet', effort: 'medium', after: ['implementer'], readsExclude: ['implementation-notes', 'session-tracking'] },
    ],
  })
  const result = derive(entry, { features: FEATURES }, candidate({ traits: ['needs-test-author'] }))
  const extractor = stageOf(result, 'declarations-extractor')
  assert.ok(extractor, `fixture: an extractor stage is inserted; stages: ${result.stages.map((s) => s.seat)}`)
  assert.equal(hasSkills(extractor), false)
  assert.deepEqual(stageOf(result, 'implementer').seatSkills, ['d'], 'twin: another stage of the same plan carries skills')
})

test('S9 probe: a declared empty list is no key', () => {
  const entry = schema({
    seats: [
      { name: 'planner', phase: 'queue', model: 'opus', effort: 'high', skills: [] },
      { name: 'implementer', phase: 'work', model: 'sonnet', effort: 'medium', enters: true, skills: ['d'] },
    ],
  })
  const result = derive(entry, { features: FEATURES })
  assert.equal(hasSkills(stageOf(result, 'planner')), false, 'an empty list is never emitted')
  assert.deepEqual(stageOf(result, 'implementer').seatSkills, ['d'])
})

// ---- S10, S11: without the capability ---------------------------------------------------------------

test('S10: features without seatSkills ignore a declared list and add nothing in its place', () => {
  const entry = schema({
    seats: [
      { name: 'planner', phase: 'queue', model: 'opus', effort: 'high', skills: ['p:a'] },
      { name: 'implementer', phase: 'work', model: 'sonnet', effort: 'medium', enters: true, skills: ['i:a'] },
    ],
  })
  for (const features of [['seats', 'rules'], [], undefined]) {
    const none = derive(entry, features === undefined ? {} : { features })
    for (const s of none.stages) assert.equal(hasSkills(s), false, s.seat)
  }
  // Twin: with the feature the declared planner list is present.
  assert.deepEqual(stageOf(derive(entry, { features: FEATURES }), 'planner').seatSkills, ['p:a'])
})

test('S11: a ctx without features adds no seatSkills and reviewSeatSkills is null', () => {
  const entry = schema({
    notes: [
      { key: 'diagnosis', role: 'queue', required: true, seat: 'planner' },
      { key: 'implementation-notes', role: 'work', required: true, seat: 'implementer' },
      { key: 'review-checklist', role: 'review', required: true, seat: 'reviewer' },
    ],
    seats: [
      { name: 'planner', phase: 'queue', model: 'opus', effort: 'high', skills: ['p:a'] },
      { name: 'implementer', phase: 'work', model: 'sonnet', effort: 'medium', enters: true, skills: ['i:a'] },
      { name: 'reviewer', phase: 'review', model: 'opus', effort: 'high', skills: ['rv'] },
    ],
  })
  const result = derive(entry, {})
  for (const s of result.stages) assert.equal(hasSkills(s), false, s.seat)
  assert.equal(result.reviewSeatSkills ?? null, null)
  // Twin: the same schema with the feature carries them.
  const twin = derive(entry, { features: FEATURES })
  assert.deepEqual(stageOf(twin, 'planner').seatSkills, ['p:a'])
  assert.deepEqual(twin.reviewSeatSkills, { reviewer: ['rv'] })
})

// ---- S12: review seat skills --------------------------------------------------------------------------

test('S12: deriveStages reviewSeatSkills lists the review lane seats; the orchestrator is excluded', () => {
  const entry = schema({
    notes: [
      { key: 'diagnosis', role: 'queue', required: true, seat: 'planner' },
      { key: 'implementation-notes', role: 'work', required: true, seat: 'implementer' },
      { key: 'review-checklist', role: 'review', required: true, seat: 'reviewer' },
    ],
    seats: [
      { name: 'planner', phase: 'queue', model: 'opus', effort: 'high' },
      { name: 'implementer', phase: 'work', model: 'sonnet', effort: 'medium', enters: true },
      { name: 'orchestrator', phase: 'work', model: 'sonnet', effort: 'medium', after: ['implementer'], skills: ['o'] },
      { name: 'reviewer', phase: 'review', model: 'opus', effort: 'high', skills: ['rv'] },
    ],
  })
  const result = derive(entry, { features: FEATURES, seatSkillDefaults: {} })
  assert.deepEqual(result.reviewSeatSkills, { reviewer: ['rv'] })
})

function makeSnap(reviewSeats, { features = FEATURES, reviewNotes } = {}) {
  const snap = JSON.parse(readFileSync(join(FIXTURES, 'independent-two.json'), 'utf8'))
  snap.rulesServed = [{ key: 'commit-discipline', rulesVersion: '1' }]
  if (features === null) delete snap.features
  else snap.features = features
  const entry = snap.schemas[ITEM]
  entry.notes = [
    { key: 'specification', role: 'queue', required: true, seat: 'planner' },
    { key: 'implementation-notes', role: 'work', required: true, seat: 'implementer' },
    { key: 'session-tracking', role: 'work', required: true, seat: 'orchestrator' },
    ...(reviewNotes ?? [{ key: 'review-checklist', role: 'review', required: true, seat: 'reviewer', skill: 'plain-a' }]),
  ]
  entry.seats = [
    { name: 'planner', phase: 'queue', model: 'opus', effort: 'high' },
    { name: 'implementer', phase: 'work', model: 'sonnet', effort: 'medium', enters: true },
    { name: 'orchestrator', phase: 'work', model: 'sonnet', effort: 'medium' },
    ...reviewSeats,
  ]
  entry.dispatchBySeat = { review: { reviewer: { agent: 'task-orchestrator:reviewer', model: 'opus', effort: 'high' } } }
  return snap
}

function argsFor(snap) {
  const built = buildPlanDoc(snap, { now: NOW })
  assert.equal(built.ok, true, JSON.stringify(built.errors))
  const doc = built.doc
  const item = doc.args.items.find((i) => i.id === ITEM)
  assert.ok(item, 'the fixture item is in the plan')
  const result = {
    contract: 'implement-wave/result-v1', started: true, runId: doc.args.runId, planDocSlug: 'run/x',
    items: [{
      id: item.id, short: item.short, status: 'done', reason: 'ok',
      stages: item.stages.map((s) => ({ seat: s.seat, status: 'done', reason: 'ok', modelReported: 'sonnet', notes: [], commits: { pre: '', post: '' }, files: [] })),
      outputs: {},
    }],
    refused: [], deferred: [],
  }
  return { doc, item, args: execLib.reviewWaveArgs(loadWaveCore(), doc, snap, result, [item.short]) }
}

const laneStages = (args, seat) => args.items[0].stages.filter((s) => String(s.lane).startsWith(`${seat}.`))

test('S12: the plan item carries reviewSeatSkills and the reviewer lane stage carries seatSkills', () => {
  const { item, args } = argsFor(makeSnap([{ name: 'reviewer', phase: 'review', model: 'opus', effort: 'high', skills: ['rv'] }]))
  assert.deepEqual(item.reviewSeatSkills, { reviewer: ['rv'] })
  const lanes = laneStages(args, 'reviewer')
  assert.ok(lanes.length >= 1, `fixture: a reviewer lane exists; lanes: ${args.items[0].stages.map((s) => s.lane)}`)
  for (const l of lanes) assert.deepEqual(l.seatSkills, ['rv'], l.lane)
})

test('S12: a lane of another review seat that declares nothing carries no seatSkills', () => {
  const reviewNotes = [
    { key: 'review-checklist', role: 'review', required: true, seat: 'reviewer', skill: 'plain-a' },
    { key: 'audit-note', role: 'review', required: true, seat: 'auditor', skill: 'plain-b' },
  ]
  const snap = makeSnap([{ name: 'reviewer', phase: 'review', model: 'opus', effort: 'high', skills: ['rv'] }, { name: 'auditor', phase: 'review', model: 'opus', effort: 'high' }], { reviewNotes })
  const { item, args } = argsFor(snap)
  assert.deepEqual(item.reviewSeatSkills, { reviewer: ['rv'] })
  assert.ok(laneStages(args, 'reviewer').length >= 1)
  const other = laneStages(args, 'auditor')
  assert.ok(other.length >= 1, `fixture: an auditor lane exists; lanes: ${args.items[0].stages.map((s) => s.lane)}`)
  for (const l of other) assert.equal(hasSkills(l), false, l.lane)
})

// ---- S11 (plan level), S10 (plan level) ---------------------------------------------------------------

test('S10: a snapshot whose features lack seatSkills carries no seat skills at all', () => {
  const { item } = argsFor(makeSnap([{ name: 'reviewer', phase: 'review', model: 'opus', effort: 'high', skills: ['rv'] }], { features: ['seats', 'dispatchBySeat', 'seatDispatch', 'independent_of', 'rules'] }))
  assert.equal(item.reviewSeatSkills ?? null, null)
  for (const s of item.stages) assert.equal(hasSkills(s), false, s.seat)
})

// ---- S13-S15: prompt lines ----------------------------------------------------------------------------

const lineIndex = (lines, pred) => lines.findIndex(pred)

function implementPrompt(extra) {
  const base = stageFixtures.featureTaskLike().find((s) => s.seat === 'implementer')
  const stage = { ...base, rules: ['x-rule'], ...extra }
  const item = itemFixture({ short: 'b0000000', stages: [stage] })
  const plan = planFixture({ items: [item], rootId: 'root-b0', baseSha: 'e77c3e95' })
  return loadCore(IMPLEMENT_PATH).seatPrompt(plan, item, stage, {})
}

test('S13: implement-wave seat prompt names the seat skills in order, after Keys and before the not_found line', () => {
  const lines = implementPrompt({ seatSkills: ['p:a', 'b'] }).split('\n')
  const at = lines.map((l) => l.trim()).indexOf(LINE('p:a, b'))
  assert.ok(at !== -1, lines.join('\n'))
  const keys = lineIndex(lines, (l) => /^[ \t]*Keys:/.test(l))
  const notFound = lineIndex(lines, (l) => l.includes('A not_found result'))
  assert.ok(keys !== -1 && notFound !== -1, 'fixture: Keys and not_found lines exist')
  assert.ok(keys < at && at < notFound, `keys ${keys}, line ${at}, not_found ${notFound}`)
  assert.equal(lines.filter((l) => l.includes('SEAT SKILLS')).length, 1)
})

function laneArgs(skills) {
  const seat = skills === undefined ? { name: 'reviewer', phase: 'review', model: 'opus', effort: 'high' } : { name: 'reviewer', phase: 'review', model: 'opus', effort: 'high', skills }
  return argsFor(makeSnap([seat])).args
}

function lanePromptOf(args) {
  const norm = RW.normalizeArgs(args)
  assert.equal(norm.ok, true, norm.reason)
  assert.deepEqual(RW.preflight(norm.plan).refused, [])
  const item = norm.plan.items[0]
  const stage = item.stages.find((s) => String(s.lane).startsWith('reviewer.'))
  assert.ok(stage, 'a reviewer lane exists')
  return RW.lanePrompt(norm.plan, item, stage, {})
}

test('S14: review-wave lane prompt carries the same line in the same order and position', () => {
  const lines = lanePromptOf(laneArgs(['p:a', 'b'])).split('\n')
  const at = lines.map((l) => l.trim()).indexOf(LINE('p:a, b'))
  assert.ok(at !== -1, lines.join('\n'))
  const keys = lineIndex(lines, (l) => /^[ \t]*Keys:/.test(l))
  const notFound = lineIndex(lines, (l) => l.includes('A not_found result'))
  assert.ok(keys !== -1, 'fixture: a Keys line exists')
  assert.ok(keys < at, `keys ${keys}, line ${at}`)
  if (notFound !== -1) assert.ok(at < notFound, `line ${at}, not_found ${notFound}`)
})

test('S15: absent or empty seatSkills adds no SEAT SKILLS line and leaves the rest of both prompts unchanged', () => {
  const withSkills = implementPrompt({ seatSkills: ['p:a'] })
  assert.ok(withSkills.includes('SEAT SKILLS'), 'twin: the field produces the line')
  const baseline = implementPrompt({})
  assert.equal(baseline.includes('SEAT SKILLS'), false)
  assert.equal(implementPrompt({ seatSkills: [] }), baseline)
  const stripped = withSkills.split('\n').filter((l) => !l.includes('SEAT SKILLS')).join('\n')
  assert.equal(stripped, baseline, 'the only difference is the one line')

  const laneWith = lanePromptOf(laneArgs(['rv']))
  assert.ok(laneWith.includes('SEAT SKILLS'), 'twin: the lane field produces the line')
  const laneNone = lanePromptOf(laneArgs([]))
  assert.equal(laneNone.includes('SEAT SKILLS'), false)
  assert.equal(laneWith.split('\n').filter((l) => !l.includes('SEAT SKILLS')).join('\n'), laneNone)
  // An absent list binds nothing either (decision 0024: no plugin default).
  assert.equal(lanePromptOf(laneArgs(undefined)).includes('SEAT SKILLS'), false)
})

// ---- S16: Method B review prompt ----------------------------------------------------------------------

function cli(args, input) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', input: input === undefined ? undefined : JSON.stringify(input) })
}

function boundDoc() {
  const dir = mkdtempSync(join(tmpdir(), 'seat-skills-'))
  const snap = makeSnap([{ name: 'reviewer', phase: 'review', model: 'opus', effort: 'high', skills: [] }])
  const planRes = cli(['plan', '--now', NOW, '--scratchpad', join(dir, 'sp')], snap)
  assert.equal(planRes.status, 0, planRes.stderr)
  const planPath = join(dir, 'plan.json')
  writeFileSync(planPath, planRes.stdout)
  const bound = cli(['bind-run', '--in', planPath, '--server-run', SERVER_RUN])
  assert.equal(bound.status, 0, bound.stderr)
  return JSON.parse(bound.stdout)
}

test('S16: reviewPrompt names the union of the review seat skills once, after the rules, when the item carries them', () => {
  const baseDoc = boundDoc()
  const baseline = execLib.reviewPrompt(loadWaveCore(), baseDoc, 'aaaaaaaa')
  assert.equal(baseline.includes('SEAT SKILLS'), false, 'fixture: no skills, no line')
  const doc = JSON.parse(JSON.stringify(baseDoc))
  const item = doc.args.items.find((i) => i.short === 'aaaaaaaa')
  assert.ok(item, 'the bound plan holds the fixture item')
  item.reviewSeatSkills = { reviewer: ['a'], other: ['a', 'b'] }
  const text = execLib.reviewPrompt(loadWaveCore(), doc, 'aaaaaaaa')
  const baseLines = new Set(baseline.split('\n'))
  const added = text.split('\n').filter((l) => !baseLines.has(l))
  assert.equal(added.length, 1, JSON.stringify(added))
  assert.ok(added[0].includes('a, b'), added[0])
  assert.ok(!added[0].includes('a, a'), 'the union has no duplicate')
  const lines = text.split('\n')
  const rulesAt = lineIndex(lines, (l) => l.includes('protocol.read-only-agent'))
  assert.ok(rulesAt !== -1 && rulesAt < lines.indexOf(added[0]), 'the line follows the rules')
})

// ---- S17: lib-adoption pickup -------------------------------------------------------------------------

test('S17: lib-adoption lists seat-skills among the lib modules', () => {
  const text = readFileSync(join(PLUGIN, 'hooks', 'tests', 'lib-adoption.test.mjs'), 'utf8')
  assert.match(text, /LIB_MODULES\s*=\s*\[[^\]]*'seat-skills'[^\]]*\]/)
})

// ---- S19: null options (item ec7874fe, task-scope AC8 / D9) ---------------------------------------------

test('S19: a null options object is read as {} by seatNameFor and resolveSeatSkills', () => {
  assert.equal(seatNameFor(null), null)
  assert.equal(seatNameFor(undefined), null)
  assert.deepEqual(resolveSeatSkills(null), { seat: null, entry: null, skills: [] })
  // Twin: a non-null options object resolves a seat, so the null result above is not a constant.
  assert.equal(seatNameFor({ callerSeat: 'planner' }), 'planner')
})
