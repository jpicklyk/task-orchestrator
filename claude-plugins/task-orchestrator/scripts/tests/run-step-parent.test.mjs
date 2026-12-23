// run-step-parent.test.mjs - part of the `step` tests; the shared harness is run-step-harness.mjs.

import '../../hooks/tests/hermetic-home.mjs'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  B, norm, isTool, opsOf, hasOp, transitionsOf, ORCH_OWNS_TRACKING, Executor, runToDone, DECIDE_SETUPS, FAIL_B1, PASS_O2, GOOD_LINES, fixCycleOpts, dispatches, decidesOf, errorAnswer, mergeFlow, PARENT, P8, withParent, partialFailure, closedText, decisionTexts, waitsOf, parentFault, provenanceWrites, lastProvenanceBody,
} from './run-step-harness.mjs'

const savedAnswer = (ex, name) => JSON.parse(readFileSync(join(ex.runDir, 'step', name + '.json'), 'utf8'))
const parentWrites = (ex, key) => ex.calls.filter((a) => hasOp(a, 'notes_write', 'upsert') && opsOf(a).some((o) => o.key === key && String(o.itemId) === PARENT))

test('AC2: run_paused on the notified update and, separately, on the advance element copies the answer to paused.json and sends one paused report; no assign or dispatch follows', () => {
  const advancePaused = (a) => (isTool(a, 'advance') ? partialFailure('run_paused') : undefined)
  for (const [name, opts, saved] of [
    ['notified update', { pausedOn: true, reviewItems: ['aaaaaaaa'] }, 'notified'],
    ['advance element', { fault: advancePaused, reviewItems: ['aaaaaaaa'] }, 'advance'],
  ]) {
    const ex = runToDone(opts)
    assert.deepEqual(JSON.parse(readFileSync(join(ex.runDir, 'paused.json'), 'utf8')), savedAnswer(ex, saved), `${name}: paused.json is the saved answer`)
    assert.equal(ex.reports.filter((r) => r.event === 'paused').length, 1, `${name}: exactly one paused report`)
    const after = ex.all.slice(ex.all.findIndex((a) => a.kind === 'report' && a.event === 'paused') + 1)
    assert.ok(!after.some((a) => hasOp(a, 'runs_write', 'assign') || a.kind === 'dispatch'), `${name}: no assign or dispatch after the pause`)
  }
})

test('AC3: a close-retry answer outside accept is asked again as .r1 with a reason, and the step does not move on', () => {
  let refused = 0
  const fault = (a) => (hasOp(a, 'runs_write', 'close') && refused++ < 1 ? partialFailure('forbidden') : undefined)
  const waitText = (a) => (/close-retry\.json$/.test(norm(a.saveAs)) ? 'perhaps' : undefined)
  const ex = new Executor({ fault, waitText })
  let res = ex.run({ until: (batch) => batch.some((a) => hasOp(a, 'runs_write', 'close')) })
  res = ex.advance(res)
  assert.match(norm(res.out.actions.at(-1).saveAs), /\/close-retry\.json$/)
  res = ex.advance(res)
  assert.equal(res.code, 0, res.stderr)
  const again = res.out.actions.at(-1)
  assert.equal(again.kind, 'wait')
  assert.match(norm(again.saveAs), /\/close-retry\.r1\.json$/)
  assert.equal(typeof again.reason, 'string')
  assert.ok(!res.out.actions.some((a) => hasOp(a, 'runs_write', 'close')), 'no close is sent on a word outside accept')
  res = ex.advance(res)
  assert.ok(res.out.actions.some((a) => hasOp(a, 'runs_write', 'close')), 'the accepted answer moves on')
})

test('AC4 (8934e6dd): onFail stop raises a decision and reads its answer: mechanical-implementer dispatches implementer-a1 only, stop ends the item with no fix dispatch, ruling-needed dispatches planner-a1; a wait word outside accept is asked again', () => {
  const onFailStop = (b) => { b.meta.review = { ...(b.meta.review || {}), onFail: 'stop' } }
  const opts = (option) => fixCycleOpts({
    mutatePlan: onFailStop,
    reviewOutcomes: [{ ...FAIL_B1(), class: 'ruling-needed' }, PASS_O2()],
    failOption: option,
  })
  const mech = runToDone(opts('mechanical-implementer'))
  assert.equal(dispatches(mech, 'implementer-a1:aaaaaaaa').length, 1, 'mechanical runs the fix seat')
  assert.equal(dispatches(mech, 'planner-a1').length, 0, 'though the judged class was ruling-needed')
  const stopped = runToDone(opts('stop'))
  assert.equal(dispatches(stopped, 'implementer-a1').length + dispatches(stopped, 'planner-a1').length, 0, 'stop dispatches no fix seat')
  assert.match(JSON.stringify(stopped.readState().postRun.items.aaaaaaaa), /review fail stopped by ruling/)
  const ruled = runToDone(opts('ruling-needed'))
  assert.equal(dispatches(ruled, 'planner-a1:aaaaaaaa').length, 1, 'ruling-needed runs the ruling cycle')
  let asked = 0
  const reask = runToDone({ ...opts('mechanical-implementer'), waitText: (a) => (/\/aaaaaaaa\/fail-answered-0-0\.json$/.test(norm(a.saveAs)) && asked++ < 1 ? 'dunno' : undefined) })
  assert.equal(waitsOf(reask, /\/aaaaaaaa\/fail-answered-0-0\.r1\.json$/).length, 1, 'a word outside accept is asked again as .r1')
  assert.equal(dispatches(reask, 'implementer-a1:aaaaaaaa').length, 1)
})

test('0025: under onFail stop an answer that changes the class records its rationale as the reason (else ruled <class> by decision); one that keeps it keeps the judged reason', () => {
  const onFailStop = (b) => { b.meta.review = { ...(b.meta.review || {}), onFail: 'stop' } }
  const run = (option, failRationale) => runToDone(fixCycleOpts({
    mutatePlan: onFailStop, delegationMetadata: true,
    reviewOutcomes: [{ ...FAIL_B1(), class: 'ruling-needed', reason: 'B1 changes an oracle' }, PASS_O2()],
    failOption: option, failRationale,
  }))
  const failLine = (ex) => lastProvenanceBody(ex, 'aaaaaaaa').split(/\r?\n/).find((l) => l.startsWith('review-fail='))
  const changed = run('mechanical-implementer', 'the fix is pinned')
  assert.match(failLine(changed), / class=mechanical ruled-by=orchestrator fix-seats=implementer-a1 .* reason=the%20fix%20is%20pinned$/)
  assert.match(failLine(run('mechanical-implementer')), / class=mechanical .* reason=ruled%20mechanical%20by%20decision$/)
  const kept = run('ruling-needed')
  assert.match(failLine(kept), / class=ruling-needed ruled-by=planner .* reason=B1%20changes%20an%20oracle$/)
})

test('0025: a resumed item (no planner stage) whose type declares a planner seat: that seat rules the ruling-needed Fail as planner-a<n>, no decision', () => {
  const resumed = (b) => b.args.items.forEach((it) => { it.stages = it.stages.filter((st) => st.seat !== 'planner') })
  const ex = runToDone(fixCycleOpts({
    mutatePlan: resumed, delegationMetadata: true,
    reviewOutcomes: [{ ...FAIL_B1(), class: 'ruling-needed', reason: 'B1 changes an oracle' }, PASS_O2()],
  }))
  const planner = dispatches(ex, 'planner-a1:aaaaaaaa')
  assert.equal(planner.length, 1)
  assert.equal(planner[0].agent.model, 'opus')
  assert.equal(planner[0].agent.effort, 'high')
  assert.ok(ex.all.indexOf(planner[0]) < ex.all.indexOf(dispatches(ex, 'implementer-a1:aaaaaaaa')[0]))
  assert.equal(waitsOf(ex, /\/aaaaaaaa\/amended-0\.json$/).length, 0, 'no orchestrator ruling is asked')
  const fail = lastProvenanceBody(ex, 'aaaaaaaa').split(/\r?\n/).find((l) => l.startsWith('review-fail='))
  assert.match(fail, / class=ruling-needed ruled-by=planner fix-seats=planner-a1,implementer-a1 /)
})

test('AC5: a ruling-needed Fail on an item whose type declares no planner seat reports a decision and waits [amended, stop]; amended runs the fix seat then a re-review, stop ends the item', () => {
  const noPlanner = (b) => b.args.items.forEach((it) => { it.stages = it.stages.filter((st) => st.seat !== 'planner') })
  const opts = (text) => ({
    reviewItems: ['aaaaaaaa'], headRepo: true, mutatePlan: noPlanner, noPlannerSeat: true,
    reviewOutcomes: [{ ...FAIL_B1(), class: 'ruling-needed' }, PASS_O2()], dispositionLines: GOOD_LINES(),
    waitText: (a) => (/\/aaaaaaaa\/amended-0\.json$/.test(norm(a.saveAs)) ? text : undefined),
  })
  const ex = runToDone(opts('amended'))
  const wait = waitsOf(ex, /\/aaaaaaaa\/amended-0\.json$/)[0]
  assert.deepEqual(wait.accept, ['amended', 'stop'])
  assert.ok(decisionTexts(ex).some((t) => /needs: the orchestrator rules fail A1 of aaaaaaaa \(no planner seat\): write amendment A1, then answer amended/.test(t)))
  // Record 0025: no planner-a<n> seat is dispatched for a planner the item does not declare.
  assert.equal(dispatches(ex, 'planner-a1').length, 0)
  const at = (a) => ex.all.indexOf(a)
  const fix = dispatches(ex, 'implementer-a1:aaaaaaaa')
  const re = dispatches(ex, 'reviewer-a1:aaaaaaaa')
  assert.equal(fix.length, 1)
  assert.equal(re.length, 1)
  assert.ok(at(wait) < at(fix[0]) && at(fix[0]) < at(re[0]))
  assert.notEqual(ex.readState().postRun.items.aaaaaaaa.status, 'stopped')
  const stop = runToDone(opts('stop'))
  assert.equal(dispatches(stop, 'implementer-a1').length, 0)
  assert.equal(stop.readState().phase, 'closed')
  assert.match(JSON.stringify(stop.readState().postRun.items.aaaaaaaa), /stopped by ruling/)
})

test('0025: a mechanical Fail is recorded in the item delegation-metadata as a review-fail line: class, reason, ruled-by orchestrator, its fix seat', () => {
  const ex = runToDone(fixCycleOpts({ delegationMetadata: true }))
  const asks = decidesOf(ex, 'review-outcome')
  assert.deepEqual(asks[0].inputs.fixSeats, ['implementer'])
  const body = lastProvenanceBody(ex, 'aaaaaaaa')
  const lines = body.split(/\r?\n/)
  assert.match(lines[0], /^adapter=/)
  const fail = lines.find((l) => l.startsWith('review-fail='))
  assert.equal(fail, `review-fail=A1 class=mechanical ruled-by=orchestrator fix-seats=implementer-a1 run=${ex.bound.args.runId} reason=B1%20pins%20its%20fix`)
  const write = provenanceWrites(ex, 'aaaaaaaa').pop()
  assert.equal(opsOf(write)[0].expectedVersion, 1, 'written under the version it read')
  assert.equal(ex.readState().phase, 'closed')
})

test('0025: a ruling-needed Fail on an item with a planner seat is ruled by that seat; its fix seats are the planner and the work seats', () => {
  const ex = runToDone(fixCycleOpts({ delegationMetadata: true, reviewOutcomes: [{ ...FAIL_B1(), class: 'ruling-needed', reason: 'B1 changes an oracle' }, PASS_O2()] }))
  const fail = lastProvenanceBody(ex, 'aaaaaaaa').split(/\r?\n/).find((l) => l.startsWith('review-fail='))
  assert.equal(fail, `review-fail=A1 class=ruling-needed ruled-by=planner fix-seats=planner-a1,implementer-a1 run=${ex.bound.args.runId} reason=B1%20changes%20an%20oracle`)
})

test('0025: a Fail without a reason is a bad review-outcome judgement, asked again with the reason named', () => {
  const noReason = { ...FAIL_B1() }
  delete noReason.reason
  const ex = runToDone(fixCycleOpts({ reviewOutcomes: [noReason, FAIL_B1(), PASS_O2()] }))
  const asks = decidesOf(ex, 'review-outcome')
  assert.ok(JSON.stringify(asks).includes('reason: a fail states the reason for its class'), JSON.stringify(asks))
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 1)
})

test('AC6: an amendment route reports and waits [routed, stop] before the first reviewer assign; stop ends the hit item; a follow-up route to an existing item waits for nothing', () => {
  const sweep = [{ kind: 'docs', grep: 'g', hits: 1, disposed: 1, unowned: ['docs/a.md'] }]
  const ex = runToDone({ reviewItems: ['aaaaaaaa'], sweepA: sweep, routeOwner: 'amendment:cccccccc' })
  const wait = waitsOf(ex, /\/routes-wait\.json$/)[0]
  assert.ok(wait, 'the routes wait is emitted')
  assert.deepEqual(wait.accept, ['routed', 'stop'])
  const report = ex.reports.find((r) => r.event === 'decision' && /routes: docs\/a\.md -> amendment:cccccccc/.test(r.text))
  assert.ok(report, 'a decision report lists <file> -> <owner>')
  assert.match(report.text, /needs: the orchestrator applies the routes, then answers routed \(or stop\)/)
  const firstAssign = ex.all.findIndex((a) => hasOp(a, 'runs_write', 'assign') && opsOf(a).some((o) => o.seat === 'reviewer'))
  assert.ok(ex.all.indexOf(wait) < firstAssign, 'the wait comes before the first reviewer assign')
  const stop = runToDone({ reviewItems: ['aaaaaaaa'], sweepA: sweep, routeOwner: 'amendment:cccccccc', waitText: (a) => (/routes-wait\.json$/.test(norm(a.saveAs)) ? 'stop' : undefined) })
  assert.match(JSON.stringify(stop.readState().postRun.items.aaaaaaaa), /route-unowned stopped by ruling/)
  const follow = runToDone({ reviewItems: ['aaaaaaaa'], sweepA: sweep, routeOwner: `follow-up:${B}` })
  assert.equal(waitsOf(follow, /routes-wait/).length, 0, 'an existing follow-up item needs no wait')
  const missing = runToDone({ reviewItems: ['aaaaaaaa'], sweepA: sweep, routeOwner: 'follow-up:dddddddd', fault: (a) => (isTool(a, 'items_read') && (a.args || {}).select === 'get' && String((a.args || {}).itemId) === 'dddddddd' ? errorAnswer('not_found') : undefined) })
  assert.equal(waitsOf(missing, /routes-wait\.json$/).length, 1, 'a follow-up that does not exist waits')
})

test('AC7: tokens/ is gone after done', () => {
  const ex = runToDone({ reviewItems: ['aaaaaaaa'] })
  const tokensDir = norm(join(ex.runDir, 'tokens')) + '/'
  assert.ok(ex.tokenOuts.some((t) => norm(t.path).startsWith(tokensDir)), 'a token file was written under tokens/ first')
  assert.equal(existsSync(join(ex.runDir, 'tokens')), false)
  assert.equal(ex.readState().phase, 'closed')
})

test('AC8: an advance answer with a seat-blocked and a gate-blocked cascade yields one decision report naming both ids and the missing keys', () => {
  const fault = (a) => (isTool(a, 'advance')
    ? { ok: true, data: { results: transitionsOf(a).map((t, i) => ({
      ok: true, itemId: t.itemId, previousRole: 'work', newRole: 'terminal', trigger: t.trigger, unblocked: [],
      cascades: i === 0 ? [{ itemId: '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa', applied: false, blocked: 'seat' }, { itemId: '22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb', applied: false, blocked: 'gate', reason: 'missing-notes', missing: [{ key: 'review-checklist' }] }] : [],
    })) } }
    : undefined)
  const ex = runToDone({ fault })
  const hits = ex.reports.filter((r) => r.event === 'notice' && /seat-blocked 11111111/.test(r.text))
  assert.equal(hits.length, 1)
  assert.match(hits[0].text, /gate-blocked 22222222: missing review-checklist/)
  assert.match(norm(hits[0].saveAs), /report-follow-ups\.json$/)
})

test('AC9: provenance.json is written, and with a coordinatorLabel the parent delegation-metadata gets one token-less layer-meters line, replacing an earlier line of the same run', () => {
  const old = (ex) => `layer-meters=coordinator:1/2/3/4 run=${ex.bound.args.runId}`
  const ex = new Executor({
    mutatePlan: withParent, executor: { coordinatorLabel: 'coordinator:aaaaaaaa' },
    fault: parentFault({ bodies: { 'delegation-metadata': (e) => `seats line
${old(e)}
other line` } }),
  })
  assert.equal(ex.run().code, 0)
  const prov = JSON.parse(readFileSync(join(ex.runDir, 'provenance.json'), 'utf8'))
  assert.deepEqual(Object.keys(prov.items).sort(), ['aaaaaaaa', 'bbbbbbbb'])
  assert.equal(prov.layerMeters, `layer-meters=coordinator:unknown run=${ex.bound.args.runId}`)
  const writes = parentWrites(ex, 'delegation-metadata')
  assert.equal(writes.length, 1)
  assert.equal(writes[0].tokenFile, undefined, 'token-less')
  const op = opsOf(writes[0])[0]
  assert.equal(op.expectedVersion, 3)
  const lines = op.body.split('\n')
  assert.deepEqual(lines.filter((l) => l.startsWith('layer-meters=')), [prov.layerMeters], 'the earlier line of the same run is replaced')
  assert.ok(lines.includes('seats line') && lines.includes('other line'))
  const none = runToDone({ mutatePlan: withParent, fault: parentFault({ bodies: {} }) })
  assert.equal(parentWrites(none, 'delegation-metadata').length, 0, 'no coordinator label and no transcript: no line')
  assert.equal(Object.keys(JSON.parse(readFileSync(join(none.runDir, 'provenance.json'), 'utf8'))).includes('layerMeters'), false)
})

test("B1: a refused parent delegation-metadata write is named on the closed report's needs line", () => {
  const refuse = (a) => (hasOp(a, 'notes_write', 'upsert') && opsOf(a).some((o) => o.key === 'delegation-metadata' && String(o.itemId) === PARENT)
    ? partialFailure('forbidden') : undefined)
  const ex = runToDone({
    mutatePlan: withParent, executor: { coordinatorLabel: 'coordinator:aaaaaaaa' },
    fault: parentFault({ bodies: {}, fault: refuse }),
  })
  const needs = closedText(ex).split(String.fromCharCode(10)).find((l) => l.startsWith('needs:')) || ''
  assert.ok(needs.includes(`parent ${P8} delegation-metadata not updated (forbidden)`), closedText(ex))
  assert.notEqual(needs, 'needs: nothing')
  const isParentWrite = (a) => hasOp(a, 'notes_write', 'upsert') && opsOf(a).some((o) => o.key === 'delegation-metadata' && String(o.itemId) === PARENT)
  const write = ex.batches.findIndex((b) => b.some(isParentWrite))
  const report = ex.batches.findIndex((b) => b.some((a) => a.kind === 'report' && a.event === 'closed'))
  assert.ok(write >= 0 && report > write, `the parent write (batch ${write}) comes before the closed report (batch ${report})`)
})

test('AC10: the closed report carries friction: before needs: when the run has friction, and the parent session-tracking Friction line takes it once per run', () => {
  const mutatePlan = (b) => { ORCH_OWNS_TRACKING(b); withParent(b) }
  const ex = runToDone({ mutatePlan, runFriction: 'two seats raced a lock', fault: parentFault({ bodies: { 'session-tracking': 'Outcome: x\nFriction: none\nFollow-ups: y' } }) })
  const lines = closedText(ex).split('\n')
  const at = lines.findIndex((l) => l === 'friction: two seats raced a lock')
  assert.ok(at > 0 && lines[at - 1].startsWith('close:') && lines[at + 1].startsWith('settled:') && lines[at + 2].startsWith('needs:'), closedText(ex))
  const body = opsOf(parentWrites(ex, 'session-tracking')[0])[0].body
  assert.ok(body.includes('Friction: run 8f14e45f: two seats raced a lock') && !body.includes('Friction: none'), body)
  const again = runToDone({ mutatePlan, runFriction: 'two seats raced a lock', fault: parentFault({ bodies: { 'session-tracking': 'Friction: run 8f14e45f: earlier' } }) })
  assert.equal(parentWrites(again, 'session-tracking').length, 0, 'a line already naming this run is left')
  const quiet = runToDone({ mutatePlan, fault: parentFault({ bodies: { 'session-tracking': 'Friction: none' } }) })
  assert.ok(!closedText(quiet).split('\n').some((l) => l.startsWith('friction:')), 'none: no line')
  assert.equal(parentWrites(quiet, 'session-tracking').length, 0)
})

test('AC11: a kept run-wave: line precedes the Review line, which ends the session-tracking body', () => {
  const ex = runToDone({ mutatePlan: ORCH_OWNS_TRACKING, reviewItems: ['aaaaaaaa'], bodies: { 'aaaaaaaa:session-tracking': 'Outcome: old\nrun-wave: r-1 kept' } })
  const body = ex.all.flatMap((a) => (hasOp(a, 'notes_write', 'upsert') ? opsOf(a) : [])).find((o) => o.key === 'session-tracking' && String(o.itemId).startsWith('aaaaaaaa')).body
  const lines = body.split('\n')
  assert.ok(lines.some((l) => l.startsWith('run-wave:')))
  assert.ok(lines.findIndex((l) => l.startsWith('run-wave:')) < lines.findIndex((l) => l.startsWith('Review: pending')))
  assert.ok(lines.at(-1).startsWith('Review: pending'), body)
})

test('AC12 and AC13: the feature reviewer takes model and effort from the parent schema, with no agent key; a second bad dispositions answer reports and completes nothing', () => {
  const ex = runToDone({ mutatePlan: withParent, fault: parentFault({ feature: true, dispatchBySeat: { review: { reviewer: { model: 'opus', effort: 'high' } } } }) })
  const flat = mergeFlow(ex)
  const d = flat.find((a) => a.kind === 'dispatch' && a.agent.description === `reviewer:${P8}`)
  assert.ok(d, 'the feature reviewer is dispatched')
  assert.equal(d.agent.model, 'opus')
  assert.equal(d.agent.effort, 'high')
  assert.equal(d.agent.subagent_type, 'task-orchestrator:reviewer')
  assert.equal('agent' in d.agent, false)
  // 0024: the feature reviewer runs only with a model and an effort, so the bad-dispositions case declares them too.
  const reviewerDispatch = { review: { reviewer: { model: 'opus', effort: 'high' } } }
  const bad = runToDone({ mutatePlan: withParent, fault: parentFault({ feature: true, dispatchBySeat: reviewerDispatch }), badDecide: { dispositions: DECIDE_SETUPS.dispositions.bad, times: 2 } })
  const flat2 = mergeFlow(bad)
  assert.ok(flat2.some((a) => a.kind === 'report' && new RegExp(`feature dispositions of ${P8} invalid twice`).test(a.text)))
  assert.equal(flat2.filter((a) => hasOp(a, 'notes_write', 'upsert') && opsOf(a).some((o) => o.key === 'orchestrator-confirmation')).length, 0)
  assert.ok(!flat2.some((a) => isTool(a, 'advance') && transitionsOf(a).some((t) => t.itemId === PARENT && t.trigger === 'complete')))
  // 0024: with no model or effort for the parent's review seat, no feature reviewer is dispatched and a decision says so.
  const none = mergeFlow(runToDone({ mutatePlan: withParent, fault: parentFault({ feature: true }) }))
  assert.equal(none.some((a) => a.kind === 'dispatch' && a.agent.description === `reviewer:${P8}`), false)
  assert.ok(none.some((a) => a.kind === 'report' && new RegExp(`declare model and effort on the review seat of ${P8}`).test(a.text)))
})
