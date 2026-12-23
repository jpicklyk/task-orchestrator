// Coverage for item 003298a6 (run-planner `step`, contract run-wave/step-v1, post-run first).
// Scenario ids S1-S17 and the probes match the item's frozen `test-plan` note; S18 was dropped by the plan
// (moved to ffb4fb7d) and has no test here.
//
// BLIND test author (this header covers only the 003298a6 scenarios, here and above the 4d338a11 banner in
// run-step-fix-cycle.test.mjs: S1-S17, the probes,
// FC1-FC7 and O12; commits 7e3b08a7e and 172364ea2): no production source (scripts/run-planner.mjs,
// scripts/lib/run-step.mjs, scripts/run-exec-lib.mjs, scripts/run-planner-lib.mjs) was opened by any tool. Oracles are
// design/orchestrator-design.md (removed; in git history) "The `step` contract" (D), post-run.md at 276871f31 (P), the task-scope
// items (T) and the existing tests/fixtures named in the test-manifest. Every expected value is a literal
// derived from those, never from running the code under test.
//
// The tests drive the real CLI (`run-planner.mjs step --run <dir> --executor <file> [--result <file>]`) by
// spawnSync over a run folder built from scripts/tests/fixtures/run-planner/independent-two.json, through a
// small executor simulator (`Executor` in run-step-harness.mjs) that carries out each action the way the design says an
// executor does: it saves every answer at the action's saveAs, writes tokenOut values to their files, and
// answers with one `{id, ok}` per action in batch order.

import '../../hooks/tests/hermetic-home.mjs'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { initState } from '../run-exec-lib.mjs'
import { sessionTrackingClean } from '../../hooks/lib/parsed-formats.mjs'
import { STEP_CONTRACT, EXECUTOR_CONTRACT, EXECUTOR_KINDS, DECIDE_KINDS, DECIDE_SCHEMAS, findTokenKey, liveOwedOpen } from '../lib/run-step.mjs'
import {
  A, B, tmpDir, norm, isTool, opsOf, hasOp, opOf, transitionsOf, kindsOf, ORCH_OWNS_TRACKING, EXECUTOR, Executor, runToDone, HANDOFF_LIVE_OWED, MATRIX, deferredOnReread, answerLiveOwed, DECIDE_SETUPS, partialFailure, closedText, decisionTexts, waitsOf, both, routesLines, advances,
} from './run-step-harness.mjs'

// =============================================================================================
// Declared exports (lib/run-step.mjs): literal contract names and kind lists
// =============================================================================================
test('declared constants: contract names, executor kinds and decide kinds are the design literals', () => {
  assert.equal(STEP_CONTRACT, 'run-wave/step-v1')
  assert.equal(EXECUTOR_CONTRACT, 'run-wave/executor-v1')
  assert.deepEqual([...EXECUTOR_KINDS].sort(), ['background-agent', 'repl', 'user-session'])
  assert.deepEqual([...DECIDE_KINDS].sort(), ['closure-lines', 'dispositions', 'late-carry-ins', 'observation-fix', 'orchestrator-step', 'project-step', 'red-proof', 'review-outcome', 'route-unowned', 'scopes', 'snapshot-by-hand', 'unowned-writes', 'workflow-status'])
  assert.deepEqual(Object.keys(DECIDE_SCHEMAS).sort(), [...DECIDE_KINDS].sort())
})

// S5 unit probes: findTokenKey names a token key at any depth and in arrays; none for clean values.
test('S5 probe: findTokenKey finds seatToken, orchestratorToken and coordinatorToken at depth 5 and inside arrays, and nothing in a clean value', () => {
  const hit = (v) => findTokenKey(v)
  assert.ok(hit({ orchestratorToken: 'x' }))
  assert.ok(hit({ a: { b: { c: { d: { seatToken: 'x' } } } } }), 'depth 5')
  assert.ok(hit({ results: [{ ok: true }, { coordinatorToken: 'x' }] }), 'inside an array')
  assert.match(String(hit({ a: { seatToken: 'x' } })), /seatToken/)
  assert.ok(!hit({ ok: true, data: { results: [{ ok: true, note: 'seatToken' }], tokenFile: 'tokens/x.token' } }), 'a value or a longer key name is not a token key')
  assert.ok(!hit(null))
  assert.ok(!hit('seatToken'))
})

// S6 unit probes: the Live-owed hold (R8, post-run.md Step 4 "Live-owed hold first").
test('S6 probe: liveOwedOpen holds on an unfinished entry, not on run/deferred/none entries, and falls back to the spec State matrix only when no line exists', () => {
  const open = (t, s) => { const r = liveOwedOpen(t, s); return Array.isArray(r) ? r.length > 0 : Boolean(r) }
  assert.equal(open('Outcome: x\n**Live-owed**: desktop check of the pane; terminal check run 2026-11-19: pass', []), true)
  assert.equal(open('**Live-owed**: terminal check run 2026-11-19: pass; desktop check deferred: aaaabbbb', []), false)
  assert.equal(open('**Live-owed**: none', []), false)
  assert.equal(open('Outcome: x', ['## State matrix\nterminal: pass\ndesktop: live-owed: check the pane']), true)
  assert.equal(open('Outcome: x', ['## State matrix\nterminal: pass']), false)
  assert.equal(open('Outcome: x', []), false)
  assert.equal(open('**Live-owed**: none', ['## State matrix\ndesktop: live-owed: check']), false, 'a Live-owed line decides; the matrix is read only when there is no line')
})

// =============================================================================================
// Happy
// =============================================================================================
test('S1 (AC1): Method B, next complete, no --result: exit 0, a step-v1 batch, the notified update carries the coordinator tokenFile, a seats read precedes every end_seat, state.json written with turns 1', () => {
  const ex = new Executor()
  const before = readFileSync(ex.statePath, 'utf8')
  const r = ex.step()
  assert.equal(r.code, 0, r.stderr)
  assert.equal(r.out.contract, 'run-wave/step-v1')
  assert.ok(Array.isArray(r.out.actions) && r.out.actions.length > 0)
  assert.notEqual(readFileSync(ex.statePath, 'utf8'), before, 'step wrote state.json itself')
  assert.equal(ex.readState().turns, 1)
  // the whole run: find the notified update and the ordering of seats read vs end_seat
  const full = new Executor()
  const res = full.run()
  assert.equal(res.code, 0, res.stderr)
  const update = full.all.find((a) => hasOp(a, 'runs_write', 'update') && JSON.stringify(a).includes('notified'))
  assert.ok(update, 'a runs_write update to phase notified is emitted')
  assert.match(norm(update.tokenFile), /\/tokens\/coordinator\.token$/)
  const seatsRead = full.batches.findIndex((b) => b.some((a) => isTool(a, 'runs_read') && (a.args || {}).select === 'seats'))
  const firstEnd = full.batches.findIndex((b) => b.some((a) => hasOp(a, 'runs_write', 'end_seat')))
  assert.ok(seatsRead >= 0 && firstEnd >= 0, 'both a seats read and an end_seat exist')
  assert.ok(seatsRead < firstEnd, 'the seats read is answered in an earlier batch than any end_seat (no action reads a saveAs of its own batch)')
})

test('S2 (AC4): a fixture run to done ends one seat per active seat under its tokenFile, advances once with complete, closes completed, sends a closed report, records phase closed', () => {
  const ex = runToDone()
  const bound = ex.bound
  const expected = bound.args.items.flatMap((it) => it.stages.filter((s) => !s.inserted).map((s) => `${it.short}.${s.seat}`))
  assert.equal(expected.length, 4)
  assert.equal(ex.endSeats.length, expected.length, 'one end_seat per active member seat (the orchestrator row is not ended)')
  for (const key of expected) {
    assert.ok(ex.endSeats.some((e) => norm(e.tokenFile || '').endsWith(`/tokens/${key}.token`)), `end_seat for ${key} runs under its own token file`)
  }
  const advances = ex.all.filter((a) => isTool(a, 'advance'))
  assert.equal(advances.length, 1, 'exactly one advance call')
  const ts = transitionsOf(advances[0])
  assert.deepEqual(ts.map((t) => t.itemId).sort(), [A, B])
  assert.ok(ts.every((t) => t.trigger === 'complete'), 'no review-role note in either schema: complete')
  const closes = ex.all.filter((a) => hasOp(a, 'runs_write', 'close'))
  assert.equal(closes.length, 1)
  assert.equal(opOf(closes[0], 'close').reason, 'completed')
  assert.ok(ex.reports.some((r) => r.event === 'closed'), 'a closed report is sent')
  assert.ok(ex.all.indexOf(closes[0]) < ex.all.findIndex((a) => a.kind === 'report' && a.event === 'closed'), 'close precedes the closed report')
  assert.equal(ex.readState().phase, 'closed')
})

test('S2 (review): an item whose saved schema has a review-role note is advanced with start, the other with complete; a reviewer is assigned and dispatched, then a review-outcome decide', () => {
  const ex = runToDone({ reviewItems: ['aaaaaaaa'] })
  const ts = transitionsOf(ex.all.find((a) => isTool(a, 'advance')))
  assert.equal(ts.find((t) => t.itemId === A).trigger, 'start')
  assert.equal(ts.find((t) => t.itemId === B).trigger, 'complete')
  assert.ok(ex.all.some((a) => hasOp(a, 'runs_write', 'assign') && opsOf(a).some((o) => o.seat === 'reviewer')), 'a reviewer is assigned')
  assert.ok(ex.all.some((a) => a.kind === 'dispatch' && /reviewer:aaaaaaaa/.test(JSON.stringify(a.agent))), 'a reviewer:<short> dispatch')
  assert.ok(ex.all.some((a) => a.kind === 'decide' && ex.kindOf(a) === 'review-outcome'))
  assert.equal(ex.readState().phase, 'closed')
})

// f92c1dce: a type whose review phase holds only orchestrator-owned notes and declares no reviewer seat has no review lane;
// a required orchestrator-owned work note the helper does not write reaches the orchestrator as a step before the advance.
const BG_EXEC = { kind: 'background-agent', reportTo: 'main' }
const LANELESS = { orchLaneless: ['aaaaaaaa'], reviewItems: ['bbbbbbbb'] }
const laneAssignsOf = (ex, id) => ex.all.filter((a) => hasOp(a, 'runs_write', 'assign') && opsOf(a).some((o) => o.op === 'assign' && o.itemId === id))

test('f92c1dce AC1: an item with orchestrator-owned review notes only gets no reviewer lane: no assign, no reviewer dispatch, no review-outcome, reviewed with reason no review lane', () => {
  const ex = runToDone(LANELESS)
  const ts = transitionsOf(ex.all.find((a) => isTool(a, 'advance')))
  assert.equal(ts.find((t) => t.itemId === A).trigger, 'start')
  assert.equal(laneAssignsOf(ex, A).length, 0, 'no assign of a lane seat for aaaaaaaa')
  assert.ok(!ex.all.some((a) => a.kind === 'dispatch' && /reviewer:aaaaaaaa/.test(JSON.stringify(a.agent))), 'no reviewer:aaaaaaaa dispatch')
  assert.ok(!ex.all.some((a) => a.kind === 'decide' && ex.kindOf(a) === 'review-outcome' && a.inputs.short === 'aaaaaaaa'), 'no review-outcome for aaaaaaaa')
  const items = ex.readState().postRun.items
  assert.equal(items.aaaaaaaa.status, 'reviewed')
  assert.equal(items.aaaaaaaa.reason, 'no review lane')
  assert.equal(laneAssignsOf(ex, B).length > 0, true, 'bbbbbbbb is still assigned its reviewer')
  assert.ok(ex.all.some((a) => a.kind === 'dispatch' && /reviewer:bbbbbbbb/.test(JSON.stringify(a.agent))))
  assert.equal(items.bbbbbbbb.status, 'reviewed')
  assert.equal(ex.readState().phase, 'closed')
})

test('f92c1dce AC1 handoff: the project-step decide names only the item that has a lane; an item alone with no lane raises none', () => {
  const handoff = (b) => { b.meta.review = { mode: 'handoff', skill: 'implement', step: 'wave.md Step 5', onFail: 'stop' } }
  const both = runToDone({ ...LANELESS, mutatePlan: handoff })
  const decide = both.all.filter((a) => a.kind === 'decide' && both.kindOf(a) === 'project-step')
  assert.equal(decide.length, 1)
  assert.deepEqual(decide[0].inputs.items, ['bbbbbbbb'])
  assert.equal(laneAssignsOf(both, A).length, 0)
  const alone = runToDone({ orchLaneless: ['aaaaaaaa'], mutatePlan: handoff })
  assert.ok(!alone.all.some((a) => a.kind === 'decide' && alone.kindOf(a) === 'project-step'), 'no handoff decide')
  assert.equal(alone.readState().postRun.items.aaaaaaaa.reason, 'no review lane')
})

test('f92c1dce AC1 workflow: the review-wave args name only the item that has a lane', () => {
  const ex = runToDone({ ...LANELESS, executor: { workflow: true } })
  const wave = ex.all.find((a) => a.kind === 'workflow')
  assert.ok(wave, 'a review-wave workflow is emitted')
  assert.deepEqual(wave.args.items.map((i) => i.short), ['bbbbbbbb'])
  assert.equal(laneAssignsOf(ex, A).length, 0)
})
const ORCH_NOTES_NEEDS = 'orchestrator notes aaaaaaaa handoff-record: the orchestrator writes each note under the run token, then answers written (or stop)'
const absentFirstRead = (a) => (isTool(a, 'notes_read') && (a.args || {}).select === 'list' && /orchestrator-notes\.json$/.test(norm(a.saveAs)) ? { ok: true, data: { items: [] } } : undefined)
const notesWait = (a) => a.kind === 'decide' && /orchestrator-notes-wait\.json$/.test(norm(a.saveAs))
const NOTES_OPTS = { orchWorkNotes: { aaaaaaaa: ['handoff-record'] }, executor: BG_EXEC, fault: absentFirstRead }

test('f92c1dce AC2: a required orchestrator work note the helper does not write is an orchestrator step before the advance; the advance follows the re-read', () => {
  const ex = runToDone(NOTES_OPTS)
  const waits = ex.all.filter(notesWait)
  assert.equal(waits.length, 1)
  assert.equal(ex.kindOf(waits[0]), 'orchestrator-step')
  assert.deepEqual(waits[0].inputs, { step: 'orchestrator-notes', needs: ORCH_NOTES_NEEDS, accept: ['written', 'stop'], items: ['aaaaaaaa'] })
  const adv = ex.all.findIndex((a) => isTool(a, 'advance'))
  const at = ex.all.indexOf(waits[0])
  const reread = ex.all.findIndex((a) => isTool(a, 'notes_read') && /orchestrator-notes-r1\.json$/.test(norm(a.saveAs)))
  assert.ok(at >= 0 && at < reread && reread < adv, `decide ${at}, re-read ${reread}, advance ${adv}`)
  assert.ok(transitionsOf(ex.all[adv]).some((t) => t.itemId === A))
  assert.ok(ex.reports.some((r) => r.event === 'notice' && /orchestrator-notes aaaaaaaa: written by the orchestrator/.test(r.text)))
  assert.ok(!ex.reports.some((r) => r.event === 'decision' && /orchestrator notes/.test(r.text)), 'no decision report for it')
})

test('f92c1dce AC2 stop: the item is stopped and left out of the advance', () => {
  const ex = runToDone({ ...NOTES_OPTS, waitText: undefined, stepText: (a) => (notesWait(a) ? 'stop' : undefined) })
  assert.equal(ex.readState().postRun.items.aaaaaaaa.status, 'stopped')
  assert.equal(ex.readState().postRun.items.aaaaaaaa.reason, 'orchestrator notes not written')
  assert.ok(!ex.all.filter((a) => isTool(a, 'advance')).flatMap(transitionsOf).some((t) => t.itemId === A))
})

test('f92c1dce AC2 still missing: a note still absent after written stops the item naming the key', () => {
  const ex = runToDone({ ...NOTES_OPTS, fault: (a) => (isTool(a, 'notes_read') && (a.args || {}).select === 'list' && /orchestrator-notes(-r1)?\.json$/.test(norm(a.saveAs)) ? { ok: true, data: { items: [] } } : undefined) })
  assert.match(ex.readState().postRun.items.aaaaaaaa.reason, /^orchestrator note handoff-record not written$/)
  assert.ok(!ex.all.filter((a) => isTool(a, 'advance')).flatMap(transitionsOf).some((t) => t.itemId === A))
})

test('f92c1dce AC2 user session: a decision report and a wait, no orchestrator-step decide', () => {
  const ex = runToDone({ orchWorkNotes: { aaaaaaaa: ['handoff-record'] }, fault: absentFirstRead })
  assert.ok(ex.reports.some((r) => r.event === 'decision' && /orchestrator notes aaaaaaaa handoff-record/.test(r.text)))
  assert.ok(ex.all.some((a) => a.kind === 'wait' && /orchestrator-notes-wait\.json$/.test(norm(a.saveAs))))
  assert.ok(!ex.all.some(notesWait))
})

test('f92c1dce AC2 control: the note is present, so the read is made and nothing is asked', () => {
  const ex = runToDone({ orchWorkNotes: { aaaaaaaa: ['handoff-record'] }, executor: BG_EXEC })
  assert.ok(ex.all.some((a) => isTool(a, 'notes_read') && /orchestrator-notes\.json$/.test(norm(a.saveAs))))
  assert.ok(!ex.all.some(notesWait))
  assert.ok(transitionsOf(ex.all.find((a) => isTool(a, 'advance'))).some((t) => t.itemId === A))
})

test('S3 (AC5): report `to` is "user" for a user-session executor and the declared reportTo for a background-agent executor', () => {
  const user = runToDone({ executor: { kind: 'user-session', reportTo: 'main' } })
  assert.ok(user.reports.length > 0)
  assert.ok(user.reports.every((r) => r.to === 'user'), JSON.stringify(user.reports.map((r) => r.to)))
  const bg = runToDone({ executor: { kind: 'background-agent', reportTo: 'orchestrator-main' } })
  assert.ok(bg.reports.length > 0)
  assert.ok(bg.reports.every((r) => r.to === 'orchestrator-main'), JSON.stringify(bg.reports.map((r) => r.to)))
})

// =============================================================================================
// Failure
// =============================================================================================
test('S4 (AC2): a result with the wrong count or a wrong id exits 2 and leaves state.json bytes unchanged', () => {
  for (const make of [
    () => [],
    (b) => [...b.map((a) => ({ id: a.id, ok: true })), { id: '99.99', ok: true }],
    (b) => b.map((a, i) => ({ id: i === 0 ? 'nope' : a.id, ok: true })),
  ]) {
    const ex = new Executor()
    const first = ex.step()
    assert.equal(first.code, 0, first.stderr)
    for (const a of first.out.actions) if (a.kind !== 'done') ex.perform(a)
    const before = readFileSync(ex.statePath, 'utf8')
    const r = ex.invoke(make(first.out.actions))
    assert.equal(r.code, 2, r.stdout + r.stderr)
    assert.equal(readFileSync(ex.statePath, 'utf8'), before, 'state.json bytes unchanged')
  }
})

test('S4 probes: a null entry, duplicate ids, and a stale-batch result each exit 2 with state unchanged; the same --result twice is refused the second time', () => {
  const ex = new Executor()
  const first = ex.step()
  const live = first.out.actions.filter((a) => a.kind !== 'done')
  assert.ok(live.length >= 1)
  for (const a of live) ex.perform(a)
  const ok = live.map((a) => ({ id: a.id, ok: true }))
  const before = readFileSync(ex.statePath, 'utf8')
  const withNull = ok.map((e, i) => (i === 0 ? null : e))
  assert.equal(ex.invoke(withNull).code, 2, 'null entry')
  const dup = ok.map((e) => ({ ...e, id: ok[0].id }))
  if (ok.length > 1) assert.equal(ex.invoke(dup).code, 2, 'duplicate ids')
  assert.equal(readFileSync(ex.statePath, 'utf8'), before)
  // the same result twice: the first moves the run on, the second is a stale batch
  const good = ex.invoke(ok)
  assert.equal(good.code, 0, good.stderr)
  const after = readFileSync(ex.statePath, 'utf8')
  const nextIds = good.out.actions.map((a) => a.id)
  assert.ok(!ok.some((e) => nextIds.includes(e.id)), 'a new batch has new ids')
  const stale = ex.invoke(ok)
  assert.equal(stale.code, 2, 'stale batch result: ' + stale.stdout + stale.stderr)
  assert.equal(readFileSync(ex.statePath, 'utf8'), after)
})

test('S5 (AC3): a saved answer holding a token key at any depth, in an array, exits 3 with state unchanged; the same answer without it exits 0', () => {
  const poisons = [
    (d) => ({ ok: true, data: { orchestratorToken: 'T' }, ...d }),
    (d) => ({ ok: true, data: { results: [{ ok: true, seatToken: 'T' }] }, ...d }),
    (d) => ({ ok: true, data: { a: { b: { c: { coordinatorToken: 'T' } } } }, ...d }),
    (d) => ({ ok: true, data: { rows: [{ ok: true }, [{ deep: { seatToken: 'T' } }]] }, ...d }),
  ]
  for (const poison of poisons) {
    const ex = new Executor()
    const first = ex.step()
    const live = first.out.actions.filter((a) => a.kind !== 'done')
    live.forEach((a, i) => { ex.perform(a); if (i === 0) ex.save(a, poison({})) })
    const before = readFileSync(ex.statePath, 'utf8')
    const r = ex.invoke(live.map((a) => ({ id: a.id, ok: true })))
    assert.equal(r.code, 3, r.stdout + r.stderr)
    assert.equal(readFileSync(ex.statePath, 'utf8'), before)
  }
  // control: same shape, no token key (a value and a key that merely contain the words)
  const ex = new Executor()
  const first = ex.step()
  const live = first.out.actions.filter((a) => a.kind !== 'done')
  live.forEach((a, i) => { ex.perform(a); if (i === 0) ex.save(a, { ok: true, data: { results: [{ ok: true, note: 'seatToken', tokenFile: 'tokens/x.token' }] } }) })
  const r = ex.invoke(live.map((a) => ({ id: a.id, ok: true })))
  assert.equal(r.code, 0, r.stdout + r.stderr)
})

test('S6 (AC4): an item failing verify, an item with a missing audited note, and an item held live-owed are each absent from the advance transitions; the other item is still advanced', () => {
  const variants = [
    { commitsB: true, missingCommit: true },
    { missingNote: { short: 'bbbbbbbb', key: 'session-tracking' } },
    { bodies: { 'bbbbbbbb:session-tracking': 'Outcome: x\n**Live-owed**: desktop check of the pane' } },
  ]
  for (const v of variants) {
    const ex = runToDone(v)
    const adv = ex.all.filter((a) => isTool(a, 'advance'))
    assert.equal(adv.length, 1, JSON.stringify(v))
    const ids = transitionsOf(adv[0]).map((t) => t.itemId)
    assert.deepEqual(ids, [A], JSON.stringify(v))
    if (v.bodies) {
      const wait = ex.all.find((a) => a.kind === 'wait' && /live-owed-wait/.test(String(a.saveAs)))
      assert.ok(wait, 'the held item waits with the run open')
      assert.deepEqual([...wait.accept].sort(), ['hold', 'resolved'])
    }
  }
})

test('6d985ea8: a matrix live-owed cell is written as the Live-owed line, the run waits instead of closing, and the deferred item reaches the review handoff', () => {
  const ex = runToDone({
    mutatePlan: HANDOFF_LIVE_OWED, reviewItems: ['bbbbbbbb'],
    bodies: { 'bbbbbbbb:specification': MATRIX }, fault: deferredOnReread, waitText: answerLiveOwed('resolved'),
  })
  const write = ex.all.find((a) => isTool(a, 'notes_write') && opsOf(a).some((o) => o.itemId === B && o.key === 'session-tracking'))
  assert.ok(write, 'step writes the session-tracking of bbbbbbbb')
  assert.match(opOf(write, 'upsert').body, /^\*\*Live-owed\*\*: cd repo, claude -p probe after the cache refresh$/m, 'the line is written from the matrix cell, one entry per cell')
  const need = ex.reports.find((r) => r.event === 'decision' && /live-owed bbbbbbbb/.test(r.text))
  assert.ok(need, 'a decision report names the held item: ' + JSON.stringify(ex.reports.map((r) => r.text)))
  const wait = ex.all.findIndex((a) => a.kind === 'wait' && /live-owed-wait/.test(String(a.saveAs)))
  assert.ok(wait >= 0, 'the run waits on the held item')
  const close = ex.all.findIndex((a) => hasOp(a, 'runs_write', 'close'))
  assert.ok(wait < close, 'the wait comes before the close')
  const advances = ex.all.filter((a) => isTool(a, 'advance'))
  assert.deepEqual(transitionsOf(advances[0]).map((t) => t.itemId), [A], 'the first advance leaves the held item out')
  const later = advances.slice(1).flatMap(transitionsOf)
  assert.deepEqual(later.map((t) => [t.itemId, t.trigger]), [[B, 'start']], 'the deferred item is advanced into review after the wait')
  assert.ok(ex.all.indexOf(advances[1]) > wait)
  const handoff = ex.all.find((a) => a.kind === 'decide' && ex.kindOf(a) === 'project-step' && (a.inputs || {}).step === 'wave.md Step 5')
  assert.ok(handoff, 'the review handoff is reached')
  assert.deepEqual(handoff.inputs.items, ['bbbbbbbb'])
  assert.ok(ex.all.indexOf(handoff) < close, 'the handoff runs with the run open')
})

test('6d985ea8: answered hold, the item stays out of review and the closed report needs names it and the open decision', () => {
  const ex = runToDone({
    mutatePlan: HANDOFF_LIVE_OWED, reviewItems: ['bbbbbbbb'],
    bodies: { 'bbbbbbbb:specification': MATRIX }, waitText: answerLiveOwed('hold'),
    fault: (a) => (hasOp(a, 'runs_write', 'close') ? { ok: true, data: { results: [{ ok: true, snapshot: { reason: 'completed', openDecisions: 1 } }] } } : null),
  })
  assert.equal(ex.all.filter((a) => isTool(a, 'advance')).flatMap(transitionsOf).filter((t) => t.itemId === B).length, 0, 'no advance of the held item')
  const closed = ex.reports.find((r) => r.event === 'closed')
  assert.ok(closed)
  const needs = closed.text.split('\n').find((l) => l.startsWith('needs:'))
  assert.notEqual(needs, 'needs: nothing')
  assert.match(needs, /\b1 open decision\b/)
  assert.match(needs, /held live-owed bbbbbbbb/)
  assert.ok(needs.length <= 'needs: '.length + 120, 'the needs line fits the report cap: ' + needs)
})

for (const [kind, setup] of Object.entries(DECIDE_SETUPS)) {
  test(`S7 (AC6): decide ${kind}: the action names its method file and schema; a good output proceeds; a bad output is re-emitted with a reason once; a second bad one is not asked a third time`, () => {
    // good path first: the decide is reached, carries method/outputSchema, and the run finishes
    const good = new Executor(setup.opts)
    const reach = good.run({ until: (batch, e) => batch.some((a) => a.kind === 'decide' && e.kindOf(a) === kind) })
    assert.equal(reach.code, 0, reach.stderr)
    const first = reach.out.actions.find((a) => a.kind === 'decide' && good.kindOf(a) === kind)
    assert.ok(first, `a ${kind} decide is emitted`)
    assert.ok(norm(first.method).endsWith(`/skills/run-wave/references/methods/${kind}.md`), first.method)
    assert.ok(isAbsolute(first.method))
    assert.ok(first.outputSchema && typeof first.outputSchema === 'object')
    assert.ok(first.saveAs && isAbsolute(first.saveAs))
    const rest = good.run()
    assert.equal(rest.code, 0, rest.stderr)
    const reasons = good.all.filter((a) => a.kind === 'decide' && good.kindOf(a) === kind && a.reason)
    assert.equal(reasons.length, 0, 'a good output is never re-asked')

    // bad twice
    const bad = new Executor({ ...setup.opts, badDecide: { [kind]: setup.bad, times: 2 } })
    const res = bad.run()
    assert.equal(res.code, 0, res.stderr)
    const asks = bad.all.filter((a) => a.kind === 'decide' && bad.kindOf(a) === kind)
    assert.equal(asks.length, 2, `${kind}: asked once, re-asked once, never a third time (${asks.length})`)
    assert.equal(typeof asks[1].reason, 'string')
    assert.ok(asks[1].reason.length > 0, 'the re-emit carries a reason')
    assert.equal(asks[0].reason, undefined, 'the first ask carries no reason')
    assert.ok(bad.doneAction, 'the run still ends in done')
  })
}

test('S2 (session-tracking): when the orchestrator owns session-tracking step upserts it under the coordinator tokenFile in the closure-notes line order, with the decided Deviations, the fixed Follow-ups line and the Review line only for a review schema', () => {
  const ex = runToDone({ mutatePlan: ORCH_OWNS_TRACKING, deviations: 'moved one helper' })
  const writes = ex.all.filter((a) => hasOp(a, 'notes_write', 'upsert') && opsOf(a).some((o) => o.key === 'session-tracking'))
  assert.ok(writes.length >= 1, 'a session-tracking upsert is emitted')
  const bodies = writes.flatMap((a) => opsOf(a).filter((o) => o.key === 'session-tracking').map((o) => o.body))
  assert.equal(bodies.length, 2, 'one per item')
  for (const a of writes) assert.match(norm(a.tokenFile || ''), /\/tokens\/coordinator\.token$/, 'an orchestrator-seat key is written under the run token')
  for (const body of bodies) {
    const at = ['Outcome:', 'Commits:', 'Verified:', 'Deviations:', 'Friction:', 'Follow-ups:'].map((k) => body.indexOf(k))
    assert.ok(at.every((i) => i >= 0), body)
    assert.deepEqual([...at].sort((x, y) => x - y), at, 'closure-notes line order')
    assert.match(body, /Deviations: moved one helper/)
    assert.match(body, /Follow-ups: see orchestrator-confirmation/)
    assert.ok(!/Review: pending/.test(body), 'no review phase in this schema')
    assert.match(body, /Verified: (not run \(|\S+ green at \S+)/)
  }
})

test('S2 (session-tracking, review item): the record of a review item labels Deviations as the closure-record grammar does, so a clean one reads as clean', () => {
  const ex = runToDone({ mutatePlan: ORCH_OWNS_TRACKING, reviewItems: ['aaaaaaaa'] })
  const bodies = ex.all.filter((a) => hasOp(a, 'notes_write', 'upsert')).flatMap(opsOf).filter((o) => o.key === 'session-tracking').map((o) => o.body)
  const reviewed = bodies.filter((b) => /Review: pending/.test(b))
  assert.ok(reviewed.length >= 1, 'the review item has a session-tracking record')
  for (const body of reviewed) {
    assert.match(body, /^Deviations: none$/m)
    assert.doesNotMatch(body, /Deviations \(before review\)/)
    assert.equal(sessionTrackingClean(body), true, body)
  }
})

test('S7 (item stop): after a second bad review-outcome no later dispatch or decide names the item, and the closed report lists it', () => {
  const ex = new Executor({ reviewItems: ['aaaaaaaa'], badDecide: { 'review-outcome': DECIDE_SETUPS['review-outcome'].bad, times: 2 } })
  const res = ex.run()
  assert.equal(res.code, 0, res.stderr)
  const idx = ex.all.map((a, i) => ({ a, i })).filter(({ a }) => a.kind === 'decide' && ex.kindOf(a) === 'review-outcome').map(({ i }) => i)
  assert.equal(idx.length, 2)
  const later = ex.all.slice(idx[1] + 1)
  assert.ok(!later.some((a) => (a.kind === 'dispatch' || a.kind === 'decide') && JSON.stringify(a).includes('aaaaaaaa')), 'no later dispatch or decide names the stopped item')
  const closed = ex.reports.filter((r) => r.event === 'closed')
  assert.ok(closed.length >= 1 && JSON.stringify(closed).includes('aaaaaaaa'), 'the closed report lists the stopped item')
})

test('S8 (AC5): a bad executor file exits 2 - wrong contract, unknown kind, missing reissue, non-boolean workflow, empty reportTo, non-array skills', () => {
  const bads = [
    { contract: 'run-wave/executor-v0' },
    { kind: 'daemon' },
    { reissue: undefined },
    { workflow: 'yes' },
    { reportTo: '' },
    { skills: 'none' },
    { coordinatorLabel: '' },
    { coordinatorLabel: 7 },
  ]
  for (const bad of bads) {
    const ex = new Executor()
    writeFileSync(ex.executorPath, JSON.stringify({ ...EXECUTOR, ...bad }))
    const before = readFileSync(ex.statePath, 'utf8')
    const r = ex.invoke()
    assert.equal(r.code, 2, JSON.stringify(bad) + r.stdout + r.stderr)
    assert.equal(readFileSync(ex.statePath, 'utf8'), before)
  }
  // control: every declared kind is accepted
  for (const kind of ['user-session', 'background-agent', 'repl']) {
    const ex = new Executor({ executor: { kind } })
    assert.equal(ex.invoke().code, 0, kind)
  }
  // control: a non-empty coordinatorLabel is accepted
  assert.equal(new Executor({ executor: { coordinatorLabel: 'coordinator:aaaaaaaa' } }).invoke().code, 0)
})

test('S9 (AC5, AC7): no state.json exits 3; phase planned goes to the planning half (exit 0, update launched); a Method B run whose next is not complete is driven by step (exit 0, its first batch records phase launched)', () => {
  const absent = new Executor()
  unlinkSync(absent.statePath)
  assert.equal(absent.invoke().code, 3, 'no state')
  const planned = new Executor()
  writeFileSync(planned.statePath, JSON.stringify({ ...planned.readState(), phase: 'planned' }))
  const goesOn = planned.invoke()
  assert.equal(goesOn.code, 0, 'phase planned: ' + goesOn.stderr)
  assert.ok(goesOn.out.actions.some((a) => JSON.stringify(a).includes('"phase":"launched"') && a.kind === 'call'), 'phase planned emits an update recording phase launched')
  const unfinished = new Executor()
  writeFileSync(unfinished.statePath, JSON.stringify(initState(unfinished.bound, 'B')))
  // AC7 (decision 425b2c4d): step --run drives Method B itself, so an unfinished Method B run is not refused
  const drives = unfinished.invoke()
  assert.equal(drives.code, 0, 'Method B, next not complete: ' + drives.stderr)
  const first = drives.out.actions
  assert.equal(first.length, 1, 'the loop starts with one action: ' + kindsOf(first))
  assert.equal(first[0].kind, 'call')
  assert.equal(first[0].tool, 'runs_write')
  assert.ok(JSON.stringify(first[0]).includes('"phase":"launched"'), 'the first batch records phase launched')
})

test('AC14: run_closed ends in a closed report and done with no second close; forbidden then abandon ends in done with a decision report, the phase unchanged and tokens/ kept', () => {
  const closedElsewhere = runToDone({ reviewItems: ['aaaaaaaa'], fault: (a) => (hasOp(a, 'runs_write', 'close') ? partialFailure('run_closed') : undefined) })
  const closedTokens = norm(join(closedElsewhere.runDir, 'tokens')) + '/'
  assert.ok(closedElsewhere.tokenOuts.some((t) => norm(t.path).startsWith(closedTokens)), 'a token file was written under tokens/ first')
  assert.equal(closedElsewhere.readState().phase, 'closed')
  assert.equal(closedElsewhere.all.filter((a) => hasOp(a, 'runs_write', 'close')).length, 1)
  assert.match(closedText(closedElsewhere), /needs: run 8f14e45f was closed elsewhere/)
  assert.equal(existsSync(join(closedElsewhere.runDir, 'tokens')), false)
  const abandoned = runToDone({
    reviewItems: ['aaaaaaaa'],
    fault: (a) => (hasOp(a, 'runs_write', 'close') ? partialFailure('forbidden') : undefined),
    waitText: (a) => (/close-retry\.json$/.test(norm(a.saveAs)) ? 'abandon' : undefined),
  })
  assert.notEqual(abandoned.readState().phase, 'closed')
  assert.equal(abandoned.all.filter((a) => hasOp(a, 'runs_write', 'close')).length, 1)
  assert.ok(decisionTexts(abandoned).some((t) => /needs: close run 8f14e45f by hand/.test(t)))
  assert.equal(abandoned.reports.some((r) => r.event === 'closed'), false)
  assert.equal(existsSync(join(abandoned.runDir, 'tokens')), true)
})

test('FU-S8: a route to an existing follow-up item is not listed beside an amendment route that waits', () => {
  const sweep = [{ kind: 'docs', grep: 'g', hits: 2, disposed: 2, unowned: ['docs/a.md', 'docs/b.md'] }]
  const ex = runToDone({
    reviewItems: ['aaaaaaaa'], sweepA: sweep,
    routes: [{ file: 'docs/a.md', owner: 'amendment:cccccccc' }, { file: 'docs/b.md', owner: `follow-up:${B}` }],
  })
  const lines = routesLines(ex)
  assert.equal(lines.length, 1, lines.join('|'))
  assert.ok(lines[0].includes('docs/a.md'), lines[0])
  assert.ok(!lines[0].includes('docs/b.md'), lines[0])
  assert.equal(waitsOf(ex, /routes-wait\.json$/).length, 1)
})

test('FU-S9: the run provenance carries the session meters summed from the session transcript of the home folder over the run window', () => {
  const home = tmpDir('run-step-home-')
  const proj = join(home, '.claude', 'projects', 'p')
  mkdirSync(join(proj, 's1', 'subagents'), { recursive: true })
  writeFileSync(join(proj, 's1', 'subagents', 'agent-x.meta.json'), JSON.stringify({ description: 'implementer:aaaaaaaa' }))
  writeFileSync(join(proj, 's1', 'subagents', 'agent-x.jsonl'), '')
  const line = (id, timestamp, i, cc, cr, o) => JSON.stringify({ type: 'assistant', timestamp, message: { id, usage: { input_tokens: i, cache_creation_input_tokens: cc, cache_read_input_tokens: cr, output_tokens: o } } })
  writeFileSync(join(proj, 's1.jsonl'), [
    line('m0', '2026-09-28T11:00:00Z', 1, 1, 1, 1),
    line('m1', '2026-09-28T12:05:00Z', 10, 20, 30, 40),
    line('m2', '2026-09-28T12:06:00Z', 1, 2, 3, 4),
  ].join('\n') + '\n')
  const ex = runToDone({ home })
  const prov = JSON.parse(readFileSync(join(ex.runDir, 'provenance.json'), 'utf8'))
  assert.equal(prov.layerMeters, `layer-meters=session:11/22/33/44 run=${ex.bound.args.runId} session-window=run`)
})

// ---- S12 (AC10): fixtures leave no temp dirs behind (a child node run of a fixture subset gets its own temp root, counted after it ends) ----
test('a81f3b63 S12 (AC10): a node --test run of the executor and provenance-home fixtures leaves no run-step-* temp dir behind', () => {
  const root = mkdtempSync(join(tmpdir(), 'tmpcount-'))
  try {
    const env = { ...process.env, TEMP: root, TMP: root, TMPDIR: root }
    const r = spawnSync(process.execPath, ['--test', '--test-name-pattern=FU-S9|FU-S8|AC14', fileURLToPath(import.meta.url)], { encoding: 'utf8', env })
    assert.equal(r.status, 0, r.stdout.slice(-2000) + r.stderr)
    assert.deepEqual(readdirSync(root).filter((n) => n.startsWith('run-step-')), [])
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  }
})
