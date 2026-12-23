// run-step-routes.test.mjs - part of the `step` tests; the shared harness is run-step-harness.mjs.

import '../../hooks/tests/hermetic-home.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DECIDE_KINDS, DECIDE_SCHEMAS } from '../lib/run-step.mjs'
import {
  B, norm, isTool, opsOf, hasOp, transitionsOf, gitIn, runToDone, FAIL_B1, PASS_O2, GOOD_LINES, fixCycleOpts, dispatches, decidesOf, mergeFlow, PARENT, P8, withParent, partialFailure, waitsOf, parentFault, ROUTE_SWEEP, isCarryRouteWrite, firstReviewerAssign, both, OBS, PASS_NONE, obsOpts, promptLines, stoppedText,
} from './run-step-harness.mjs'

test('0025: a failed feature review is ruled by the orchestrator: a review-fail line on the parent delegation-metadata (token-less, after the existing lines) and a decision report', () => {
  const reviewerDispatch = { review: { reviewer: { model: 'opus', effort: 'high' } } }
  const fail = { verdict: 'fail', blocking: ['B1'], observations: [], class: 'ruling-needed', reason: 'B1 crosses two children', fixObservations: [] }
  const ex = runToDone({
    mutatePlan: withParent, reviewOutcomes: [fail],
    fault: parentFault({ feature: true, dispatchBySeat: reviewerDispatch, bodies: { 'delegation-metadata': 'prose line' } }),
  })
  const flat = mergeFlow(ex)
  const writes = flat.filter((a) => hasOp(a, 'notes_write', 'upsert') && opsOf(a).some((o) => o.key === 'delegation-metadata' && String(o.itemId) === PARENT))
  assert.equal(writes.length, 1)
  assert.equal(writes[0].seatToken, undefined)
  const op = opsOf(writes[0])[0]
  assert.equal(op.expectedVersion, 3)
  assert.equal(op.body, `prose line\nreview-fail=A1 class=ruling-needed ruled-by=orchestrator fix-seats=none run=${ex.bound.args.runId} reason=B1%20crosses%20two%20children`)
  assert.ok(flat.some((a) => a.kind === 'report' && new RegExp(`feature review of ${P8} failed \\(ruling-needed\\): the orchestrator rules its fix cycle`).test(a.text)))
  assert.ok(!flat.some((a) => isTool(a, 'advance') && transitionsOf(a).some((t) => t.itemId === PARENT && t.trigger === 'complete')))
})
const carryRouteOps = (ex) => ex.all.filter(isCarryRouteWrite).flatMap((a) => opsOf(a).filter((o) => String(o.key || '').startsWith('carry-in-route-')))
const routeSetup = (extra = {}) => ({ reviewItems: ['aaaaaaaa'], headRepo: true, sweepA: ROUTE_SWEEP, ...extra })

// =============================================================================================
// Item 15ea3798: step applies an amendment route itself (scenarios S6-S9 of its frozen test-plan).
// Oracles: its task-scope Build 6-9 and AC5-AC8 and the test-plan literals, never the code's output.
// The routed file docs/a.md comes from item aaaaaaaa's sweep; the default routeOwner is amendment:aaaaaaaa.
// =============================================================================================
test('S6 (AC5): a docs hit routed to amendment:aaaaaaaa, item in review: step upserts carry-in-route-aaaaaaaa, then dispatches planner-a1 and implementer-a1 in order, all before the first reviewer assign; no routes wait and no routes report', () => {
  const ex = runToDone(routeSetup())
  const writes = ex.all.filter(isCarryRouteWrite)
  assert.equal(writes.length, 1, 'one carry-in write')
  const ops = opsOf(writes[0]).filter((o) => String(o.key || '').startsWith('carry-in-route-'))
  assert.equal(ops.length, 1)
  const op = ops[0]
  assert.equal(op.op, 'upsert')
  assert.equal(op.key, 'carry-in-route-aaaaaaaa')
  assert.ok(String(op.itemId).startsWith('aaaaaaaa'), String(op.itemId))
  assert.equal(op.role, 'queue')
  assert.equal(op.expectedVersion, 0)
  assert.ok(op.body.includes('docs/a.md'), op.body)
  assert.ok(op.body.includes('aaaaaaaa'), op.body)
  assert.ok(op.body.includes('A1'), op.body)
  assert.equal((writes[0].args || {}).atomic, true, 'one atomic write, atomic inside the call args')
  assert.match(norm(writes[0].tokenFile || ''), /\/tokens\/coordinator\.token$/, 'under the run token')

  const planner = dispatches(ex, 'planner-a1:aaaaaaaa')
  const impl = dispatches(ex, 'implementer-a1:aaaaaaaa')
  assert.equal(planner.length, 1)
  assert.equal(impl.length, 1)
  assert.ok(planner[0].agent.prompt.includes('CARRY-INS'), 'the planner prompt has the CARRY-INS part')
  assert.ok(planner[0].agent.prompt.includes('carry-in-route-aaaaaaaa'), 'and names the routed key')
  const at = (a) => ex.all.indexOf(a)
  const assign = firstReviewerAssign(ex)
  assert.ok(assign >= 0)
  assert.ok(at(writes[0]) < at(planner[0]), 'the note is written before the planner dispatch')
  assert.ok(at(planner[0]) < at(impl[0]), 'planner-a1 before implementer-a1')
  assert.ok(at(impl[0]) < assign, 'implementer-a1 before the first reviewer assign')
  assert.equal(waitsOf(ex, /routes-wait/).length, 0, 'no routes wait')
  assert.equal(ex.reports.some((r) => r.event === 'decision' && /routes:/.test(r.text)), false, 'no routes decision report')
  assert.equal(dispatches(ex, 'test-author-a').length, 0, 'no test-author-a<n> for a carry-in amendment')
  assert.ok(ex.doneAction, 'the run still ends in done')
})

test('S7 (AC6): an owner that is not a run member, a target without a planner stage, and a target not in review each keep the report and the [routed, stop] wait, with no carry-in write and no planner-a dispatch', () => {
  const noPlannerB = (b) => { const it = b.args.items.find((i) => i.short === 'bbbbbbbb'); it.stages = it.stages.filter((st) => st.seat !== 'planner') }
  const cases = [
    ['owner not a member', routeSetup({ routeOwner: 'amendment:cccccccc' }), 'amendment:cccccccc'],
    ['target without a planner stage', routeSetup({ routeOwner: 'amendment:bbbbbbbb', reviewItems: ['aaaaaaaa', 'bbbbbbbb'], mutatePlan: noPlannerB }), 'amendment:bbbbbbbb'],
    ['target not in review', { sweepA: ROUTE_SWEEP, headRepo: true }, 'amendment:aaaaaaaa'],
  ]
  for (const [label, opts, owner] of cases) {
    const ex = runToDone(opts)
    const waits = waitsOf(ex, /\/routes-wait\.json$/)
    assert.equal(waits.length, 1, `${label}: one routes wait`)
    assert.deepEqual(waits[0].accept, ['routed', 'stop'], label)
    assert.ok(ex.reports.some((r) => r.event === 'decision' && r.text.includes(`routes: docs/a.md -> ${owner}`)), `${label}: the decision report lists the route`)
    assert.equal(carryRouteOps(ex).length, 0, `${label}: no carry-in write`)
    assert.equal(dispatches(ex, 'planner-a').length, 0, `${label}: no planner-a dispatch`)
  }
  // control: a follow-up route to an existing item writes no carry-in note and waits for nothing
  const follow = runToDone(routeSetup({ routeOwner: `follow-up:${B}` }))
  assert.equal(waitsOf(follow, /routes-wait/).length, 0)
  assert.equal(carryRouteOps(follow).length, 0, 'a follow-up route writes no carry-in note')
})

test('S8 (AC7): a carry-in write answered with a version_conflict element error falls back to the routes wait: no planner-a1, no implementer-a1', () => {
  const fault = (a) => (isCarryRouteWrite(a) ? partialFailure('version_conflict') : undefined)
  const ex = runToDone(routeSetup({ fault }))
  assert.equal(ex.all.filter(isCarryRouteWrite).length, 1, 'the write was attempted once')
  const waits = waitsOf(ex, /\/routes-wait\.json$/)
  assert.equal(waits.length, 1, 'the route moved to the human list')
  assert.deepEqual(waits[0].accept, ['routed', 'stop'])
  assert.ok(ex.reports.some((r) => r.event === 'decision' && /routes: docs\/a\.md -> amendment:aaaaaaaa/.test(r.text)))
  assert.equal(dispatches(ex, 'planner-a1').length, 0, 'no planner-a1')
  assert.equal(dispatches(ex, 'implementer-a1').length, 0, 'no implementer-a1')
})

test('S9 (AC8): after the carry-in amendment A1, a mechanical review Fail dispatches implementer-a2 and then reviewer-a2 with RE-REVIEW A2; implementer-a1 ran once and there is no reviewer-a1', () => {
  const ex = runToDone(routeSetup({ reviewOutcomes: [FAIL_B1(), PASS_O2()], dispositionLines: GOOD_LINES() }))
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 1, 'the carry-in implementer ran once')
  const fix = dispatches(ex, 'implementer-a2:aaaaaaaa')
  assert.equal(fix.length, 1, 'the review fix is cycle A2')
  assert.match(fix[0].agent.prompt, /FIX CYCLE A2/)
  const re = dispatches(ex, 'reviewer-a2:aaaaaaaa')
  assert.equal(re.length, 1)
  assert.ok(re[0].agent.prompt.includes('RE-REVIEW A2'), 'the re-review prompt carries RE-REVIEW A2')
  assert.equal(dispatches(ex, 'reviewer-a1').length, 0, 'no reviewer-a1')
  const at = (a) => ex.all.indexOf(a)
  assert.ok(at(dispatches(ex, 'implementer-a1:aaaaaaaa')[0]) < at(fix[0]) && at(fix[0]) < at(re[0]))
  assert.equal(decidesOf(ex, 'review-outcome').length, 2, 'the Fail and the re-review verdict')
})
const ROUTE_SWEEP_B = [{ kind: 'docs', grep: 'g', hits: 1, disposed: 1, unowned: ['docs/b.md'] }]

test('O1a: one route step can apply (amendment:aaaaaaaa) and one it cannot (amendment:cccccccc): the routes decision report lists only docs/b.md, the [routed, stop] wait stays, and aaaaaaaa still gets its planner-a1 and implementer-a1', () => {
  const routes = [{ file: 'docs/a.md', owner: 'amendment:aaaaaaaa' }, { file: 'docs/b.md', owner: 'amendment:cccccccc' }]
  const ex = runToDone(routeSetup({ sweepB: ROUTE_SWEEP_B, routes }))
  const reports = ex.reports.filter((r) => r.event === 'decision' && /routes:/.test(r.text))
  assert.equal(reports.length, 1, 'one routes decision report')
  assert.ok(reports[0].text.includes('docs/b.md -> amendment:cccccccc'), reports[0].text)
  assert.equal(reports[0].text.includes('docs/a.md'), false, 'the applied route is not listed: ' + reports[0].text)
  assert.equal(reports[0].text.includes('amendment:aaaaaaaa'), false, 'the applied owner is not listed: ' + reports[0].text)
  const waits = waitsOf(ex, /\/routes-wait\.json$/)
  assert.equal(waits.length, 1, 'the unapplied route keeps the wait')
  assert.deepEqual(waits[0].accept, ['routed', 'stop'])
  const planner = dispatches(ex, 'planner-a1:aaaaaaaa')
  const impl = dispatches(ex, 'implementer-a1:aaaaaaaa')
  assert.equal(planner.length, 1, 'the applied target still gets planner-a1')
  assert.equal(impl.length, 1, 'and implementer-a1')
  assert.ok(planner[0].agent.prompt.includes('carry-in-route-aaaaaaaa'), 'its prompt names the routed key')
  const keys = carryRouteOps(ex).map((o) => o.key)
  assert.deepEqual(keys, ['carry-in-route-aaaaaaaa'], 'only the applied route is written')
  assert.equal(dispatches(ex, 'planner-a1:cccccccc').length, 0, 'the non-member owner is dispatched nothing')
})

test('O1b: two hit items (aaaaaaaa docs/a.md, bbbbbbbb docs/b.md) whose files route to one target aaaaaaaa: one atomic notes_write carries both carry-in-route keys, and the target gets a single planner-a1 naming both', () => {
  const routes = [{ file: 'docs/a.md', owner: 'amendment:aaaaaaaa' }, { file: 'docs/b.md', owner: 'amendment:aaaaaaaa' }]
  const ex = runToDone(routeSetup({ sweepB: ROUTE_SWEEP_B, routes }))
  const writes = ex.all.filter(isCarryRouteWrite)
  assert.equal(writes.length, 1, 'one notes_write action for the target')
  assert.equal((writes[0].args || {}).atomic, true, 'atomic inside the call args')
  const ops = opsOf(writes[0])
  // the order of the two keys is not pinned: the task-scope says only `first-hit order` and defines no hit enumeration
  assert.deepEqual(ops.map((o) => o.key).sort(), ['carry-in-route-aaaaaaaa', 'carry-in-route-bbbbbbbb'], 'one upsert per hit item')
  for (const o of ops) {
    assert.equal(o.op, 'upsert')
    assert.ok(String(o.itemId).startsWith('aaaaaaaa'), String(o.itemId))
    assert.equal(o.role, 'queue')
    assert.equal(o.expectedVersion, 0)
    assert.ok(o.body.includes('A1'), o.body)
  }
  const byKey = (k) => ops.find((o) => o.key === k)
  assert.ok(byKey('carry-in-route-aaaaaaaa').body.includes('docs/a.md'), byKey('carry-in-route-aaaaaaaa').body)
  assert.ok(byKey('carry-in-route-bbbbbbbb').body.includes('docs/b.md'), byKey('carry-in-route-bbbbbbbb').body)
  assert.equal(byKey('carry-in-route-aaaaaaaa').body.includes('docs/b.md'), false, 'a hit note names only its own files')
  assert.equal(byKey('carry-in-route-bbbbbbbb').body.includes('docs/a.md'), false, 'a hit note names only its own files')
  assert.match(norm(writes[0].tokenFile || ''), /\/tokens\/coordinator\.token$/, 'under the run token')
  const planner = dispatches(ex, 'planner-a1:aaaaaaaa')
  assert.equal(planner.length, 1, 'one planner-a1 for the target')
  assert.ok(planner[0].agent.prompt.includes('carry-in-route-aaaaaaaa'), 'names the first key')
  assert.ok(planner[0].agent.prompt.includes('carry-in-route-bbbbbbbb'), 'and the second key')
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 1)
  assert.equal(waitsOf(ex, /routes-wait/).length, 0, 'no routes wait')
  assert.equal(ex.reports.some((r) => r.event === 'decision' && /routes:/.test(r.text)), false, 'no routes decision report')
})

// ---- the red-proof decide fires only for orchestrator work (redProofShapesWithoutOrchestrator) ----
const NO_TURN = (b) => { b.args.project.redProofShapesWithoutOrchestrator = ['seat-proved', 'none'] }
const ORCH_VERIFY = (b) => { b.args.project.verify = [{ name: 'suite', command: 'run suite', seats: ['orchestrator'] }] }
const redProofDecides = (ex) => decidesOf(ex, 'red-proof')

test('red-proof budget: a listed shape (exact or `<entry>: <category>`) with no orchestrator commands asks no red-proof decide; the run still finishes', () => {
  for (const shape of ['seat-proved', 'none: docs only']) {
    const ex = runToDone({ shape, mutatePlan: NO_TURN })
    assert.equal(redProofDecides(ex).length, 0, shape)
    const v = ex.readState().postRun.verify
    assert.ok(v.items.every((it) => it.redProof.shape === shape && it.redProof.orchestratorTurn === false), 'the shape stays recorded')
  }
})

test('red-proof budget: the same shape with orchestrator verify commands still asks the decide, carrying the shape and commands', () => {
  const ex = runToDone({ shape: 'seat-proved', mutatePlan: both(NO_TURN, ORCH_VERIFY) })
  const d = redProofDecides(ex)
  assert.equal(d.length, 1)
  assert.deepEqual(d[0].inputs.items.map((i) => i.shape), ['seat-proved', 'seat-proved'])
  assert.ok(d[0].inputs.items.every((i) => i.commands.length === 1))
})

test('red-proof budget: an unlisted shape asks the decide, and with no list at all every shape does (unchanged behaviour)', () => {
  assert.equal(redProofDecides(runToDone({ shape: 'revert the fix', mutatePlan: NO_TURN })).length, 1)
  assert.equal(redProofDecides(runToDone({ shape: 'seat-proved' })).length, 1)
})

test('red-proof budget: after a ruling-needed fix cycle a listed shape asks no red-proof-a<n> decide; an unlisted one does', () => {
  const onFailStop = (b) => { b.meta.review = { ...(b.meta.review || {}), onFail: 'stop' } }
  const opts = (shape, extra) => fixCycleOpts({
    shape,
    mutatePlan: both(onFailStop, ...extra),
    reviewOutcomes: [{ ...FAIL_B1(), class: 'ruling-needed' }, PASS_O2()],
    failOption: 'ruling-needed',
  })
  const cycleDecides = (ex) => redProofDecides(ex).filter((a) => /red-proof-a\d+/.test(norm(a.saveAs)))
  const skipped = runToDone(opts('seat-proved', [NO_TURN]))
  assert.equal(dispatches(skipped, 'planner-a1:aaaaaaaa').length, 1, 'the ruling cycle ran')
  assert.equal(cycleDecides(skipped).length, 0)
  assert.equal(skipped.readState().postRun.items.aaaaaaaa.status === 'stopped', false, 'the item is not stopped')
  const asked = runToDone(opts('revert the fix', [NO_TURN]))
  assert.equal(cycleDecides(asked).length, 1)
})

test('red-proof budget: an orchestrator verify entry whose appliesTo matches a file of the item\'s tagged commit asks the decide; one that matches none asks no decide', () => {
  const commitB = (repo) => {
    mkdirSync(join(repo, 'src'), { recursive: true })
    writeFileSync(join(repo, 'src', 'bbbbbbbb.js'), 'x')
    gitIn(repo, ['add', 'src/bbbbbbbb.js'])
    return gitIn(repo, ['commit', '-q', '-m', 'feat: b [bbbbbbbb]', '-m', 'Seat: implementer'])
  }
  const scoped = (patterns) => (b) => { b.args.project.verify = [{ name: 'suite', command: 'run suite', seats: ['orchestrator'], appliesTo: patterns }] }
  const run = (patterns) => runToDone({ shape: 'seat-proved', headRepo: true, baseFromRepo: true, commitB, mutatePlan: both(NO_TURN, scoped(patterns)) })
  const matching = run(['src/**'])
  const d = redProofDecides(matching)
  assert.equal(d.length, 1, 'the matching entry is orchestrator work')
  assert.deepEqual(d[0].inputs.items.map((i) => i.short), ['bbbbbbbb'], 'only the item whose commit matched is asked')
  assert.deepEqual(d[0].inputs.items[0].commands.map((c) => c.name), ['suite'])
  const other = run(['docs/**'])
  assert.equal(redProofDecides(other).length, 0, 'no item matched the entry, so no decide')
  assert.ok(other.readState().postRun.verify.items.every((it) => it.redProof.commands.length === 0))
})
const FAIL_MECH = (seat = 'implementer') => ({ verdict: 'fail', blocking: ['B1'], observations: [], class: 'mechanical', reason: 'B1 pins its fix', fixSeat: seat, fixObservations: [] })
const assignsOf = (ex, seat) => ex.all.filter((a) => hasOp(a, 'runs_write', 'assign') && opsOf(a).some((o) => o.op === 'assign' && o.seat === seat && String(o.itemId).startsWith('aaaaaaaa')))

// =============================================================================================
// Item c6d76e29: an observation fix seats the seat the triage names, and a fix that goes beyond
// the finding gets a re-review. Scenario ids OF-S1..OF-S9 are the item's frozen `test-plan` S1-S9
// (prefixed here because S1-S17 name an earlier item's scenarios in this file; S10 is in
// observation-triage-docs.test.mjs, S11 is the second half of OF-S2). Oracles: rule
// orchestration-discipline point 2 (R), the method text of review-outcome.md at 793acd257^ (H) and the
// item's task-scope acceptance criteria (T). BLIND test author: no implementation source was opened.
// =============================================================================================
test('OF-S1 (AC1): an observation fix with fixSeat test-author seats test-author-a1 after a test-author assign, names the observation, and seats no implementer-a1', () => {
  const ex = runToDone(obsOpts({ testAuthorStage: true, reviewOutcomes: [OBS('test-author')] }))
  const fix = dispatches(ex, 'test-author-a1:aaaaaaaa')
  assert.equal(fix.length, 1)
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 0)
  const outcomeAt = ex.all.indexOf(decidesOf(ex, 'review-outcome')[0])
  const assign = assignsOf(ex, 'test-author').find((a) => ex.all.indexOf(a) > outcomeAt)
  assert.ok(assign, 'a test-author assign follows the verdict')
  assert.ok(ex.all.indexOf(assign) < ex.all.indexOf(fix[0]), 'the assign precedes the dispatch')
  assert.ok(fix[0].agent.prompt.includes('O1'), 'the prompt names the observation')
  assert.equal(ex.readState().phase, 'closed')
})

test('OF-S2 (AC2, S11): no fixSeat seats implementer-a1 even when a test-author stage exists; an empty fixObservations seats no fix seat and asks no observation-fix', () => {
  const ex = runToDone(obsOpts({ testAuthorStage: true, reviewOutcomes: [OBS(undefined)] }))
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 1)
  assert.equal(dispatches(ex, 'test-author-a1:aaaaaaaa').length, 0)
  const none = runToDone(obsOpts({ testAuthorStage: true, reviewOutcomes: [{ verdict: 'pass-with-observations', blocking: [], observations: ['O1'], fixSeat: 'test-author', fixObservations: [] }], dispositionLines: ['O1: accepted: noted'] }))
  assert.equal(dispatches(none, 'implementer-a1').length + dispatches(none, 'test-author-a1').length, 0, 'no fix seat for an empty fixObservations')
  assert.equal(decidesOf(none, 'observation-fix').length, 0)
})

test('OF-S3 (AC3): fixSeat test-author on an item without a test-author stage is a bad judgement (0024: inputs.fixSeats): asked again, then the item stops, seating nothing', () => {
  const ex = runToDone(obsOpts({ reviewOutcomes: [OBS('test-author')] }))
  assert.equal(dispatches(ex, 'test-author-a1').length + dispatches(ex, 'implementer-a1').length, 0)
  assert.equal(decidesOf(ex, 'observation-fix').length, 0)
  const asks = decidesOf(ex, 'review-outcome')
  assert.deepEqual(asks[0].inputs.fixSeats, ['implementer'])
  assert.ok(JSON.stringify(asks).includes('fixSeat: test-author is not a fix seat of aaaaaaaa (implementer)'), JSON.stringify(asks))
})

test('OF-S4 (AC4, AC5): after the fix seat answers, one observation-fix decide carries the findings, a base and the worktree; false seats no reviewer and the dispositions carry the fixed id', () => {
  const ex = runToDone(obsOpts({ reviewOutcomes: [OBS('implementer')], observationFixes: [{ beyondFinding: false }] }))
  const asks = decidesOf(ex, 'observation-fix')
  assert.equal(asks.length, 1)
  assert.ok(norm(asks[0].method).endsWith('/methods/observation-fix.md'))
  const fix = dispatches(ex, 'implementer-a1:aaaaaaaa')
  assert.equal(fix.length, 1)
  assert.ok(ex.all.indexOf(fix[0]) < ex.all.indexOf(asks[0]), 'the decide follows the fix dispatch')
  assert.deepEqual(asks[0].inputs.findings, ['O1'])
  assert.ok(String(asks[0].inputs.base).startsWith(ex.heads[0].slice(0, 8)), 'base is the HEAD the reviewer judged: ' + asks[0].inputs.base)
  assert.equal(asks[0].inputs.short, 'aaaaaaaa')
  assert.equal(asks[0].inputs.cycle, 1)
  assert.equal(norm(asks[0].inputs.worktree), norm(ex.repo))
  assert.equal(dispatches(ex, 'reviewer-a1').length, 0)
  assert.equal(decidesOf(ex, 'review-outcome').length, 1)
  const disp = decidesOf(ex, 'dispositions')
  assert.equal(disp.length, 1)
  assert.ok(JSON.stringify(disp[0].inputs.fixed).includes('O1'), JSON.stringify(disp[0].inputs))
  assert.equal(ex.readState().phase, 'closed')
})

test('OF-S5 (AC6): beyondFinding true seats reviewer-a1 with exactly one RE-REVIEW line naming the previous reviewer HEAD and the fixed observations, then a second review-outcome', () => {
  const ex = runToDone(obsOpts({ reviewOutcomes: [OBS('implementer'), PASS_NONE()], observationFixes: [{ beyondFinding: true, reason: 'changes an output' }] }))
  const fix = dispatches(ex, 'implementer-a1:aaaaaaaa')
  const re = dispatches(ex, 'reviewer-a1:aaaaaaaa')
  assert.equal(fix.length, 1)
  assert.equal(re.length, 1)
  const [first, second] = decidesOf(ex, 'review-outcome')
  const ask = decidesOf(ex, 'observation-fix')
  assert.equal(ask.length, 1)
  assert.ok(second, 'a second review-outcome')
  const at = (a) => ex.all.indexOf(a)
  assert.ok(at(first) < at(fix[0]) && at(fix[0]) < at(ask[0]) && at(ask[0]) < at(re[0]) && at(re[0]) < at(second), 'verdict, fix, judgement, re-review, second verdict')
  const lines = promptLines(re[0], 'RE-REVIEW')
  assert.equal(lines.length, 1)
  assert.ok(lines[0].includes('RE-REVIEW A1'), lines[0])
  assert.ok(lines[0].includes(ex.heads[0].slice(0, 8)), lines[0])
  assert.ok(!lines[0].includes(ex.heads[1].slice(0, 8)), 'never the HEAD after the fix: ' + lines[0])
  assert.ok(lines[0].includes('fixed observations'), lines[0])
  assert.ok(lines[0].includes('O1'), lines[0])
  assert.ok(lines[0].includes('and any related fix in that diff.'), lines[0])
  assert.equal(ex.readState().phase, 'closed')
})

test('OF-S6 (AC7): after a re-review Pass with a new observation the dispositions findings carry the ids of both cycles and fixed keeps the earlier-cycle id', () => {
  const ex = runToDone(obsOpts({
    reviewOutcomes: [OBS('implementer'), { verdict: 'pass-with-observations', blocking: [], observations: ['O2'], fixObservations: [] }],
    observationFixes: [{ beyondFinding: true }], dispositionLines: ['O1: fixed abc1234', 'O2: accepted: noted'],
  }))
  const disp = decidesOf(ex, 'dispositions')
  assert.equal(disp.length, 1)
  const findings = JSON.stringify(disp[0].inputs.findings)
  assert.ok(findings.includes('O1') && findings.includes('O2'), findings)
  assert.ok(JSON.stringify(disp[0].inputs.fixed).includes('O1'), JSON.stringify(disp[0].inputs))
  assert.equal(disp[0].reason, undefined, 'the complete register is accepted at the first ask')
})

test('OF-S7 (AC7): a mechanical Fail after an observation re-review runs implementer-a2 then reviewer-a2 whose RE-REVIEW A2 line names B1 and not the fixed observations', () => {
  const ex = runToDone(obsOpts({
    reviewOutcomes: [OBS('implementer'), FAIL_MECH(), PASS_NONE()], observationFixes: [{ beyondFinding: true }], dispositionLines: ['O1: fixed abc1234', 'B1: fixed abc1234'],
  }))
  const fix2 = dispatches(ex, 'implementer-a2:aaaaaaaa')
  const re2 = dispatches(ex, 'reviewer-a2:aaaaaaaa')
  assert.equal(fix2.length, 1)
  assert.equal(re2.length, 1)
  assert.ok(ex.all.indexOf(fix2[0]) < ex.all.indexOf(re2[0]))
  const lines = promptLines(re2[0], 'RE-REVIEW')
  assert.equal(lines.length, 1)
  assert.ok(lines[0].includes('RE-REVIEW A2'), lines[0])
  assert.ok(lines[0].includes('B1'), lines[0])
  assert.ok(!lines[0].includes('fixed observations'), lines[0])
  assert.equal(decidesOf(ex, 'observation-fix').length, 1, 'a Fail fix is not judged for beyondFinding')
})

test('OF-S8 (AC8): a bad observation-fix answer is re-asked once with a reason and then accepted; a second bad one stops the item with no reviewer', () => {
  const once = runToDone(obsOpts({ reviewOutcomes: [OBS('implementer')], badDecide: { 'observation-fix': { beyondFinding: 'yes' }, times: 1 } }))
  const asks = decidesOf(once, 'observation-fix')
  assert.equal(asks.length, 2)
  assert.equal(asks[0].reason, undefined)
  assert.equal(typeof asks[1].reason, 'string')
  assert.ok(asks[1].reason.length > 0)
  assert.equal(decidesOf(once, 'dispositions').length, 1, 'the good second answer proceeds')
  const twice = runToDone(obsOpts({ reviewOutcomes: [OBS('implementer')], badDecide: { 'observation-fix': { beyondFinding: 'yes' }, times: 2 } }))
  assert.equal(decidesOf(twice, 'observation-fix').length, 2, 'never a third ask')
  assert.equal(dispatches(twice, 'reviewer-a1').length, 0)
  assert.ok(stoppedText(twice).includes('observation-fix judgement invalid twice'), stoppedText(twice))
})

test('OF-S9 (AC9): observation-fix is a decide kind whose schema requires beyondFinding and types it boolean', () => {
  assert.ok(DECIDE_KINDS.includes('observation-fix'))
  assert.deepEqual(DECIDE_SCHEMAS['observation-fix'].required, ['beyondFinding'])
  assert.equal(DECIDE_SCHEMAS['observation-fix'].properties.beyondFinding.type, 'boolean')
})

test('OF probe: a second observation cycle seats implementer-a2 and asks a second observation-fix', () => {
  const ex = runToDone(obsOpts({
    reviewOutcomes: [OBS('implementer'), OBS('implementer', ['O2']), PASS_NONE()],
    observationFixes: [{ beyondFinding: true }, { beyondFinding: false }], dispositionLines: ['O1: fixed abc1234', 'O2: fixed abc1234'],
  }))
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 1)
  assert.equal(dispatches(ex, 'implementer-a2:aaaaaaaa').length, 1)
  assert.equal(decidesOf(ex, 'observation-fix').length, 2)
  assert.equal(dispatches(ex, 'reviewer-a2').length, 0, 'the second judgement was false')
})

test('OF probe: fixSeat test-author on a mechanical Fail still seats test-author-a1 then reviewer-a1 and asks no observation-fix', () => {
  const ex = runToDone(obsOpts({ testAuthorStage: true, reviewOutcomes: [FAIL_MECH('test-author'), PASS_NONE()], dispositionLines: ['B1: fixed abc1234'] }))
  assert.equal(dispatches(ex, 'test-author-a1:aaaaaaaa').length, 1)
  assert.equal(dispatches(ex, 'reviewer-a1:aaaaaaaa').length, 1)
  assert.equal(decidesOf(ex, 'observation-fix').length, 0)
})
