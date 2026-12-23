// run-step-verify.test.mjs - part of the `step` tests; the shared harness is run-step-harness.mjs.

import '../../hooks/tests/hermetic-home.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { initState } from '../run-exec-lib.mjs'
import { retroMetrics } from '../lib/retro-metrics.mjs'
import {
  A, B, tmpDir, norm, isTool, opsOf, hasOp, transitionsOf, ORCH_OWNS_TRACKING, gitIn, Executor, runToDone, UNOWNED_COMMIT_B, checkTurns, FAIL_B1, PASS_O2, fixCycleOpts, decidesOf, advanceIds, errorAnswer, isSchemaRead, mergeFlow, P8, withParent, closedText, lastProvenanceBody, OBS, obsOpts, featureFault, SHIP_A, READY, shipRun, shipFlow, SHIP, MERGED, FOLD, LIVE, stepDecides, reportsOf, armed, upserts, advances, fetches,
} from './run-step-harness.mjs'

// ---- Change 3: notices ----
test('8934e6dd N: the follow-ups and feature-review lines are notices; the token-lost report stays a decision', () => {
  const ex = runToDone({ mutatePlan: withParent, fault: featureFault({ role: 'work', refuse: { start: 'gate_blocked' } }) })
  const flat = mergeFlow(ex)
  const start = flat.find((a) => a.kind === 'report' && a.text.includes(`start the feature ${P8} into review (gate_blocked)`))
  assert.ok(start, 'the feature line is sent')
  assert.equal(start.event, 'notice')
  assert.match(start.text, /^TO report: run \S+ \([0-9a-f]+\) notice: /)
  assert.ok(!flat.some((a) => a.kind === 'report' && a.event === 'decision' && a.text.includes(`feature ${P8}`)), 'no feature line is a decision')
  const gaps = runToDone({ mutatePlan: withParent, fault: (a) => (isTool(a, 'advance') ? { ok: true, data: { results: transitionsOf(a).map((t) => ({ ok: true, itemId: t.itemId, previousRole: 'work', newRole: 'terminal', trigger: t.trigger, unblocked: [], cascades: [{ itemId: '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa', applied: false, blocked: 'seat' }] })) } } : undefined) })
  assert.ok(gaps.reports.some((r) => r.event === 'notice' && /seat-blocked 11111111/.test(r.text)), 'the follow-ups report is a notice too')
})

test('9c801da1 N2: Ship\'s reports that wait on nobody are notices; the report of a post-merge decision to answer stays a decision', () => {
  const ex = shipRun(FOLD, { items: { bbbbbbbb: { role: 'work', start: 'review', missing: [] } } })
  const flat = shipFlow(ex, { event: 'ship' })
  const shipReports = flat.filter((a) => a.kind === 'report')
  assert.ok(shipReports.some((a) => /arm the merge/.test(a.text) && a.event === 'notice'), JSON.stringify(shipReports.map((a) => [a.event, a.text])))
  assert.ok(shipReports.some((a) => /not ready to ship/.test(a.text) && a.event === 'notice'))
  assert.ok(!shipReports.some((a) => a.event === 'decision'), 'no Ship decision report here')
  assert.match(shipReports.find((a) => /arm the merge/.test(a.text)).text, /^TO report: run \S+ \([0-9a-f]+\) notice: /)
  const notRun = (a) => (a.decideKind === 'project-step' && !a.saveAs.endsWith('-a1.json') ? { step: 'live', outcome: 'not-run', reason: 'no host' } : undefined)
  const record = { items: { aaaaaaaa: { ...READY, record: true, missing: ['ship'] } } }
  const held = shipRun(LIVE, { ...record, decision: () => ({ status: 'open' }) }, { onDecide: notRun, parent: true })
  const first = shipFlow(held, MERGED).filter((a) => a.kind === 'report')
  const wait = first.find((a) => /answer decision/.test(a.text))
  assert.ok(wait, JSON.stringify(first.map((a) => a.text)))
  assert.equal(wait.event, 'decision', 'a decision to answer is a decision report')
})

// ---- Change 4: ownership-only verify findings ----
const unownedOpts = (extra = {}) => ({ headRepo: true, baseFromRepo: true, commitB: UNOWNED_COMMIT_B, ...extra })

test('8934e6dd O1: an item whose only findings are wrote-unowned is judged; declared continues and writes the Deviations line, undeclared keeps the verify stop', () => {
  const declared = runToDone(unownedOpts({ mutatePlan: ORCH_OWNS_TRACKING, unownedVerdict: 'declared', deviations: 'moved one helper' }))
  const ask = decidesOf(declared, 'unowned-writes')
  assert.equal(ask.length, 1)
  assert.ok(norm(ask[0].method).endsWith('/skills/run-wave/references/methods/unowned-writes.md'))
  assert.equal(ask[0].inputs.items.length, 1)
  assert.equal(ask[0].inputs.items[0].short, 'bbbbbbbb')
  assert.deepEqual(ask[0].inputs.items[0].files, ['b.js'])
  assert.deepEqual(ask[0].inputs.items[0].findings, ['implementer wrote unowned b.js'])
  assert.equal(typeof ask[0].inputs.items[0].worktree, 'string')
  assert.ok(advanceIds(declared).includes(B), 'declared: the item continues')
  assert.ok(!/verify: /.test(JSON.stringify(declared.readState().postRun.items.bbbbbbbb)))
  const bodies = declared.all.filter((a) => hasOp(a, 'notes_write', 'upsert')).flatMap(opsOf).filter((o) => o.key === 'session-tracking' && String(o.itemId) === B).map((o) => o.body)
  assert.equal(bodies.length, 1)
  assert.match(bodies[0], /^Deviations: moved one helper; wrote b\.js outside its declared files: the planning note names the file$/m)
  const plain = runToDone(unownedOpts({ mutatePlan: ORCH_OWNS_TRACKING, unownedVerdict: 'declared' }))
  const plainBody = plain.all.filter((a) => hasOp(a, 'notes_write', 'upsert')).flatMap(opsOf).find((o) => o.key === 'session-tracking' && String(o.itemId) === B).body
  assert.match(plainBody, /^Deviations: wrote b\.js outside its declared files: the planning note names the file$/m)
  const undeclared = runToDone(unownedOpts({ unownedVerdict: 'undeclared' }))
  assert.match(JSON.stringify(undeclared.readState().postRun.items.bbbbbbbb), /verify: implementer wrote unowned b\.js/)
  assert.ok(!advanceIds(undeclared).includes(B))
  const none = runToDone({ commitsB: true, missingCommit: true })
  assert.equal(decidesOf(none, 'unowned-writes').length, 0, 'a finding that is not an ownership finding asks nothing')
})

test('8934e6dd O1 (invalid judgement): an unowned-writes judgement invalid twice stops the item with verify: <its first finding>', () => {
  const ex = new Executor(unownedOpts({ badDecide: { 'unowned-writes': { items: [{ short: 'bbbbbbbb', verdict: 'maybe', reason: 'x' }] }, times: 2 } }))
  assert.equal(ex.run().code, 0)
  assert.equal(decidesOf(ex, 'unowned-writes').length, 2, 'asked, then asked again with a reason')
  assert.match(JSON.stringify(ex.readState().postRun.items.bbbbbbbb), /verify: implementer wrote unowned b\.js/)
  assert.ok(!advanceIds(ex).includes(B), 'the stopped item is not advanced')
})

test('8934e6dd O1 (C5): where a seat owns the closure record, a declared ownership finding is a gap line in the closed report', () => {
  const ex = runToDone(unownedOpts({ unownedVerdict: 'declared' }))
  assert.match(closedText(ex), /needs: .*bbbbbbbb ownership declared, Deviations not written/)
  assert.ok(advanceIds(ex).includes(B))
})

// ---- Change 5: the closed report counts what the orchestrator settled ----
test('8934e6dd S1: the closed report counts the saved dispositions, the rejected carry-ins and the declared ownership findings', () => {
  const none = runToDone({})
  assert.match(closedText(none), /\nsettled: findings fixed 0, follow-up 0, accepted 0; carry-ins rejected 0; ownership declared 0\nneeds: /)
  const lines = ['B1: fixed abc1234', 'O1: follow-up dddddddd-4444-4444-8444-444444444444', 'O2: accepted: noted', 'O3: accepted: noted']
  const ex = new Executor(unownedOpts({ reviewItems: ['aaaaaaaa'], unownedVerdict: 'declared', reviewOutcomes: [FAIL_B1(), PASS_O2()], dispositionLines: lines }))
  mkdirSync(join(ex.runDir, 'step', 'plan'), { recursive: true })
  const late = [
    { itemId: A, key: 'carry-in-1', line: 'carry-in-1: rejected because the file is not in scope' },
    { itemId: A, key: 'carry-in-2', line: 'carry-in-2: in scope (AC 1)' },
    { itemId: B, key: 'carry-in-3', line: 'carry-in-3: rejected because it is a later feature' },
  ]
  writeFileSync(join(ex.runDir, 'step', 'plan', 'late-carry-ins.json'), JSON.stringify({ lines: late.map((l) => ({ ...l, line: 'carry-in-0: in scope (AC 9)' })) }))
  writeFileSync(join(ex.runDir, 'step', 'plan', 'late-carry-ins.r1.json'), JSON.stringify({ lines: late }))
  assert.equal(ex.run().code, 0)
  assert.match(closedText(ex), /\nsettled: findings fixed 1, follow-up 1, accepted 2; carry-ins rejected 2; ownership declared 1\nneeds: /)
  assert.ok(!closedText(ex).includes('settled: findings fixed 1, follow-up 1, accepted 2; carry-ins rejected 0'))
})

// item bbbbbbbb's tagged commit writes b.js and c.js, neither declared by a planning note: two ownership findings on one item
const UNOWNED_TWO_B = (repo) => {
  writeFileSync(join(repo, 'b.js'), 'x')
  writeFileSync(join(repo, 'c.js'), 'x')
  gitIn(repo, ['add', 'b.js', 'c.js'])
  return gitIn(repo, ['commit', '-q', '-m', 'feat: b [bbbbbbbb]', '-m', 'Seat: implementer'])
}

test('8934e6dd S1 (B1): ownership declared counts the ownership findings of the declared items, not the items', () => {
  const ex = runToDone(unownedOpts({ commitB: UNOWNED_TWO_B, unownedVerdict: 'declared' }))
  assert.deepEqual(decidesOf(ex, 'unowned-writes')[0].inputs.items[0].findings, ['implementer wrote unowned b.js', 'implementer wrote unowned c.js'])
  assert.match(closedText(ex), /; ownership declared 2\nneeds: /)
})

test('8934e6dd S1 (O4): the rejected carry-ins of every resumed generation count: plan/g<gen> answers join plan/ ones', () => {
  const ex = new Executor({})
  const state = JSON.parse(readFileSync(ex.statePath, 'utf8'))
  writeFileSync(ex.statePath, JSON.stringify({ ...state, planning: { ...(state.planning || {}), finished: true, gen: 2 } }))
  const rejected = (n, id = A) => ({ itemId: id, key: `carry-in-${n}`, line: `carry-in-${n}: rejected because it is later` })
  const inScope = (n, id = A) => ({ itemId: id, key: `carry-in-${n}`, line: `carry-in-${n}: in scope (AC 1)` })
  const put = (dir, name, lines) => {
    mkdirSync(join(ex.runDir, 'step', ...dir), { recursive: true })
    writeFileSync(join(ex.runDir, 'step', ...dir, name), JSON.stringify({ lines }))
  }
  put(['plan'], 'late-carry-ins.json', [rejected(1)])
  put(['plan', 'g1'], 'late-carry-ins.json', [inScope(2), inScope(3)])
  put(['plan', 'g1'], 'late-carry-ins.r1.json', [rejected(2), rejected(3)])
  put(['plan', 'g2'], 'late-carry-ins.json', [rejected(4, B)])
  assert.equal(ex.run().code, 0)
  assert.match(closedText(ex), /; carry-ins rejected 4; ownership declared 0\nneeds: /)
})

// Issue 845: a fix cycle that is not a recorded Fail, and every in-run re-review, reach extra-seats.
const extraLine = (ex) => lastProvenanceBody(ex, 'aaaaaaaa').split(/\r?\n/).find((l) => l.startsWith('extra-seats=')) || ''
const cyclesOf = (ex) => retroMetrics({ items: [{ id: 'aaaaaaaa-1111-4111-8111-111111111111', type: 'feature-task', runId: 'r-1', delegationMetadata: lastProvenanceBody(ex, 'aaaaaaaa'), sessionTracking: null }] }).fixCycle.cycles

test('RS-1: an observation-fix cycle writes an implementer-a1 extra-seats row of cause review', () => {
  const ex = runToDone(obsOpts({ delegationMetadata: true, reviewOutcomes: [OBS('implementer')] }))
  assert.match(extraLine(ex), /implementer-a1:[^:,]+:[^:,]+:[^:,]+:review/)
  assert.equal(ex.readState().phase, 'closed')
})

test('RS-2: a mechanical Fail run also records its re-review as a reviewer-a1 row of cause review', () => {
  const ex = runToDone(fixCycleOpts({ delegationMetadata: true }))
  const line = extraLine(ex)
  assert.match(line, /implementer-a1:/)
  assert.match(line, /reviewer-a1:[^:,]+:[^:,]+:[^:,]+:review/)
})

test('RS-3: retroMetrics counts cycle 1 from both rewritten bodies', () => {
  const obs = cyclesOf(runToDone(obsOpts({ delegationMetadata: true, reviewOutcomes: [OBS('implementer')] })))
  assert.deepEqual(obs.map((c) => c.cycle), [1])
  const fail = cyclesOf(runToDone(fixCycleOpts({ delegationMetadata: true })))
  assert.deepEqual(fail.map((c) => c.cycle), [1])
  assert.ok(fail[0].seats.includes('reviewer-a1') && fail[0].seats.includes('implementer-a1'))
})

// ---------------------------------------------------------------------------------------------
// Item 7bc14885: the functions extracted from postRunStep (batchReturn .. numberActions) pinned one by one.
// NOT blind: written from the mutant table of the item's task-scope, each test named for the mutant it kills (M<nn>).
// Oracles are post-run.md (answer each batch with one {id, ok} per action, in order; ids `<seq>.<i>`) and the existing
// tests S5, S12, S13, S15, S16, FC6 named beside each test.
// ---------------------------------------------------------------------------------------------
const stepName = (a) => norm(a.saveAs || '').split('/step/')[1]
const endsWith = (a, name) => norm(a.saveAs || '').endsWith('/' + name)

test('T1 (M04): an answer to the re-emitted rest of a batch is accepted: the re-emitted actions are the pending batch, one {id, ok} each, in order', () => {
  const ex = new Executor()
  const res = ex.run({ until: (batch) => batch.filter((a) => a.kind !== 'done').length >= 2 })
  assert.equal(res.code, 0, res.stderr)
  const live = res.out.actions.filter((a) => a.kind !== 'done')
  ex.perform(live[0])
  const again = ex.step()
  assert.equal(again.code, 0, again.stderr)
  const rest = again.out.actions.filter((a) => a.kind !== 'done')
  assert.deepEqual(rest.map((a) => a.id), live.slice(1).map((a) => a.id))
  const results = rest.map((a) => ex.perform(a))
  const answered = ex.step(results)
  assert.equal(answered.code, 0, answered.stdout + answered.stderr)
  assert.equal(ex.finish(answered).code, 0)
})

test('T2 (M01, M05, M06): a notification wait answered ok without a saved notification waits again under a new id and counts one turn', () => {
  const ex = new Executor({ method: 'A' })
  const first = ex.step()
  assert.equal(first.code, 0, first.stderr)
  assert.equal(first.out.actions.length, 1)
  const wait = first.out.actions[0]
  assert.equal(wait.kind, 'wait')
  assert.equal(wait.for, 'notification')
  const second = ex.step([{ id: wait.id, ok: true }])
  assert.equal(second.code, 0, second.stdout + second.stderr)
  assert.equal(second.out.actions.length, 1)
  assert.equal(second.out.actions[0].kind, 'wait')
  assert.notEqual(second.out.actions[0].id, wait.id)
  assert.equal(ex.turnsSeen[1].turns, ex.turnsSeen[0].turns + 1)
  checkTurns(ex)
})

test('T3 (M07): the first post-run batch of a launched run records phase notified in state.json as well as in its update', () => {
  const ex = new Executor({ reviewItems: ['aaaaaaaa'] })
  const r = ex.step()
  assert.equal(r.code, 0, r.stderr)
  const update = r.out.actions.find((a) => hasOp(a, 'runs_write', 'update') && JSON.stringify(a).includes('"phase":"notified"'))
  assert.ok(update, 'the batch carries the update to notified')
  assert.equal(ex.readState().phase, 'notified')
})

test('T4 (M08): a result.json that holds a token key exits 3 and leaves state.json unchanged', () => {
  const ex = new Executor({ reviewItems: ['aaaaaaaa'] })
  const first = ex.step()
  for (const a of first.out.actions) ex.perform(a)
  const resultPath = join(ex.runDir, 'result.json')
  const result = JSON.parse(readFileSync(resultPath, 'utf8'))
  assert.ok(result.items.length > 0)
  result.items[0].seatToken = 'T'
  writeFileSync(resultPath, JSON.stringify(result))
  const before = readFileSync(ex.statePath, 'utf8')
  const r = ex.invoke()
  assert.equal(r.code, 3, r.stdout + r.stderr)
  assert.equal(readFileSync(ex.statePath, 'utf8'), before)
})

test('T5 (M09, M12): two run-token calls of one batch refused unauthenticated cost one reissue, and both are sent again', () => {
  const lost = (a) => a.kind === 'call' && (endsWith(a, 'notified.json') || endsWith(a, 'run.json'))
  const ex = new Executor({ fault: (a) => (lost(a) ? errorAnswer('unauthenticated') : undefined) })
  const res = ex.run({ max: 30 })
  assert.equal(res.code, 0, res.stderr + res.stdout)
  assert.ok(ex.doneAction, 'the run ends in done')
  assert.equal(ex.all.filter((a) => hasOp(a, 'runs_write', 'reissue')).length, 1)
  const names = ex.all.map(stepName)
  assert.ok(names.includes('notified.r1.json'), 'notified is sent again: ' + names)
  assert.ok(names.includes('run.r1.json'), 'run is sent again: ' + names)
})

test('T6 (M10, M11): a reissue answered with an error ends the run with a decision report after exactly one reissue', () => {
  const ex = new Executor({
    unauthenticatedOn: 'update', executor: { reissue: true },
    fault: (a) => (hasOp(a, 'runs_write', 'reissue') ? errorAnswer('forbidden') : undefined),
  })
  const res = ex.run({ max: 20 })
  assert.equal(res.code, 0, res.stderr + res.stdout)
  assert.ok(ex.doneAction, 'the run ends in done')
  assert.equal(ex.all.filter((a) => hasOp(a, 'runs_write', 'reissue')).length, 1)
  assert.ok(ex.all.some((a) => a.kind === 'report' && a.event === 'decision' && /reissue run token/.test(a.text)))
})

test('T7 (M12): the batch that reissues sends no run-token call; the next batch sends the refused call again and the run finishes', () => {
  const ex = new Executor({ unauthenticatedOn: 'update', executor: { reissue: true }, reviewItems: ['aaaaaaaa'] })
  const res = ex.run({ max: 40 })
  assert.equal(res.code, 0, res.stderr + res.stdout)
  assert.ok(ex.doneAction, 'the run ends in done')
  const at = ex.batches.findIndex((b) => b.some((a) => hasOp(a, 'runs_write', 'reissue')))
  assert.ok(at >= 0, 'a reissue batch exists')
  assert.ok(!ex.batches[at].some((a) => a.kind === 'call' && norm(a.tokenFile || '').endsWith('/coordinator.token')), 'no run-token call beside the reissue')
  assert.ok(ex.batches[at + 1].some((a) => endsWith(a, 'notified.r1.json')), 'the next batch sends notified again')
})

test('T8 (M13): an assign refused run_at_capacity is sent again, its answer file named .r1', () => {
  let faulted = false
  const ex = new Executor({
    reviewItems: ['aaaaaaaa'],
    fault: (a) => { if (!faulted && hasOp(a, 'runs_write', 'assign')) { faulted = true; return errorAnswer('run_at_capacity') } return undefined },
  })
  const res = ex.run({ max: 40 })
  assert.equal(res.code, 0, res.stderr + res.stdout)
  assert.ok(ex.doneAction, 'the run ends in done')
  assert.ok(faulted, 'an assign was refused')
  const names = ex.all.map(stepName)
  assert.ok(names.includes('aaaaaaaa/assign-reviewer-0.r1.json'), 'the assign is sent again: ' + names)
})

test('T9 (M03): a failed result entry with no saved answer stops its item with the reason `read schema boom`', () => {
  const ex = new Executor({ reviewItems: ['aaaaaaaa'] })
  let res = ex.step()
  for (let i = 0; i < 40 && res.code === 0 && !res.out.actions.some((a) => a.kind === 'done'); i += 1) {
    const results = []
    for (const a of res.out.actions) {
      if (a.kind === 'done') continue
      if (isSchemaRead(a, 'aaaaaaaa')) results.push({ id: a.id, ok: false, error: { code: 'boom' } })
      else results.push(ex.perform(a))
    }
    res = ex.step(results)
  }
  assert.equal(res.code, 0, res.stderr + res.stdout)
  assert.ok(ex.doneAction, 'the run ends in done')
  assert.match(JSON.stringify([ex.readState(), ex.reports, ex.doneAction]), /read schema boom/)
})

test('T10 (M15): the first post-run batch holds the notified update, the seats read and the schema reads together', () => {
  const ex = new Executor({ reviewItems: ['aaaaaaaa'] })
  const r = ex.step()
  assert.equal(r.code, 0, r.stderr)
  const names = r.out.actions.map(stepName)
  for (const want of ['notified.json', 'seats.json', 'aaaaaaaa/schema.json', 'bbbbbbbb/schema.json']) assert.ok(names.includes(want), `${want} in ${names}`)
})

test('T12 (M02): the planning loop of an unfinished Method B run hands off to the post-run half in one entry that counts one turn', () => {
  const ex = new Executor()
  writeFileSync(ex.statePath, JSON.stringify(initState(ex.bound, 'B')))
  ex.initialTurns = ex.readState().turns || 0
  const res = ex.run({ max: 200 })
  assert.equal(res.code, 0, res.stderr + res.stdout)
  assert.ok(ex.doneAction, 'the run ends in done')
  checkTurns(ex)
})
const DOCS_LIVE = [{ step: 'live', when: 'post-merge', appliesTo: ['docs/**'] }]
const NO_SUCH_SHA = 'e'.repeat(40)

// A clone whose origin merged a docs change after the clone was made. -> {clone, sha}
function staleClone() {
  const origin = tmpDir('origin-')
  gitIn(origin, ['init', '-q'])
  gitIn(origin, ['commit', '--allow-empty', '-q', '-m', 'base'])
  const clone = join(tmpDir('clone-'), 'c')
  gitIn(origin, ['clone', '-q', origin, clone])
  mkdirSync(join(origin, 'docs'))
  writeFileSync(join(origin, 'docs', 'a.md'), 'a\n')
  gitIn(origin, ['add', '-A'])
  return { clone, sha: gitIn(origin, ['commit', '-q', '-m', 'merged on the host']) }
}

// A closed run whose git actions really run.
function realGitRun(steps, mutate) {
  const ex = shipRun(steps, {}, { mutatePlan: (b) => { b.meta.postRun = steps; mutate(b) } })
  ex.answerGit = (a) => {
    const r = spawnSync('git', a.argv, { encoding: 'utf8' })
    return { status: r.status, stdout: r.stdout, stderr: r.stderr }
  }
  return ex
}

// =============================================================================================
// Item a23dfba7: a diff git could not read is an error, never "no file changed", for every declared step with appliesTo.
// =============================================================================================
test('a23dfba7: a merge the clone has not fetched is fetched once, and its appliesTo step runs before the items ship', () => {
  const inRoot = (b, clone) => { b.args.repoRoot = clone }
  // no repository root: the first worktree is gone, the second one can answer
  const inWorktrees = (b, clone) => {
    delete b.args.repoRoot
    b.args.items.forEach((it, i) => { it.worktree = i === 0 ? join(clone, 'removed') : clone })
  }
  // the repository root is gone (a removed linked worktree): the item worktrees still answer
  const goneRoot = (b, clone) => {
    b.args.repoRoot = join(clone, 'removed')
    b.args.items.forEach((it) => { it.worktree = clone })
  }
  for (const place of [inRoot, inWorktrees, goneRoot]) {
    const { clone, sha } = staleClone()
    const ex = realGitRun(DOCS_LIVE, (b) => place(b, clone))
    shipFlow(ex, SHIP)
    const flat = shipFlow(ex, { ...MERGED, sha })
    assert.deepEqual(fetches(flat).map((a) => [a.argv[0], resolve(a.argv[1]).toLowerCase(), ...a.argv.slice(2)]), [['-C', resolve(clone).toLowerCase(), 'fetch', 'origin']], place.name)
    assert.equal(stepDecides(flat).length, 1, place.name)
    assert.equal(advances(flat).length, 1, place.name)
  }
})

test('a23dfba7: a merge no fetch can find holds the items, and merged sent again fetches again', () => {
  const { clone } = staleClone()
  const ex = realGitRun(DOCS_LIVE, (b) => { b.args.repoRoot = clone })
  shipFlow(ex, SHIP)
  for (let turn = 0; turn < 2; turn += 1) {
    const flat = shipFlow(ex, { ...MERGED, sha: NO_SUCH_SHA })
    assert.equal(fetches(flat).length, 1, 'entry ' + turn)
    assert.equal(stepDecides(flat).length + upserts(flat).length + advances(flat).length, 0, 'nothing runs or ships')
    assert.ok(reportsOf(flat).some((t) => t.includes('git cannot diff eeeeeeeeeeee^1..eeeeeeeeeeee: fetch the merge, then send merged again; held ' + SHIP_A)), reportsOf(flat).join('\n'))
  }
})

test('a23dfba7: with no appliesTo on a post-merge step nothing is fetched and an unknown merge still ships', () => {
  const { clone } = staleClone()
  const ex = realGitRun([...LIVE, { step: 'fold', when: 'accept', appliesTo: ['docs/**'] }], (b) => { b.args.repoRoot = clone })
  shipFlow(ex, SHIP)
  const flat = shipFlow(ex, { ...MERGED, sha: NO_SUCH_SHA })
  assert.equal(fetches(flat).length, 0)
  assert.equal(stepDecides(flat).length, 1)
  assert.equal(advances(flat).length, 1)
})

test('a23dfba7: an accept diff that cannot be read does not arm the merge', () => {
  const steps = [{ step: 'fold', when: 'accept', appliesTo: ['docs/**'] }]
  const ex = realGitRun(steps, (b) => { b.args.baseSha = NO_SUCH_SHA })
  const flat = shipFlow(ex, SHIP)
  assert.equal(armed(flat), false)
  assert.ok(reportsOf(flat).some((t) => t.includes('accept steps: git cannot diff eeeeeeeeeeee..HEAD')), reportsOf(flat).join('\n'))
})

test('a23dfba7: a post-run diff that cannot be read is named in the closed report', () => {
  const steps = [{ step: 'notes', when: 'post-run', appliesTo: ['docs/**'] }]
  const ex = realGitRun(steps, (b) => { b.args.baseSha = NO_SUCH_SHA })
  assert.ok(ex.reports.some((r) => r.event === 'closed' && r.text.includes('post-run: git cannot diff eeeeeeeeeeee..HEAD, check its appliesTo steps')), ex.reports.map((r) => r.text).join('\n'))
})

test('355f1bfa: a changed file with a non-ASCII name matches appliesTo', () => {
  for (const name of ['caf\u00e9.md', 'plain.md']) {
    const ex = realGitRun([{ step: 'live', when: 'post-merge', appliesTo: ['docs/' + name] }], () => {})
    shipFlow(ex, SHIP)
    mkdirSync(join(ex.repo, 'docs'), { recursive: true })
    writeFileSync(join(ex.repo, 'docs', name), 'a\n')
    gitIn(ex.repo, ['add', '-A'])
    const sha = gitIn(ex.repo, ['commit', '-q', '-m', 'merged'])
    assert.equal(stepDecides(shipFlow(ex, { ...MERGED, sha })).length, 1, name)
  }
})
