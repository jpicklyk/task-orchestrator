// run-step-followups.test.mjs - part of the `step` tests; the shared harness is run-step-harness.mjs.

import '../../hooks/tests/hermetic-home.mjs'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkDecide, mergeProvenanceBody, declaredPlannerOf } from '../lib/run-step.mjs'
import {
  PLUGIN_ROOT, norm, isTool, opsOf, hasOp, gitIn, Executor, runToDone, FAIL_B1, PASS_O2, fixCycleOpts, dispatches, decidesOf, errorAnswer, mergeFlow, PARENT, P8, withParent, partialFailure, waitsOf, parentFault, isCarryRouteWrite, firstReviewerAssign, OBS, PASS_NONE, obsOpts, promptLines, stoppedText, routesLines, parentTransition, featureFault,
} from './run-step-harness.mjs'

test('OF probe: re-entering step with no --result after the observation-fix ask re-emits that ask under the same id and seats no reviewer-a1', () => {
  const ex = new Executor(obsOpts({ reviewOutcomes: [OBS('implementer'), PASS_NONE()], observationFixes: [{ beyondFinding: true }] }))
  const res = ex.run({ until: (batch, e) => batch.some((a) => a.kind === 'decide' && e.kindOf(a) === 'observation-fix') })
  assert.equal(res.code, 0, res.stderr)
  const ask = res.out.actions.find((a) => a.kind === 'decide' && ex.kindOf(a) === 'observation-fix')
  const again = ex.step()
  assert.equal(again.code, 0, again.stderr)
  const asks = again.out.actions.filter((a) => a.kind === 'decide' && ex.kindOf(a) === 'observation-fix')
  assert.equal(asks.length, 1)
  assert.equal(asks[0].id, ask.id)
  assert.equal(again.out.actions.filter((a) => a.kind === 'dispatch' && String(a.agent.description).startsWith('reviewer-a1')).length, 0)
})
const FU_SWEEP = [{ kind: 'docs', grep: 'g', hits: 1, disposed: 1, unowned: ['docs/a.md'] }]
const FU_ID = 'dddddddd-4444-4444-8444-444444444444'
const followFault = (answer) => (a) => (isTool(a, 'items_read') && (a.args || {}).select === 'get' && String((a.args || {}).itemId).startsWith('dddddddd') ? answer(a) : undefined)
const followOpts = (owner, answer, extra = {}) => ({ reviewItems: ['aaaaaaaa'], sweepA: FU_SWEEP, routeOwner: owner, fault: followFault(answer), ...extra })

// =============================================================================================
// Item e3ee784c: the follow-ups of the 4d338a11 review. Scenario ids FU-S4..FU-S12 are the item's frozen
// `test-plan` S4-S12 (prefixed because S1-S17 name an earlier item's scenarios in this file; S1-S3 are the
// edits to the AC5, AC7 and AC14 tests above). Oracles: the item's task-scope (Build, Fixtures, D1),
// 4d338a11's task-scope items 4, 6, 9 and 12, and methods/review-outcome.md. BLIND test author: no
// implementation source was opened by any tool.
// =============================================================================================
test('FU-S4: a follow-up route whose item answers not_found is listed with the owner "follow-up:<id8> not found", waits [routed, stop] once, and stop ends the item', () => {
  const ex = runToDone(followOpts('follow-up:dddddddd', () => errorAnswer('not_found')))
  const lines = routesLines(ex)
  assert.equal(lines.length, 1, lines.join('|'))
  assert.ok(lines[0].includes('routes: docs/a.md -> follow-up:dddddddd not found'), lines[0])
  const waits = waitsOf(ex, /routes-wait\.json$/)
  assert.equal(waits.length, 1)
  assert.deepEqual(waits[0].accept, ['routed', 'stop'])
  const stop = runToDone(followOpts('follow-up:dddddddd', () => errorAnswer('not_found'), { waitText: (a) => (/routes-wait\.json$/.test(norm(a.saveAs)) ? 'stop' : undefined) }))
  assert.match(JSON.stringify(stop.readState().postRun.items.aaaaaaaa), /route-unowned stopped by ruling/)
  let asked = 0
  const again = runToDone(followOpts('follow-up:dddddddd', () => errorAnswer('not_found'), { waitText: (a) => (/routes-wait\.json$/.test(norm(a.saveAs)) && asked++ < 1 ? 'dunno' : undefined) }))
  assert.equal(waitsOf(again, /routes-wait\.r1\.json$/).length, 1, 'a word outside accept is asked again as .r1')
})

test('FU-S5: a follow-up route whose item read answers forbidden is listed as "follow-up:<id8> error forbidden" and waits once', () => {
  const ex = runToDone(followOpts('follow-up:dddddddd', () => errorAnswer('forbidden')))
  const lines = routesLines(ex)
  assert.equal(lines.length, 1, lines.join('|'))
  assert.ok(lines[0].includes('docs/a.md -> follow-up:dddddddd error forbidden'), lines[0])
  assert.ok(!lines[0].includes('not found'), lines[0])
  assert.equal(waitsOf(ex, /routes-wait\.json$/).length, 1)
})

test('FU-S6: an unavailable answer on every read is listed as "error unavailable" and waits once; one unavailable then an ok answer waits for nothing and lists no routes line', () => {
  const shed = () => errorAnswer('unavailable', { kind: 'shedding', retryAfterMs: 5, detail: { retryAfterMs: 5 } })
  const always = runToDone(followOpts('follow-up:dddddddd', shed))
  const lines = routesLines(always)
  assert.equal(lines.length, 1, lines.join('|'))
  assert.ok(lines[0].includes('docs/a.md -> follow-up:dddddddd error unavailable'), lines[0])
  assert.equal(waitsOf(always, /routes-wait\.json$/).length, 1)
  let seen = 0
  const once = runToDone(followOpts('follow-up:dddddddd', () => (++seen === 1 ? shed() : undefined)))
  assert.ok(seen >= 2, 'the read was repeated after the unavailable answer: ' + seen)
  assert.equal(waitsOf(once, /routes-wait/).length, 0)
  assert.equal(routesLines(once).length, 0)
})

test('FU-S7: the follow-up id is cut to 8 characters in the route owner', () => {
  const ex = runToDone(followOpts(`follow-up:${FU_ID}`, () => errorAnswer('not_found')))
  const lines = routesLines(ex)
  assert.equal(lines.length, 1, lines.join('|'))
  assert.ok(lines[0].includes('docs/a.md -> follow-up:dddddddd not found'), lines[0])
  assert.ok(!lines[0].includes('4444'), lines[0])
})

test('FU-S10: a feature reviewer whose parent schema names an agent override is dispatched under that subagent_type with no agent key', () => {
  const ex = runToDone({
    mutatePlan: withParent,
    fault: parentFault({ feature: true, dispatchBySeat: { review: { reviewer: { agent: 'custom:feature-reviewer', model: 'opus', effort: 'high' } } } }),
  })
  const d = mergeFlow(ex).find((a) => a.kind === 'dispatch' && a.agent.description === `reviewer:${P8}`)
  assert.ok(d, 'the feature reviewer is dispatched')
  assert.equal(d.agent.subagent_type, 'custom:feature-reviewer')
  assert.equal('agent' in d.agent, false)
})

// Record 0025: the server keeps a feature in review, so Step 7b stops on a refused transition of the parent instead of
// reviewing a parent that never entered review or reporting a feature closed that was not completed.
// every report whose text holds the needle, whatever its event: a line that went back to a decision report is found too
const reportsNaming = (flat, needle) => flat.filter((a) => a.kind === 'report' && a.text.includes(needle))

const assertNotice = (flat, needle) => {
  const found = reportsNaming(flat, needle)
  assert.equal(found.length, 1, `one report names ${needle}`)
  assert.equal(found[0].event, 'notice', `${needle} is a notice`)
}

test('0025 7b: a refused start of a work-role parent into review is a notice and no feature reviewer is dispatched', () => {
  const ex = runToDone({ mutatePlan: withParent, fault: featureFault({ role: 'work', refuse: { start: 'gate_blocked' } }) })
  const flat = mergeFlow(ex)
  assert.ok(ex.calls.some((a) => parentTransition(a, 'start')), 'the parent start is sent')
  assert.equal(flat.filter((a) => a.kind === 'dispatch' && a.agent.description === `reviewer:${P8}`).length, 0, 'no feature reviewer')
  assertNotice(flat, `start the feature ${P8} into review (gate_blocked)`)
})

test('0025 7b: a refused complete of the feature is a notice; an accepted one is not', () => {
  const refused = runToDone({ mutatePlan: withParent, fault: featureFault({ refuse: { complete: 'gate_blocked' } }) })
  const refusedFlat = mergeFlow(refused)
  assert.ok(refused.calls.some((a) => parentTransition(a, 'complete')), 'the parent complete is sent')
  assertNotice(refusedFlat, `complete the feature ${P8} (gate_blocked)`)

  const accepted = runToDone({ mutatePlan: withParent, fault: featureFault() })
  const acceptedFlat = mergeFlow(accepted)
  assert.ok(accepted.calls.some((a) => parentTransition(a, 'complete')), 'the parent complete is sent')
  assert.equal(reportsNaming(acceptedFlat, `complete the feature ${P8}`).length, 0, 'no report of any event names the complete')
})

test('0024 7b: a work-role parent whose review seat has no model or effort is never started; a failed schema read is reported as a read', () => {
  const contextWork = (inner) => (a, ex) => {
    const args = a.args || {}
    if (isTool(a, 'items_read') && args.select === 'context' && String(args.itemId) === PARENT) {
      return { ok: true, data: { item: { id: PARENT, role: 'work' }, schema: [{ key: 'review-checklist', role: 'review' }] } }
    }
    return inner(a, ex)
  }
  const noDispatch = runToDone({ mutatePlan: withParent, fault: contextWork(parentFault({ feature: true })) })
  const flat = mergeFlow(noDispatch)
  assert.equal(noDispatch.calls.some((a) => parentTransition(a, 'start')), false, 'the parent is not started')
  assertNotice(flat, `declare model and effort on the review seat of ${P8}`)
  const failing = (a) => (isTool(a, 'items_read') && (a.args || {}).select === 'schema' && String((a.args || {}).itemId) === PARENT ? errorAnswer('unavailable') : undefined)
  const unread = runToDone({ mutatePlan: withParent, fault: contextWork((a, ex) => failing(a) || parentFault({ feature: true })(a, ex)) })
  const unreadFlat = mergeFlow(unread)
  assert.equal(unread.calls.some((a) => parentTransition(a, 'start')), false)
  assertNotice(unreadFlat, `read the schema of the feature ${P8} (unavailable)`)
  assert.equal(reportsNaming(unreadFlat, 'declare model and effort').length, 0, 'no report of any event names the dispatch gap')
})

test('FU-S11: under onFail stop an answer of mechanical-test-author seats test-author-a1 and neither implementer-a1 nor planner-a1', () => {
  const onFailStop = (b) => { b.meta.review = { ...(b.meta.review || {}), onFail: 'stop' } }
  const ex = runToDone(fixCycleOpts({
    testAuthorStage: true, mutatePlan: onFailStop,
    reviewOutcomes: [{ ...FAIL_B1(), class: 'ruling-needed' }, PASS_O2()],
    failOption: 'mechanical-test-author',
  }))
  assert.equal(dispatches(ex, 'test-author-a1:aaaaaaaa').length, 1)
  assert.equal(dispatches(ex, 'implementer-a1').length, 0)
  assert.equal(dispatches(ex, 'planner-a1').length, 0)
})

test('FU-S12: a mechanical Fail whose fixSeat is test-author seats test-author-a1 and no implementer-a1', () => {
  const ex = runToDone(fixCycleOpts({ testAuthorStage: true, reviewOutcomes: [{ ...FAIL_B1(), fixSeat: 'test-author' }, PASS_O2()] }))
  assert.equal(dispatches(ex, 'test-author-a1:aaaaaaaa').length, 1)
  assert.equal(dispatches(ex, 'implementer-a1').length, 0)
})
const STOP_SWEEP_B = [{ kind: 'docs', grep: 'g', hits: 1, disposed: 1, unowned: ['docs/b.md'] }]
const isAssignOf = (a, seatRe, short) => hasOp(a, 'runs_write', 'assign') && opsOf(a).some((o) => o.op === 'assign' && seatRe.test(String(o.seat)) && String(o.itemId).startsWith(short))

// The first assign of a fix seat (planner or implementer) on aaaaaaaa that is sent once `after(ex)` holds answers an element error.
function stopFault(seatRe, after, code = 'forbidden') {
  let fired = false
  return (a, ex) => {
    if (fired || !isAssignOf(a, seatRe, 'aaaaaaaa') || !after(ex)) return undefined
    fired = true
    return partialFailure(code)
  }
}
const routeWritten = (ex) => ex.all.some(isCarryRouteWrite)
const plannerDispatched = (ex) => dispatches(ex, 'planner-a1:aaaaaaaa').length > 0

const stopOpts = (fault, extra = {}) => ({
  reviewItems: ['aaaaaaaa', 'bbbbbbbb'], headRepo: true, sweepB: STOP_SWEEP_B,
  routes: [{ file: 'docs/b.md', owner: 'amendment:aaaaaaaa' }], fault, ...extra,
})
const stateItem = (ex, short) => JSON.stringify(ex.readState().postRun.items[short])
const reviewerAssignsOf = (ex, short) => ex.all.filter((a) => isAssignOf(a, /^reviewer/, short))
const stoppedRoutesLines = (ex) => routesLines(ex).filter((l) => l.includes('docs/b.md -> amendment:aaaaaaaa stopped'))

// =============================================================================================
// Item c48dcbbb: a route target that step's own fix seat stops falls back to the routes wait (scenarios S1-S4, S9
// of its frozen `test-plan`). Oracles: its task-scope D1, AC1, AC2, AC5, AC6 and the test-plan literals, never the
// code's output. BLIND test author: no implementation source was opened by any tool.
// Setup: items aaaaaaaa and bbbbbbbb are in review; the hit is bbbbbbbb's docs/b.md routed to amendment:aaaaaaaa.
// =============================================================================================
test('S1 (AC1): the planner-a1 assign on the route target answers an element error: one routes report names "amendment:aaaaaaaa stopped", one [routed, stop] wait precedes the first reviewer assign, nothing more goes to aaaaaaaa, and its stop reason stays `assign forbidden`', () => {
  const ex = runToDone(stopOpts(stopFault(/^planner/, routeWritten)))
  assert.equal(ex.all.filter((a) => isAssignOf(a, /^planner/, 'aaaaaaaa')).length >= 1, true, 'fixture condition: the planner assign on aaaaaaaa was sent (so the fault was reachable)')
  const lines = routesLines(ex)
  assert.equal(lines.length, 1, lines.join('|'))
  assert.equal(stoppedRoutesLines(ex).length, 1, lines.join('|'))
  const waits = waitsOf(ex, /\/routes-wait\.json$/)
  assert.equal(waits.length, 1, 'one routes wait')
  assert.deepEqual(waits[0].accept, ['routed', 'stop'])
  const reviewer = firstReviewerAssign(ex)
  assert.ok(reviewer >= 0, 'bbbbbbbb reaches review after routed')
  assert.ok(ex.all.indexOf(waits[0]) < reviewer, 'the wait precedes the first reviewer assign')
  assert.equal(dispatches(ex, 'planner-a1:aaaaaaaa').length, 0, 'no planner-a1 dispatch')
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 0, 'no implementer-a1 dispatch')
  assert.match(stateItem(ex, 'aaaaaaaa'), /assign forbidden/)
})

test('S2 (AC1): the implementer-a1 assign answers an element error after planner-a1 ran: the same routes line and one wait, planner-a1 dispatched once, no implementer-a1 dispatch', () => {
  const ex = runToDone(stopOpts(stopFault(/^implementer/, plannerDispatched)))
  assert.equal(stoppedRoutesLines(ex).length, 1, routesLines(ex).join('|'))
  assert.equal(routesLines(ex).length, 1)
  const waits = waitsOf(ex, /\/routes-wait\.json$/)
  assert.equal(waits.length, 1, 'one routes wait')
  assert.deepEqual(waits[0].accept, ['routed', 'stop'])
  const reviewer = firstReviewerAssign(ex)
  assert.ok(reviewer >= 0 && ex.all.indexOf(waits[0]) < reviewer, 'the wait precedes the first reviewer assign')
  assert.equal(dispatches(ex, 'planner-a1:aaaaaaaa').length, 1, 'planner-a1 ran once')
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 0, 'no implementer-a1 dispatch')
  assert.match(stateItem(ex, 'aaaaaaaa'), /assign forbidden/)
})

test('S3 (AC2): answering stop stops bbbbbbbb with `route-unowned stopped by ruling` and leaves aaaaaaaa on `assign forbidden`; answering routed gives bbbbbbbb its reviewer assign', () => {
  const isRoutesWait = (a) => /routes-wait\.json$/.test(norm(a.saveAs))
  const stop = runToDone(stopOpts(stopFault(/^planner/, routeWritten), { waitText: (a) => (isRoutesWait(a) ? 'stop' : undefined) }))
  assert.match(stateItem(stop, 'bbbbbbbb'), /route-unowned stopped by ruling/)
  assert.match(stateItem(stop, 'aaaaaaaa'), /assign forbidden/)
  assert.equal(stateItem(stop, 'aaaaaaaa').includes('route-unowned stopped by ruling'), false, 'the target keeps its first stop reason')
  assert.equal(reviewerAssignsOf(stop, 'bbbbbbbb').length, 0, 'a stopped hit item gets no reviewer')
  const routed = runToDone(stopOpts(stopFault(/^planner/, routeWritten), { waitText: (a) => (isRoutesWait(a) ? 'routed' : undefined) }))
  assert.ok(reviewerAssignsOf(routed, 'bbbbbbbb').length >= 1, 'routed moves bbbbbbbb on to its reviewer')
  assert.equal(stateItem(routed, 'bbbbbbbb').includes('route-unowned stopped by ruling'), false)
  assert.match(stateItem(routed, 'aaaaaaaa'), /assign forbidden/)
})

test('S4 (AC2): across every step entry the faulted assign and the routes decision report are each sent once; control: with no fault the same routes produce no routes wait', () => {
  const ex = runToDone(stopOpts(stopFault(/^planner/, routeWritten)))
  assert.equal(ex.all.filter((a) => isAssignOf(a, /^planner/, 'aaaaaaaa') && a.kind === 'call').length, 1, 'the faulted assign is sent once')
  assert.equal(ex.reports.filter((r) => r.event === 'decision' && /routes:/.test(r.text)).length, 1, 'one routes decision report')
  assert.equal(waitsOf(ex, /routes-wait/).length, 1, 'one routes wait')
  const control = runToDone(stopOpts(undefined))
  assert.equal(waitsOf(control, /routes-wait/).length, 0, 'control: no routes wait without a stop')
  assert.equal(dispatches(control, 'planner-a1:aaaaaaaa').length, 1, 'control: the target gets its planner-a1')
})

// ---- S9 (AC5, AC6): the process text, read from the document files ---------------------------------------------
const RUN_WAVE_REFS = join(PLUGIN_ROOT, 'skills', 'run-wave', 'references')

const sectionOf = (text, startRe, endRe) => {
  const from = text.search(startRe)
  assert.ok(from >= 0, `section start ${startRe}`)
  const rest = text.slice(from + 1)
  const to = rest.search(endRe)
  return to < 0 ? text.slice(from) : text.slice(from, from + 1 + to)
}

test('S9 (AC5, AC6): post-run.md Step 5 lists the three wait marks, Step 7 says the `report` command prints no `friction:`, and route-unowned.md covers a stopped target', () => {
  const post = readFileSync(join(RUN_WAVE_REFS, 'post-run.md'), 'utf8')
  const step5 = sectionOf(post, /^## Step 5 /m, /^## Step 6 /m)
  for (const mark of ['amendment:<T> stopped', 'not found', 'error <code>']) assert.ok(step5.includes(mark), `Step 5 names ${mark}`)
  const step7 = sectionOf(post, /^## Step 7 /m, /^## Step 7a /m)
  const sentences = step7.split(/(?<=[.!?])\s+/)
  assert.ok(sentences.some((s) => s.includes('`report` command') && s.includes('`friction:`') && /\b(neither|no|not)\b/.test(s)), 'a Step 7 sentence says the `report` command prints no `friction:`')
  assert.equal(/`report --event closed`[^.]*\bcarries\b[^.]*`friction:`/.test(step7), false, 'Step 7 no longer says the `report --event closed` block carries `friction:`')
  const unowned = readFileSync(join(RUN_WAVE_REFS, 'methods', 'route-unowned.md'), 'utf8')
  assert.ok(unowned.includes('stopped'), 'route-unowned.md names a stopped target')
})

// ---- 0025 review follow-ups: the review-outcome checks, the provenance merge, the declared planner -------------
test('0025: checkDecide review-outcome: a multi-line reason passes (it is collapsed); fixSeat is checked only on a mechanical Fail or an observation fix', () => {
  const nl = String.fromCharCode(10)
  const base = { verdict: 'fail', blocking: ['B1'], observations: ['O1'], fixObservations: [] }
  const inputs = { short: 'aaaaaaaa', fixSeats: ['implementer'] }
  assert.deepEqual(checkDecide('review-outcome', inputs, { ...base, class: 'ruling-needed', reason: 'a' + nl + 'b', fixSeat: 'test-author' }), [])
  assert.deepEqual(checkDecide('review-outcome', inputs, { ...base, class: 'ruling-needed', reason: '  ' }), ['reason: a fail states the reason for its class'])
  assert.deepEqual(checkDecide('review-outcome', inputs, { ...base, class: 'mechanical', reason: 'r', fixSeat: 'test-author' }), ['fixSeat: test-author is not a fix seat of aaaaaaaa (implementer)'])
  const pass = { verdict: 'pass-with-observations', blocking: [], observations: ['O1'], fixSeat: 'test-author' }
  assert.deepEqual(checkDecide('review-outcome', inputs, { ...pass, fixObservations: [] }), [])
  assert.equal(checkDecide('review-outcome', inputs, { ...pass, fixObservations: ['O1'] }).length, 1)
})

test('0025: mergeProvenanceBody replaces only a structured first line, keys review-fail lines by cycle and run, keeps malformed and other-run lines', () => {
  const nl = String.fromCharCode(10)
  const g1 = 'adapter=claude-workflow run=r-2 seats=implementer:sonnet'
  const f1 = 'review-fail=A1 class=mechanical ruled-by=orchestrator fix-seats=implementer-a1 run=r-2 reason=x'
  const fresh = [g1, 'extra-seats=implementer-a1:sonnet:unknown', f1].join(nl)
  const current = [
    'adapter=claude-workflow run=r-2 seats=implementer:opus',
    'review-fail=A1 class=ruling-needed ruled-by=orchestrator fix-seats=none run=r-2 reason=old',
    'review-fail=A1 class=mechanical ruled-by=orchestrator fix-seats=implementer-a1 run=r-1 reason=earlier%20run',
    'review-fail=garbled',
    'rationale prose',
  ].join(nl)
  assert.equal(mergeProvenanceBody(current, fresh), [
    g1, 'extra-seats=implementer-a1:sonnet:unknown', f1,
    'review-fail=A1 class=mechanical ruled-by=orchestrator fix-seats=implementer-a1 run=r-1 reason=earlier%20run',
    'review-fail=garbled', 'rationale prose',
  ].join(nl))
  // A prose first line is kept, after the fresh lines; an exact repeat of a fresh line is dropped.
  assert.equal(mergeProvenanceBody(['prose first', f1].join(nl), [g1, f1].join(nl)), [g1, f1, 'prose first'].join(nl))
  // A hand-written extra-seats line stays when the fresh lines carry none.
  assert.equal(mergeProvenanceBody([g1, 'extra-seats=reviewer-a1:opus:unknown'].join(nl), g1), [g1, 'extra-seats=reviewer-a1:opus:unknown'].join(nl))
})

test('0025: declaredPlannerOf names the type\'s first queue seat without after, never the orchestrator; null with none', () => {
  assert.equal(declaredPlannerOf({ seats: [{ name: 'orchestrator', phase: 'queue' }, { name: 'shaper', phase: 'queue', after: ['lead'] }, { name: 'lead', phase: 'queue' }] }), 'lead')
  assert.equal(declaredPlannerOf({ seats: [{ name: 'implementer', phase: 'work' }] }), null)
  assert.equal(declaredPlannerOf({}), null)
})
const gitArgvs = (ex) => ex.all.filter((a) => a.kind === 'git').map((a) => (a.argv || a.args || []).map(String))
const updateRefs = (ex) => gitArgvs(ex).filter((argv) => argv.includes('update-ref'))

// =============================================================================================
// Item a81f3b63: step and R12 follow-ups (frozen test-plan S1-S12). BLIND test author: no production
// source was opened; oracles are the item's acceptance criteria, the test-plan literals and the
// existing tests cited per scenario. S1, S6 and S7 are regression pins that pass at base (D4).
// =============================================================================================
test('a81f3b63 S1 (AC1, regression pin): an abandoned close emits no update-ref; a close that ends run_closed emits one update-ref -d for the wip snapshot', () => {
  const abandoned = new Executor({
    reviewItems: ['aaaaaaaa'], headRepo: true,
    fault: (a) => (hasOp(a, 'runs_write', 'close') ? partialFailure('forbidden') : undefined),
    waitText: (a) => (/close-retry\.json$/.test(norm(a.saveAs)) ? 'abandon' : undefined),
  })
  gitIn(abandoned.repo, ['update-ref', 'refs/wip/aaaaaaaa', 'HEAD'])
  const res = abandoned.run()
  assert.equal(res.code, 0, res.stderr + res.stdout)
  assert.notEqual(abandoned.readState().phase, 'closed')
  assert.deepEqual(updateRefs(abandoned), [], 'an abandoned close deletes no snapshot')
  assert.equal(existsSync(join(abandoned.runDir, 'tokens')), true)
  const closed = new Executor({
    reviewItems: ['aaaaaaaa'], headRepo: true,
    fault: (a) => (hasOp(a, 'runs_write', 'close') ? partialFailure('run_closed') : undefined),
  })
  gitIn(closed.repo, ['update-ref', 'refs/wip/aaaaaaaa', 'HEAD'])
  const res2 = closed.run()
  assert.equal(res2.code, 0, res2.stderr + res2.stdout)
  const refs = updateRefs(closed)
  assert.equal(refs.length, 1, JSON.stringify(refs))
  assert.ok(refs[0].includes('-d') && refs[0].includes('refs/wip/aaaaaaaa'), JSON.stringify(refs[0]))
})

test('a81f3b63 S1 probe: an abandoned close with no wip ref emits no update-ref', () => {
  const ex = new Executor({
    reviewItems: ['aaaaaaaa'], headRepo: true,
    fault: (a) => (hasOp(a, 'runs_write', 'close') ? partialFailure('forbidden') : undefined),
    waitText: (a) => (/close-retry\.json$/.test(norm(a.saveAs)) ? 'abandon' : undefined),
  })
  const res = ex.run()
  assert.equal(res.code, 0, res.stderr + res.stdout)
  assert.deepEqual(updateRefs(ex), [])
})
const obsFixAsk = (ex) => decidesOf(ex, 'observation-fix')[0]

const reviewerDiffLine = (ex) => {
  const reviewer = dispatches(ex, 'reviewer:aaaaaaaa')[0]
  assert.ok(reviewer, 'a reviewer:aaaaaaaa dispatch')
  return reviewer.agent.prompt.split(String.fromCharCode(10)).find((l) => l.includes(' diff ') && l.includes('src/aaaaaaaa.js'))
}

test('a81f3b63 S3 (AC2): the observation-fix decide carries inputs.diff, the git diff command from base to HEAD restricted to the item owned files', () => {
  const ex = runToDone(obsOpts({ reviewOutcomes: [OBS('implementer')], observationFixes: [{ beyondFinding: false }] }))
  const ask = obsFixAsk(ex)
  assert.ok(ask, 'an observation-fix decide')
  const { diff, base, short, cycle, findings, worktree } = ask.inputs
  assert.equal(typeof diff, 'string')
  assert.ok(norm(diff).startsWith(norm(`git -C ${ex.repo} diff ${base}..HEAD`)), diff)
  // the pathspec is the one the reviewer prompt carries on its diff line (its quoting is the host shell's)
  const line = reviewerDiffLine(ex)
  assert.ok(line && line.includes(' -- '), 'the reviewer prompt diff line: ' + line)
  const suffix = line.slice(line.indexOf(' -- ')).trimEnd()
  assert.ok(suffix.includes('(literal)src/aaaaaaaa.js'), suffix)
  assert.ok(diff.endsWith(suffix), diff + ' vs ' + suffix)
  assert.equal(short, 'aaaaaaaa')
  assert.equal(cycle, 1)
  assert.deepEqual(findings, ['O1'])
  assert.ok(String(base).startsWith(ex.heads[0].slice(0, 8)), base)
  assert.equal(norm(worktree), norm(ex.repo))
})

test('a81f3b63 S3 probe: a whole-tree owned entry (mainFiles ".") gives a diff with no pathspec', () => {
  const ex = new Executor(obsOpts({ mainFiles: { aaaaaaaa: ['.'] }, mutatePlan: (b) => { b.args.items = b.args.items.filter((i) => i.short === 'aaaaaaaa') }, reviewOutcomes: [OBS('implementer')], observationFixes: [{ beyondFinding: false }] }))
  const rr = ex.run()
  assert.equal(rr.code, 0, rr.stderr + rr.stdout)
  const { diff, base } = obsFixAsk(ex).inputs
  assert.equal(norm(diff), norm(`git -C ${ex.repo} diff ${base}..HEAD`))
  assert.ok(!diff.includes(' -- '), diff)
})

// Fix cycle A1 (O4): the sibling-commit probe of the plan. The two items share one worktree. The fix seat
// of aaaaaaaa commits its own file, and a sibling commit of bbbbbbbb lands in the same range. The test runs
// the decide's diff (the pathspec taken from inputs.diff, tokenised here, no shell) with --name-only.
class SiblingExecutor extends Executor {
  perform(a) {
    if (a.kind === 'dispatch' && /^(implementer|test-author|planner)-a\d+:aaaaaaaa/.test(String((a.agent || {}).description))) {
      mkdirSync(join(this.repo, 'src'), { recursive: true })
      writeFileSync(join(this.repo, 'src', 'aaaaaaaa.js'), 'export const a = 1\n')
      gitIn(this.repo, ['add', 'src/aaaaaaaa.js'])
      gitIn(this.repo, ['commit', '-q', '-m', 'fix seat commit of aaaaaaaa'])
      writeFileSync(join(this.repo, 'src', 'bbbbbbbb.js'), 'export const b = 1\n')
      gitIn(this.repo, ['add', 'src/bbbbbbbb.js'])
      gitIn(this.repo, ['commit', '-q', '-m', 'sibling commit of bbbbbbbb'])
    }
    return super.perform(a)
  }
}

// A pathspec tail as quoted by the host shell: tokens split on blanks, one layer of single or double quotes removed.
function pathspecTokens(tail) {
  const out = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let m
  while ((m = re.exec(tail))) out.push(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3])
  return out
}

const gitOut = (dir, args) => {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' })
  assert.equal(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr)
  return r.stdout.split(/\r?\n/).filter(Boolean)
}

test('a81f3b63 S3 probe (AC2): with a sibling commit in the shared worktree, the decide diff lists the item own file and not the sibling file', () => {
  const ex = new SiblingExecutor(obsOpts({ reviewOutcomes: [OBS('implementer')], observationFixes: [{ beyondFinding: false }] }))
  const rr = ex.run()
  assert.equal(rr.code, 0, rr.stderr + rr.stdout)
  const { diff, base } = obsFixAsk(ex).inputs
  assert.equal(typeof diff, 'string', 'the decide carries a diff')
  // fixture invariant: the sibling commit is in the range the diff covers, so an unrestricted diff names it
  assert.deepEqual(gitOut(ex.repo, ['diff', '--name-only', base + '..HEAD']).sort(), ['src/aaaaaaaa.js', 'src/bbbbbbbb.js'])
  const at = diff.indexOf(' -- ')
  assert.ok(at >= 0, 'the diff carries a pathspec: ' + diff)
  const tokens = pathspecTokens(diff.slice(at + 4))
  assert.ok(tokens.length >= 1, 'a pathspec follows the dashes: ' + diff)
  assert.deepEqual(gitOut(ex.repo, ['diff', '--name-only', base + '..HEAD', '--', ...tokens]), ['src/aaaaaaaa.js'])
})

test('a81f3b63 S3b (AC2, unrooted entries): the decide diff names every unrooted owned entry the reviewer prompt names', () => {
  const UNROOTED = ['/elsewhere/x.js', '/other/y.md']
  // an unrooted entry claims the whole tree (it overlaps the sibling item), so the run keeps item aaaaaaaa only
  const ex = runToDone(obsOpts({ mainFiles: { aaaaaaaa: [...UNROOTED, 'src/aaaaaaaa.js'] }, mutatePlan: (b) => { b.args.items = b.args.items.filter((i) => i.short === 'aaaaaaaa') }, reviewOutcomes: [OBS('implementer')], observationFixes: [{ beyondFinding: false }] }))
  const reviewer = dispatches(ex, 'reviewer:aaaaaaaa')[0]
  assert.ok(reviewer, 'a reviewer:aaaaaaaa dispatch; ' + stoppedText(ex))
  const lines = reviewer.agent.prompt.split(String.fromCharCode(10))
  const named = lines.find((l) => l.includes('UNROOTED (not in pathspec): '))
  assert.ok(named, 'the reviewer prompt names the unrooted entries:\n' + reviewer.agent.prompt)
  // fixture invariant: the reviewer prompt treats both entries as unrooted and the rooted entry as the pathspec
  for (const entry of UNROOTED) assert.ok(named.includes(entry), entry + ' in ' + named)
  const specLine = lines.find((l) => l.includes(' diff ') && l.includes('src/aaaaaaaa.js'))
  assert.ok(specLine && specLine.includes('(literal)src/aaaaaaaa.js'), String(specLine))
  assert.ok(!specLine.includes('/elsewhere/x.js') && !specLine.includes('/other/y.md'), 'unrooted entries are not in the reviewer pathspec: ' + specLine)
  const { diff } = obsFixAsk(ex).inputs
  assert.equal(typeof diff, 'string')
  // the pathspec of the decide diff is the reviewer's, and the unrooted names come after it (observation-fix.md:
  // a trailing comment names the entries the restriction cannot carry), never inside it
  const spec = specLine.slice(specLine.indexOf(' -- ')).trimEnd()
  const specAt = diff.indexOf(spec)
  assert.ok(specAt >= 0, 'the reviewer pathspec ' + spec + ' is in the decide diff: ' + diff)
  for (const entry of UNROOTED) {
    const at = diff.indexOf(entry)
    assert.ok(at >= 0, entry + ' missing from the decide diff: ' + diff)
    assert.ok(at >= specAt + spec.length, entry + ' sits inside the pathspec: ' + diff)
  }
})

// ---- S6 (AC4, regression pin, D1): an observation fix by a test-author seat on an item with a declarations stage ----
const withDeclarationsStage = (b) => {
  const it = b.args.items.find((i) => i.short === 'aaaaaaaa')
  const impl = it.stages.find((st) => st.seat === 'implementer')
  const author = { ...JSON.parse(JSON.stringify(impl)), seat: 'test-author', output: 'independent-author-v1' }
  delete author.enters
  delete author.implicitOwner
  // the order of the shipped bug-fix stage list (workflow-harness.mjs stages.bugFixLike): the extractor before the author
  it.stages.push({ seat: 'declarations-extractor', phase: 'work', inserted: true, notes: [], writes: false, dispatch: { effort: 'low' }, output: 'declarations-v1' })
  it.stages.push(author)
}

test('a81f3b63 S6 (AC4, D1 regression pin): with declarations an observation fix by a test-author seat seats test-author-a1 with the declarations in its prompt', () => {
  const DECL = 'export function f(x)'
  const ex = runToDone(obsOpts({ mutatePlan: withDeclarationsStage, declarations: DECL, reviewOutcomes: [OBS('test-author')] }))
  const fix = dispatches(ex, 'test-author-a1:aaaaaaaa')
  assert.equal(fix.length, 1)
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 0)
  assert.ok(promptLines(fix[0], 'declarations:').some((l) => l.includes(DECL)), fix[0].agent.prompt)
})

test('a81f3b63 S6 (AC4, D1 regression pin): with declarations none an observation fix by a test-author seat stops the item with missingDeclaration', () => {
  const ex = new Executor(obsOpts({ mutatePlan: withDeclarationsStage, declarations: 'none', reviewOutcomes: [OBS('test-author')] }))
  const res = ex.run()
  assert.equal(res.code, 0, res.stderr + res.stdout)
  assert.ok(stoppedText(ex).includes('missingDeclaration: test-author-a1 has no declarations'), stoppedText(ex))
  assert.equal(dispatches(ex, 'test-author-a1:aaaaaaaa').length, 0)
})

// ---- S9-S11 (AC7, AC8, AC9): the process text, read from the document files ------------------------------------
test('a81f3b63 S9 (AC7): post-run.md Step 7 names the friction text `step` appends, not "it", and keeps the `report` command sentence', () => {
  const post = readFileSync(join(RUN_WAVE_REFS, 'post-run.md'), 'utf8')
  const step7 = sectionOf(post, /^## Step 7 /m, /^## Step 7a /m)
  assert.equal(step7.includes('`step` appends it'), false)
  assert.ok(step7.includes('`step` appends that friction text'))
  const sentences = step7.split(/(?<=[.!?])\s+/)
  assert.ok(sentences.some((s) => s.includes('`report` command') && s.includes('`friction:`')), 'the `report` command sentence stays')
})

test('a81f3b63 S10 (AC8): route-unowned.md says a stopped target takes a new owner or its hit stops, and no sentence ties stopped to Late carry-ins', () => {
  const text = readFileSync(join(RUN_WAVE_REFS, 'methods', 'route-unowned.md'), 'utf8')
  assert.ok(text.includes('takes a new owner or its hit stops'))
  const sentences = text.split(/(?<=[.!?])\s+/)
  assert.deepEqual(sentences.filter((s) => s.includes('stopped') && s.includes('Late carry-ins')), [])
})

test('a81f3b63 S11 (AC9): post-run.md reseat row shape and recorded-once list include carryIns', () => {
  const post = readFileSync(join(RUN_WAVE_REFS, 'post-run.md'), 'utf8')
  assert.ok(post.includes('findings?, carryIns?, pre, assignment?'))
  assert.ok(post.includes('`findings` and `carryIns`'))
})
