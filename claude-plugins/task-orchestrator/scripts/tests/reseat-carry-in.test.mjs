// Coverage for item 15ea3798: `reseat --cause carry-in --carry-in <key,...>` (scenarios S1-S5 of the item's
// frozen `test-plan`). Oracles: the item's task-scope Build 1-5 and AC1-AC4 and the frozen test-plan literals,
// never what the code returns. This suite opens no production source: it uses the exported reseat() through
// the namespace import, the run-planner CLI as a subprocess, workflow-harness.mjs and loadWaveCore.
// run-exec-lib.mjs is imported as a namespace so a missing export fails each test, not the file load.

import '../../hooks/tests/hermetic-home.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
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

const PLANNER_OUT = {
  proceed: true, blockReason: 'none', diagnosisCorrections: 'none', defectClassSiblings: 'none',
  decisions: 'none', missingApiOrSeam: 'none', testPlanStatus: 'none',
  mainFiles: ['src/x.js'], docFiles: [], testFiles: [], existingTestEdits: [], redProofShape: 'none', sweep: [],
}
const IMPL_OUT = {
  mainFilesChanged: ['src/x.js'], docFilesChanged: [], verify: [], failingExistingTests: [],
  preExistingFailures: [], publicSurface: 'none', deviations: 'none',
}

// A feature-task-like item (planner-v1 + implementer-v1) whose plan-time carry-in keys are `carryIns`.
// plannerNotes sets the planner stage's owned notes (fixture invariant: stage.notes is the owned-note list).
function makeDoc({ carryIns = [P], plannerNotes = [] } = {}) {
  const list = stages.featureTaskLike()
  list[0].notes = plannerNotes
  const item = itemFixture({ short: SHORT, stages: list, ...(carryIns === null ? {} : { carryIns }) })
  return { contract: 'run-wave/plan-doc-v1', args: planFixture({ items: [item] }), meta: {} }
}

function makeResult(doc, reseats) {
  const item = doc.args.items[0]
  const row = {
    id: item.id, short: item.short, status: 'done', reason: 'ok',
    stages: item.stages.map((s) => ({ seat: s.seat, status: 'done', reason: 'ok', modelReported: 'sonnet', notes: [], commits: { pre: '', post: '' }, files: [] })),
    outputs: { planner: PLANNER_OUT, implementer: IMPL_OUT },
  }
  if (reseats) row.reseats = reseats
  return { contract: 'implement-wave/result-v1', started: true, runId: doc.args.runId, planDocSlug: 'run/x', items: [row], refused: [], deferred: [] }
}

const core = loadWaveCore()
const reseat = (doc, result, seat, opts) => execLib.reseat(core, doc, result, SHORT, seat, { pre: PRE, ...opts })
const rowOf = (out, seat) => out.result.items[0].reseats.find((r) => r.seat === seat)
const clone = (x) => JSON.parse(JSON.stringify(x))

// The text of the CARRY-INS part: from its label to the next ALL-CAPS label line (same shape as carry-in-dispositions.test.mjs).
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
const normLine = (l) => l.trim().replace(/^(?:[-*+]|\d+\.)\s+/, '').replace(/`/g, '')
const rowsFor = (part, key) => part.split('\n').filter((l) => normLine(l).startsWith(`${key}:`))

function cli(planPath, resultPath, seat, extra = [], cause = 'carry-in') {
  return spawnSync(process.execPath, [RUN_PLANNER, 'reseat', '--plan', planPath, '--run', RUN_ID, '--result', resultPath, '--item', SHORT, '--seat', seat, '--cause', cause, '--pre', PRE, ...extra], { encoding: 'utf8' })
}
function files(doc, result) {
  const dir = mkdtempSync(join(tmpdir(), 'reseat-carry-in-'))
  const planPath = join(dir, 'plan.json')
  const resultPath = join(dir, 'result.json')
  writeFileSync(planPath, JSON.stringify(doc))
  writeFileSync(resultPath, JSON.stringify(result))
  return { planPath, resultPath }
}

// ---- S1 (AC1): union of plan-time and given keys, section clause, ledger row --------------------------------------

test('S1 (AC1): planner-a1 --cause carry-in --carry-in k on a plan with carryIns [p]: CARRY-INS names p then k with "2 of 2"; the FIX CYCLE section clause names k only and routes the dispositions to the section; the row records [k]; the plan is not mutated', () => {
  const doc = makeDoc()
  const planBefore = clone(doc)
  const out = reseat(doc, makeResult(doc), 'planner-a1', { cause: 'carry-in', carryIns: [K] })
  assert.equal(out.ok, true, JSON.stringify(out))
  const part = carryInsPart(out.prompt)
  const iP = part.indexOf(P)
  const iK = part.indexOf(K)
  assert.ok(iP >= 0 && iK >= 0, 'both keys are named in CARRY-INS')
  assert.ok(iP < iK, 'plan-time key first, then the given key')
  assert.ok(part.includes('2 of 2'), 'the count line is over the union')
  assert.equal(rowsFor(part, P).length, 1)
  assert.equal(rowsFor(part, K).length, 1)
  assert.ok(
    out.prompt.includes(`write section "## Amendment A1" of the item's planning note for carry-in notes ${K}, and work only that section. Put the carry-in dispositions in that section, never in the frozen planning note.`),
    'the FIX CYCLE clause names only the given key and the dispositions sentence'
  )
  assert.equal(out.prompt.includes(`for carry-in notes ${P}`), false, 'the clause names the given keys, not the plan-time key')
  assert.deepEqual(rowOf(out, 'planner-a1').carryIns, [K])
  assert.deepEqual(doc, planBefore, 'the plan document is not mutated')
})

// ---- S2: amendments-note form, dedupe, whitespace ---------------------------------------------------------------

test('S2: a planner owning amendments and carry-in-dispositions gets the ruling clause with no dispositions sentence; whitespace and duplicate keys collapse, and a key already in the plan is listed once', () => {
  const doc = makeDoc({ plannerNotes: ['amendments', 'carry-in-dispositions'] })
  const out = reseat(doc, makeResult(doc), 'planner-a1', { cause: 'carry-in', carryIns: [` ${K}`, `${K} `, ` ${P}`] })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.ok(out.prompt.includes(`write ruling A1 in the item's amendments note for carry-in notes ${K}, ${P}, and work only that ruling.`), out.prompt)
  assert.equal(out.prompt.includes('Put the carry-in dispositions'), false)
  const part = carryInsPart(out.prompt)
  assert.equal(rowsFor(part, K).length, 1, 'k listed once')
  assert.equal(rowsFor(part, P).length, 1, 'p listed once')
  assert.ok(part.includes('2 of 2'), 'p (plan) and k (given) are two keys, not three or four')
  assert.deepEqual(rowOf(out, 'planner-a1').carryIns, [K, P], 'duplicates collapse, order kept')
})

test('S2 (CLI): --carry-in "k, k,p" is split on commas, trimmed and collapsed like the library form', () => {
  const doc = makeDoc({ plannerNotes: ['amendments', 'carry-in-dispositions'] })
  const { planPath, resultPath } = files(doc, makeResult(doc))
  const res = cli(planPath, resultPath, 'planner-a1', ['--carry-in', `${K}, ${K},${P}`])
  assert.equal(res.status, 0, res.stderr)
  const out = JSON.parse(res.stdout)
  assert.deepEqual(out.result.items[0].reseats[0].carryIns, [K, P])
  assert.ok(carryInsPart(out.prompt).includes('2 of 2'))
})

// ---- S3 (AC2): invalid input ------------------------------------------------------------------------------------

const BAD_INVALID = /invalid args/

test('S3 (AC2): the library throws invalid args for cause review, an implementer base, and the bad keys foo, Carry-in-x, carry-in-dispositions, an empty element, a blank element and a 201-char key', () => {
  const doc = makeDoc()
  const result = () => makeResult(doc)
  assert.throws(() => reseat(doc, result(), 'planner-a1', { cause: 'review', carryIns: [K] }), BAD_INVALID, 'cause review')
  assert.throws(() => reseat(doc, result(), 'implementer-a1', { cause: 'carry-in', carryIns: [K] }), BAD_INVALID, 'implementer base')
  const longOk = `carry-in-${'x'.repeat(191)}`
  assert.equal(longOk.length, 200)
  for (const bad of ['foo', 'Carry-in-x', 'carry-in-dispositions', '', '   ', `${longOk}y`]) {
    assert.throws(() => reseat(doc, result(), 'planner-a1', { cause: 'carry-in', carryIns: [K, bad] }), BAD_INVALID, `key ${JSON.stringify(bad.slice(0, 20))}`)
  }
  // control: a key of exactly 200 characters is valid, so the 201-char rejection is about the limit and not about the shape
  const ok = reseat(doc, result(), 'planner-a1', { cause: 'carry-in', carryIns: [longOk] })
  assert.equal(ok.ok, true, JSON.stringify(ok))
})

test('S3 (AC2) (CLI): each invalid --carry-in exits 2 with "invalid args" and writes no ledger row; the flag with no value exits 2 naming <key,...>; a valid control exits 0', () => {
  const doc = makeDoc()
  const { planPath, resultPath } = files(doc, makeResult(doc))
  const control = cli(planPath, resultPath, 'planner-a1', ['--carry-in', K])
  assert.equal(control.status, 0, control.stderr)
  const cases = [
    ['cause review', cli(planPath, resultPath, 'planner-a1', ['--carry-in', K], 'review')],
    ['implementer base', cli(planPath, resultPath, 'implementer-a1', ['--carry-in', K])],
    ['key foo', cli(planPath, resultPath, 'planner-a1', ['--carry-in', 'foo'])],
    ['key Carry-in-x', cli(planPath, resultPath, 'planner-a1', ['--carry-in', 'Carry-in-x'])],
    ['key carry-in-dispositions', cli(planPath, resultPath, 'planner-a1', ['--carry-in', 'carry-in-dispositions'])],
    ['empty element', cli(planPath, resultPath, 'planner-a1', ['--carry-in', `${K},,${P}`])],
    ['flag with no value', cli(planPath, resultPath, 'planner-a1', ['--carry-in'])],
  ]
  for (const [label, res] of cases) {
    assert.equal(res.status, 2, `${label}: exit ${res.status}, stdout ${res.stdout}, stderr ${res.stderr}`)
    assert.equal(JSON.parse(res.stderr).error, 'invalid args', label)
    assert.equal(res.stdout.includes('"reseats"'), false, `${label}: no ledger row`)
  }
  const noValue = JSON.parse(cases[6][1].stderr)
  assert.equal(noValue.detail, 'reseat: --carry-in needs <key,...>')
})

// ---- S4 (AC4): replay -------------------------------------------------------------------------------------------

test('S4 (AC4): a replay of planner-a1 without --carry-in renders the recorded key k beside p and keeps one ledger row; a replay naming another key is invalid args', () => {
  const doc = makeDoc()
  const first = reseat(doc, makeResult(doc), 'planner-a1', { cause: 'carry-in', carryIns: [K] })
  assert.equal(first.ok, true, JSON.stringify(first))
  const again = reseat(doc, first.result, 'planner-a1', { cause: 'carry-in' })
  assert.equal(again.ok, true, JSON.stringify(again))
  const part = carryInsPart(again.prompt)
  assert.ok(part.includes(P) && part.includes(K), 'both keys are rendered on the replay')
  assert.ok(part.includes('2 of 2'))
  assert.equal(again.result.items[0].reseats.length, 1, 'one ledger row')
  assert.deepEqual(rowOf(again, 'planner-a1').carryIns, [K])
  assert.throws(() => reseat(doc, first.result, 'planner-a1', { cause: 'carry-in', carryIns: ['carry-in-z'] }), (e) => /^invalid args: /.test(e.message))
  assert.deepEqual(rowOf(first, 'planner-a1').carryIns, [K], 'the recorded row is not changed')
})

// ---- S5 (AC3): no flag, nothing changes -------------------------------------------------------------------------

test('S5 (AC3): planner-a1 --cause carry-in without --carry-in keeps the plain section clause, lists only the plan key as "1 of 1", and the row has no carryIns key', () => {
  const doc = makeDoc()
  const out = reseat(doc, makeResult(doc), 'planner-a1', { cause: 'carry-in' })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.ok(out.prompt.includes(`work only section "## Amendment A1" of the item's planning note and the blocking findings it cites.`), out.prompt)
  assert.equal(out.prompt.includes('for carry-in notes'), false)
  assert.equal(out.prompt.includes('Put the carry-in dispositions'), false)
  const part = carryInsPart(out.prompt)
  assert.ok(part.includes(P) && part.includes('1 of 1'))
  assert.equal('carryIns' in rowOf(out, 'planner-a1'), false, 'absent, not an empty list')
})
