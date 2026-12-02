// Ported to 4.0 from main commit 576b25b2 (item cac1bffa, task-scope D11): the main test file, adapted only where AC names it (actor fields, planDocSlug -> serverRunId, ledger assignment, 4.0 file paths).
// Coverage for item c5007c88, revised by decision 0023 (test ownership follows the trait; stated for
// this repository in .taskorchestrator/rules/test-file-ownership.md):
// an item whose planner lists testFiles but has no test-author stage gets its implementer as the test owner
// (a TESTS ARE YOURS handoff line, no stop); only a planner's needsTestAuthor:true stops an item with no test owner,
// identically in Method A (workflows/implement-wave.js runPlan) and Method B (run-exec-lib.mjs).
// Scenario ids S1-S10 and the probes match the item's frozen `test-plan` note.
// Oracles: the item's `task-scope` Build 1-3 and AC1-AC5 (the exact reason and line strings are
// spec text), never "what the code returns". SA = seat-aware planner + implementer stages, no
// test-author stage, no implicitOwner. This suite never reads the source text of
// implement-wave.js, run-exec-lib.mjs or wave-core.mjs; it uses only their exported surface plus
// workflow-harness.mjs. existingTestEdits entries carry file and edit (the Method B envelope validator requires both).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadCore as harnessLoadCore, planFixture, itemFixture, stages, fakeAgent, fakeParallel } from './workflow-harness.mjs'
import { loadWaveCore } from '../lib/wave-core.mjs'
import { initState, next, prompt, stageResult } from '../run-exec-lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = join(HERE, '..', '..')
const IMPLEMENT_WAVE = join(PLUGIN_ROOT, 'workflows', 'implement-wave.js')

const SHORT = 'aaaaaaaa'
const HANDOFF_MARKER = 'HANDOFF from planner:'
const BS = String.fromCharCode(92)

// ---- spec strings (task-scope Build 3; decision 0023 removed the testFiles stop of Build 1) ----

function L(paths) {
  return `TESTS ARE YOURS: ${paths.join(', ')} - no test-author seat runs on this item; write, run and commit them yourself.`
}

// ---- builders (required-field shapes from the B1 contract, as in run-exec.test.mjs) ----

function plannerOut(overrides = {}) {
  return {
    proceed: true, blockReason: 'none', diagnosisCorrections: 'none', defectClassSiblings: 'none',
    decisions: 'none', missingApiOrSeam: 'none', testPlanStatus: 'none',
    mainFiles: [], docFiles: [], testFiles: [], existingTestEdits: [], redProofShape: 'none', sweep: [],
    ...overrides,
  }
}

function implementerOut() {
  return {
    mainFilesChanged: [], docFilesChanged: [], verify: [], failingExistingTests: [],
    preExistingFailures: [], publicSurface: 'none', deviations: 'none',
  }
}

function env(output, extra = {}) {
  return {
    status: 'done', reason: 'ok', notes: [], commits: { pre: 'p1', post: 'p2' }, files: [],
    modelReported: 'sonnet', output, ...extra,
  }
}

const ENTERED = { entry: { applied: true, newRole: 'work' } }

// SA item: planner + implementer (entering), no test-author, no implicitOwner.
function saItem(overrides = {}) {
  return itemFixture({ short: SHORT, stages: stages.featureTaskLike(), ...overrides })
}

// Seat-less item: the implementer stage is the implicit owner of every note.
function seatlessItem() {
  const st = stages.featureTaskLike()
  st[1].implicitOwner = true
  return itemFixture({ short: SHORT, stages: st })
}

// Item WITH a test-author stage (and the declarations-extractor that precedes it).
function withTestAuthorItem() {
  return itemFixture({ short: SHORT, stages: stages.bugFixLike() })
}

function plannerStageOf(item) {
  return item.stages.find((s) => s.seat === 'planner')
}

const CORES = [
  ['A', () => harnessLoadCore(IMPLEMENT_WAVE)],
  ['B', () => loadWaveCore()],
]

// ---- Method A runner: runPlan over a single item with a scripted planner ----

async function runA(item, plannerOutput, extraScript = {}, planOverrides = {}) {
  const core = harnessLoadCore(IMPLEMENT_WAVE)
  const plan = planFixture({ items: [item], ...planOverrides })
  const script = {
    [`planner:${item.short}`]: env(plannerOutput),
    [`implementer:${item.short}`]: env(implementerOut(), ENTERED),
    ...extraScript,
  }
  const { agent, calls } = fakeAgent(script)
  const result = await core.runPlan(plan, { agent, parallel: fakeParallel, log: () => {} })
  const r = result.items.find((it) => it.short === item.short)
  const implCall = calls.find((c) => c.label === `implementer:${item.short}`)
  return { result, r, calls, implCall, implPrompt: implCall ? implCall.prompt : null }
}

// ---- Method B runner: planner stageResult then (if done) implementer prompt + next ----

function runB(item, plannerOutput, planOverrides = {}) {
  const core = loadWaveCore()
  const doc = { contract: 'run-wave/plan-doc-v1', args: planFixture({ items: [item], ...planOverrides }), meta: {} }
  const state = initState(doc, 'B')
  const res = stageResult(core, doc, state, item.short, 'planner', JSON.stringify(env(plannerOutput)))
  const after = res.state || state
  const nxt = next(core, doc, after)
  const implPrompt = res.status === 'done' ? prompt(core, doc, after, item.short, 'implementer') : null
  return { core, doc, state, res, after, nxt, implPrompt }
}

function ownedLines(text) {
  return text.split('\n').filter((l) => l.includes('TESTS ARE YOURS'))
}

function assertOneOwnedLine(text, expected, label) {
  assert.ok(text.includes(HANDOFF_MARKER), `${label}: prompt carries the "${HANDOFF_MARKER}" block`)
  const lines = ownedLines(text)
  assert.equal(lines.length, 1, `${label}: exactly one TESTS ARE YOURS line, got ${lines.length}`)
  assert.equal(lines[0].trim(), expected, `${label}: line text`)
  assert.ok(text.indexOf(lines[0]) > text.indexOf(HANDOFF_MARKER), `${label}: line sits after the HANDOFF marker`)
}

// ============================================================================================
// S1 - planned new test files no longer stop an SA item (0023), both cores
// ============================================================================================

for (const [name, load] of CORES) {
  test(`S1 (${name} core): SA planner proceed:true with testFiles [a,b] -> done, not stopped (0023)`, () => {
    const core = load()
    const item = saItem()
    const out = core.mapStageResult(plannerStageOf(item), env(plannerOut({ testFiles: ['t/a.test.mjs', 't/b.test.mjs'] })), 'seat', item)
    assert.equal(out.status, 'done', `reason: ${out.reason}`)
  })
}

// ============================================================================================
// S2 - Method A end to end (AC1)
// ============================================================================================

test('S2 (Method A): runPlan over an SA item whose planner returns testFiles [a] dispatches the implementer, which owns [a] (0023)', async () => {
  const item = saItem()
  const { r, implPrompt } = await runA(item, plannerOut({ testFiles: ['t/a.test.mjs'], mainFiles: ['src/m.js'] }))
  assert.ok(r, 'item result present')
  assert.equal(r.status, 'done', `reason: ${r.reason}`)
  assertOneOwnedLine(implPrompt, L(['t/a.test.mjs']), 'A')
})

// ============================================================================================
// S3 - Method B end to end (AC1)
// ============================================================================================

test('S3 (Method B): run-exec stageResult for the SA planner seat is done and the implementer prompt owns [a] (0023)', () => {
  const item = saItem()
  const { res, implPrompt } = runB(item, plannerOut({ testFiles: ['t/a.test.mjs'], mainFiles: ['src/m.js'] }))
  assert.equal(res.status, 'done', `reason: ${res.reason}`)
  assertOneOwnedLine(implPrompt, L(['t/a.test.mjs']), 'B')
})

// ============================================================================================
// S4 - existingTestEdits only -> done + TESTS ARE YOURS line (AC2), Method A and B
// ============================================================================================

test('S4 (Method A): SA item, testFiles [] + existingTestEdits [e] -> done; implementer prompt carries exactly L(e) after the HANDOFF marker', async () => {
  const item = saItem()
  const { r, implPrompt } = await runA(item, plannerOut({ mainFiles: ['src/m.js'], existingTestEdits: [{ file: 't/e.test.mjs', edit: 'adjust assertion' }] }))
  assert.equal(r.status, 'done')
  assert.ok(implPrompt, 'implementer was dispatched')
  assertOneOwnedLine(implPrompt, L(['t/e.test.mjs']), 'A')
})

test('S4 (Method B): SA item, testFiles [] + existingTestEdits [e] -> planner done; implementer prompt carries exactly L(e) after the HANDOFF marker', () => {
  const item = saItem()
  const { res, implPrompt } = runB(item, plannerOut({ mainFiles: ['src/m.js'], existingTestEdits: [{ file: 't/e.test.mjs', edit: 'adjust assertion' }] }))
  assert.equal(res.status, 'done')
  assertOneOwnedLine(implPrompt, L(['t/e.test.mjs']), 'B')
})

// ============================================================================================
// S5 - item WITH a test-author stage: no stop, no line (AC3)
// ============================================================================================

for (const [name, load] of CORES) {
  test(`S5 (${name} core, direct): item with a test-author stage + testFiles [a] -> planner done, not stopped`, () => {
    const core = load()
    const item = withTestAuthorItem()
    const out = core.mapStageResult(plannerStageOf(item), env(plannerOut({ testFiles: ['t/a.test.mjs'] })), 'seat', item)
    assert.equal(out.status, 'done')
  })
}

test('S5 (Method A): bug-fix-like item with test-author stage runs to done and the implementer prompt has no TESTS ARE YOURS text', async () => {
  const item = withTestAuthorItem()
  const { r, implPrompt } = await runA(item, plannerOut({ mainFiles: ['src/x.js'], testFiles: ['t/a.test.mjs'], existingTestEdits: [{ file: 't/e.test.mjs', edit: 'adjust assertion' }] }), {
    [`declarations-extractor:${SHORT}`]: env({ declarations: 'the function returns a value', harnessPointers: 'none', gaps: 'none' }),
    [`test-author:${SHORT}`]: env({
      returnLine: 'none', testFiles: [], scenariosCovered: 'none', manifestScenarios: [], verify: [],
      redAuthorTests: [], missingDeclaration: 'none', breachDisclosure: 'none',
    }),
  })
  assert.equal(r.status, 'done', `reason: ${r.reason}`)
  assert.ok(implPrompt, 'implementer was dispatched')
  assert.ok(implPrompt.includes(HANDOFF_MARKER), 'HANDOFF block still rendered')
  assert.equal(implPrompt.includes('TESTS ARE YOURS'), false)
})

test('S5 (Method B): bug-fix-like item with test-author stage -> planner done; implementer prompt has no TESTS ARE YOURS text', () => {
  const item = withTestAuthorItem()
  const { res, implPrompt } = runB(item, plannerOut({ mainFiles: ['src/x.js'], testFiles: ['t/a.test.mjs'], existingTestEdits: [{ file: 't/e.test.mjs', edit: 'adjust assertion' }] }))
  assert.equal(res.status, 'done')
  assert.ok(implPrompt.includes(HANDOFF_MARKER), 'HANDOFF block still rendered')
  assert.equal(implPrompt.includes('TESTS ARE YOURS'), false)
})

// ---- #644: existingTestEdits belong to the test author when that stage exists ----

const BOUNDARY = 'EXISTING TEST EDITS BELONG TO THE TEST AUTHOR'
const OWNED_VERIFY = {
  project: { verify: [{ name: 'owned-tests', command: 'node --test <ownedTests>', seats: ['implementer', 'test-author'] }] },
}
const EDIT_PLANNER = () => plannerOut({ mainFiles: ['src/x.js'], existingTestEdits: [{ file: 't/e.test.mjs', edit: 'adjust assertion' }] })
const TA_SCRIPT = {
  [`declarations-extractor:${SHORT}`]: env({ declarations: 'the function returns a value', harnessPointers: 'none', gaps: 'none' }),
  [`test-author:${SHORT}`]: env({
    returnLine: 'none', testFiles: [], scenariosCovered: 'none', manifestScenarios: [], verify: [],
    redAuthorTests: [], missingDeclaration: 'none', breachDisclosure: 'none',
  }),
}

function assertBoundary(prompt) {
  const lines = prompt.split(String.fromCharCode(10)).filter((l) => l.includes(BOUNDARY))
  assert.equal(lines.length, 1, 'exactly one boundary line')
  assert.equal(
    lines[0].trim(),
    `${BOUNDARY}: t/e.test.mjs - never edit those files; expect them to fail after your change; list each in failingExistingTests with the failing test name, and continue.`
  )
  assert.ok(prompt.indexOf(lines[0]) > prompt.indexOf(HANDOFF_MARKER), 'after the HANDOFF marker')
  assert.equal(prompt.includes('TESTS ARE YOURS'), false)
  assert.ok(prompt.includes('SKIP owned-tests: no owned test files'), 'implementer owns no test files')
}

test('#644 (Method A): item with a test-author stage -> implementer gets the boundary line and an empty owned-tests verify', async () => {
  const { r, implPrompt } = await runA(withTestAuthorItem(), EDIT_PLANNER(), TA_SCRIPT, OWNED_VERIFY)
  assert.equal(r.status, 'done', `reason: ${r.reason}`)
  assertBoundary(implPrompt)
})

test('#644 (Method B): item with a test-author stage -> implementer gets the boundary line and an empty owned-tests verify', () => {
  const { res, implPrompt } = runB(withTestAuthorItem(), EDIT_PLANNER(), OWNED_VERIFY)
  assert.equal(res.status, 'done')
  assertBoundary(implPrompt)
})

test('#644: no boundary line when existingTestEdits is empty, or on an item without a test-author stage', async () => {
  const none = runB(withTestAuthorItem(), plannerOut({ mainFiles: ['src/x.js'] }))
  assert.equal(none.implPrompt.includes(BOUNDARY), false)
  const sa = runB(saItem(), EDIT_PLANNER())
  assert.equal(sa.implPrompt.includes(BOUNDARY), false)
})

// ============================================================================================
// S6 - seat-less (implicitOwner) implementer: no stop; line lists testFiles then edits (AC4)
// ============================================================================================

for (const [name, load] of CORES) {
  test(`S6 (${name} core, direct): seat-less item + testFiles [a] -> planner done, not stopped`, () => {
    const core = load()
    const item = seatlessItem()
    const out = core.mapStageResult(plannerStageOf(item), env(plannerOut({ testFiles: ['t/a.test.mjs'] })), 'seat', item)
    assert.equal(out.status, 'done')
  })
}

test('S6 (Method A): seat-less item, testFiles [a] + edits [e] -> done; line == L(a, e)', async () => {
  const item = seatlessItem()
  const { r, implPrompt } = await runA(item, plannerOut({ testFiles: ['t/a.test.mjs'], existingTestEdits: [{ file: 't/e.test.mjs', edit: 'adjust assertion' }] }))
  assert.equal(r.status, 'done')
  assertOneOwnedLine(implPrompt, L(['t/a.test.mjs', 't/e.test.mjs']), 'A')
})

test('S6 (Method B): seat-less item, testFiles [a] + edits [e] -> done; line == L(a, e)', () => {
  const item = seatlessItem()
  const { res, implPrompt } = runB(item, plannerOut({ testFiles: ['t/a.test.mjs'], existingTestEdits: [{ file: 't/e.test.mjs', edit: 'adjust assertion' }] }))
  assert.equal(res.status, 'done')
  assertOneOwnedLine(implPrompt, L(['t/a.test.mjs', 't/e.test.mjs']), 'B')
})

// ============================================================================================
// S7 - planner stop precedence: proceed:false wins over the test-owner stop
// ============================================================================================

for (const [name, load] of CORES) {
  test(`S7 (${name} core, direct): proceed:false with testFiles [a] -> reason "planner: <blockReason>"`, () => {
    const core = load()
    const item = saItem()
    const out = core.mapStageResult(plannerStageOf(item), env(plannerOut({ proceed: false, blockReason: 'needs revision', testFiles: ['t/a.test.mjs'] })), 'seat', item)
    assert.equal(out.status, 'stopped')
    assert.equal(out.reason, 'planner: needs revision')
  })
}

test('S7 (Method B): stageResult proceed:false with testFiles [a] -> reason "planner: <blockReason>"', () => {
  const { res } = runB(saItem(), plannerOut({ proceed: false, blockReason: 'needs revision', testFiles: ['t/a.test.mjs'] }))
  assert.equal(res.status, 'stopped')
  assert.equal(res.reason, 'planner: needs revision')
})

// ============================================================================================
// S8 - back-compat: the item param is optional; absent item = no check
// ============================================================================================

for (const [name, load] of CORES) {
  test(`S8 (${name} core): 3-arg call and an explicit undefined 4th arg with testFiles [a] -> done`, () => {
    const core = load()
    const item = saItem()
    const e = env(plannerOut({ testFiles: ['t/a.test.mjs'] }))
    assert.equal(core.mapStageResult(plannerStageOf(item), e, 'seat').status, 'done')
    assert.equal(core.mapStageResult(plannerStageOf(item), e, 'seat', undefined).status, 'done')
  })
}

// ============================================================================================
// S9 - empty owned set: done and no line
// ============================================================================================

for (const [name, load] of CORES) {
  test(`S9 (${name} core, direct): SA item, testFiles [] and edits [] -> done`, () => {
    const core = load()
    const item = saItem()
    const out = core.mapStageResult(plannerStageOf(item), env(plannerOut({ mainFiles: ['src/m.js'] })), 'seat', item)
    assert.equal(out.status, 'done')
  })
}

test('S9 (Method A): SA item, empty owned set with mainFiles [m] -> done; HANDOFF present, no TESTS ARE YOURS', async () => {
  const { r, implPrompt } = await runA(saItem(), plannerOut({ mainFiles: ['src/m.js'] }))
  assert.equal(r.status, 'done')
  assert.ok(implPrompt.includes(HANDOFF_MARKER))
  assert.ok(implPrompt.includes('src/m.js'), 'mainFiles still handed off')
  assert.equal(implPrompt.includes('TESTS ARE YOURS'), false)
})

test('S9 (Method B): SA item, empty owned set with mainFiles [m] -> done; HANDOFF present, no TESTS ARE YOURS', () => {
  const { res, implPrompt } = runB(saItem(), plannerOut({ mainFiles: ['src/m.js'] }))
  assert.equal(res.status, 'done')
  assert.ok(implPrompt.includes(HANDOFF_MARKER))
  assert.ok(implPrompt.includes('src/m.js'), 'mainFiles still handed off')
  assert.equal(implPrompt.includes('TESTS ARE YOURS'), false)
})

// ============================================================================================
// S10 - Method A / Method B implementer prompts byte-identical (AC5)
// ============================================================================================

const PARITY_CASES = [
  ['S4 SA edits-only', saItem, () => plannerOut({ mainFiles: ['src/m.js'], existingTestEdits: [{ file: 't/e.test.mjs', edit: 'adjust assertion' }] }), L(['t/e.test.mjs'])],
  ['S6 seat-less testFiles+edits', seatlessItem, () => plannerOut({ testFiles: ['t/a.test.mjs'], existingTestEdits: [{ file: 't/e.test.mjs', edit: 'adjust assertion' }] }), L(['t/a.test.mjs', 't/e.test.mjs'])],
  ['S9 SA empty set', saItem, () => plannerOut({ mainFiles: ['src/m.js'] }), null],
]

for (const [label, mkItem, mkOut, expectedLine] of PARITY_CASES) {
  test(`S10: Method A and Method B implementer prompts are byte-identical (${label})`, async () => {
    const a = await runA(mkItem(), mkOut())
    const b = runB(mkItem(), mkOut())
    assert.ok(a.implPrompt && b.implPrompt, 'both methods produced an implementer prompt')
    assert.equal(b.implPrompt, a.implPrompt)
    if (expectedLine !== null) {
      assert.ok(a.implPrompt.includes(expectedLine), 'parity is checked on a prompt that carries the line')
    }
  })
}

// ============================================================================================
// Probes
// ============================================================================================

test('PROBE duplicates: seat-less testFiles [a] + edits [{file:a}] -> a listed once (A and B)', async () => {
  const mk = () => plannerOut({ testFiles: ['t/a.test.mjs'], existingTestEdits: [{ file: 't/a.test.mjs', edit: 'adjust assertion' }] })
  const a = await runA(seatlessItem(), mk())
  assertOneOwnedLine(a.implPrompt, L(['t/a.test.mjs']), 'A')
  const b = runB(seatlessItem(), mk())
  assertOneOwnedLine(b.implPrompt, L(['t/a.test.mjs']), 'B')
})

test('PROBE duplicates: repeated entries inside testFiles and inside edits collapse to one occurrence each', async () => {
  const { implPrompt } = await runA(seatlessItem(), plannerOut({
    testFiles: ['t/a.test.mjs', 't/a.test.mjs'],
    existingTestEdits: [{ file: 't/e.test.mjs', edit: 'adjust assertion' }, { file: 't/e.test.mjs', edit: 'adjust assertion' }],
  }))
  assertOneOwnedLine(implPrompt, L(['t/a.test.mjs', 't/e.test.mjs']), 'A')
})

test('PROBE case-variant paths are distinct raw strings and kept verbatim (no normalization)', async () => {
  const { implPrompt } = await runA(seatlessItem(), plannerOut({
    testFiles: ['Tests/A.test.mjs'],
    existingTestEdits: [{ file: 'tests/a.test.mjs', edit: 'adjust assertion' }],
  }))
  assertOneOwnedLine(implPrompt, L(['Tests/A.test.mjs', 'tests/a.test.mjs']), 'A')
})

test('PROBE order sensitivity: testFiles come before existingTestEdits regardless of path sort order', async () => {
  const { implPrompt } = await runA(seatlessItem(), plannerOut({
    testFiles: ['t/z.test.mjs'],
    existingTestEdits: [{ file: 't/a.test.mjs', edit: 'adjust assertion' }],
  }))
  assertOneOwnedLine(implPrompt, L(['t/z.test.mjs', 't/a.test.mjs']), 'A')
})

test('PROBE edits entries without a file, and a null entry, are skipped (Method A; the fake agent does no schema validation)', async () => {
  const { r, implPrompt } = await runA(seatlessItem(), plannerOut({
    existingTestEdits: [{}, null, { file: 't/e.test.mjs', edit: 'adjust assertion' }],
  }))
  assert.equal(r.status, 'done', `reason: ${r.reason}`)
  assertOneOwnedLine(implPrompt, L(['t/e.test.mjs']), 'A')
})

for (const [name, load] of CORES) {
  test(`PROBE empty-string testFiles entry does not stop an SA item (${name} core): [''] -> done`, () => {
    const core = load()
    const item = saItem()
    const out = core.mapStageResult(plannerStageOf(item), env(plannerOut({ testFiles: [''] })), 'seat', item)
    assert.equal(out.status, 'done', `reason: ${out.reason}`)
  })

  test(`PROBE absent vs [] vs null testFiles are all "no test files" (${name} core): done, no stop`, () => {
    const core = load()
    const item = saItem()
    const base = plannerOut()
    const absent = { ...base }
    delete absent.testFiles
    const variants = [{ ...base, testFiles: [] }, { ...base, testFiles: null }, absent]
    for (const output of variants) {
      const out = core.mapStageResult(plannerStageOf(item), env(output), 'seat', item)
      assert.equal(out.status, 'done', `variant testFiles=${JSON.stringify(output.testFiles)}`)
    }
  })

  test(`PROBE Windows absolute path in testFiles does not stop an SA item (${name} core)`, () => {
    const core = load()
    const item = saItem()
    const win = `C:${BS}Users${BS}dev${BS}proj${BS}t${BS}a.test.mjs`
    const out = core.mapStageResult(plannerStageOf(item), env(plannerOut({ testFiles: [win, 'T/B.test.mjs'] })), 'seat', item)
    assert.equal(out.status, 'done', `reason: ${out.reason}`)
  })

  test(`PROBE replay: the same mapStageResult call twice gives the same result (${name} core)`, () => {
    const core = load()
    const item = saItem()
    const e = env(plannerOut({ testFiles: ['t/a.test.mjs'] }))
    const one = core.mapStageResult(plannerStageOf(item), e, 'seat', item)
    const two = core.mapStageResult(plannerStageOf(item), e, 'seat', item)
    assert.equal(one.status, 'done')
    assert.deepEqual(two, one)
  })

  test(`PROBE existingTestEdits alone never stops an SA item (${name} core)`, () => {
    const core = load()
    const item = saItem()
    const out = core.mapStageResult(plannerStageOf(item), env(plannerOut({ existingTestEdits: [{ file: 't/e.test.mjs', edit: 'adjust assertion' }] })), 'seat', item)
    assert.equal(out.status, 'done')
  })
}

test('PROBE replay (Method B): the same stageResult twice from the same state gives the same reason', () => {
  const item = saItem()
  const core = loadWaveCore()
  const doc = { contract: 'run-wave/plan-doc-v1', args: planFixture({ items: [item] }), meta: {} }
  const state = initState(doc, 'B')
  const text = JSON.stringify(env(plannerOut({ testFiles: ['t/a.test.mjs'] })))
  const one = stageResult(core, doc, state, item.short, 'planner', text)
  const two = stageResult(core, doc, state, item.short, 'planner', text)
  assert.equal(one.status, 'done')
  assert.equal(two.status, one.status)
  assert.equal(two.reason, one.reason)
})

// ============================================================================================
// S10 - planner prompt states test-author stage presence; needsTestAuthor stop (#636), both cores
// ============================================================================================

const PRESENT_LINE = 'Test-author stage: present'
const ABSENT_LINE =
  'Test-author stage: absent - the implementer writes and owns the tests of this item: list new test files in testFiles ' +
  'and changes to existing ones in existingTestEdits; return needsTestAuthor: true only when the change needs ' +
  'tests written blind to the implementation.'
const NTA_REASON = 'no-test-owner: planner requested a test-author seat'

function countLine(text, line) {
  return text.split('\n').filter((l) => l.trim() === line).length
}
function stageText(core, item, seat) {
  const plan = planFixture({ items: [item] })
  const st = item.stages.find((s) => s.seat === seat)
  return core.seatPrompt(plan, item, st, {})
}

for (const [name, load] of CORES) {
  test(`S10 (${name} core): planner prompt present line on a test-author item, never the absent line`, () => {
    const core = load()
    const item = withTestAuthorItem()
    const text = stageText(core, item, 'planner')
    assert.equal(countLine(text, PRESENT_LINE), 1)
    assert.ok(!text.includes('Test-author stage: absent'))
  })

  test(`S10 (${name} core): planner prompt absent line exactly once on an SA item`, () => {
    const core = load()
    const text = stageText(core, saItem(), 'planner')
    assert.equal(countLine(text, ABSENT_LINE), 1)
    assert.ok(!text.includes('Test-author stage: present'))
  })

  test(`S10 (${name} core): seat-less item planner prompt carries neither line; implementer prompts never do`, () => {
    const core = load()
    const text = stageText(core, seatlessItem(), 'planner')
    assert.ok(!text.includes('Test-author stage:'))
    for (const item of [saItem(), seatlessItem(), withTestAuthorItem()]) {
      assert.ok(!stageText(core, item, 'implementer').includes('Test-author stage:'))
    }
  })

  test(`S10 (${name} core): needsTestAuthor:true on SA -> stopped with the exact reason, whatever the lists`, () => {
    const core = load()
    const item = saItem()
    const st = plannerStageOf(item)
    const cases = [
      plannerOut({ needsTestAuthor: true, mainFiles: ['src/m.js'] }),
      plannerOut({ needsTestAuthor: true, mainFiles: ['src/m.js'], testFiles: ['t/a.test.mjs'] }),
      plannerOut({ needsTestAuthor: true }),
    ]
    for (const out of cases) {
      const r = core.mapStageResult({ ...st, notes: ['specification'] }, env(out), 'seat', item)
      assert.equal(r.status, 'stopped')
      assert.equal(r.reason, NTA_REASON)
    }
  })

  test(`S10 (${name} core): needsTestAuthor:true is ignored on seat-less and test-author items; false is inert`, () => {
    const core = load()
    for (const item of [seatlessItem(), withTestAuthorItem()]) {
      const r = core.mapStageResult(plannerStageOf(item), env(plannerOut({ needsTestAuthor: true, mainFiles: ['src/m.js'] })), 'seat', item)
      assert.equal(r.status, 'done')
    }
    const sa = saItem()
    const r = core.mapStageResult(plannerStageOf(sa), env(plannerOut({ needsTestAuthor: false, mainFiles: ['src/m.js'] })), 'seat', sa)
    assert.equal(r.status, 'done')
  })

  test(`S10 (${name} core): proceed:false wins over needsTestAuthor:true`, () => {
    const core = load()
    const item = saItem()
    const r = core.mapStageResult(plannerStageOf(item), env(plannerOut({ proceed: false, blockReason: 'nope', needsTestAuthor: true })), 'seat', item)
    assert.equal(r.reason, 'planner: nope')
  })

  test(`S10 (${name} core): OUTPUT_SCHEMAS planner-v1 needsTestAuthor is boolean and optional`, () => {
    const schema = load().OUTPUT_SCHEMAS['planner-v1']
    assert.deepEqual(schema.properties.needsTestAuthor, { type: 'boolean' })
    assert.ok(!schema.required.includes('needsTestAuthor'))
  })
}

test('S10 (Method B): stageResult needsTestAuthor:true on SA stops and dispatches no implementer', () => {
  const { res, implPrompt } = runB(saItem(), plannerOut({ needsTestAuthor: true, mainFiles: ['src/m.js'] }))
  assert.equal(res.status, 'stopped')
  assert.equal(res.reason, NTA_REASON)
  assert.equal(implPrompt, null)
})

// ---- planner prompt names the project's red-proof shapes (rule red-first removed; the values come from run-profile) ----

for (const [name, load] of CORES) {
  test(`redProofShape (${name} core): planner prompt lists the project's no-turn shapes once; no line without them`, () => {
    const core = load()
    const item = saItem()
    const st = item.stages.find((s) => s.seat === 'planner')
    const withShapes = core.seatPrompt(planFixture({ items: [item], project: { redProofShapesWithoutOrchestrator: ['red-first', ' skip ', ''] } }), item, st, {})
    const line = "redProofShape: write one of red-first, skip, alone or followed by ': <reason>'; any other value asks the orchestrator for a red-proof turn."
    assert.equal(withShapes.split('\n').filter((l) => l.trim() === line).length, 1)
    const without = core.seatPrompt(planFixture({ items: [item], project: {} }), item, st, {})
    assert.ok(!without.includes('redProofShape: write one of'))
    const implStage = item.stages.find((s) => s.seat === 'implementer')
    const impl = core.seatPrompt(planFixture({ items: [item], project: { redProofShapesWithoutOrchestrator: ['red-first'] } }), item, implStage, {})
    assert.ok(!impl.includes('redProofShape: write one of'), 'only the planner prompt carries it')
  })
}
