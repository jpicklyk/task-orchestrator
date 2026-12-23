// Coverage for item c48dcbbb, decision D2 (scenarios S5-S8 of the item's frozen `test-plan`): a reseat replay that gives
// --carry-in or --findings differing from the ledger row's recorded list is invalid args; an equal list, a replay
// without the flag and a row with no recorded list keep their behaviour. Oracles: the item's task-scope D2, AC3, AC4
// and the frozen test-plan literals, never what the code returns. BLIND test author: this suite opens no
// production source; it uses the exported reseat() through a namespace import, the run-planner CLI as a subprocess,
// workflow-harness.mjs and loadWaveCore. A replay is a call naming a seat that already has a recorded row.

import '../../hooks/tests/hermetic-home.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { planFixture, itemFixture, stages } from './workflow-harness.mjs'
import { loadWaveCore } from '../lib/wave-core.mjs'
import * as execLib from '../run-exec-lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUN_PLANNER = join(HERE, '..', 'run-planner.mjs')
const SHORT = 'aaaaaaaa'
const RUN_ID = 'r-test-0001'
const PRE = 'c'.repeat(40)
const P = 'carry-in-p'
const K = 'carry-in-k'
const Z = 'carry-in-z'

const PLANNER_OUT = {
  proceed: true, blockReason: 'none', diagnosisCorrections: 'none', defectClassSiblings: 'none',
  decisions: 'none', missingApiOrSeam: 'none', testPlanStatus: 'none',
  mainFiles: ['src/x.js'], docFiles: [], testFiles: [], existingTestEdits: [], redProofShape: 'none', sweep: [],
}
const IMPL_OUT = {
  mainFilesChanged: ['src/x.js'], docFilesChanged: [], verify: [], failingExistingTests: [],
  preExistingFailures: [], publicSurface: 'none', deviations: 'none',
}

// A feature-task-like item (planner-v1 + implementer-v1); fixture invariant: plan-time carry-in keys [P].
function makeDoc() {
  const list = stages.featureTaskLike()
  list[0].notes = []
  const item = itemFixture({ short: SHORT, stages: list, carryIns: [P] })
  return { contract: 'run-wave/plan-doc-v1', args: planFixture({ items: [item] }), meta: {} }
}

function makeResult(doc) {
  const item = doc.args.items[0]
  return {
    contract: 'implement-wave/result-v1', started: true, runId: doc.args.runId, planDocSlug: 'run/x',
    items: [{
      id: item.id, short: item.short, status: 'done', reason: 'ok',
      stages: item.stages.map((s) => ({ seat: s.seat, status: 'done', reason: 'ok', modelReported: 'sonnet', notes: [], commits: { pre: '', post: '' }, files: [] })),
      outputs: { planner: PLANNER_OUT, implementer: IMPL_OUT },
    }],
    refused: [], deferred: [],
  }
}

const core = loadWaveCore()
const reseat = (doc, result, seat, opts) => execLib.reseat(core, doc, result, SHORT, seat, { pre: PRE, ...opts })
const rowsOf = (out, seat) => out.result.items[0].reseats.filter((r) => r.seat === seat)
const INVALID = (e) => /^invalid args: /.test(e.message)

function carryInsPart(prompt) {
  const m = /^[ \t\-*]*CARRY-INS\b/m.exec(prompt)
  assert.ok(m, 'prompt has a CARRY-INS part')
  const rest = prompt.slice(m.index)
  const nl = rest.indexOf('\n')
  if (nl === -1) return rest
  const after = rest.slice(nl + 1)
  const next = /^[ \t\-*]*[A-Z][A-Z0-9 -]{3,}:/m.exec(after)
  return next ? rest.slice(0, nl + 1 + next.index) : rest
}

function setup() {
  const doc = makeDoc()
  const dir = mkdtempSync(join(tmpdir(), 'reseat-replay-'))
  const planPath = join(dir, 'plan.json')
  const resultPath = join(dir, 'result.json')
  writeFileSync(planPath, JSON.stringify(doc))
  writeFileSync(resultPath, JSON.stringify(makeResult(doc)))
  return { doc, planPath, resultPath }
}
function cli(f, seat, cause, extra = []) {
  return spawnSync(process.execPath, [RUN_PLANNER, 'reseat', '--plan', f.planPath, '--run', RUN_ID, '--result', f.resultPath, '--item', SHORT, '--seat', seat, '--cause', cause, '--pre', PRE, ...extra], { encoding: 'utf8' })
}
const fileRow = (f, seat) => JSON.parse(readFileSync(f.resultPath, 'utf8')).items[0].reseats.find((r) => r.seat === seat)

// ---- S5 (AC3, failure): a differing --carry-in on a replay ---------------------------------------------------

test('S5 (AC3): a replay of planner-a1 naming carry-in-z where carry-in-k was recorded throws invalid args naming planner-a1, and the recorded row stays [k]', () => {
  const doc = makeDoc()
  const first = reseat(doc, makeResult(doc), 'planner-a1', { cause: 'carry-in', carryIns: [K] })
  assert.equal(first.ok, true, JSON.stringify(first))
  const before = JSON.stringify(first.result)
  assert.throws(() => reseat(doc, first.result, 'planner-a1', { cause: 'carry-in', carryIns: [Z] }), (e) => INVALID(e) && e.message.includes('planner-a1'), 'differing replay')
  assert.equal(JSON.stringify(first.result), before, 'the result handed in is not changed')
  assert.deepEqual(rowsOf(first, 'planner-a1').map((r) => r.carryIns), [[K]])
})

test('S5 (AC3) (CLI): the same replay exits 2 with stderr JSON error "invalid args" naming planner-a1, and the result file row is still [k]', () => {
  const f = setup()
  const first = cli(f, 'planner-a1', 'carry-in', ['--carry-in', K])
  assert.equal(first.status, 0, first.stderr)
  // the next call replays on the result the first call produced
  writeFileSync(f.resultPath, JSON.stringify(JSON.parse(first.stdout).result))
  const replay = cli(f, 'planner-a1', 'carry-in', ['--carry-in', Z])
  assert.equal(replay.status, 2, `stdout ${replay.stdout}, stderr ${replay.stderr}`)
  const err = JSON.parse(replay.stderr)
  assert.equal(err.error, 'invalid args')
  assert.ok(JSON.stringify(err).includes('planner-a1'), replay.stderr)
  assert.equal(replay.stdout.includes('"reseats"'), false, 'no result printed')
  assert.deepEqual(fileRow(f, 'planner-a1').carryIns, [K])
  // control: the equal list on the same file is accepted, so the exit 2 above is about the difference
  const same = cli(f, 'planner-a1', 'carry-in', ['--carry-in', K])
  assert.equal(same.status, 0, same.stderr)
})

// ---- S6 (AC3, edge): order, whitespace and duplicates ------------------------------------------------------

test('S6 (AC3): recorded [k, z]; the same keys in the other order [z, k] is a differing list and throws invalid args; the same order is accepted', () => {
  const doc = makeDoc()
  const first = reseat(doc, makeResult(doc), 'planner-a1', { cause: 'carry-in', carryIns: [K, Z] })
  assert.equal(first.ok, true, JSON.stringify(first))
  assert.deepEqual(rowsOf(first, 'planner-a1')[0].carryIns, [K, Z])
  assert.throws(() => reseat(doc, first.result, 'planner-a1', { cause: 'carry-in', carryIns: [Z, K] }), INVALID)
  const same = reseat(doc, first.result, 'planner-a1', { cause: 'carry-in', carryIns: [K, Z] })
  assert.equal(same.ok, true, JSON.stringify(same))
  assert.equal(rowsOf(same, 'planner-a1').length, 1)
})

test('S6 (AC3) (CLI): replay of " carry-in-k, carry-in-k" on a row recorded [k] exits 0 with one row [k] (trim and de-duplication come before the comparison)', () => {
  const f = setup()
  const first = cli(f, 'planner-a1', 'carry-in', ['--carry-in', K])
  assert.equal(first.status, 0, first.stderr)
  writeFileSync(f.resultPath, JSON.stringify(JSON.parse(first.stdout).result))
  const replay = cli(f, 'planner-a1', 'carry-in', ['--carry-in', ` ${K}, ${K}`])
  assert.equal(replay.status, 0, replay.stderr)
  const rows = JSON.parse(replay.stdout).result.items[0].reseats.filter((r) => r.seat === 'planner-a1')
  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0].carryIns, [K])
})

// ---- S7 (AC3, happy): unchanged replays --------------------------------------------------------------------

test('S7 (AC3): a replay without carryIns renders the recorded key k in CARRY-INS and keeps one row [k]', () => {
  const doc = makeDoc()
  const first = reseat(doc, makeResult(doc), 'planner-a1', { cause: 'carry-in', carryIns: [K] })
  const again = reseat(doc, first.result, 'planner-a1', { cause: 'carry-in' })
  assert.equal(again.ok, true, JSON.stringify(again))
  const part = carryInsPart(again.prompt)
  assert.ok(part.includes(K), 'the recorded key is rendered')
  assert.deepEqual(rowsOf(again, 'planner-a1').map((r) => r.carryIns), [[K]])
})

test('S7 (AC3): a row recorded with no carryIns is filled once by a replay giving [k]', () => {
  const doc = makeDoc()
  const first = reseat(doc, makeResult(doc), 'planner-a1', { cause: 'carry-in' })
  assert.equal(first.ok, true, JSON.stringify(first))
  assert.equal('carryIns' in rowsOf(first, 'planner-a1')[0], false, 'fixture condition: the first row has no recorded list')
  const filled = reseat(doc, first.result, 'planner-a1', { cause: 'carry-in', carryIns: [K] })
  assert.equal(filled.ok, true, JSON.stringify(filled))
  assert.equal(rowsOf(filled, 'planner-a1').length, 1)
  assert.deepEqual(rowsOf(filled, 'planner-a1')[0].carryIns, [K])
})

// ---- S8 (AC4): the same for --findings ---------------------------------------------------------------------

test('S8 (AC4): implementer-a1 cause review findings [B1]; a replay giving [B2] throws invalid args naming implementer-a1; a replay giving [B1] is ok with one row [B1]', () => {
  const doc = makeDoc()
  const first = reseat(doc, makeResult(doc), 'implementer-a1', { cause: 'review', findings: ['B1'] })
  assert.equal(first.ok, true, JSON.stringify(first))
  assert.deepEqual(rowsOf(first, 'implementer-a1')[0].findings, ['B1'])
  assert.throws(() => reseat(doc, first.result, 'implementer-a1', { cause: 'review', findings: ['B2'] }), (e) => INVALID(e) && e.message.includes('implementer-a1'))
  assert.deepEqual(rowsOf(first, 'implementer-a1')[0].findings, ['B1'], 'the recorded row is not changed')
  const same = reseat(doc, first.result, 'implementer-a1', { cause: 'review', findings: ['B1'] })
  assert.equal(same.ok, true, JSON.stringify(same))
  assert.equal(rowsOf(same, 'implementer-a1').length, 1)
  assert.deepEqual(rowsOf(same, 'implementer-a1')[0].findings, ['B1'])
})

test('S8 (AC4) (CLI): a replay with --findings B2 over a row recorded [B1] exits 2 "invalid args" and the file row stays [B1]; --findings B1 exits 0', () => {
  const f = setup()
  const first = cli(f, 'implementer-a1', 'review', ['--findings', 'B1'])
  assert.equal(first.status, 0, first.stderr)
  writeFileSync(f.resultPath, JSON.stringify(JSON.parse(first.stdout).result))
  const bad = cli(f, 'implementer-a1', 'review', ['--findings', 'B2'])
  assert.equal(bad.status, 2, `stdout ${bad.stdout}, stderr ${bad.stderr}`)
  assert.equal(JSON.parse(bad.stderr).error, 'invalid args')
  assert.deepEqual(fileRow(f, 'implementer-a1').findings, ['B1'])
  const ok = cli(f, 'implementer-a1', 'review', ['--findings', 'B1'])
  assert.equal(ok.status, 0, ok.stderr)
  assert.equal(JSON.parse(ok.stdout).result.items[0].reseats.filter((r) => r.seat === 'implementer-a1').length, 1)
})
