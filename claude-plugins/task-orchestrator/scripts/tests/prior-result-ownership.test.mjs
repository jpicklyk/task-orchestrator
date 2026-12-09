// Item 31e77099: verify, review-prompt and review-args take `--prior-result <earlier result.json>` so a
// retried item (re-planned with no planner stage) is judged against the earlier run's planner output.
// Scenario ids match the item's `test-plan` note. Oracles: the item's diagnosis acceptance criteria
// AC1-AC3 and decisions D1-D6, the 2026-11-28 owner ruling, and post-run.md's ownership rules -- never
// what the code returns. Blind seat: no production file was opened; only exported surfaces and the
// declared signatures verify(doc, result, gitFacts, priorResult), reviewPrompt(core, doc, idOrShort,
// result, priorResult), reviewWaveArgs(core, doc, snapshot, result, shorts, priorResult) and the
// `--prior-result` flag are used. Fixture shapes are copied from existing readable tests
// (verify-sweep-scenarios, path-keys, review-lanes, verify-encoding).
// Every scenario is EXISTING-SURFACE: before the fix the extra argument and the flag are ignored, so a
// revert gives behavioural red (unowned findings, empty owned files), not a compile failure.
// Fixture condition for each absence assertion: the same fixture without the prior reports the finding.

import '../../hooks/tests/hermetic-claude-config.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { planFixture, itemFixture } from './workflow-harness.mjs'
import { loadWaveCore } from '../lib/wave-core.mjs'
import { buildPlanDoc } from '../run-planner-lib.mjs'
import * as rel from '../run-exec-lib.mjs'
import * as verifyLib from '../lib/run-verify.mjs'
import * as runExec from '../run-exec.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SERVER_RUN_ID = '8f14e45f-ceea-4672-8a3e-5e8f4a9b7c10'
const SHORT = 'aaaaaaaa'
const BASE = 'a'.repeat(40)
const C1 = 'b'.repeat(40)
const C2 = 'c'.repeat(40)

const PLANNER_BASE = {
  proceed: true, blockReason: 'none', diagnosisCorrections: 'none', defectClassSiblings: 'none',
  decisions: 'none', missingApiOrSeam: 'none', testPlanStatus: 'none',
  mainFiles: [], docFiles: [], testFiles: [], existingTestEdits: [], redProofShape: 'none', sweep: [],
}
const plannerOut = (over = {}) => ({ ...PLANNER_BASE, ...over })
const A_PLAN = { mainFiles: ['src/a.js'], testFiles: ['tests/a.test.mjs'] }

const IMPL_OUT = {
  mainFilesChanged: [], docFilesChanged: [], verify: [], failingExistingTests: [],
  preExistingFailures: [], publicSurface: 'none', deviations: 'none',
}
const AUTHOR_OUT = {
  returnLine: 'none', testFiles: [], scenariosCovered: 'none', manifestScenarios: [], verify: [],
  redAuthorTests: [], missingDeclaration: 'none', breachDisclosure: 'none',
}

const IMPL_STAGE = { seat: 'implementer', phase: 'work', enters: true, writes: true, notes: [], dispatch: { agent: 'task-orchestrator:implementer' }, output: 'implementer-v1' }
const AUTHOR_STAGE = { seat: 'test-author', phase: 'work', writes: true, notes: [], dispatch: {}, output: 'independent-author-v1', readsExclude: [] }
const PLANNER_STAGE = { seat: 'planner', phase: 'queue', notes: [], writes: false, dispatch: {}, output: 'planner-v1' }

const stageRow = (seat, commits = { pre: '', post: '' }, status = 'done') =>
  ({ seat, status, reason: 'ok', modelReported: 'sonnet', notes: [], commits, files: [] })

// ---- priors ---------------------------------------------------------------------------------------

function resultPrior(item, outputsBySeat, { status = 'done', id = item.id, short = item.short } = {}) {
  const seats = Object.keys(outputsBySeat || {})
  return {
    contract: 'implement-wave/result-v1', started: true, runId: 'r-old', serverRunId: SERVER_RUN_ID,
    items: [{
      id, short, status: 'done', reason: 'ok',
      stages: seats.map((s) => stageRow(s, { pre: '', post: '' }, status)),
      outputs: outputsBySeat,
    }],
    refused: [], deferred: [],
  }
}
const plannerPrior = (item, out, opts) => resultPrior(item, { planner: out }, opts)

function statePrior(short, out, { status = 'done', seat = 'planner', keyShort = short } = {}) {
  const key = `${keyShort}:${seat}`
  return {
    contract: 'run-wave/state-v1', runId: 'r-old',
    stages: { [key]: { status } },
    outs: { [key]: out },
  }
}

// ---- verify fixture: one retried item, no planner stage -----------------------------------------------

function implCommit(sha, files = ['src/a.js'], short = SHORT) {
  return { sha, subject: `feat(x): implement [${short}]`, body: 'why\n\nSeat: implementer', files }
}
function authorCommit(sha, files = ['tests/a.test.mjs'], short = SHORT) {
  return { sha, subject: `test(x): tests [${short}]`, body: 'why\n\nSeat: test-author', files }
}

function retriedItem(over = {}) {
  const stagesDef = over.withAuthor === false ? [IMPL_STAGE] : [IMPL_STAGE, AUTHOR_STAGE]
  return itemFixture({ short: SHORT, stages: over.livePlanner ? [PLANNER_STAGE, ...stagesDef] : stagesDef })
}

// prior: a function of the item (so its id can be reused) or null for none
function runVerify({
  prior, withAuthor = true, livePlanner, liveOut, implFiles, authorFiles, authorOut, altitudeSafe = false,
} = {}) {
  const item = retriedItem({ withAuthor, livePlanner })
  const args = planFixture({ items: [item], baseSha: BASE })
  const doc = { contract: 'run-wave/plan-doc-v1', args, meta: {} }
  const commits = [implCommit(C1, implFiles)]
  const rows = []
  if (livePlanner) rows.push(stageRow('planner', { pre: BASE, post: BASE }))
  rows.push(stageRow('implementer', { pre: BASE, post: C1 }))
  if (withAuthor) {
    commits.push(authorCommit(C2, authorFiles))
    rows.push(stageRow('test-author', { pre: C1, post: C2 }))
  }
  const outputs = { implementer: IMPL_OUT }
  if (livePlanner) outputs.planner = liveOut
  if (withAuthor && authorOut) outputs['test-author'] = { ...AUTHOR_OUT, ...authorOut }
  const result = {
    contract: 'implement-wave/result-v1', started: true, runId: args.runId, serverRunId: SERVER_RUN_ID,
    items: [{ id: item.id, short: SHORT, status: 'done', reason: 'ok', stages: rows, outputs }],
    refused: [], deferred: [],
  }
  if (altitudeSafe) result.altitudeSafe = true
  const exists = { [BASE]: true }
  for (const c of commits) exists[c.sha] = true
  const gitFacts = { exists, commits }
  const priorDoc = typeof prior === 'function' ? prior(item) : undefined
  const out = priorDoc === undefined ? verifyLib.verify(doc, result, gitFacts) : verifyLib.verify(doc, result, gitFacts, priorDoc)
  return { out, row: out.items.find((i) => i.short === SHORT), doc, result, gitFacts, item }
}

const withPrior = (out, opts) => (item) => plannerPrior(item, out, opts)
const UNOWNED_SRC = 'implementer wrote unowned src/a.js'
const UNOWNED_TEST = 'test-author wrote unowned tests/a.test.mjs'

// ---- happy -------------------------------------------------------------------------------------------

test('S1: a prior with the earlier planner output makes each seat own its files; the item verifies ok', () => {
  const { row } = runVerify({ prior: withPrior(plannerOut(A_PLAN)) })
  assert.deepEqual(row.findings, [])
  assert.equal(row.ok, true)
  assert.equal(JSON.stringify(row).includes('skipped: no planner output'), false, JSON.stringify(row))
})

test('S1 (fixture): the same retried item with no prior reports both writes unowned', () => {
  const { row } = runVerify({})
  assert.ok(row.findings.includes(UNOWNED_SRC), JSON.stringify(row.findings))
  assert.ok(row.findings.includes(UNOWNED_TEST), JSON.stringify(row.findings))
})

test('S2: testFiles stay the test-author\'s: the implementer writing a prior test file is unowned', () => {
  const { row } = runVerify({
    prior: withPrior(plannerOut(A_PLAN)),
    implFiles: ['src/a.js', 'tests/a.test.mjs'],
  })
  assert.ok(row.findings.includes('implementer wrote unowned tests/a.test.mjs'), JSON.stringify(row.findings))
  assert.equal(row.ok, false)
})

test('S3: with no test-author stage the implementer owns prior testFiles and existingTestEdits', () => {
  const prior = withPrior(plannerOut({ ...A_PLAN, existingTestEdits: [{ file: 'tests/old.test.mjs' }] }))
  const { row } = runVerify({ prior, withAuthor: false, implFiles: ['src/a.js', 'tests/a.test.mjs', 'tests/old.test.mjs'] })
  assert.deepEqual(row.findings, [])
  assert.equal(row.ok, true)
  const bare = runVerify({ withAuthor: false, implFiles: ['src/a.js', 'tests/a.test.mjs', 'tests/old.test.mjs'] })
  assert.ok(bare.row.findings.includes('implementer wrote unowned tests/a.test.mjs'), 'fixture: no prior reports it')
})

test('S4: a prior\'s files count in cross-item ownership: another item writing them is named with the owner', () => {
  const R = itemFixture({ short: 'bbbbbbbb', stages: [IMPL_STAGE] })
  const P = itemFixture({ short: 'cccccccc', stages: [PLANNER_STAGE, IMPL_STAGE] })
  const args = planFixture({ items: [R, P], baseSha: BASE })
  const doc = { contract: 'run-wave/plan-doc-v1', args, meta: {} }
  const result = {
    contract: 'implement-wave/result-v1', started: true, runId: args.runId, serverRunId: SERVER_RUN_ID,
    items: [
      { id: R.id, short: 'bbbbbbbb', status: 'done', reason: 'ok', stages: [stageRow('implementer', { pre: BASE, post: C1 })], outputs: { implementer: IMPL_OUT } },
      {
        id: P.id, short: 'cccccccc', status: 'done', reason: 'ok',
        stages: [stageRow('planner', { pre: BASE, post: BASE }), stageRow('implementer', { pre: BASE, post: C2 })],
        outputs: { planner: plannerOut({ mainFiles: ['src/p.js'] }), implementer: IMPL_OUT },
      },
    ],
    refused: [], deferred: [],
  }
  const gitFacts = {
    exists: { [BASE]: true, [C1]: true, [C2]: true },
    commits: [
      implCommit(C1, ['src/r.js'], 'bbbbbbbb'),
      implCommit(C2, ['src/p.js', 'src/r.js'], 'cccccccc'),
    ],
  }
  const prior = plannerPrior(R, plannerOut({ mainFiles: ['src/r.js'] }))
  const out = verifyLib.verify(doc, result, gitFacts, prior)
  const p = out.items.find((i) => i.short === 'cccccccc')
  assert.ok(p.findings.includes('implementer wrote src/r.js owned by item bbbbbbbb'), JSON.stringify(p.findings))
  assert.equal(out.items.find((i) => i.short === 'bbbbbbbb').ok, true)
  const bare = verifyLib.verify(doc, result, gitFacts)
  assert.ok(bare.items.find((i) => i.short === 'cccccccc').findings.includes('implementer wrote unowned src/r.js'), 'fixture: no prior, nothing is owned')
})

test('S5: the prior\'s redProofShape and test-plan scenarios are used as a live output would be', () => {
  const prior = withPrior(plannerOut({ ...A_PLAN, redProofShape: 'revert the fix: S1 red', testPlanScenarios: ['S1', 'S2'] }))
  const { row } = runVerify({ prior, authorOut: { manifestScenarios: ['S1'] } })
  assert.equal(row.redProof.shape, 'revert the fix: S1 red')
  assert.deepEqual(row.findings.filter((f) => f.startsWith('test-manifest misses plan scenario')), ['test-manifest misses plan scenario S2'])
})

test('S24: a run-wave/state-v1 prior (Method B result) is read by short and seat as S1', () => {
  const { row } = runVerify({ prior: (item) => statePrior(item.short, plannerOut(A_PLAN)) })
  assert.deepEqual(row.findings, [])
  assert.equal(row.ok, true)
})

// ---- failure -----------------------------------------------------------------------------------------

test('S10: no prior leaves the output unchanged: both writes unowned, planner output skipped', () => {
  const { row } = runVerify({})
  assert.equal(row.ok, false)
  assert.ok(row.findings.includes(UNOWNED_SRC))
  assert.ok(row.findings.includes(UNOWNED_TEST))
  assert.ok(JSON.stringify(row).includes('skipped: no planner output'), JSON.stringify(row))
  const undef = runVerify({ prior: () => undefined })
  assert.deepEqual(undef.row.findings, row.findings)
})

test('S11: a planner stage in this plan wins: its output is used even beside a prior that owns the file', () => {
  const { row } = runVerify({
    livePlanner: true,
    liveOut: plannerOut({ mainFiles: ['src/live.js'], testFiles: ['tests/a.test.mjs'] }),
    prior: withPrior(plannerOut({ mainFiles: ['src/old.js'] })),
    implFiles: ['src/old.js'],
  })
  assert.ok(row.findings.includes('implementer wrote unowned src/old.js'), JSON.stringify(row.findings))
})

function assertSameAsNoPrior(prior, label) {
  const bare = runVerify({})
  const got = runVerify({ prior })
  assert.deepEqual(got.row.findings, bare.row.findings, label)
  assert.equal(got.row.ok, false, label)
  assert.ok(got.row.findings.includes(UNOWNED_SRC), label)
}

test('S12: a stopped planner, an output without mainFiles, an absent item or another short change nothing', () => {
  assertSameAsNoPrior((item) => plannerPrior(item, plannerOut(A_PLAN), { status: 'stopped' }), 'stopped stage')
  const { mainFiles, ...noMain } = plannerOut(A_PLAN)
  assert.equal(mainFiles.length, 1)
  assertSameAsNoPrior((item) => plannerPrior(item, noMain), 'output without mainFiles')
  assertSameAsNoPrior((item) => plannerPrior(item, { ...noMain, mainFiles: 'src/a.js' }), 'mainFiles not an array')
  assertSameAsNoPrior((item) => plannerPrior(item, plannerOut(A_PLAN), { id: 'cccccccc-3333-4333-8333-333333333333', short: 'cccccccc' }), 'item absent from the prior')
  assertSameAsNoPrior((item) => statePrior(item.short, plannerOut(A_PLAN), { keyShort: 'cccccccc' }), 'state key of another short')
  assertSameAsNoPrior((item) => statePrior(item.short, plannerOut(A_PLAN), { status: 'stopped' }), 'state stage stopped')
})

// ---- edge --------------------------------------------------------------------------------------------

test('S18: a prior sweep is checked like a live one: fully disposed passes, a shortfall is one exact finding', () => {
  const sweep = (disposed) => [{ kind: 'tests', grep: 'g', hits: 2, disposed }]
  const ok = runVerify({ prior: withPrior(plannerOut({ ...A_PLAN, sweep: sweep(2) })) })
  assert.deepEqual(ok.row.findings, [])
  const short = runVerify({ prior: withPrior(plannerOut({ ...A_PLAN, sweep: sweep(1) })) })
  assert.deepEqual(short.row.findings, ['planner sweep tests "g" disposed 1 of 2'])
})

test('S19: the prior planner seat may carry another name; output shape picks it', () => {
  const { row } = runVerify({ prior: (item) => resultPrior(item, { scope: plannerOut(A_PLAN) }) })
  assert.deepEqual(row.findings, [])
  assert.equal(row.ok, true)
})

test('S20: two done prior outputs with mainFiles are ambiguous: nothing is used', () => {
  assertSameAsNoPrior((item) => resultPrior(item, { planner: plannerOut(A_PLAN), scope: plannerOut(A_PLAN) }), 'two matches')
  const one = runVerify({ prior: (item) => resultPrior(item, { planner: plannerOut(A_PLAN), implementer: IMPL_OUT }) })
  assert.deepEqual(one.row.findings, [], 'a non-planner output beside it is not a candidate')
})

test('S22: an altitude-safe prior\'s existingTestEdits let the test-author write that file', () => {
  const prior = withPrior(plannerOut({ ...A_PLAN, existingTestEdits: [{ file: 'tests/old.test.mjs' }] }))
  const { row } = runVerify({ prior, altitudeSafe: true, authorFiles: ['tests/a.test.mjs', 'tests/old.test.mjs'] })
  assert.deepEqual(row.findings, [])
  const bare = runVerify({ altitudeSafe: true, authorFiles: ['tests/a.test.mjs', 'tests/old.test.mjs'] })
  assert.ok(bare.row.findings.includes('test-author wrote unowned tests/old.test.mjs'), 'fixture: no prior reports it')
})

// ---- probes ------------------------------------------------------------------------------------------

test('probe: prior paths under an unreused worktree stay unowned (fail closed)', () => {
  const { row } = runVerify({ prior: withPrior(plannerOut({ mainFiles: ['E:/old-worktree/src/a.js'], testFiles: ['tests/a.test.mjs'] })) })
  assert.ok(row.findings.includes(UNOWNED_SRC), JSON.stringify(row.findings))
})

test('probe: empty arrays, null outputs and null outs never throw and own nothing', () => {
  assertSameAsNoPrior((item) => plannerPrior(item, plannerOut({ mainFiles: [], testFiles: [] })), 'empty arrays')
  assertSameAsNoPrior((item) => resultPrior(item, null), 'null outputs')
  assertSameAsNoPrior((item) => ({ ...statePrior(item.short, plannerOut(A_PLAN)), outs: null }), 'null outs')
  assertSameAsNoPrior((item) => ({ ...statePrior(item.short, plannerOut(A_PLAN)), stages: null }), 'null stages')
})

test('probe: state keys compare exactly, short in another case does not match', () => {
  assertSameAsNoPrior((item) => statePrior(item.short, plannerOut(A_PLAN), { keyShort: item.short.toUpperCase() }), 'uppercase key')
})

test('probe: the prior is read, not mutated, and replaying verify gives the same row', () => {
  const item = retriedItem({})
  const prior = plannerPrior(item, plannerOut(A_PLAN))
  const snapshot = JSON.stringify(prior)
  const a = runVerify({ prior: () => prior })
  const b = runVerify({ prior: () => prior })
  assert.equal(JSON.stringify(prior), snapshot)
  assert.deepEqual(a.row.findings, b.row.findings)
})

// ---- review prompt and args (D3) ---------------------------------------------------------------------

test('S6: reviewPrompt narrows the diff to the prior\'s owned files', () => {
  const WT = '/repo/.claude/worktrees/x-aaaaaaaa'
  const item = itemFixture({ short: SHORT, stages: [IMPL_STAGE, AUTHOR_STAGE], worktree: WT })
  const args = planFixture({ items: [item], runId: 'r-test-31e7', baseSha: BASE, repoRoot: '/repo' })
  const doc = { contract: 'run-wave/plan-doc-v1', args, meta: {} }
  const result = {
    contract: 'implement-wave/result-v1', started: true, runId: args.runId, serverRunId: SERVER_RUN_ID,
    items: [{ id: item.id, short: SHORT, status: 'done', reason: 'ok', stages: [], outputs: {} }],
    refused: [], deferred: [],
  }
  const text = rel.reviewPrompt(loadWaveCore(), doc, SHORT, result, plannerPrior(item, plannerOut(A_PLAN)))
  assert.ok(text.includes('":(literal)src/a.js"'), text)
  assert.ok(text.includes('":(literal)tests/a.test.mjs"'), text)
  const bare = rel.reviewPrompt(loadWaveCore(), doc, SHORT, result)
  assert.equal(bare.includes(':(literal)src/a.js'), false, 'fixture: no prior names no files')
})

function argsFixture() {
  const snap = JSON.parse(readFileSync(join(HERE, 'fixtures', 'run-planner', 'independent-two.json'), 'utf8'))
  snap.schemas['aaaaaaaa-1111-4111-8111-111111111111'].notes.push({ key: 'n-a', role: 'review', required: true, seat: 'reviewer', skill: 'rule-a' })
  // 0024: the review lane seat declares its dispatch, or the planner refuses it.
  snap.schemas['aaaaaaaa-1111-4111-8111-111111111111'].seats.push({ name: 'reviewer', phase: 'review', model: 'opus', effort: 'high' })
  const built = buildPlanDoc(snap, { now: '2026-09-28T12:00:00Z' })
  assert.equal(built.ok, true, JSON.stringify(built.errors))
  const doc = built.doc
  const item = doc.args.items.find((i) => i.short === SHORT)
  assert.ok(item, 'fixture item present')
  item.stages = [IMPL_STAGE, AUTHOR_STAGE] // the retried plan: no planner stage
  const result = {
    contract: 'implement-wave/result-v1', started: true, runId: doc.args.runId, serverRunId: SERVER_RUN_ID,
    items: [{
      id: item.id, short: SHORT, status: 'done', reason: 'ok',
      stages: [stageRow('implementer', { pre: BASE, post: C1 }), stageRow('test-author', { pre: C1, post: C2 })],
      outputs: {},
    }],
    refused: [], deferred: [],
  }
  return { snap, doc, item, result }
}

const OWNED_A = { implementer: ['src/a.js'], testAuthor: ['tests/a.test.mjs'], docs: [] }

test('S6: reviewWaveArgs carries the prior\'s owned files per group', () => {
  const { snap, doc, item, result } = argsFixture()
  const args = rel.reviewWaveArgs(loadWaveCore(), doc, snap, result, [SHORT], plannerPrior(item, plannerOut(A_PLAN)))
  assert.deepEqual(args.items.find((i) => i.short === SHORT).review.ownedFiles, OWNED_A)
  const bare = rel.reviewWaveArgs(loadWaveCore(), doc, snap, result, [SHORT])
  assert.deepEqual(bare.items.find((i) => i.short === SHORT).review.ownedFiles, { implementer: [], testAuthor: [], docs: [] }, 'fixture: no prior owns nothing')
})

// ---- CLI glue (D1, D6) -------------------------------------------------------------------------------

function cliIo({ files, log, writes }) {
  return {
    readInput: (p) => (Object.hasOwn(files, p) ? files[p] : null),
    loadCore: () => loadWaveCore(),
    git: (cwd, a) => (a.includes('log') ? { status: 0, stdout: log } : { status: 0, stdout: '' }),
    gitBytes: () => ({ status: 128, stdout: new Uint8Array(0) }),
    writeOut: (t) => { writes.out = t },
    exit: (c) => { writes.code = c },
  }
}

function gitLog(commits) {
  return commits.map((c) => `${c.sha}\x1f${c.subject}\x1f${c.body}\x1e\n${c.files.join('\n')}\n`).join('')
}

function verifyCli(priorDoc, argvExtra = ['--prior-result', 'prior']) {
  const r = runVerify({})
  const writes = {}
  const files = { plan: r.doc, result: r.result }
  if (priorDoc !== undefined) files.prior = priorDoc
  runExec.EXEC_COMMANDS.verify(['--plan', 'plan', '--result', 'result', ...argvExtra], cliIo({ files, log: gitLog(r.gitFacts.commits), writes }))
  return { writes, out: JSON.parse(writes.out), item: r.item }
}

test('S21: EXEC_COMMANDS.verify with a valid --prior-result owns the files and exits 0', () => {
  const item = retriedItem({})
  const { writes, out } = verifyCli(plannerPrior(item, plannerOut(A_PLAN)))
  assert.deepEqual(out.items[0].findings, [])
  assert.equal(writes.code, 0)
})

test('S21 (fixture): the same CLI call without the flag exits 3 with the unowned findings', () => {
  const { writes, out } = verifyCli(undefined, [])
  assert.equal(writes.code, 3)
  assert.ok(out.items[0].findings.includes(UNOWNED_SRC), JSON.stringify(out.items[0].findings))
})

test('S24: EXEC_COMMANDS.verify accepts a run-wave/state-v1 prior', () => {
  const { writes, out } = verifyCli(statePrior(SHORT, plannerOut(A_PLAN)))
  assert.deepEqual(out.items[0].findings, [])
  assert.equal(writes.code, 0)
})

test('S13: --prior-result that cannot be read throws "invalid args ... could not be read as JSON"', () => {
  assert.throws(() => verifyCli(undefined), /invalid args: --prior-result prior could not be read as JSON$/)
})

test('S13: a prior with another or no contract throws "neither implement-wave/result-v1 nor run-wave/state-v1"', () => {
  const message = 'invalid args: --prior-result prior is neither implement-wave/result-v1 nor run-wave/state-v1'
  for (const bad of [{ contract: 'x/other-v1' }, { runId: 'r-old', items: [] }, { contract: null }]) {
    assert.throws(() => verifyCli(bad), (err) => {
      assert.equal(err.message, message, JSON.stringify(bad))
      return true
    }, JSON.stringify(bad))
  }
})

test('S13: the contract check applies to review-prompt and review-args too', () => {
  const message = 'invalid args: --prior-result prior is neither implement-wave/result-v1 nor run-wave/state-v1'
  const r = runVerify({})
  const writes = {}
  const files = { plan: r.doc, result: r.result, prior: { contract: 'x/other-v1' } }
  assert.throws(
    () => runExec.EXEC_COMMANDS['review-prompt'](['--plan', 'plan', '--item', SHORT, '--result', 'result', '--prior-result', 'prior'], cliIo({ files, log: '', writes })),
    (err) => err.message === message,
  )
  const a = argsFixture()
  assert.throws(
    () => runExec.EXEC_COMMANDS['review-args'](['--plan', 'plan', '--snapshot', 'snap', '--result', 'result', '--items', SHORT, '--prior-result', 'prior'],
      cliIo({ files: { plan: a.doc, snap: a.snap, result: a.result, prior: { contract: 'x/other-v1' } }, log: '', writes })),
    (err) => err.message === message,
  )
})

test('S23: EXEC_COMMANDS review-prompt and review-args take --prior-result and carry the owned files', () => {
  const WT = '/repo/.claude/worktrees/x-aaaaaaaa'
  const item = itemFixture({ short: SHORT, stages: [IMPL_STAGE, AUTHOR_STAGE], worktree: WT })
  const args = planFixture({ items: [item], runId: 'r-test-31e8', baseSha: BASE, repoRoot: '/repo' })
  const doc = { contract: 'run-wave/plan-doc-v1', args, meta: {} }
  const result = {
    contract: 'implement-wave/result-v1', started: true, runId: args.runId, serverRunId: SERVER_RUN_ID,
    items: [{ id: item.id, short: SHORT, status: 'done', reason: 'ok', stages: [], outputs: {} }],
    refused: [], deferred: [],
  }
  const w1 = {}
  runExec.EXEC_COMMANDS['review-prompt'](['--plan', 'plan', '--item', SHORT, '--result', 'result', '--prior-result', 'prior'],
    cliIo({ files: { plan: doc, result, prior: plannerPrior(item, plannerOut(A_PLAN)) }, log: '', writes: w1 }))
  assert.ok(w1.out.includes('":(literal)src/a.js"'), w1.out)
  assert.ok(w1.out.includes('":(literal)tests/a.test.mjs"'), w1.out)

  const a = argsFixture()
  const w2 = {}
  runExec.EXEC_COMMANDS['review-args'](['--plan', 'plan', '--snapshot', 'snap', '--result', 'result', '--items', SHORT, '--prior-result', 'prior'],
    cliIo({ files: { plan: a.doc, snap: a.snap, result: a.result, prior: plannerPrior(a.item, plannerOut(A_PLAN)) }, log: '', writes: w2 }))
  assert.deepEqual(JSON.parse(w2.out).items.find((i) => i.short === SHORT).review.ownedFiles, OWNED_A)
})
