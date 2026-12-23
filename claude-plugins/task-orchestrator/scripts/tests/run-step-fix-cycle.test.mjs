// run-step-fix-cycle.test.mjs - part of the `step` tests; the shared harness is run-step-harness.mjs.

import '../../hooks/tests/hermetic-home.mjs'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import {
  SERVER_RUN, A, B, norm, isTool, opsOf, hasOp, opOf, transitionsOf, kindsOf, gitIn, EXECUTOR, Executor, runToDone, DECIDE_SETUPS, checkTurns, GOOD_LINES, fixCycleOpts, dispatches, decidesOf, advanceIds, errorAnswer, forItem, isSchemaRead, mergeFlow,
} from './run-step-harness.mjs'

const isFinal = (a) => a.kind === 'decide' || a.kind === 'wait' || a.kind === 'done'

// =============================================================================================
// Edge
// =============================================================================================
test('S10 (AC2): in every batch at most one decide, wait or done, and it is last; no action reads a saveAs of its own batch; every non-done action has an absolute saveAs inside the run folder', () => {
  for (const opts of [{}, { reviewItems: ['aaaaaaaa'] }, { executor: { kind: 'background-agent', reportTo: 'main' }, reviewItems: ['aaaaaaaa'], sweepA: [{ kind: 'docs', grep: 'g', hits: 1, disposed: 1, unowned: ['docs/a.md'] }] }]) {
    const ex = runToDone(opts)
    const root = norm(ex.runDir)
    for (const batch of ex.batches) {
      const finals = batch.filter(isFinal)
      assert.ok(finals.length <= 1, 'at most one decide/wait/done: ' + kindsOf(batch))
      if (finals.length === 1) assert.equal(batch[batch.length - 1], finals[0], 'the judgement action is last')
      const ids = batch.map((a) => a.id)
      assert.equal(new Set(ids).size, ids.length, 'ids are unique in a batch')
      for (const a of batch) {
        if (a.kind !== 'done') {
          assert.ok(isAbsolute(a.saveAs), 'saveAs is absolute: ' + a.saveAs)
          assert.ok(norm(a.saveAs).startsWith(root + '/'), 'saveAs is inside the run folder: ' + a.saveAs)
        }
        const others = batch.filter((o) => o !== a && o.saveAs).map((o) => JSON.stringify(o.saveAs).slice(1, -1))
        const text = JSON.stringify({ ...a, saveAs: undefined, id: undefined })
        for (const s of others) assert.ok(!text.includes(s), `${a.id} reads the saveAs ${s} of its own batch`)
      }
    }
    assert.equal(ex.batches[ex.batches.length - 1].at(-1).kind, 'done')
  }
})

test('S11 (AC4): run_paused on the notified update sends a paused report; verify and the notes audit still run; no assign or dispatch follows', () => {
  const ex = runToDone({ pausedOn: true, reviewItems: ['aaaaaaaa'] })
  assert.ok(ex.reports.some((r) => r.event === 'paused'), 'a paused report is sent')
  const pausedAt = ex.all.findIndex((a) => a.kind === 'report' && a.event === 'paused')
  assert.ok(ex.calls.some((a) => isTool(a, 'notes_read') && (a.args || {}).select === 'list'), 'the notes audit still ran')
  assert.ok(ex.all.some((a) => isTool(a, 'advance')), 'post-run work that needs no new seat continues')
  const after = ex.all.slice(pausedAt + 1)
  assert.ok(!after.some((a) => hasOp(a, 'runs_write', 'assign')), 'no assign after the pause')
  assert.ok(!after.some((a) => a.kind === 'dispatch'), 'no dispatch after the pause')
  assert.ok(!ex.all.some((a) => a.kind === 'dispatch'), 'no review dispatch in a paused run')
})

test('S12 (AC8): re-entry with no --result mid-batch returns only actions whose saveAs is absent; a saved advance is never re-emitted', () => {
  const ex = new Executor()
  const res = ex.run({ until: (batch) => batch.filter((a) => a.kind !== 'done').length >= 2 })
  assert.equal(res.code, 0, res.stderr)
  const batch = res.out.actions
  const live = batch.filter((a) => a.kind !== 'done')
  // save the answer of the first action only, then re-enter without a result
  ex.perform(live[0])
  const again = ex.step()
  assert.equal(again.code, 0, again.stderr)
  const ids = again.out.actions.map((a) => a.id)
  assert.ok(!ids.includes(live[0].id), 'the saved action is not re-emitted')
  for (const a of live.slice(1)) assert.ok(ids.includes(a.id), `unsaved ${a.id} is re-emitted`)
  // advance: carry the run to the advance batch, save every answer of it, re-enter with no result
  const ex2 = new Executor()
  const atAdvance = ex2.run({ until: (b) => b.some((a) => isTool(a, 'advance')) })
  assert.equal(atAdvance.code, 0, atAdvance.stderr)
  for (const a of atAdvance.out.actions) ex2.perform(a)
  const re = ex2.step()
  assert.equal(re.code, 0, re.stderr)
  assert.ok(!re.out.actions.some((a) => isTool(a, 'advance')), 'a saved advance never re-emits')
  const savedIds = atAdvance.out.actions.map((a) => a.id)
  assert.ok(!re.out.actions.some((a) => savedIds.includes(a.id)), 'no saved action returns')
})

test('S13 (AC7): turns grows by one on a no-result entry and after a wait, and by nothing on a call that carries a result', () => {
  const ex = runToDone({ reviewItems: ['aaaaaaaa'] })
  checkTurns(ex)
  assert.ok(ex.turnsSeen.length > 2)
  // a re-entry with no result counts again (D-g: per entry, not per call)
  const e2 = new Executor()
  const first = e2.step()
  const t1 = e2.readState().turns
  e2.step()
  assert.equal(e2.readState().turns, t1 + 1)
  assert.equal(first.code, 0)
})

test('S14 (AC3): with no tokens/ directory, and with a directory standing where a token file would be, the run reaches done; assign carries tokenOut to tokens/<short>.<seat>.token', () => {
  const ex = new Executor({ reviewItems: ['aaaaaaaa'] })
  assert.equal(existsSync(join(ex.runDir, 'tokens')), false)
  mkdirSync(join(ex.runDir, 'tokens', 'coordinator.token'), { recursive: true })
  mkdirSync(join(ex.runDir, 'tokens', 'aaaaaaaa.implementer.token'), { recursive: true })
  const res = ex.run()
  assert.equal(res.code, 0, res.stderr + res.stdout)
  assert.ok(ex.doneAction)
  const assigns = ex.all.filter((a) => hasOp(a, 'runs_write', 'assign'))
  assert.ok(assigns.length > 0)
  for (const a of assigns) {
    assert.ok(Array.isArray(a.tokenOut) && a.tokenOut.length > 0, 'assign names tokenOut')
    for (const t of a.tokenOut) {
      assert.equal(typeof t.field, 'string')
      assert.ok(t.field.length > 0)
      assert.match(norm(t.path), /\/tokens\/[0-9a-f]{8}\.[a-z0-9-]+\.token$/)
    }
  }
  assert.ok(assigns.some((a) => a.tokenOut.some((t) => norm(t.path).endsWith('/tokens/aaaaaaaa.reviewer.token'))), 'the reviewer assign carries tokenOut for its own token file')
  assert.equal(existsSync(join(ex.runDir, 'tokens')), false, 'AC7: tokens/ (a directory standing in for a token file included) is removed once the run is done')
})

test('S15 (AC5): unauthenticated on a run-token call - reissue true re-issues on the director profile into coordinator.token; reissue false ends in done with a decision report and a needs line, and no reissue', () => {
  const yes = new Executor({ unauthenticatedOn: 'update', executor: { reissue: true } })
  const r1 = yes.run({ max: 20 })
  assert.equal(r1.code, 0, r1.stderr)
  const reissue = yes.all.find((a) => hasOp(a, 'runs_write', 'reissue'))
  assert.ok(reissue, 'a runs_write reissue call is emitted')
  assert.equal(reissue.profile, 'director')
  assert.ok(Array.isArray(reissue.tokenOut) && reissue.tokenOut.some((t) => norm(t.path).endsWith('/tokens/coordinator.token')))
  const no = new Executor({ unauthenticatedOn: 'update', executor: { reissue: false } })
  const r2 = no.run({ max: 20 })
  assert.equal(r2.code, 0, r2.stderr)
  assert.ok(!no.all.some((a) => hasOp(a, 'runs_write', 'reissue')), 'no reissue call')
  assert.ok(no.doneAction, 'the run ends in done')
  const text = JSON.stringify(no.all.filter((a) => a.kind === 'report' || a.kind === 'done'))
  assert.match(text, /decision/)
  assert.match(text, /reissue run token \S+, then re-enter/)
  assert.ok(no.all.some((a) => a.kind === 'report' && a.event === 'decision' && /reissue run token/.test(a.text)), 'a run action stays a decision report')
})

test('S16 (AC4): Method A with started:false in the notification closes the run with reason failed', () => {
  const ex = new Executor({
    method: 'A',
    notification: { contract: 'implement-wave/result-v1', started: false, runId: 'r-202609281200-bbbbbbbb', serverRunId: SERVER_RUN, items: [], refused: [], deferred: [] },
  })
  const res = ex.run({ max: 20 })
  assert.equal(res.code, 0, res.stderr + res.stdout)
  assert.ok(ex.all.some((a) => a.kind === 'wait' && a.for === 'notification'), 'Method A waits for the notification')
  const close = ex.all.find((a) => hasOp(a, 'runs_write', 'close'))
  assert.ok(close, 'a close is emitted')
  assert.equal(opOf(close, 'close').reason, 'failed')
  assert.ok(ex.turnsSeen.some((t) => t.afterWait), 'the run waited at least once')
  checkTurns(ex)
})

test('S17: phase closed with [{event:"merged",sha}] reads the rule and decides project-step per post-merge step; a closed call with no event or an unknown event exits 2', () => {
  const postRun = [{ step: 'live-acceptance', when: 'post-merge', rule: 'live-checks' }]
  const ex = runToDone({ mutatePlan: (b) => { b.meta.postRun = postRun } })
  assert.equal(ex.readState().phase, 'closed')
  const noEvent = ex.invoke()
  assert.equal(noEvent.code, 2, 'closed with no event: ' + noEvent.stdout + noEvent.stderr)
  const bogus = ex.invoke([{ event: 'bogus' }])
  assert.equal(bogus.code, 2, 'unknown event')
  const before = readFileSync(ex.statePath, 'utf8')
  const merged = ex.invoke([{ event: 'merged', sha: 'c'.repeat(40) }])
  assert.equal(merged.code, 0, merged.stdout + merged.stderr)
  assert.ok(before.length > 0)
  const batches = [merged.out.actions]
  let res = merged
  for (let i = 0; i < 12 && !res.out.actions.some((a) => a.kind === 'done'); i += 1) {
    const results = []
    for (const a of res.out.actions) { ex.all.push(a); const r = ex.perform(a); if (r) results.push(r) }
    res = ex.invoke(results)
    assert.equal(res.code, 0, res.stdout + res.stderr)
    batches.push(res.out.actions)
  }
  const flat = batches.flat()
  flat.forEach((a) => { if (!ex.all.includes(a)) ex.all.push(a) })
  const rulesCall = flat.find((a) => isTool(a, 'config') && JSON.stringify(a).includes('live-checks'))
  assert.ok(rulesCall, 'the step rule is fetched with a config rules call')
  assert.ok(JSON.stringify(rulesCall).includes('rules'))
  const decide = flat.find((a) => a.kind === 'decide' && ex.kindOf(a) === 'project-step')
  assert.ok(decide, 'a project-step decide per post-merge step')
  assert.ok(JSON.stringify(decide.inputs).includes('live-acceptance'))
  assert.ok(flat.indexOf(rulesCall) < flat.indexOf(decide), 'the rule is read before the judgement')
})

test('RS1 (99fa56dc AC2): a skill-only post-merge step fetches no rule and passes the skill to project-step', () => {
  const ex = runToDone({ mutatePlan: (b) => { b.meta.postRun = [{ step: 'ship', when: 'post-merge', skill: 'release' }] } })
  let res = ex.invoke([{ event: 'merged', sha: 'c'.repeat(40) }])
  assert.equal(res.code, 0, res.stdout + res.stderr)
  const flat = [...res.out.actions]
  for (let i = 0; i < 12 && !res.out.actions.some((a) => a.kind === 'done'); i += 1) {
    const results = []
    for (const a of res.out.actions) { const r = ex.perform(a); if (r) results.push(r) }
    res = ex.invoke(results)
    assert.equal(res.code, 0, res.stdout + res.stderr)
    flat.push(...res.out.actions)
  }
  assert.equal(flat.some((a) => isTool(a, 'config')), false, 'no rule is read for a step that names none')
  const decide = flat.find((a) => a.kind === 'decide' && ex.kindOf(a) === 'project-step')
  assert.ok(decide, 'a project-step decide for the step')
  assert.equal(decide.inputs.skill, 'release')
  assert.equal(decide.inputs.rule, null)
})

test('probe: CRLF line endings in executor.json and a --result file are accepted', () => {
  const ex = new Executor()
  writeFileSync(ex.executorPath, JSON.stringify(EXECUTOR, null, 2).split('\n').join('\r\n'))
  const first = ex.step()
  assert.equal(first.code, 0, first.stderr)
  const live = first.out.actions.filter((a) => a.kind !== 'done')
  for (const a of live) ex.perform(a)
  const body = JSON.stringify(live.map((a) => ({ id: a.id, ok: true })), null, 2).split('\n').join('\r\n')
  const r = ex.invoke(undefined, { raw: body })
  assert.equal(r.code, 0, r.stdout + r.stderr)
})
const confirmationUpserts = (ex) => ex.all.filter((a) => hasOp(a, 'notes_write', 'upsert') && opsOf(a).some((o) => o.key === 'orchestrator-confirmation'))
const isListRead = (a, short) => isTool(a, 'notes_read') && (a.args || {}).select === 'list' && forItem(a, short)

// =============================================================================================
// Fix cycle A1/A2 (finding O12): the fix-cycle branch and the six behaviours the fix introduced.
// Oracles: post-run.md "Fix cycle after a Fail" / "Re-review after fixes" / "Dispositions at child
// close" / SKILL.md retry classes (P, by section), the task-scope items 5, 9 and 10 (T), and the A1
// declarations of the dispatch. All NEW-SURFACE. The fix-cycle scenarios below are labelled FC1-FC7;
// the S-ids of the frozen plan are unchanged.
// =============================================================================================
test('FC1 (A1 1): a close refused with an error other than invalid_run_state keeps the phase, sends a decision report and a retry wait in one batch; the next entry re-sends the close as close-<n>; a second refusal waits at close-retry-<n>; the run closes only once the close succeeds', () => {
  for (const code of ['run_paused', 'forbidden']) {
    let refused = 0
    const fault = (a) => {
      if (!hasOp(a, 'runs_write', 'close') || refused >= 2) return undefined
      refused += 1
      return { ok: false, error: { code: 'partial_failure', kind: 'permanent', message: '1 of 1 elements failed.' }, data: { results: [{ index: 0, ok: false, error: { code, fix: 'f', detail: { pauseReason: 'manual', pauseDecisionId: null } } }], summary: { ok: 0, failed: 1 } } }
    }
    const ex = new Executor({ fault })
    const root = norm(ex.runDir)
    let res = ex.run({ until: (batch) => batch.some((a) => hasOp(a, 'runs_write', 'close')) })
    assert.equal(res.code, 0, res.stderr)
    const phaseAtClose = ex.readState().phase
    assert.notEqual(phaseAtClose, 'closed')

    // first refusal
    res = ex.advance(res)
    assert.equal(res.code, 0, code + ': ' + res.stderr + res.stdout)
    let batch = res.out.actions
    assert.equal(ex.readState().phase, phaseAtClose, code + ': a refused close leaves the phase unchanged')
    assert.ok(batch.some((a) => a.kind === 'report' && a.event === 'decision'), code + ': a decision report is sent: ' + kindsOf(batch))
    let wait = batch[batch.length - 1]
    assert.equal(wait.kind, 'wait', code + ': the batch ends in the wait')
    assert.deepEqual(wait.accept, ['retry','abandon'])
    assert.ok(norm(wait.saveAs).startsWith(root + '/') && norm(wait.saveAs).endsWith('/step/close-retry.json'), wait.saveAs)
    assert.ok(!batch.some((a) => a.kind === 'done' || (a.kind === 'report' && a.event === 'closed')), code + ': no done and no closed report after a refused close')

    // the retry answer: the next entry re-sends the close as close-<n>
    res = ex.advance(res)
    assert.equal(res.code, 0, res.stderr + res.stdout)
    batch = res.out.actions
    const again = batch.find((a) => hasOp(a, 'runs_write', 'close'))
    assert.ok(again, code + ': the close is sent again: ' + kindsOf(batch))
    assert.match(norm(again.saveAs), /\/close-[0-9]+\.json$/)
    assert.equal(opOf(again, 'close').reason, 'completed')

    // second refusal: waits at close-retry-<n>, phase still unchanged
    res = ex.advance(res)
    assert.equal(res.code, 0, res.stderr + res.stdout)
    batch = res.out.actions
    wait = batch[batch.length - 1]
    assert.equal(wait.kind, 'wait', code + ': second refusal waits again')
    assert.match(norm(wait.saveAs), /\/step\/close-retry-[0-9]+\.json$/)
    assert.deepEqual(wait.accept, ['retry','abandon'])
    assert.ok(batch.some((a) => a.kind === 'report' && a.event === 'decision'))
    assert.equal(ex.readState().phase, phaseAtClose)

    // third attempt succeeds: closed only now
    res = ex.finish(res)
    assert.equal(res.code, 0, res.stderr + res.stdout)
    const closes = ex.all.filter((a) => hasOp(a, 'runs_write', 'close'))
    assert.equal(closes.length, 3, code + ': one close per attempt')
    const closedAt = ex.all.findIndex((a) => a.kind === 'report' && a.event === 'closed')
    assert.ok(closedAt > ex.all.lastIndexOf(closes[2]), 'the closed report follows the successful close')
    assert.equal(ex.reports.filter((r) => r.event === 'closed').length, 1)
    assert.equal(ex.readState().phase, 'closed')
  }
})

test('FC2: a mechanical review Fail reseats the fix seat on the open run, dispatches it with the FIX CYCLE line, then the fresh reviewer-a1, then asks for a second review-outcome; a Pass then ends the run', () => {
  const ex = runToDone(fixCycleOpts())
  assert.equal(decidesOf(ex, 'review-outcome').length, 2, 'the Fail and the re-review verdict')
  const fix = dispatches(ex, 'implementer-a1:aaaaaaaa')
  assert.equal(fix.length, 1, 'one fresh implementer-a1 seat')
  const prompt = fix[0].agent.prompt
  assert.match(prompt, /FIX CYCLE A1/)
  assert.ok(prompt.includes("work findings B1 in the item's review register"), 'the ruling clause of a mechanical cycle names the blocking ids')
  const re = dispatches(ex, 'reviewer-a1:aaaaaaaa')
  assert.equal(re.length, 1, 'one fresh reviewer-a1')
  assert.ok(re[0].agent.prompt.includes('against blocking findings B1, and any related fix in that diff.'), 'the re-review judges the blocking finding and related fixes')
  assert.equal(dispatches(ex, 'implementer-a2').length + dispatches(ex, 'reviewer-a2').length, 0, 'a Pass ends the cycles')
  const at = (a) => ex.all.indexOf(a)
  const firstOutcome = ex.all.indexOf(decidesOf(ex, 'review-outcome')[0])
  const secondOutcome = ex.all.indexOf(decidesOf(ex, 'review-outcome')[1])
  assert.ok(firstOutcome < at(fix[0]) && at(fix[0]) < at(re[0]) && at(re[0]) < secondOutcome, 'verdict, fix seat, re-review, second verdict, in that order')
  const reassign = ex.all.slice(firstOutcome, at(fix[0])).find((a) => hasOp(a, 'runs_write', 'assign') && opsOf(a).some((o) => o.op === 'assign' && o.seat === 'implementer' && String(o.itemId).startsWith('aaaaaaaa')))
  assert.ok(reassign, 'the base implementer seat is re-assigned on the open run before the fix seat is dispatched')
  assert.ok(Array.isArray(reassign.tokenOut) && reassign.tokenOut.length > 0, 'the re-assign names tokenOut')
  assert.equal(ex.readState().phase, 'closed')
  assert.ok(decidesOf(ex, 'dispositions').length >= 1, 'a Pass is followed by the dispositions decide')
})

test('FC3 (A1 2): the RE-REVIEW line of reviewer-a1 names the HEAD the first reviewer was dispatched against, never the HEAD after the fix', () => {
  const ex = runToDone(fixCycleOpts())
  assert.equal(ex.fixDispatched, 1, 'harness check: HEAD moved once, after the fix seat')
  assert.equal(ex.heads.length, 2)
  const SHA1 = ex.heads[0].slice(0, 8) // the item worktree HEAD before the fix seat (the first reviewer's)
  const SHA2 = ex.heads[1].slice(0, 8) // HEAD after the fix seat commit
  assert.notEqual(SHA1, SHA2)
  const re = dispatches(ex, 'reviewer-a1:aaaaaaaa')
  assert.equal(re.length, 1)
  const lines = re[0].agent.prompt.split(String.fromCharCode(10)).filter((l) => l.includes('RE-REVIEW'))
  assert.equal(lines.length, 1, 'one RE-REVIEW line')
  assert.ok(lines[0].includes(SHA1), 'names the sha the previous reviewer was dispatched against: ' + lines[0])
  assert.ok(!lines[0].includes(SHA2), 'never the current HEAD: ' + lines[0])
})

test('FC4 (A1 3): the dispositions decide inputs carry the finding ids of every review cycle; a blocking id disposed as anything but fixed, or any id missing, is a bad output re-asked once with a reason', () => {
  // control: a complete register with the blocking id fixed is accepted at the first ask
  const ok = runToDone(fixCycleOpts())
  const asks = decidesOf(ok, 'dispositions')
  assert.equal(asks.length, 1, 'a good output is never re-asked')
  const inputs = JSON.stringify(asks[0].inputs)
  for (const id of ['B1', 'O1', 'O2']) assert.ok(inputs.includes(id), `the inputs carry ${id} (every cycle's ids): ${inputs}`)
  assert.equal(asks[0].reason, undefined)
  const bads = {
    'blocking accepted': { lines: ['B1: accepted: later', 'O1: accepted: noted', 'O2: accepted: noted'], count: '3 of 3 disposed' },
    'blocking follow-up': { lines: ['B1: follow-up 11111111', 'O1: accepted: noted', 'O2: accepted: noted'], count: '3 of 3 disposed' },
    'earlier-cycle blocking id missing': { lines: ['O1: accepted: noted', 'O2: accepted: noted'], count: '2 of 2 disposed' },
    'earlier-cycle observation id missing': { lines: ['B1: fixed abc1234', 'O2: accepted: noted'], count: '2 of 2 disposed' },
  }
  for (const [name, bad] of Object.entries(bads)) {
    const ex = runToDone(fixCycleOpts({ badDecide: { dispositions: bad, times: 1 } }))
    const got = decidesOf(ex, 'dispositions')
    assert.equal(got.length, 2, `${name}: asked, re-asked once with the reason, then accepted (${got.length})`)
    assert.equal(got[0].reason, undefined, name)
    assert.equal(typeof got[1].reason, 'string', name)
    assert.ok(got[1].reason.length > 0, name)
    assert.ok(confirmationUpserts(ex).length >= 1, `${name}: the good second answer is written`)
  }
})

test('FC5 (A1 4): before upserting orchestrator-confirmation step reads it (saveAs <short>/orchestrator-confirmation-read.json, in an earlier batch) and upserts the whole merged body, keeping the earlier A<n> line; an absent note is written from the decided lines alone', () => {
  const prior = 'A1: mechanical fix of B0 at deadbee'
  const ex = runToDone(fixCycleOpts({ bodies: { 'aaaaaaaa:orchestrator-confirmation': prior } }))
  const read = ex.all.find((a) => isTool(a, 'notes_read') && (a.args || {}).select === 'get' && (a.args || {}).key === 'orchestrator-confirmation' && forItem(a, 'aaaaaaaa'))
  assert.ok(read, 'a read of orchestrator-confirmation is emitted')
  assert.ok(isAbsolute(read.saveAs) && norm(read.saveAs).endsWith('/aaaaaaaa/orchestrator-confirmation-read.json'), read.saveAs)
  const ups = confirmationUpserts(ex)
  assert.equal(ups.length, 1, 'one upsert')
  const batchOf = (a) => ex.batches.findIndex((b) => b.includes(a))
  assert.ok(batchOf(read) >= 0 && batchOf(read) < batchOf(ups[0]), 'the read is answered in an earlier batch than the upsert')
  assert.match(norm(ups[0].tokenFile || ''), /\/tokens\/coordinator\.token$/, 'an orchestrator-seat key is written under the run token')
  const body = opsOf(ups[0]).find((o) => o.key === 'orchestrator-confirmation').body
  assert.ok(body.includes(prior), 'the whole merged body keeps the earlier A<n> line: ' + body)
  for (const line of GOOD_LINES()) assert.ok(body.includes(line), `${line} is in the body: ${body}`)
  assert.equal(body.trim().split(String.fromCharCode(10)).pop().trim(), '3 of 3 disposed', 'the register ends N of N disposed')

  const absent = runToDone(fixCycleOpts({
    fault: (a) => (isTool(a, 'notes_read') && (a.args || {}).select === 'get' && (a.args || {}).key === 'orchestrator-confirmation' ? errorAnswer('not_found') : undefined),
  }))
  const up2 = confirmationUpserts(absent)
  assert.equal(up2.length, 1, 'an absent note is still written')
  const body2 = opsOf(up2[0]).find((o) => o.key === 'orchestrator-confirmation').body
  for (const line of GOOD_LINES()) assert.ok(body2.includes(line), body2)
  assert.ok(!body2.includes(prior))
})

test('FC6 (A1 5): a schema or notes-list read whose answer is an error stops that item with reason `read <name> <code>`; the item is neither advanced nor given a reviewer, the other item carries on', () => {
  const reads = { schema: isSchemaRead, 'notes list': isListRead }
  for (const [name, is] of Object.entries(reads)) {
    for (const [target, other] of [['bbbbbbbb', A], ['aaaaaaaa', B]]) {
      const ex = runToDone({ reviewItems: ['aaaaaaaa'], fault: (a) => (is(a, target) ? errorAnswer('forbidden') : undefined) })
      const where = `${name} read of ${target}`
      assert.deepEqual(advanceIds(ex), [other], `${where}: only the other item is advanced`)
      const haystack = JSON.stringify([ex.readState(), ex.reports, ex.doneAction])
      assert.match(haystack, /read [a-z _-]+ forbidden/, `${where}: the stop reason is recorded as read <name> <code>`)
      const reviewer = dispatches(ex, 'reviewer:aaaaaaaa').length
      assert.equal(reviewer, target === 'aaaaaaaa' ? 0 : 1, `${where}: reviewer dispatch`)
    }
  }
})

test('FC7 (A1 6): a retried read (unavailable once) is taken from its .r<n> answer file: the item is not stopped and is advanced as usual', () => {
  const reads = { schema: isSchemaRead, 'notes list': isListRead }
  for (const [name, is] of Object.entries(reads)) {
    let seen = 0
    // aaaaaaaa is the item whose schema has a review phase, so a wrong answer taken from the first (failed) read changes its trigger
    const fault = (a) => {
      if (!is(a, 'aaaaaaaa')) return undefined
      seen += 1
      return seen === 1 ? errorAnswer('unavailable', { kind: 'shedding', retryAfterMs: 5, detail: { retryAfterMs: 5 } }) : undefined
    }
    const ex = runToDone({ reviewItems: ['aaaaaaaa'], fault })
    const reads2 = ex.calls.filter((a) => is(a, 'aaaaaaaa'))
    assert.ok(reads2.length >= 2, `${name}: the read is re-emitted once (${reads2.length})`)
    assert.notEqual(reads2[1].saveAs, reads2[0].saveAs)
    assert.ok(String(reads2[1].saveAs).includes('.r1'), `${name}: the retry answer file is the .r1 one: ${reads2[1].saveAs}`)
    assert.deepEqual(advanceIds(ex), [A, B], `${name}: the retried read's good answer is the one taken`)
    const trigger = ex.all.filter((a) => isTool(a, 'advance')).flatMap((a) => transitionsOf(a)).find((t) => t.itemId === A).trigger
    assert.equal(trigger, 'start', `${name}: A has a review phase in its good schema answer`)
    assert.doesNotMatch(JSON.stringify([ex.readState(), ex.reports, ex.doneAction]), /read [a-z _-]+ unavailable/, `${name}: the item is not stopped`)
  }
})

// Finding O12, remaining gaps: the item stop after a second bad answer beyond review-outcome, and the project-step bad path.
test('O12 (item stop): after a second bad dispositions answer no later dispatch or decide names the item, nothing is written to orchestrator-confirmation, and the closed report lists it', () => {
  const ex = new Executor({ reviewItems: ['aaaaaaaa'], badDecide: { dispositions: DECIDE_SETUPS.dispositions.bad, times: 2 } })
  const res = ex.run()
  assert.equal(res.code, 0, res.stderr)
  const asks = decidesOf(ex, 'dispositions')
  assert.equal(asks.length, 2)
  const later = ex.all.slice(ex.all.indexOf(asks[1]) + 1)
  assert.ok(!later.some((a) => (a.kind === 'dispatch' || a.kind === 'decide') && JSON.stringify(a).includes('aaaaaaaa')), 'no later dispatch or decide names the stopped item')
  assert.equal(confirmationUpserts(ex).length, 0, 'a stopped item gets no disposition register')
  const closed = ex.reports.filter((r) => r.event === 'closed')
  assert.ok(closed.length >= 1 && JSON.stringify(closed).includes('aaaaaaaa'), 'the closed report lists the stopped item')
})

test('O12 (project-step): a bad project-step output (broken outcome enum) is re-emitted once with a reason and never asked a third time; a good one is accepted at the first ask', () => {
  const postRun = [{ step: 'live-acceptance', when: 'post-merge', rule: 'live-checks' }]
  const mutatePlan = (b) => { b.meta.postRun = postRun }
  const asksOf = (flat, ex) => flat.filter((a) => a.kind === 'decide' && ex.kindOf(a) === 'project-step')

  const good = runToDone({ mutatePlan })
  const goodAsks = asksOf(mergeFlow(good), good)
  assert.equal(goodAsks.length, 1)
  assert.equal(goodAsks[0].reason, undefined)

  const bad = runToDone({ mutatePlan, badDecide: { 'project-step': { step: 'live-acceptance', outcome: 'maybe' }, times: 2 } })
  const asks = asksOf(mergeFlow(bad), bad)
  assert.equal(asks.length, 2, 'asked once, re-asked once, never a third time')
  assert.equal(asks[0].reason, undefined)
  assert.equal(typeof asks[1].reason, 'string')
  assert.ok(asks[1].reason.length > 0)
})

// =============================================================================================
// Item 4d338a11: the post-run follow-ups of the 003298a6 review. AC<n> labels are the item's task-scope.
// NOT blind: this section was written by that item's implementer and implementer-a1 with the production
// source open (commits ec4a59843, ab9a7353e, 596bd659e). Other sections claim nothing beyond their own banner.
// =============================================================================================
test('AC1: a retried item with no planner stage keeps its ownership declarations through --prior-result; without it the item stops on verify; a bad contract exits 2 with state unchanged', () => {
  const noPlanner = (b) => b.args.items.forEach((it) => { it.stages = it.stages.filter((st) => st.seat !== 'planner') })
  const priorOut = (short) => ({ proceed: true, mainFiles: [`src/${short}.js`], docFiles: [], testFiles: [], existingTestEdits: [], redProofShape: 'none', sweep: [] })
  const prior = { contract: 'implement-wave/result-v1', items: [A, B].map((id) => ({ id, status: 'done', stages: [{ seat: 'planner', status: 'done' }], outputs: { planner: priorOut(id === A ? 'aaaaaaaa' : 'bbbbbbbb') } })) }
  const commitB = (repo) => {
    writeFileSync(join(repo, 'b.js'), 'x')
    gitIn(repo, ['add', 'b.js'])
    return gitIn(repo, ['commit', '-q', '-m', 'feat: b [bbbbbbbb]', '-m', 'Seat: implementer'])
  }
  const build = (extra) => new Executor({ headRepo: true, baseFromRepo: true, commitB, mutatePlan: noPlanner, ...extra })
  // the declared file is src/bbbbbbbb.js; the commit's file is b.js, so the prior declares it too
  prior.items[1].outputs.planner.mainFiles = ['b.js']
  const without = build({})
  assert.equal(without.run().code, 0)
  assert.match(JSON.stringify(without.readState().postRun.items.bbbbbbbb), /verify: /, 'without the prior result the committed file is unowned')
  const withPrior = build({ priorResult: prior })
  assert.equal(withPrior.run().code, 0)
  assert.ok(!/verify: /.test(JSON.stringify(withPrior.readState().postRun.items.bbbbbbbb)), 'with it there is no ownership finding')
  assert.ok(advanceIds(withPrior).includes(B), 'and the item is advanced')
  assert.match(withPrior.readState().postRun.priorResult, /prior\.json$/, 'the first entry stores the absolute path')

  const bad = build({})
  const badFile = join(bad.dir, 'bad-prior.json')
  writeFileSync(badFile, JSON.stringify({ contract: 'nope' }))
  const before = readFileSync(bad.statePath, 'utf8')
  assert.equal(bad.invoke(undefined, { extra: ['--prior-result', badFile] }).code, 2)
  assert.equal(readFileSync(bad.statePath, 'utf8'), before, 'state unchanged')

  const other = build({ priorResult: prior })
  assert.equal(other.step().code, 0)
  const otherFile = join(other.dir, 'other-prior.json')
  writeFileSync(otherFile, JSON.stringify(prior))
  const stored = readFileSync(other.statePath, 'utf8')
  assert.equal(other.invoke(undefined, { extra: ['--prior-result', otherFile] }).code, 2, 'a different path later is refused')
  assert.equal(readFileSync(other.statePath, 'utf8'), stored)
})

test('[899] an item with no planner stage takes its declared files from an earlier run folder with no --prior-result; two different earlier answers leave it failing closed', () => {
  const noPlanner = (b) => b.args.items.forEach((it) => { it.stages = it.stages.filter((st) => st.seat !== 'planner') })
  const priorFor = (files) => ({ contract: 'implement-wave/result-v1', items: [{ id: B, status: 'done', stages: [{ seat: 'planner', status: 'done' }], outputs: { planner: { proceed: true, mainFiles: files, docFiles: [], testFiles: [], existingTestEdits: [], redProofShape: 'none', sweep: [] } } }] })
  const commitB = (repo) => {
    writeFileSync(join(repo, 'b.js'), 'x')
    gitIn(repo, ['add', 'b.js'])
    return gitIn(repo, ['commit', '-q', '-m', 'feat: b [bbbbbbbb]', '-m', 'Seat: implementer'])
  }
  const earlier = (ex, name, doc) => {
    mkdirSync(join(dirname(ex.runDir), name), { recursive: true })
    writeFileSync(join(dirname(ex.runDir), name, 'result.json'), JSON.stringify(doc))
  }
  const build = () => new Executor({ headRepo: true, baseFromRepo: true, commitB, mutatePlan: noPlanner })

  const one = build()
  earlier(one, 'earlier-run', priorFor(['b.js']))
  assert.equal(one.run().code, 0)
  assert.ok(!/verify: /.test(JSON.stringify(one.readState().postRun.items.bbbbbbbb)), 'the earlier run folder declares b.js, so there is no ownership finding')
  assert.ok(advanceIds(one).includes(B), 'and the item is advanced')

  const two = build()
  earlier(two, 'earlier-run-1', priorFor(['b.js']))
  earlier(two, 'earlier-run-2', priorFor(['elsewhere.js']))
  assert.equal(two.run().code, 0)
  assert.match(JSON.stringify(two.readState().postRun.items.bbbbbbbb), /verify: /, 'two different earlier answers: the committed file stays unowned')
})

test('[21608a30] an item of a type with implementer and reviewer seats only passes verify, is reviewed and is not stopped', () => {
  const commitB = (repo) => {
    writeFileSync(join(repo, 'b.js'), 'x')
    gitIn(repo, ['add', 'b.js'])
    return gitIn(repo, ['commit', '-q', '-m', 'feat: b [bbbbbbbb]', '-m', 'Seat: implementer'])
  }
  const ex = runToDone({ fixture: 'no-planner-seat.json', noPlannerSeat: true, reviewItems: ['bbbbbbbb'], headRepo: true, baseFromRepo: true, commitB })
  const row = ex.readState().postRun.items.bbbbbbbb
  assert.ok(!/verify: /.test(JSON.stringify(row)), 'no ownership finding')
  assert.ok(advanceIds(ex).includes(B), 'the item is advanced')
  assert.equal(dispatches(ex, 'reviewer:bbbbbbbb').length, 1, 'and reviewed')
  assert.notEqual(row.status, 'stopped', JSON.stringify(row))
})
