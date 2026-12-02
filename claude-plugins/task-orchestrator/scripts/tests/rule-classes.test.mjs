// Item d6282659 (P12 A1): the two rule classes. A protocol rule is chosen from the seat's served facts (enters, writes) and,
// for a writing seat, protocol.commit from capabilities.commit. Amended for decision 0024: there are no seat defaults; a
// seat's other rules are its declared list, so the fixtures declare the list a setup template writes.
// Scenarios S1-S9, S11-S13, S16 and S17 of the frozen test-plan (S10 is hooks/tests/rule-classes-hint.test.mjs; S14 and
// S15 are hooks/tests/commit-rules-text.test.mjs).
//
// Oracles: design/decisions/0018 "Binding and rule classes", task-scope AC1-AC6 and decisions D1-D7, and the literal lists
// of the test-plan. pc = protocol.commit, cm = commit-message. Never the output of the code under test.
// BLIND test author: no implementation file was opened; the functions are reached through their declared exports only.
//
// Fixture condition for each absence assertion: the twin in the same test (writer, or served set holding the key) does
// contain the key, so a resolver that dropped it everywhere, or never added it, fails the twin.
// Forbidden-construct declaration: none.

import '../../hooks/tests/hermetic-claude-config.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadSeatRules, seatRulesFor, promptKeysFor, seatProtocolFor } from '../../hooks/lib/seat-rules.mjs'
import { deriveStages } from '../run-planner-lib.mjs'
import * as execLib from '../run-exec-lib.mjs'
import { loadWaveCore } from '../lib/wave-core.mjs'
import { loadCore, planFixture, itemFixture } from './workflow-harness.mjs'
import { loadCoreNamed } from './workflow-harness-ext.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = resolve(HERE, '..', '..')
const IMPLEMENT = join(PLUGIN, 'workflows', 'implement-wave.js')
const REVIEW = join(PLUGIN, 'workflows', 'review-wave.js')
const GEN = join(PLUGIN, 'scripts', 'gen-seat-rules.mjs')
const TABLE_PATH = join(PLUGIN, 'hooks', 'lib', 'seat-rules.json')

const PC = 'protocol.commit'
const CM = 'commit-message'
const TABLE = loadSeatRules()
const set = (...keys) => new Set(keys)
const served = (...keys) => keys.map((key) => ({ key, rulesVersion: '1' }))
const FEATURES = ['seats', 'dispatchBySeat', 'seatDispatch', 'rules', 'seatWrites', 'orchestratorNotes']
const ALL_KEYS = [PC, CM, 'closure-notes', 'planning-sweeps', 'review-cited-claims', 'review-scoping', 'x', 'n', 'zero-warnings']
const SERVED = served(...ALL_KEYS)

const IMPL_LIST = ['closure-notes', CM, 'seat-conduct']
const PLANNER_LIST = ['planning-sweeps', 'review-cited-claims', 'seat-conduct']
const impl = (over) => seatRulesFor(TABLE, { role: 'implementer', seat: 'implementer', enters: true, writes: true, declared: IMPL_LIST, noteRules: ['n'], served: null, ...over })

// ---- S1, S2: the table ----------------------------------------------------------------------------------------------

test('S1 (0024): seat-rules.json holds protocol keys only: no pluginChosen, writerChosen or defaults; the capability keys are exactly the four', () => {
  const text = readFileSync(TABLE_PATH, 'utf8')
  const table = JSON.parse(text)
  for (const word of ['pluginChosen', 'writerChosen', 'defaults', 'seatRows']) assert.equal(text.includes(word), false, word)
  assert.deepEqual(Object.keys(table.capabilities).sort(), ['commit', 'entry', 'inPhase', 'readOnly'])
  assert.equal(table.capabilities.commit, PC)
  for (const [name, row] of Object.entries(table.roles)) {
    assert.deepEqual(Object.keys(row), ['protocol'], `row ${name} holds only its protocol`)
    assert.notEqual(row.protocol, 'commit-discipline', `row ${name} protocol`)
  }
})

test('S2: loadSeatRules gives capabilities.commit and protocol-only rows', () => {
  assert.equal(TABLE.capabilities.commit, PC)
  assert.deepEqual(Object.keys(TABLE.capabilities).sort(), ['commit', 'entry', 'inPhase', 'readOnly'])
  assert.deepEqual(TABLE.roles.implementer, { protocol: 'protocol.entry-seat' })
})

// ---- S3-S6: seatRulesFor with writes --------------------------------------------------------------------------------

test('S3: a writing implementer with served unknown gets protocol.commit first, then the note rules, its declared list; no degradation', () => {
  const r = impl({})
  assert.deepEqual(r.rules, [PC, 'n', 'closure-notes', CM, 'seat-conduct'])
  assert.deepEqual(r.degradations, [])
})

test('S4: without writes, or with writes false, protocol.commit is absent; a non-writer declaring it has it dropped and reported', () => {
  assert.deepEqual(impl({ writes: undefined }).rules, ['n', 'closure-notes', CM, 'seat-conduct'], 'writes absent')
  assert.deepEqual(impl({ writes: false }).rules, ['n', 'closure-notes', CM, 'seat-conduct'], 'writes false')
  const planner = (over) => seatRulesFor(TABLE, { role: 'planner', seat: 'planner', writes: false, declared: PLANNER_LIST, noteRules: [], served: null, ...over })
  const declared = planner({ declared: [PC, 'x'] })
  assert.deepEqual(declared.rules, ['x'])
  assert.deepEqual(declared.degradations, [`seat rule ${PC} dropped: protocol rule of another role (planner)`])
  const viaNote = planner({ noteRules: [PC] })
  assert.deepEqual(viaNote.rules, ['planning-sweeps', 'review-cited-claims', 'seat-conduct'])
  assert.deepEqual(viaNote.degradations, [`seat rule ${PC} dropped: protocol rule of another role (planner)`])
  // twin: the same declaration on a writing seat is kept (no degradation)
  const writer = impl({ declared: [PC, 'x'] })
  assert.equal(writer.rules.includes(PC), true)
  assert.deepEqual(writer.degradations, [])
})

test('S5: a served Set without protocol.commit drops it with exactly one degradation, an empty Set the same, served null keeps it; an unserved declared key is reported', () => {
  const two = (over) => impl({ declared: ['closure-notes', CM], ...over })
  const noPc = two({ served: set('n', 'closure-notes', CM) })
  assert.deepEqual(noPc.rules, ['n', 'closure-notes', CM])
  assert.deepEqual(noPc.degradations, [`seat rule ${PC} not served (implementer)`])
  const empty = two({ served: set() })
  assert.deepEqual(empty.rules, [])
  assert.deepEqual(empty.degradations, [PC, 'closure-notes', CM].map((k) => `seat rule ${k} not served (implementer)`))
  const noCm = two({ served: set(PC, 'n', 'closure-notes') })
  assert.deepEqual(noCm.rules, [PC, 'n', 'closure-notes'])
  assert.deepEqual(noCm.degradations, [`seat rule ${CM} not served (implementer)`], 'an unserved declared key is reported (0024: no silent defaults)')
  assert.deepEqual(two({ served: set(PC, 'n', 'closure-notes', CM) }).rules, [PC, 'n', 'closure-notes', CM])
  assert.deepEqual(impl({ served: null }).rules, [PC, 'n', 'closure-notes', CM, 'seat-conduct'], 'served null keeps it')
  // a non-entering writer names its own seat in the report
  const fix = two({ seat: 'implementer-a1', enters: false, served: set('n') })
  assert.equal(fix.degradations[0], `seat rule ${PC} not served (implementer-a1)`)
})

test('S6: a plain declared list follows protocol.commit; the withdrawn add form binds nothing; a declared protocol.commit is listed once', () => {
  assert.deepEqual(impl({ declared: ['x'], noteRules: [] }).rules, [PC, 'x'])
  assert.deepEqual(impl({ declared: { add: ['x'] }, noteRules: [] }).rules, [PC])
  const own = impl({ declared: [PC, 'x'], noteRules: [] })
  assert.deepEqual(own.rules, [PC, 'x'])
  assert.deepEqual(own.degradations, [])
  // probes: duplicate, order, and [] (no declared rules) still leaves the protocol rule
  assert.deepEqual(impl({ declared: ['x', PC, PC], noteRules: [] }).rules, [PC, 'x'])
  assert.deepEqual(impl({ declared: [], noteRules: [] }).rules, [PC])
  assert.deepEqual(impl({ declared: ['x'] }).rules, [PC, 'n', 'x'], 'note rules come between protocol.commit and the declared list')
})

test('probes: a table without capabilities.commit (absent or null) gives no protocol.commit and no throw; the call does not mutate the table and replays', () => {
  for (const mutate of [(c) => { delete c.commit }, (c) => { c.commit = null }]) {
    const t = structuredClone(TABLE)
    mutate(t.capabilities)
    const r = seatRulesFor(t, { role: 'implementer', seat: 'implementer', enters: true, writes: true, declared: IMPL_LIST, noteRules: ['n'], served: null })
    assert.deepEqual(r.rules, ['n', 'closure-notes', CM, 'seat-conduct'])
    assert.deepEqual(r.degradations, [])
  }
  const before = JSON.stringify(TABLE)
  const a = impl({})
  const b = impl({})
  assert.deepEqual(a, b, 'replay')
  assert.equal(JSON.stringify(TABLE), before, 'the table is unchanged')
})

// ---- S7, S8: promptKeysFor ------------------------------------------------------------------------------------------

test('S7: served branch: a writer lists protocol.commit from its stage rules, a non-writer leaves it out, a writer lacking it is not given it', () => {
  const writer = { seat: 'implementer', phase: 'work', enters: true, writes: true, protocol: seatProtocolFor(TABLE, { enters: true, writes: true }), rules: [PC, 'closure-notes'] }
  assert.deepEqual(promptKeysFor(TABLE, writer), ['protocol.entry-seat', PC, 'closure-notes'])
  const nonWriter = { seat: 'planner', phase: 'queue', writes: false, protocol: seatProtocolFor(TABLE, { enters: false, writes: false }), rules: [PC, 'x'] }
  assert.deepEqual(promptKeysFor(TABLE, nonWriter), ['protocol.read-only-agent', 'x'])
  assert.deepEqual(promptKeysFor(TABLE, { ...writer, rules: ['closure-notes'] }), ['protocol.entry-seat', 'closure-notes'])
  assert.deepEqual(promptKeysFor(TABLE, { ...writer, rules: [PC, PC, 'closure-notes'] }), ['protocol.entry-seat', PC, 'closure-notes'], 'once')
})

test('S8: old branch (no stage.protocol): the same three cases from the role path', () => {
  const writer = { seat: 'implementer', phase: 'work', enters: true, writes: true, notes: ['n'], rules: [PC, 'closure-notes'] }
  assert.deepEqual(promptKeysFor(TABLE, writer), ['protocol.entry-seat', PC, 'closure-notes'])
  const nonWriter = { seat: 'planner', phase: 'queue', writes: false, notes: ['task-scope'], rules: [PC, 'x'] }
  assert.deepEqual(promptKeysFor(TABLE, nonWriter), ['protocol.in-phase-seat', 'x'])
  assert.deepEqual(promptKeysFor(TABLE, { ...writer, rules: ['closure-notes'] }), ['protocol.entry-seat', 'closure-notes'])
  const author = { seat: 'test-author', phase: 'work', writes: true, notes: ['test-manifest'], output: 'independent-author-v1', rules: [PC, CM] }
  assert.deepEqual(promptKeysFor(TABLE, author), ['protocol.in-phase-seat', PC, CM])
})

// ---- S9, S11, S12, S13, S17: deriveStages and the prompts -----------------------------------------------------------

const candidate = () => ({
  id: 'b0000000-0000-4000-8000-000000000001', short: 'b0000000', title: 'Item b0000000', priority: 'high', complexity: 2,
  type: 'feature-task', role: 'queue', parentId: null, traits: [], hasChildren: false, source: 'ready',
})
const entryFor = () => ({
  status: 'ok', type: 'feature-task', configFingerprint: 'fp-rc', configSource: 'per-root',
  notes: [
    { key: 'specification', role: 'queue', required: true, owningSeat: 'planner' },
    { key: 'test-manifest', role: 'work', required: true, owningSeat: 'test-author', independentOf: ['implementer'] },
    { key: 'session-tracking', role: 'work', required: true, owningSeat: 'implementer' },
    { key: 'review-checklist', role: 'review', required: true, owningSeat: 'reviewer' },
  ],
  seats: [
    { name: 'planner', phase: 'queue', model: 'opus', effort: 'high', writes: false, rules: ['planning-sweeps', 'review-cited-claims'] },
    { name: 'implementer', phase: 'work', model: 'sonnet', effort: 'medium', enters: true, writes: true, rules: ['closure-notes', CM] },
    { name: 'test-author', phase: 'work', model: 'sonnet', effort: 'medium', writes: true, after: ['implementer'], rules: [CM] },
    { name: 'reviewer', phase: 'review', model: 'opus', effort: 'high', writes: false, rules: ['review-scoping', 'review-cited-claims'] },
  ],
})
const derive = (rulesServed = SERVED, entry = entryFor()) => deriveStages(candidate(), entry, { rulesServed, noteOwners: [], features: FEATURES })

const keysOf = (prompt) => {
  const line = prompt.split('\n').find((l) => /^\s*Keys:/.test(l))
  assert.ok(line, 'the prompt carries a Keys line')
  return line.slice(line.indexOf('Keys:') + 5).replace(/[.\s]+$/, '').split(',').map((k) => k.trim())
}
function prompts(result, seat) {
  const stage = result.stages.find((s) => s.seat === seat)
  assert.ok(stage, `${seat} stage exists`)
  const item = itemFixture({ short: 'b0000000', stages: result.stages })
  const plan = planFixture({ items: [item], rootId: 'root-b0', baseSha: 'e77c3e95' })
  const workflow = loadCore(IMPLEMENT).seatPrompt(plan, item, stage, {})
  const doc = { contract: 'run-wave/plan-doc-v1', args: plan, meta: {} }
  const exec = execLib.prompt(loadWaveCore(), doc, execLib.initState(doc, 'B'), 'b0000000', seat)
  return { stage, workflow, exec }
}

test('S9: everything served: the implementer, test-author and planner Keys lines on both prompts, and the reviewer rules', () => {
  const result = derive()
  const implementer = prompts(result, 'implementer')
  const I = ['protocol.entry-seat', PC, 'closure-notes', CM]
  assert.deepEqual(keysOf(implementer.workflow), I)
  assert.deepEqual(keysOf(implementer.exec), I)
  const author = prompts(result, 'test-author')
  const T = ['protocol.in-phase-seat', PC, CM]
  assert.deepEqual(keysOf(author.workflow), T)
  assert.deepEqual(keysOf(author.exec), T)
  const planner = prompts(result, 'planner')
  const P = ['protocol.read-only-agent', 'planning-sweeps', 'review-cited-claims']
  assert.deepEqual(keysOf(planner.workflow), P, 'planner unchanged')
  assert.deepEqual(keysOf(planner.exec), P)
  assert.deepEqual(result.reviewRules, { reviewer: ['review-scoping', 'review-cited-claims'] })
  const reviewerStage = { seat: 'reviewer', phase: 'review', writes: false, notes: ['review-checklist'], protocol: 'protocol.read-only-agent', rules: result.reviewRules.reviewer }
  assert.deepEqual(promptKeysFor(TABLE, reviewerStage), ['protocol.read-only-agent', 'review-scoping', 'review-cited-claims'])
  assert.deepEqual(result.degradations, [])
  // a plain declared list on a writer: [own, protocol.commit, x]
  const entry = entryFor()
  entry.seats[1] = { ...entry.seats[1], rules: ['x'] }
  const declared = prompts(derive(SERVED, entry), 'implementer')
  assert.deepEqual(keysOf(declared.workflow), ['protocol.entry-seat', PC, 'x'])
  assert.deepEqual(keysOf(declared.exec), ['protocol.entry-seat', PC, 'x'])
})

test('S11: protocol.commit not served: the item is planned, each writing stage reports it once, the Keys lack it, the fatal line names the own protocol', () => {
  const noPc = served(...ALL_KEYS.filter((k) => k !== PC))
  const result = derive(noPc)
  assert.deepEqual(result.stages.map((s) => s.seat), ['planner', 'implementer', 'test-author'])
  const reported = result.degradations.map(String).filter((d) => d.includes(PC))
  assert.deepEqual(reported.sort(), [`seat rule ${PC} not served (implementer)`, `seat rule ${PC} not served (test-author)`])
  for (const seat of ['implementer', 'test-author']) {
    const p = prompts(result, seat)
    assert.equal(keysOf(p.workflow).includes(PC), false, seat)
    assert.equal(keysOf(p.exec).includes(PC), false, seat)
    const own = p.stage.protocol
    assert.ok(own === 'protocol.entry-seat' || own === 'protocol.in-phase-seat', own)
    assert.match(p.workflow, new RegExp(`A missing PROTOCOL key \\(${own.replace('.', '\\.')}\\) is fatal`))
    assert.equal(p.workflow.includes(`A missing PROTOCOL key (${PC})`), false)
  }
  // twin: the served set with it plans no degradation
  assert.deepEqual(derive().degradations.map(String).filter((d) => d.includes(PC)), [])
  // an empty served list is the same report
  assert.equal(derive([]).degradations.map(String).filter((d) => d.includes(PC)).length, 2)
})

test('S12 (0024): a schema that is not found gives no stage: the item is excluded with no declared seats', () => {
  const found = deriveStages(candidate(), { status: 'not-found' }, { rulesServed: served(PC, CM, 'closure-notes'), noteOwners: [] })
  assert.deepEqual(found.stages, [])
  assert.equal(found.exclude, 'no declared seats')
})

test('S13: the COMMIT line names protocol.commit for a writer holding it, says only "keeping" for a writer without it, and is absent for a non-writer', () => {
  const lineOf = (prompt) => prompt.split('\n').find((l) => l.startsWith('COMMIT:'))
  const withPc = derive()
  const a = lineOf(prompts(withPc, 'implementer').workflow)
  assert.ok(a, 'a writer has a COMMIT line')
  assert.ok(a.includes('per rule `protocol.commit`'), a)
  assert.ok(lineOf(prompts(withPc, 'test-author').workflow).includes('per rule `protocol.commit`'))
  const without = derive(served(...ALL_KEYS.filter((k) => k !== PC)))
  const b = lineOf(prompts(without, 'implementer').workflow)
  assert.ok(b.startsWith('COMMIT: keeping'), b)
  assert.equal(b.includes('protocol.commit'), false, b)
  assert.equal(lineOf(prompts(withPc, 'planner').workflow), undefined, 'a non-writer has no COMMIT line')
})

test('S17: the reseat of the S9 implementer is in-phase with protocol.commit, closure-notes and commit-message after it', () => {
  const result = derive()
  const list = result.stages.filter((s) => s.seat === 'planner' || s.seat === 'implementer')
  const item = itemFixture({ short: 'aaaaaaaa', stages: list })
  const doc = { contract: 'run-wave/plan-doc-v1', args: planFixture({ items: [item] }), meta: {} }
  const PLANNER_OUT = {
    proceed: true, blockReason: 'none', diagnosisCorrections: 'none', defectClassSiblings: 'none',
    decisions: 'none', missingApiOrSeam: 'none', testPlanStatus: 'none',
    mainFiles: ['src/x.js'], docFiles: [], testFiles: ['scripts/tests/x.test.mjs'], existingTestEdits: [], redProofShape: 'none', sweep: [],
  }
  const IMPL_OUT = {
    mainFilesChanged: ['src/x.js'], docFilesChanged: [], verify: [], failingExistingTests: [],
    preExistingFailures: [], publicSurface: 'none', deviations: 'none',
  }
  const run = {
    contract: 'implement-wave/result-v1', started: true, runId: doc.args.runId, planDocSlug: 'run/x',
    items: [{
      id: item.id, short: 'aaaaaaaa', status: 'done', reason: 'ok',
      stages: list.map((s) => ({ seat: s.seat, status: 'done', reason: 'ok', modelReported: 'sonnet', notes: [], commits: { pre: '', post: '' }, files: [] })),
      outputs: { planner: PLANNER_OUT, implementer: IMPL_OUT },
    }],
    refused: [], deferred: [],
  }
  const r = execLib.reseat(loadWaveCore(), doc, run, 'aaaaaaaa', 'implementer-a1', { cause: 'review', pre: 'c'.repeat(40) })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(keysOf(r.prompt), ['protocol.in-phase-seat', PC, 'closure-notes', CM])
})

// ---- S16: the generated regions -------------------------------------------------------------------------------------

test('S16: gen-seat-rules --check exits 0, and neither generated region names pluginChosen or writerChosen and both carry capabilities.commit', () => {
  const res = spawnSync(process.execPath, [GEN, '--check'], { encoding: 'utf8' })
  assert.equal(res.status, 0, `${res.stdout}${res.stderr}`)
  for (const file of [IMPLEMENT, REVIEW]) {
    const text = readFileSync(file, 'utf8')
    const begin = text.indexOf('// @generated:seat-rules-begin')
    const end = text.indexOf('// @generated:seat-rules-end')
    assert.ok(begin !== -1 && end > begin, `markers in ${file}`)
    const region = text.slice(begin, end)
    assert.equal(region.includes('pluginChosen'), false, file)
    assert.equal(region.includes('writerChosen'), false, file)
    const core = loadCoreNamed(file, ['SEAT_RULES'])
    assert.equal(core.SEAT_RULES.capabilities.commit, PC, file)
    assert.deepEqual(core.SEAT_RULES, TABLE, file)
  }
})
