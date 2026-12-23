// run-step-rulings.test.mjs - part of the `step` tests; the shared harness is run-step-harness.mjs.

import '../../hooks/tests/hermetic-home.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadWaveCore } from '../lib/wave-core.mjs'
import { resultFromState } from '../run-exec-lib.mjs'
import { checkDecide } from '../lib/run-step.mjs'
import {
  SERVER_RUN, A, norm, isTool, hasOp, Executor, runToDone, HANDOFF_LIVE_OWED, MATRIX, deferredOnReread, answerLiveOwed, BG, FAIL_B1, PASS_O2, GOOD_LINES, fixCycleOpts, dispatches, decidesOf, errorAnswer, partialFailure, closedText, waitsOf, lastProvenanceBody, ROUTE_SWEEP, raises, noticesOf, decisionReportsOf, NO_PLANNER,
} from './run-step-harness.mjs'

const ONFAIL_STOP = (b) => { b.meta.review = { ...(b.meta.review || {}), onFail: 'stop' } }

// A run whose item aaaaaaaa has a stopped stage that awaits a decision no seat raised (Step 6), entered at phase notified.
function seedUnraised(ex) {
  const state = JSON.parse(readFileSync(ex.statePath, 'utf8'))
  const result = resultFromState(loadWaveCore(), ex.bound, state)
  const stage = result.items.find((i) => i.short === 'aaaaaaaa').stages.find((s) => s.seat === 'implementer')
  stage.status = 'stopped'
  stage.reason = 'awaiting_decision'
  writeFileSync(join(ex.runDir, 'result.json'), JSON.stringify(result))
  writeFileSync(ex.statePath, JSON.stringify({ ...state, phase: 'notified' }))
  return ex
}

test('8934e6dd D4: a refused close is the orchestrator\'s own decide at close-retry; retry sends the close again, abandon keeps its decision report and ends in done', () => {
  const refuse = () => { let n = 0; return (a) => (hasOp(a, 'runs_write', 'close') && n++ < 1 ? partialFailure('forbidden') : undefined) }
  const retried = runToDone({ executor: BG, fault: refuse(), stepText: () => 'retry' })
  const ask = decidesOf(retried, 'orchestrator-step')[0]
  assert.match(norm(ask.saveAs), /\/close-retry\.json$/)
  assert.equal(ask.inputs.step, 'close')
  assert.deepEqual(ask.inputs.accept, ['retry', 'abandon'])
  assert.equal(ask.inputs.needs, 'the close of run 8f14e45f was refused forbidden; the orchestrator clears the cause, then answers retry (or abandon)')
  assert.equal(waitsOf(retried, /close-retry/).length, 0)
  assert.equal(retried.all.filter((a) => hasOp(a, 'runs_write', 'close')).length, 2, 'retry sends the close again')
  assert.equal(retried.readState().phase, 'closed')
  assert.ok(noticesOf(retried).some((r) => /notice: close 8f14e45f: retry by the orchestrator/.test(r.text)))
  const abandoned = runToDone({ executor: BG, fault: (a) => (hasOp(a, 'runs_write', 'close') ? partialFailure('forbidden') : undefined), stepText: () => 'abandon' })
  assert.notEqual(abandoned.readState().phase, 'closed')
  assert.ok(decisionReportsOf(abandoned).some((r) => /needs: close run 8f14e45f by hand/.test(r.text)), 'the abandon report stays a decision')
})

test('8934e6dd D5: the unraised step asks the orchestrator, then a decision report names the decision it raised', () => {
  const bg = seedUnraised(new Executor({ executor: BG, stepText: () => 'ruled' }))
  assert.equal(bg.run().code, 0)
  const ask = decidesOf(bg, 'orchestrator-step').find((a) => /\/unraised-ruling\.json$/.test(norm(a.saveAs)))
  assert.ok(ask, 'the unraised decide')
  assert.equal(ask.inputs.step, 'unraised')
  assert.deepEqual(ask.inputs.accept, ['ruled'])
  assert.equal(ask.inputs.needs, 'the orchestrator raises the decision for aaaaaaaa, then answers ruled')
  assert.ok(!decisionReportsOf(bg).some((r) => /raises the decision for/.test(r.text)), 'nothing asks the director to rule')
  const names = bg.reports.map((r) => r.event + ':' + norm(r.saveAs).split('/').pop())
  assert.ok(names.indexOf('notice:notice-report-unraised.json') !== -1 && names.indexOf('notice:notice-report-unraised.json') < names.indexOf('decision:report-unraised-raised.json'), names.join(','))
  assert.match(decisionReportsOf(bg).find((r) => /report-unraised-raised/.test(norm(r.saveAs))).text, /needs: answer the decision raised for aaaaaaaa$/)
  assert.match(decisionReportsOf(bg).find((r) => /report-unraised-raised/.test(norm(r.saveAs))).text.split(String.fromCharCode(10))[0], / decision: decision raised for aaaaaaaa$/, 'the headline names the item, since step cannot know the id')
})

test('8934e6dd D6: in the user session the same waits keep their decision report and wait, with the text saying the orchestrator does the step', () => {
  const live = runToDone({ mutatePlan: HANDOFF_LIVE_OWED, reviewItems: ['bbbbbbbb'], bodies: { 'bbbbbbbb:specification': MATRIX }, fault: deferredOnReread, waitText: answerLiveOwed('resolved') })
  assert.ok(decisionReportsOf(live).some((r) => /needs: live-owed bbbbbbbb: the orchestrator runs or defers the open entries, then answers resolved \(or hold: stays in work\)/.test(r.text)), JSON.stringify(live.reports.map((r) => r.text)))
  assert.equal(waitsOf(live, /live-owed-wait/).length, 1)
  assert.equal(decidesOf(live, 'orchestrator-step').length, 0)
  assert.equal(noticesOf(live).length, 0)
  const closeRefused = (() => { let n = 0; return (a) => (hasOp(a, 'runs_write', 'close') && n++ < 1 ? partialFailure('forbidden') : undefined) })()
  const close = runToDone({ fault: closeRefused })
  assert.ok(decisionReportsOf(close).some((r) => /needs: the close of run 8f14e45f was refused forbidden; the orchestrator clears the cause, then answers retry \(or abandon\)/.test(r.text)), JSON.stringify(close.reports.map((r) => r.text)))
  const un = seedUnraised(new Executor())
  assert.equal(un.run().code, 0)
  assert.ok(decisionReportsOf(un).some((r) => /needs: the orchestrator raises the decision for aaaaaaaa, then answers ruled/.test(r.text)))
  assert.equal(waitsOf(un, /unraised-ruling/).length, 1)
})

test('8934e6dd D7: an orchestrator-step answer that is invalid twice takes the stop word of its step: hold, stop, abandon; the unraised step names a gap and goes on', () => {
  const bad = { badDecide: { 'orchestrator-step': { text: 'perhaps' }, times: 2 } }
  const live = runToDone({ executor: BG, bodies: { 'bbbbbbbb:session-tracking': 'Outcome: x\n**Live-owed**: desktop check of the pane' }, ...bad })
  assert.equal(decidesOf(live, 'orchestrator-step').length, 2, 'asked once, asked again once')
  assert.equal(live.readState().postRun.liveOwed.hold, true, 'hold')
  assert.equal(noticesOf(live).length, 0, 'an invalid answer is not announced as done')
  const routes = runToDone({ executor: BG, reviewItems: ['aaaaaaaa'], sweepA: ROUTE_SWEEP, routeOwner: 'amendment:cccccccc', ...bad })
  assert.match(JSON.stringify(routes.readState().postRun.items.aaaaaaaa), /route-unowned: orchestrator answer invalid twice/)
  assert.doesNotMatch(JSON.stringify(routes.readState().postRun.items.aaaaaaaa), /by ruling/, 'no ruling was given')
  const amended = runToDone({
    executor: BG, reviewItems: ['aaaaaaaa'], headRepo: true, mutatePlan: NO_PLANNER, noPlannerSeat: true,
    reviewOutcomes: [{ ...FAIL_B1(), class: 'ruling-needed' }, PASS_O2()], dispositionLines: GOOD_LINES(), ...bad,
  })
  assert.match(JSON.stringify(amended.readState().postRun.items.aaaaaaaa), /ruling-needed fix cycle: orchestrator answer invalid twice/)
  assert.doesNotMatch(JSON.stringify(amended.readState().postRun.items.aaaaaaaa), /by ruling/, 'no ruling was given')
  let n = 0
  const close = runToDone({ executor: BG, fault: (a) => (hasOp(a, 'runs_write', 'close') && n++ < 1 ? partialFailure('forbidden') : undefined), ...bad })
  assert.notEqual(close.readState().phase, 'closed', 'abandon leaves the run open')
  const un = seedUnraised(new Executor({ executor: BG, ...bad }))
  assert.equal(un.run().code, 0)
  assert.equal(un.readState().phase, 'closed')
  assert.match(closedText(un), /needs: .*decision for aaaaaaaa not raised/)
})

test('8934e6dd D8: checkDecide takes an orchestrator-step answer only when its first word, lowercased, is an accept word', () => {
  const inputs = { accept: ['routed', 'stop'] }
  assert.deepEqual(checkDecide('orchestrator-step', inputs, { text: 'routed all of them' }), [])
  assert.deepEqual(checkDecide('orchestrator-step', inputs, { text: 'STOP' }), [])
  assert.deepEqual(checkDecide('orchestrator-step', inputs, { text: 'perhaps' }), ['text: must start with one of: routed, stop'])
  assert.deepEqual(checkDecide('orchestrator-step', inputs, { text: '' }), ['text: must start with one of: routed, stop'])
  assert.ok(checkDecide('orchestrator-step', inputs, {}).length > 0)
  const asked = { items: [{ short: 'bbbbbbbb' }] }
  assert.deepEqual(checkDecide('unowned-writes', asked, { items: [{ short: 'bbbbbbbb', verdict: 'declared', reason: 'named' }] }), [])
  assert.ok(checkDecide('unowned-writes', asked, { items: [{ short: 'bbbbbbbb', verdict: 'declared', reason: ' ' }] }).length > 0, 'declared needs a reason')
  assert.ok(checkDecide('unowned-writes', asked, { items: [] }).length > 0, 'every asked item appears')
  assert.ok(checkDecide('unowned-writes', asked, { items: [{ short: 'bbbbbbbb', verdict: 'maybe', reason: 'x' }] }).length > 0)
})

test('8934e6dd D9: an answer a folder saved under the old wait name still resumes the step, as the orchestrator\'s answer', () => {
  const ex = new Executor({ executor: BG, reviewItems: ['aaaaaaaa'], sweepA: ROUTE_SWEEP, routeOwner: 'amendment:cccccccc' })
  mkdirSync(join(ex.runDir, 'step'), { recursive: true })
  writeFileSync(join(ex.runDir, 'step', 'routes-wait.json'), JSON.stringify({ ok: true, text: 'routed' }))
  assert.equal(ex.run().code, 0)
  assert.equal(decidesOf(ex, 'orchestrator-step').length, 0, 'the saved answer is read, not asked again')
  assert.ok(noticesOf(ex).some((r) => /routes aaaaaaaa: routed by the orchestrator/.test(r.text)))
})

// ---- Change 2: a ruling asked for by a word is a decision on the board ----
const failOpts = (extra = {}) => fixCycleOpts({ mutatePlan: ONFAIL_STOP, reviewOutcomes: [{ ...FAIL_B1(), class: 'ruling-needed' }, PASS_O2()], ...extra })

test('8934e6dd R1: under onFail stop a review fail raises a deviation decision under the run token, reports it, waits, reads it; each option is applied', () => {
  const ex = runToDone(failOpts({ failOption: 'mechanical-implementer', failRationale: 'B1 pins its fix' }))
  assert.equal(ex.raised.length, 1)
  const { op, call } = ex.raised[0]
  assert.match(norm(call.tokenFile), /\/tokens\/coordinator\.token$/)
  assert.equal(op.op, 'raise')
  assert.equal(op.class, 'deviation')
  assert.equal(op.block, false)
  assert.equal(op.dedupeKey, `review-fail-${SERVER_RUN}-aaaaaaaa-0-0`)
  assert.equal(op.itemId, A)
  assert.equal(op.runId, SERVER_RUN)
  assert.ok(ex.bound.args.rootId, 'the plan carries a root')
  assert.equal(op.rootId, ex.bound.args.rootId)
  assert.equal(op.question, 'Review of aaaaaaaa failed (cycle A1), judged ruling-needed. Fix it mechanically, rule a fix cycle, or stop the item?')
  assert.deepEqual(op.options.map((o) => o.key), ['mechanical-implementer', 'ruling-needed', 'stop'])
  assert.ok(op.options.every((o) => o.label && o.consequence))
  assert.equal(op.recommended, 'ruling-needed')
  assert.ok(op.context.length <= 1000 && /B1/.test(op.context), op.context)
  assert.deepEqual(op.links, [{ kind: 'note', ref: `item:${A}#review-checklist` }])
  const report = decisionReportsOf(ex).find((r) => /report-fail-decision-0\.json$/.test(norm(r.saveAs)))
  assert.ok(report, 'the decision report names the raised decision')
  assert.match(report.text, /needs: answer decision dddddddd \(mechanical-<seat>, ruling-needed or stop\) on review fail of aaaaaaaa \(A1\), then send aaaaaaaa$/)
  assert.ok(report.text.split('\n').find((l) => l.startsWith('needs:')).length <= 'needs: '.length + 120)
  assert.equal(report.text.split('\n').find((l) => l.startsWith('decisions:')), 'decisions: dddddddd item aaaaaaaa', 'the block names the raised decision')
  assert.match(report.text.split('\n')[0], /decision: 1 open decision$/)
  const wait = waitsOf(ex, /\/aaaaaaaa\/fail-answered-0-0\.json$/)[0]
  assert.deepEqual(wait.accept, [A, 'aaaaaaaa', 'answered'])
  assert.ok(ex.all.indexOf(report) < ex.all.indexOf(wait))
  assert.deepEqual(ex.reads, ['dddddddd-0000-4000-8000-000000000001'], 'the step reads the decision after the wait')
  assert.equal(waitsOf(ex, /ruling-0/).length, 0, 'no ruling word is asked')
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 1)
  assert.equal(dispatches(ex, 'planner-a1').length, 0)
  const stop = runToDone(failOpts({ failOption: 'stop' }))
  assert.match(JSON.stringify(stop.readState().postRun.items.aaaaaaaa), /review fail stopped by ruling/)
  const ruled = runToDone(failOpts({ failOption: 'ruling-needed' }))
  assert.equal(dispatches(ruled, 'planner-a1:aaaaaaaa').length, 1)
  for (const word of ['aaaaaaaa', 'answered', A.toUpperCase()]) {
    const sent = runToDone(failOpts({ failOption: 'stop', waitText: (a) => (/fail-answered-0-0\.json$/.test(norm(a.saveAs)) ? word : undefined) }))
    assert.match(JSON.stringify(sent.readState().postRun.items.aaaaaaaa), /review fail stopped by ruling/, word)
  }
})

test('8934e6dd R1 (mechanical class): the recommended option is the judged class, mechanical-<fixSeat> for a mechanical fail; every executor raises', () => {
  for (const kind of ['user-session', 'background-agent', 'repl']) {
    const ex = runToDone(fixCycleOpts({ executor: { kind }, mutatePlan: ONFAIL_STOP, failOption: 'mechanical-implementer' }))
    assert.equal(ex.raised.length, 1, kind)
    assert.equal(ex.raised[0].op.recommended, 'mechanical-implementer', kind)
    assert.match(ex.raised[0].op.question, /judged mechanical/)
    assert.ok(decisionReportsOf(ex).some((r) => /answer decision dddddddd/.test(r.text)), kind)
  }
})

test('8934e6dd R2: a decision still open is waited on again under the next names; a withdrawn one is raised anew under the next key', () => {
  const rows = [{ status: 'open' }, { status: 'withdrawn' }, { status: 'acknowledged' }, { status: 'answered', answer: { option: 'mechanical-implementer' } }]
  let reads = 0
  const ex = runToDone(failOpts({ failDecision: () => rows[reads++] }))
  assert.equal(reads, 4)
  assert.deepEqual(ex.raised.map((r) => r.op.dedupeKey), [`review-fail-${SERVER_RUN}-aaaaaaaa-0-0`, `review-fail-${SERVER_RUN}-aaaaaaaa-0-2`])
  assert.deepEqual(waitsOf(ex, /fail-answered-0-\d\.json$/).map((a) => norm(a.saveAs).split('/').pop()), ['fail-answered-0-0.json', 'fail-answered-0-1.json', 'fail-answered-0-2.json', 'fail-answered-0-3.json'])
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 1)
  let seen = 0
  const unknown = runToDone(failOpts({ failDecision: () => (seen++ < 1 ? { status: 'answered', answer: { option: 'maybe' } } : { status: 'answered', answer: { option: 'stop' } }) }))
  assert.equal(unknown.raised.length, 2, 'an option the item does not offer raises anew')
  assert.match(JSON.stringify(unknown.readState().postRun.items.aaaaaaaa), /review fail stopped by ruling/)
})

test('8934e6dd R3: a raise that is refused or unreadable stops the item with the code, with no wait', () => {
  const refused = runToDone(failOpts({ fault: (a) => (hasOp(a, 'decisions_write', 'raise') ? errorAnswer('forbidden') : undefined) }))
  assert.match(JSON.stringify(refused.readState().postRun.items.aaaaaaaa), /review fail decision not raised \(forbidden\)/)
  assert.equal(waitsOf(refused, /fail-answered/).length, 0)
  const unreadable = runToDone(failOpts({ fault: (a) => (isTool(a, 'decisions_read') ? errorAnswer('forbidden') : undefined) }))
  assert.match(JSON.stringify(unreadable.readState().postRun.items.aaaaaaaa), /review fail decision unreadable \(forbidden\)/)
})

test('8934e6dd R4: a folder that saved a ruling-0 answer keeps today\'s ask path: no raise, the saved word is applied', () => {
  const ex = new Executor(failOpts())
  mkdirSync(join(ex.runDir, 'step', 'aaaaaaaa'), { recursive: true })
  writeFileSync(join(ex.runDir, 'step', 'aaaaaaaa', 'ruling-0.json'), JSON.stringify({ ok: true, text: 'mechanical' }))
  assert.equal(ex.run().code, 0)
  assert.equal(ex.raised.length, 0, 'no decision is raised')
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 1)
  assert.equal(dispatches(ex, 'planner-a1').length, 0)
})

test('8934e6dd R4 (legacy reason words): a saved ruling-0 word keeps the reason-words parse: words after the class word (and an optional seat) are the reason; a kept class keeps the judged reason', () => {
  const failLine = (ex) => lastProvenanceBody(ex, 'aaaaaaaa').split(/\r?\n/).find((l) => l.startsWith('review-fail='))
  const run = (text) => {
    const ex = new Executor(failOpts({ delegationMetadata: true, reviewOutcomes: [{ ...FAIL_B1(), class: 'ruling-needed', reason: 'B1 changes an oracle' }, PASS_O2()] }))
    mkdirSync(join(ex.runDir, 'step', 'aaaaaaaa'), { recursive: true })
    writeFileSync(join(ex.runDir, 'step', 'aaaaaaaa', 'ruling-0.json'), JSON.stringify({ ok: true, text }))
    assert.equal(ex.run().code, 0)
    assert.equal(ex.raised.length, 0, 'no decision is raised')
    return ex
  }
  assert.match(failLine(run('mechanical implementer the fix is pinned')), / class=mechanical ruled-by=orchestrator fix-seats=implementer-a1 .* reason=the%20fix%20is%20pinned$/)
  assert.match(failLine(run('mechanical the fix is pinned')), / class=mechanical .* reason=the%20fix%20is%20pinned$/)
  assert.match(failLine(run('mechanical')), / class=mechanical .* reason=ruled%20mechanical%20by%20decision$/)
  assert.match(failLine(run('ruling-needed')), / class=ruling-needed ruled-by=planner .* reason=B1%20changes%20an%20oracle$/)
})

test('8934e6dd R5 (O1): a folder that saved the legacy report-fail-0 and no ruling answer still gets the decision report, under its own name', () => {
  const ex = new Executor(failOpts())
  mkdirSync(join(ex.runDir, 'step', 'aaaaaaaa'), { recursive: true })
  writeFileSync(join(ex.runDir, 'step', 'aaaaaaaa', 'report-fail-0.json'), JSON.stringify({ ok: true }))
  assert.equal(ex.run().code, 0)
  assert.equal(ex.raised.length, 1, 'the decision path raises')
  const report = decisionReportsOf(ex).find((r) => /\/aaaaaaaa\/report-fail-decision-0\.json$/.test(norm(r.saveAs)))
  assert.ok(report, 'the report naming the decision is sent')
  assert.match(report.text, /needs: answer decision dddddddd /)
  assert.equal(decisionReportsOf(ex).filter((r) => /\/aaaaaaaa\/report-fail-0\.json$/.test(norm(r.saveAs))).length, 0, 'the legacy name is not re-sent')
})
