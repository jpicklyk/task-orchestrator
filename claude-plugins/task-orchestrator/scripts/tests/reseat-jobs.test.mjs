// Characterization tests for the jobs of reseat() in run-exec-lib.mjs (item 4ad8230b): one group per job
// (J1 argument parsing, J2 target resolution, J3 outputs, J4 prompt rendering, J5 ruling clause and fix-cycle
// line, J6 effort, J7 ledger row). The jobs are module-private, so every group drives the exported reseat().
// Oracles: the reseat JSDoc contract and the item's "must not change" list, never captured output.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { planFixture, itemFixture, stages } from './workflow-harness.mjs'
import { loadWaveCore } from '../lib/wave-core.mjs'
import * as execLib from '../run-exec-lib.mjs'

const SHORT = 'aaaaaaaa'
const PRE = 'c'.repeat(40)
const DECL = 'export function f(x)'
const core = loadWaveCore()

const PLANNER_OUT = {
  proceed: true, blockReason: 'none', diagnosisCorrections: 'none', defectClassSiblings: 'none',
  decisions: 'none', missingApiOrSeam: 'none', testPlanStatus: 'none',
  mainFiles: ['src/x.js'], docFiles: [], testFiles: [], existingTestEdits: [], redProofShape: 'none', sweep: [],
}
const IMPL_OUT = {
  mainFilesChanged: ['src/x.js'], docFilesChanged: [], verify: [], failingExistingTests: [],
  preExistingFailures: [], publicSurface: 'none', deviations: 'none',
}
const DECL_OUT = { declarations: DECL, harnessPointers: 'ptr', gaps: 'none' }

function makeDoc({ list = stages.bugFixLike(), planOverrides = {}, itemOverrides = {} } = {}) {
  const item = itemFixture({ short: SHORT, stages: list, ...itemOverrides })
  return { contract: 'run-wave/plan-doc-v1', args: planFixture({ items: [item], ...planOverrides }), meta: {} }
}

function makeResult(doc, { reseats, outputs } = {}) {
  const item = doc.args.items[0]
  const row = {
    id: item.id, short: item.short, status: 'done', reason: 'ok',
    stages: item.stages.map((s) => ({ seat: s.seat, status: 'done', reason: 'ok', modelReported: 'sonnet', notes: [], commits: { pre: '', post: '' }, files: [] })),
    outputs: outputs || { planner: PLANNER_OUT, implementer: IMPL_OUT, 'declarations-extractor': DECL_OUT },
  }
  if (reseats) row.reseats = reseats
  return { contract: 'implement-wave/result-v1', started: true, runId: doc.args.runId, planDocSlug: 'run/x', items: [row], refused: [], deferred: [] }
}

const call = (doc, result, seat, opts, id = SHORT) => execLib.reseat(core, doc, result, id, seat, { pre: PRE, ...opts })
const stageOf = (doc, seat) => doc.args.items[0].stages.find((s) => s.seat === seat)
const rowOf = (out, seat) => out.result.items[0].reseats.find((r) => r.seat === seat)

// ---- J1 parseReseatArgs ----------------------------------------------------------------------------------------

test('J1: a seat that is not <stage>-a<n> with n >= 1 and no leading zero is refused', () => {
  const doc = makeDoc()
  for (const seat of ['implementer', 'implementer-a0', 'implementer-a01', '', undefined]) {
    assert.throws(() => call(doc, makeResult(doc), seat, { cause: 'review' }), /invalid args: seat .* must be <stageSeat>-a<n> with n >= 1/, String(seat))
  }
})

test('J1: a missing or unknown cause is refused, naming the allowed causes', () => {
  const doc = makeDoc()
  assert.throws(() => call(doc, makeResult(doc), 'implementer-a1', {}), /cause \(missing\) must be one of review\|test\|carry-in\|breach/)
  assert.throws(() => call(doc, makeResult(doc), 'implementer-a1', { cause: 'x' }), /cause x must be one of/)
})

test('J1: findings need cause review, a non-empty array and non-blank ids', () => {
  const doc = makeDoc()
  const r = () => makeResult(doc)
  assert.throws(() => call(doc, r(), 'implementer-a1', { cause: 'test', findings: ['f1'] }), /--findings requires cause review, got test/)
  assert.throws(() => call(doc, r(), 'implementer-a1', { cause: 'review', findings: [] }), /--findings needs at least one finding id/)
  assert.throws(() => call(doc, r(), 'implementer-a1', { cause: 'review', findings: ['f1', ' '] }), /--findings has an empty finding id/)
  const ok = call(doc, r(), 'implementer-a1', { cause: 'review', findings: [' f1 ', 'f2'] })
  assert.deepEqual(rowOf(ok, 'implementer-a1').findings, ['f1', 'f2'], 'ids are trimmed')
})

test('J1: carry-ins need cause carry-in, a non-empty array and carry-in- keys of at most 200 characters; they are trimmed and de-duplicated', () => {
  const doc = makeDoc({ list: stages.featureTaskLike() })
  const r = () => makeResult(doc)
  assert.throws(() => call(doc, r(), 'planner-a1', { cause: 'review', carryIns: ['carry-in-a'] }), /--carry-in requires cause carry-in, got review/)
  assert.throws(() => call(doc, r(), 'planner-a1', { cause: 'carry-in', carryIns: [] }), /--carry-in needs at least one carry-in key/)
  assert.throws(() => call(doc, r(), 'planner-a1', { cause: 'carry-in', carryIns: ['carry-in-a', ''] }), /--carry-in has an empty key/)
  assert.throws(() => call(doc, r(), 'planner-a1', { cause: 'carry-in', carryIns: ['other'] }), /--carry-in key other must start carry-in-/)
  assert.throws(() => call(doc, r(), 'planner-a1', { cause: 'carry-in', carryIns: ['carry-in-' + 'x'.repeat(200)] }), /at most 200 characters/)
  const ok = call(doc, r(), 'planner-a1', { cause: 'carry-in', carryIns: [' carry-in-a ', 'carry-in-b', 'carry-in-a'] })
  assert.deepEqual(rowOf(ok, 'planner-a1').carryIns, ['carry-in-a', 'carry-in-b'])
})

test('J1: argument errors come before the plan is read (an empty id and a bad seat both throw their own message first)', () => {
  const doc = makeDoc()
  assert.throws(() => call(doc, makeResult(doc), 'bad', { cause: 'review' }, ''), /invalid args: seat bad/)
  assert.throws(() => call(doc, makeResult(doc), 'implementer-a1', { cause: 'review' }, ''), /invalid args: unknown item/)
})

// ---- J2 resolveReseatTarget ------------------------------------------------------------------------------------

test('J2: the dispositions record key is never a carry-in key, under the resolved and the legacy name', () => {
  const doc = makeDoc({ list: stages.featureTaskLike() })
  assert.throws(
    () => call(doc, makeResult(doc), 'planner-a1', { cause: 'carry-in', carryIns: ['carry-in-dispositions'] }),
    /--carry-in key carry-in-dispositions must start carry-in-, not be carry-in-dispositions/
  )
})

test('J2: opts.baseStage stands in when the plan has no stage of the base seat, and is ignored when its seat differs', () => {
  const doc = makeDoc({ list: stages.pluginChangeLike() })
  const planner = { seat: 'planner', phase: 'queue', writes: false, notes: [], output: 'planner-v1', dispatch: { effort: 'high' } }
  const result = makeResult(doc, { outputs: { planner: PLANNER_OUT } })
  const out = call(doc, result, 'planner-a1', { cause: 'review', baseStage: planner })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(out.baseSeat, 'planner')
  assert.throws(() => call(doc, result, 'planner-a1', { cause: 'review', baseStage: { ...planner, seat: 'other' } }), /unknown base seat planner for aaaaaaaa/)
  assert.throws(() => call(doc, result, 'planner-a1', { cause: 'review' }), /unknown base seat planner/)
})

test('J2: a missing or non-array result, and a result without the item, are refused', () => {
  const doc = makeDoc()
  assert.throws(() => call(doc, null, 'implementer-a1', { cause: 'review' }), /result required/)
  assert.throws(() => call(doc, { items: 'x' }, 'implementer-a1', { cause: 'review' }), /result required/)
  const empty = makeResult(doc)
  empty.items = []
  assert.throws(() => call(doc, empty, 'implementer-a1', { cause: 'review' }), /no result for item aaaaaaaa/)
})

test('J2: --carry-in is valid only for a planner-v1 base seat', () => {
  const doc = makeDoc()
  assert.throws(() => call(doc, makeResult(doc), 'implementer-a1', { cause: 'carry-in', carryIns: ['carry-in-a'] }), /valid only for a planner-v1 base seat, implementer is not/)
})

test('J2: a replay with a different recorded list is refused; an equal list or a row with no recorded list is accepted; a replay without a list renders the recorded one', () => {
  const doc = makeDoc({ list: stages.featureTaskLike() })
  const first = call(doc, makeResult(doc), 'planner-a1', { cause: 'carry-in', carryIns: ['carry-in-a'] })
  assert.throws(() => call(doc, first.result, 'planner-a1', { cause: 'carry-in', carryIns: ['carry-in-b'] }), /planner-a1 was recorded with --carry-in carry-in-a; a different list/)
  assert.equal(call(doc, first.result, 'planner-a1', { cause: 'carry-in', carryIns: ['carry-in-a'] }).ok, true)
  const bare = call(doc, first.result, 'planner-a1', { cause: 'carry-in' })
  assert.ok(bare.prompt.includes('for carry-in notes carry-in-a'), 'the recorded list is rendered')
  const unrecorded = makeResult(doc, { reseats: [{ seat: 'planner-a1', baseSeat: 'planner', cycle: 1, model: 'x', tokens: 'unknown', pre: PRE }] })
  assert.equal(call(doc, unrecorded, 'planner-a1', { cause: 'carry-in', carryIns: ['carry-in-z'] }).ok, true)

  const f = call(doc, makeResult(doc), 'planner-a1', { cause: 'review', findings: ['f1'] })
  assert.throws(() => call(doc, f.result, 'planner-a1', { cause: 'review', findings: ['f2'] }), /planner-a1 was recorded with --findings f1; a different list is a different cycle/)
  assert.equal(call(doc, f.result, 'planner-a1', { cause: 'review', findings: ['f1'] }).ok, true)
})

// ---- J3 reseatOutputs ------------------------------------------------------------------------------------------

test('J3: --declarations is valid only for a test-author base with a declarations stage', () => {
  const doc = makeDoc()
  assert.throws(() => call(doc, makeResult(doc), 'implementer-a1', { cause: 'review', declarations: DECL }), /--declarations is valid only for a test-author base seat/)
  const noDecl = makeDoc({ list: stages.bugFixLike().filter((s) => s.seat !== 'declarations-extractor') })
  assert.throws(() => call(noDecl, makeResult(noDecl), 'test-author-a1', { cause: 'review', declarations: DECL }), /only valid for a test-author base with a declarations stage/)
})

test('J3: a test-author base with no declarations returns missingDeclaration, and does so before the missing-effort throw', () => {
  const doc = makeDoc()
  delete stageOf(doc, 'test-author').dispatch.effort
  const result = makeResult(doc, { outputs: { planner: PLANNER_OUT, implementer: IMPL_OUT } })
  const out = call(doc, result, 'test-author-a1', { cause: 'review' })
  assert.deepEqual(out, { ok: false, error: 'missingDeclaration: test-author-a1 has no declarations' })
  const none = call(doc, result, 'test-author-a1', { cause: 'review', declarations: 'none' })
  assert.equal(none.ok, false, 'an absent-looking declaration does not satisfy the check')
  const given = makeDoc()
  delete stageOf(given, 'test-author').dispatch.effort
  assert.throws(() => call(given, result, 'test-author-a1', { cause: 'review', declarations: DECL }), /base seat test-author has no dispatch effort/)
})

test('J3: given declarations reach the prompt, and the input result is not mutated', () => {
  const doc = makeDoc()
  const result = makeResult(doc, { outputs: { planner: PLANNER_OUT, implementer: IMPL_OUT } })
  const before = JSON.stringify(result)
  const out = call(doc, result, 'test-author-a1', { cause: 'review', declarations: DECL })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.ok(out.prompt.includes(DECL))
  assert.equal(JSON.stringify(result), before)
})

// ---- J4 renderReseatPrompt -------------------------------------------------------------------------------------

test('J4: a base stage with a string protocol gives the reseat the in-phase protocol and no entry', () => {
  const doc = makeDoc()
  const impl = stageOf(doc, 'implementer')
  impl.protocol = 'protocol.entry-seat'
  impl.transitions = ['start', 'cancel']
  const out = call(doc, makeResult(doc), 'implementer-a1', { cause: 'review' })
  assert.ok(out.prompt.includes('protocol.in-phase-seat'))
  assert.equal(out.prompt.includes('protocol.entry-seat'), false)
  assert.deepEqual(impl.transitions, ['start', 'cancel'], 'the plan stage is not mutated')
  const line = out.prompt.split('\n').find((l) => l.startsWith('TRANSITIONS:'))
  assert.ok(line && line.includes('triggers from your seat') && line.includes(': cancel.'), line)
  assert.equal(line.includes('start'), false, 'the reseat clone loses start')
})

test('J4: a bound plan gets the token file, the runs_write tool and the token part; an unbound plan gets none', () => {
  const bound = makeDoc({ planOverrides: { serverRunId: '8f14e45f-ceea-4672-8a3e-5e8f4a9b7c10', project: { scratchDir: '/scratch' } } })
  const out = call(bound, makeResult(bound), 'implementer-a1', { cause: 'review' })
  assert.equal(out.tokenFile, `/scratch/tokens/${SHORT}.implementer.token`)
  assert.ok(out.prompt.includes('SEAT TOKEN: run 8f14e45f-ceea-4672-8a3e-5e8f4a9b7c10.'))
  assert.ok(out.prompt.includes('END SEAT:'))
  const tools = out.prompt.split('\n').find((l) => l.startsWith('TOOLS: load with ToolSearch select:'))
  assert.ok(tools.includes('mcp__mcp-task-orchestrator__runs_write'), 'withRunsWriteTool added runs_write to the TOOLS line')
  const unbound = makeDoc()
  const plain = call(unbound, makeResult(unbound), 'implementer-a1', { cause: 'review' })
  assert.equal(plain.tokenFile, null)
  assert.equal(plain.prompt.includes('SEAT TOKEN:'), false)
})

test('J4: the seat clone is not entering, and the sibling handoff reads the input result', () => {
  const sib = itemFixture({ short: 'bbbbbbbb', stages: stages.featureTaskLike() })
  const doc = makeDoc()
  doc.args.items.push(sib)
  const result = makeResult(doc)
  result.items.push({
    id: sib.id, short: sib.short, status: 'done', reason: 'ok',
    stages: sib.stages.map((st) => ({ seat: st.seat, status: 'done', reason: 'ok', modelReported: 'sonnet', notes: [], commits: { pre: '', post: '' }, files: [] })),
    outputs: { planner: PLANNER_OUT },
  })
  const out = call(doc, result, 'implementer-a1', { cause: 'review' })
  assert.ok(out.prompt.includes(`SEAT: implementer-a1 for item item-${SHORT}`))
  assert.equal(out.prompt.includes('ENTRY:'), false)
  assert.ok(out.prompt.includes('HANDOFF from planner:'))
  assert.ok(out.prompt.includes('SHARED WITH bbbbbbbb: src/x.js.'), 'the sibling planner output of the input result is read')
  const alone = makeResult(doc)
  assert.equal(call(doc, alone, 'implementer-a1', { cause: 'review' }).prompt.includes('SHARED WITH'), false)
})

test('J4: the given carry-ins join the item carry-ins in the prompt without duplicating a plan key', () => {
  const doc = makeDoc({ list: stages.featureTaskLike(), itemOverrides: { carryIns: ['carry-in-p'] } })
  const out = call(doc, makeResult(doc), 'planner-a1', { cause: 'carry-in', carryIns: ['carry-in-p', 'carry-in-k'] })
  assert.ok(out.prompt.includes('2 of 2'))
  assert.equal(doc.args.items[0].carryIns.length, 1, 'the plan is not mutated')
})

// ---- J5 rulingClause and fixCycleLine --------------------------------------------------------------------------

const fixLine = (out) => out.prompt.slice(out.prompt.indexOf('\nFIX CYCLE'))

test('J5: the five ruling clauses, in precedence order findings, carry-ins, breach, amendments note, section', () => {
  const planDoc = makeDoc({ list: stages.featureTaskLike() })
  const section = call(planDoc, makeResult(planDoc), 'implementer-a2', { cause: 'review' })
  assert.ok(fixLine(section).startsWith('\nFIX CYCLE A2: work section "## Amendment A2" of the item\'s planning note and the blocking findings it cites.'))
  const findings = call(planDoc, makeResult(planDoc), 'implementer-a1', { cause: 'review', findings: ['f1', 'f2'] })
  assert.ok(fixLine(findings).startsWith("\nFIX CYCLE A1: work findings f1, f2 in the item's review register."))
  const breach = call(planDoc, makeResult(planDoc), 'implementer-a1', { cause: 'breach' })
  assert.ok(fixLine(breach).startsWith("\nFIX CYCLE A1: redo the implementer seat's work from the item's notes; this seat replaces one that breached."))
  const carry = call(planDoc, makeResult(planDoc), 'planner-a1', { cause: 'carry-in', carryIns: ['carry-in-k'] })
  assert.ok(fixLine(carry).startsWith('\nFIX CYCLE A1: write section "## Amendment A1" of the item\'s planning note for carry-in notes carry-in-k, and work only that section. Put the carry-in dispositions in that section, never in the frozen planning note.'))
})

test('J5: with an amendments note among the item stages the clause names the ruling', () => {
  const list = stages.featureTaskLike()
  list[0].notes = ['amendments']
  const doc = makeDoc({ list })
  const out = call(doc, makeResult(doc), 'implementer-a1', { cause: 'review' })
  assert.ok(fixLine(out).startsWith("\nFIX CYCLE A1: work ruling A1 in the item's amendments note and the blocking findings it cites."), fixLine(out))
  const carry = call(doc, makeResult(doc), 'planner-a1', { cause: 'carry-in', carryIns: ['carry-in-k'] })
  assert.ok(fixLine(carry).includes("write ruling A1 in the item's amendments note for carry-in notes carry-in-k, and work only that ruling. Put the carry-in dispositions in that ruling, never in the frozen planning note."))
})

test('J5: only a writing seat on a review or test fix is opened to related bugs, after the commit sentence', () => {
  const planDoc = makeDoc({ list: stages.featureTaskLike() })
  const line = (seat, opts) => fixLine(call(planDoc, makeResult(planDoc), seat, opts))
  const related = 'never the whole tree. A related bug in your owned paths: fix it too and report it. Only report one elsewhere, or one whose fix changes scope, a test oracle or a design decision.'
  for (const opts of [{ cause: 'review' }, { cause: 'test' }, { cause: 'review', findings: ['f1'] }]) {
    const open = line('implementer-a1', opts)
    assert.ok(open.includes(related), open)
    assert.equal(open.includes('work only'), false, open)
  }
  const late = line('implementer-a1', { cause: 'carry-in' })
  assert.ok(late.startsWith('\nFIX CYCLE A1: work only section'), late)
  for (const kept of [late, line('planner-a1', { cause: 'review' }), line('implementer-a1', { cause: 'breach' })]) {
    assert.equal(kept.includes('A related bug'), false, kept)
  }
  assert.ok(line('planner-a1', { cause: 'review' }).startsWith('\nFIX CYCLE A1: work only section'))
})

test('J5: the dispositions sentence is absent when the base stage owns the dispositions note', () => {
  const list = stages.featureTaskLike()
  list[0].notes = ['carry-in-dispositions']
  const doc = makeDoc({ list })
  const out = call(doc, makeResult(doc), 'planner-a1', { cause: 'carry-in', carryIns: ['carry-in-k'] })
  assert.ok(fixLine(out).startsWith('\nFIX CYCLE A1: write section "## Amendment A1" of the item\'s planning note for carry-in notes carry-in-k, and work only that section.'))
  assert.equal(fixLine(out).includes('Put the carry-in dispositions'), false)
})

test('J5: the commit sentence follows a writing base only; the rewrite and limit sentences follow the base stage notes', () => {
  const list = stages.featureTaskLike()
  list[1].notes = ['implementation-notes']
  list[1].noteLimits = { 'implementation-notes': 500 }
  const doc = makeDoc({ list })
  const writer = fixLine(call(doc, makeResult(doc), 'implementer-a1', { cause: 'review' }))
  assert.ok(writer.includes(' Commit your owned paths as soon as each fix is done (git commit --only -- <paths>)'))
  assert.ok(writer.includes(' Rewrite implementation-notes in full'))
  assert.ok(writer.includes(' implementation-notes is limited to 500 characters; rewrite it in full within that limit.'))
  const reader = fixLine(call(doc, makeResult(doc), 'planner-a1', { cause: 'review' }))
  assert.equal(reader.includes('Commit your owned paths'), false)
  assert.equal(reader.includes('Rewrite '), false)
})

test('J5: a breach replay of a row with recorded carry-ins keeps the carry-in clause, which comes before breach', () => {
  const doc = makeDoc({ list: stages.featureTaskLike() })
  const row = { seat: 'planner-a1', baseSeat: 'planner', cycle: 1, step: 1, model: 'x', tokens: 'unknown', effort: 'high', cause: 'carry-in', carryIns: ['carry-in-k'], pre: PRE }
  const out = call(doc, makeResult(doc, { reseats: [row] }), 'planner-a1', { cause: 'breach' })
  assert.ok(fixLine(out).startsWith('\nFIX CYCLE A1: write section "## Amendment A1" of the item\'s planning note for carry-in notes carry-in-k'), fixLine(out))
  assert.equal(fixLine(out).includes('breached'), false)
})

// ---- J6 reseatEffort -------------------------------------------------------------------------------------------

test('J6: a planner base with cause review keeps its base effort; an implementer escalates', () => {
  const doc = makeDoc({ list: stages.featureTaskLike() })
  const planner = call(doc, makeResult(doc), 'planner-a1', { cause: 'review' })
  assert.equal(planner.effort, 'high')
  assert.equal(planner.step, 1)
  assert.equal(planner.ceilingReached, false)
  const impl = call(doc, makeResult(doc), 'implementer-a1', { cause: 'review' })
  assert.equal(impl.effort, 'high', 'medium escalates one level')
})

test('J6: the stop line follows the recorded effort at the ceiling, and only for an escalating cause', () => {
  const doc = makeDoc({ list: stages.featureTaskLike() })
  // medium escalates to high, the policy ceiling; the stop line compares the recorded effort with it
  const at = call(doc, makeResult(doc), 'implementer-a1', { cause: 'review' })
  assert.equal(at.ceilingReached, true)
  assert.ok(at.prompt.endsWith(`\n${execLib.CEILING_STOP_LINE}`))
  const carry = call(doc, makeResult(doc), 'implementer-a1', { cause: 'carry-in' })
  assert.equal(carry.ceilingReached, false)
  assert.equal(carry.prompt.includes(execLib.CEILING_STOP_LINE), false)
})

test('J6: the stop line follows the recorded effort of a replayed row, not the recomputed one', () => {
  const row = (effort) => ({ seat: 'implementer-a1', baseSeat: 'implementer', cycle: 1, step: 1, model: 'x', tokens: 'unknown', effort, cause: 'review', pre: PRE })
  const stop = execLib.CEILING_STOP_LINE
  const low = makeDoc({ list: stages.featureTaskLike() })
  stageOf(low, 'implementer').dispatch.effort = 'low'
  const atCeiling = call(low, makeResult(low, { reseats: [row('high')] }), 'implementer-a1', { cause: 'review' })
  assert.equal(atCeiling.effort, 'high')
  assert.ok(atCeiling.prompt.includes(stop), 'recorded effort at the ceiling gives the line though the recomputed one is below it')
  const med = makeDoc({ list: stages.featureTaskLike() })
  const below = call(med, makeResult(med, { reseats: [row('low')] }), 'implementer-a1', { cause: 'review' })
  assert.equal(below.effort, 'low')
  assert.equal(below.prompt.includes(stop), false, 'recorded effort below the ceiling gives no line though the recomputed one is at it')
  const max = makeDoc({ list: stages.featureTaskLike() })
  stageOf(max, 'implementer').dispatch.effort = 'max'
  const above = call(max, makeResult(max, { reseats: [row('max')] }), 'implementer-a1', { cause: 'review' })
  assert.equal(above.ceilingReached, true)
  assert.equal(above.prompt.includes(stop), false, 'an effort above the ceiling gets no line')
})

test('J6: on a Method B plan the stop line comes before the addendum, which is rendered for the non-entering seat', () => {
  const doc = makeDoc({ list: stages.featureTaskLike() })
  doc.meta = { method: 'B' }
  const out = call(doc, makeResult(doc), 'implementer-a1', { cause: 'review' })
  const iStop = out.prompt.indexOf(execLib.CEILING_STOP_LINE)
  const iB = out.prompt.indexOf('METHOD B RETURN')
  assert.ok(iStop >= 0 && iB > iStop, 'stop line, then the Method B addendum')
  const schemaLine = out.prompt.slice(iB).split('\n').find((l) => l.startsWith('Envelope JSON schema: '))
  const schema = JSON.parse(schemaLine.slice('Envelope JSON schema: '.length))
  assert.equal(schema.required.includes('entry'), false, 'the renamed stage does not enter')
  const base = makeDoc({ list: stages.featureTaskLike() })
  base.meta = { method: 'B' }
  assert.equal(stageOf(base, 'implementer').enters, true)
})

test('J6: a base stage without an effort throws, and a replay returns the recorded step and effort', () => {
  const doc = makeDoc({ list: stages.featureTaskLike() })
  const first = call(doc, makeResult(doc), 'implementer-a1', { cause: 'review' })
  const row = rowOf(first, 'implementer-a1')
  row.effort = 'low'
  row.step = 5
  const again = call(doc, first.result, 'implementer-a1', { cause: 'review' })
  assert.equal(again.effort, 'low')
  assert.equal(again.step, 5)
  delete stageOf(doc, 'implementer').dispatch.effort
  assert.throws(() => call(doc, makeResult(doc), 'implementer-a1', { cause: 'review' }), /invalid args: base seat implementer has no dispatch effort/)
})

// ---- J7 upsertReseatRow ----------------------------------------------------------------------------------------

test('J7: a new row has its keys in the documented order, with the optional keys only when given', () => {
  const doc = makeDoc({ list: stages.featureTaskLike() })
  stageOf(doc, 'planner').dispatch.model = 'opus'
  const plain = call(doc, makeResult(doc), 'planner-a1', { cause: 'review' })
  assert.deepEqual(Object.keys(rowOf(plain, 'planner-a1')), ['seat', 'baseSeat', 'cycle', 'step', 'model', 'tokens', 'effort', 'cause', 'pre'])
  assert.equal(rowOf(plain, 'planner-a1').model, 'opus', 'the base dispatch model is the default')
  assert.equal(rowOf(plain, 'planner-a1').tokens, 'unknown')
  const full = call(doc, makeResult(doc), 'planner-a1', { cause: 'review', findings: ['f1'], model: 'm', tokens: 7, assignment: 'asg' })
  assert.deepEqual(Object.keys(rowOf(full, 'planner-a1')), ['seat', 'baseSeat', 'cycle', 'step', 'model', 'tokens', 'effort', 'cause', 'findings', 'pre', 'assignment'])
  const carry = call(doc, makeResult(doc), 'planner-a1', { cause: 'carry-in', carryIns: ['carry-in-k'] })
  assert.deepEqual(Object.keys(rowOf(carry, 'planner-a1')), ['seat', 'baseSeat', 'cycle', 'step', 'model', 'tokens', 'effort', 'cause', 'carryIns', 'pre'])
  const bare = call(makeDoc(), makeResult(makeDoc()), 'implementer-a1', { cause: 'review', pre: undefined })
  assert.equal(rowOf(bare, 'implementer-a1').pre, '')
  assert.equal(rowOf(bare, 'implementer-a1').model, 'unknown')
})

test('J7: a replay updates model, tokens and assignment only when passed, and records effort, cause, step and lists once', () => {
  const doc = makeDoc({ list: stages.featureTaskLike() })
  const first = call(doc, makeResult(doc), 'planner-a1', { cause: 'review', model: 'm1', tokens: 1, assignment: 'a1' })
  const same = call(doc, first.result, 'planner-a1', { cause: 'review' })
  assert.deepEqual(rowOf(same, 'planner-a1'), rowOf(first, 'planner-a1'))
  const upd = call(doc, first.result, 'planner-a1', { cause: 'review', model: 'm2', tokens: 2, assignment: 'a2' })
  assert.equal(upd.result.items[0].reseats.length, 1)
  assert.deepEqual([rowOf(upd, 'planner-a1').model, rowOf(upd, 'planner-a1').tokens, rowOf(upd, 'planner-a1').assignment], ['m2', 2, 'a2'])
  const old = makeResult(doc, { reseats: [{ seat: 'planner-a1', baseSeat: 'planner', cycle: 1, model: 'x', tokens: 'unknown', pre: PRE }] })
  const filled = call(doc, old, 'planner-a1', { cause: 'review', findings: ['f1'] })
  const row = rowOf(filled, 'planner-a1')
  assert.deepEqual([row.cause, row.effort, row.step, row.findings], ['review', 'high', 1, ['f1']])
  const kept = call(doc, filled.result, 'planner-a1', { cause: 'test' })
  assert.equal(rowOf(kept, 'planner-a1').cause, 'review')
})

test('J7: the input result is never mutated', () => {
  const doc = makeDoc({ list: stages.featureTaskLike() })
  const result = makeResult(doc)
  const before = JSON.stringify(result)
  call(doc, result, 'planner-a1', { cause: 'review', findings: ['f1'] })
  assert.equal(JSON.stringify(result), before)
})
