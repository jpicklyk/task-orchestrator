// run-step.mjs - the run helper's `step` subcommand: the run sequence as a state machine that answers
// batches of actions (contract run-wave/step-v1) for an executor to carry out. The planning half (Steps
// 0-5a, the launch, Method B's loop, resume) is run-step-plan.mjs; this file is the entry and
// the post-run sequence (post-run Steps 0 to 7b), whose stages live in run-step-verify.mjs (1-3),
// run-step-work-exit.mjs (4), run-step-review.mjs and run-step-fix-cycle.mjs (5) and run-step-close.mjs (7), with
// shared helpers in run-step-common.mjs. It is the only writer of state.json and result.json (the stage files take ctx).
//
//   step --start <request.json> --executor <capabilities file> [--now <iso>]
//   step --run <folder> --executor <capabilities file> [--result <file>] [--prior-result <file>]
//   step --ship <request.json> --executor <capabilities file>
//
// Every output carries `run`: the folder the next --run takes. A run folder at phase planned, with an
// unfinished planning record, or a Method B run whose `next` is not complete goes to the planning half.
//
// Pure except through the injected io (run-planner.mjs EXEC_IO): readText, writeFile, writeOut, fail,
// exit, git, gitBytes, walkMeta, homeDir, loadCore, removeDir. It performs no side effect on the server and
// calls no host tool: every server call, dispatch, report and judgement is an action the executor
// does, saving each answer at the action's saveAs. It never reads a file under the run folder's
// tokens/ directory: a call names its token file, and a call whose answer carries a token names
// tokenOut, so the executor writes the value to its file and strips it before saving.
//
// Sequence and state:
// - Each entry re-derives the next batch from the saved answers present (deterministic saveAs names
//   under <run>/step/), so a re-entry with no --result re-emits only the pending actions whose
//   saveAs is still absent.
// - A batch holds only actions whose inputs are already saved; it ends at the first decide, wait or
//   done, which is its last action.
// - state.json gains phase (launched, notified, post-run, review, closed), turns, and postRun
//   {seq, pending, done, items:{<short>:{status, reason, cycle}}, retries, gaps} plus the step's caches;
//   gaps (the closed report's needs, kept across entries) exists once a gap is named.
// Exit 0 with the batch; 1 internal error; 2 invalid input; 3 refused. Every exit 2 or 3 returns before any write.
//
// Contract deltas over the first step contract (item 4d338a11):
// - --prior-result <file> (an implement-wave/result-v1 or run-wave/state-v1): given on the first entry,
//   its absolute path is stored in postRun.priorResult and later entries read it from there; a different
//   path later exits 2. verify, the review prompts and the review-wave args take it.
// - A wait's saved answer is {text}: its first word, lowercased, must be one of the wait's accept words;
//   any other answer is asked again as <name>.r<n> with a reason, without a cap.
// - executor-v1 may carry coordinatorLabel, a non-empty string when present.
// - Run-folder files step writes: state.json, result.json, paused.json (the first run_paused answer
//   verbatim) and provenance.json ({items:{<short>: line}, layerMeters?}); once the run is closed the
//   tokens/ directory is removed (io.removeDir, after state.json is written).
// - The closed report carries a friction: line (the run's friction), between close: and needs:.
// - A decision report that asks for routes carries a routes: line before needs: (<file> -> <owner>), listing only
//   the routes step could not apply and the unconfirmed follow-ups; a follow-up route reads
//   follow-up:<id8> not found (the item does not exist) or follow-up:<id8> error <code> (it could not be read);
//   both wait for routed or stop.
// - Item 15ea3798: an `amendment:<T>` route is applied by step when T is in review with planner and implementer
//   stages (actions of existing kinds: a notes_write of carry-in-route-<hit> notes, then planner-a<n> and
//   implementer-a<n> reseats with cause carry-in); any other amendment route keeps the [routed, stop] wait.
//   State gains postRun.routeApply {<T>: {n, keys, failed?, stopped?}} and postRun.items[T].amendBase (the review
//   cycles' amendment numbers are offset by it).
// - Item c6d76e29: an observation fix is seated by outcome.fixSeat (default implementer); once its answer is saved a
//   decide of kind observation-fix {beyondFinding, reason?} (inputs carry diff, the git diff <base>..HEAD command
//   restricted to the item's owned files) says whether the fix diff changes behaviour beyond the
//   fixed observations; true re-reviews it (reviewer-a<n>, RE-REVIEW against fixed observations), false goes to
//   dispositions. The dispositions' fixed ids accumulate across cycles.
// - Item c48dcbbb: a target stopped while step applies its amendment route (a planner-a<n> or implementer-a<n>
//   assign error) sets postRun.routeApply[T].stopped on every entry; its routes are not applied: they wait for
//   routed or stop with the owner mark amendment:<T> stopped (T is the 8-hex short).
// - Item 8934e6dd, 9c801da1: a `decision` report names a decision to answer, a wait, or a run action the director should
//   take (a reissue, a close by hand); the orchestrator's own steps and every report that waits on nobody (Ship's, a
//   planning stop, a Ship folder not rebuilt) are `notice` reports. The orchestrator's
//   own steps (the live-owed, routes, amended, unraised and close waits) are, for a background orchestrator or a
//   repl, a decide of kind orchestrator-step at the wait's name and then a `notice` report; in the user's session
//   they stay a decision report and a wait. Under onFail stop a review fail is a deviation decision raised by
//   step (state: postRun.items[<short>].failDecisions). The follow-ups and feature-review lines are `notice`
//   reports. An item whose only verify findings are `wrote unowned <file>` is judged by a decide of kind
//   unowned-writes (state: postRun.unowned). The closed report carries a settled: line.
// - Item f92c1dce: a review phase whose notes are all orchestrator-owned has no review lane: step settles the item as
//   reviewed with reason `no review lane` (no assign, no reviewer, no project-step for it), decided from its saved
//   schema answer. A required orchestrator-owned work note the helper does not write is an orchestrator step
//   (`orchestrator-notes`, wait `orchestrator-notes-wait`) before the work-exit advance; state: postRun.orchestratorNotesDone.
// - Item adb6cc21: Ship (lib/run-step-ship.mjs). A closed run takes --result [{"event":"ship","items"?}] (the accept
//   steps), [{"event":"merged","sha","items"?}] (post-merge steps, ship record, `start`, then Step 7b) or
//   [{"event":"closure"}]; `items` narrows to those plan shorts. project-step may answer `failed`. State gains
//   postRun.ship.
// - Item b8a9b6e0: --ship rebuilds a Ship folder for a lost run folder or for work done without a run
//   (lib/run-step-ship-source.mjs). Its state is phase ship-source until the reads are answered, then closed, with
//   ship.json in place of plan.json.

import { resolve as resolvePath } from 'node:path'
import { resultFromState, reportBlock, runPausedError, reseat, validateAgainst, next } from '../run-exec-lib.mjs'
import { STATE_CONTRACT, resolvePlan } from './run-kernel.mjs'
import { priorResultProblem } from './run-verify.mjs'
import { worktreeKey } from '../run-planner-lib.mjs'
import { StepExit, invalid, refused, flagValue, normDir, isAbsolute, parseJsonText, findTokenKey, callError, dataOf, firstError, readJsonFile, reportText, PENDING, makeCtx, TokenLost, checkResults, TERMINAL_KINDS, runTokenCall, updatePhaseOps, SHIP_DOC_CONTRACT, waitWord } from './run-step-ctx.mjs'
import { validateShipRequest, shipFolder, otherShip, shipRefusal, rebuild } from './run-step-ship-source.mjs'
import { formatCoordinatorReport } from './coordinator-report.mjs'
import { startPlanning, continuePlanning, REQUEST_CONTRACT, validateRequest } from './run-step-plan.mjs'
import { shipAccept } from './run-step-ship.mjs'
import { REVIEW_FAIL_CLASSES } from '../provenance-lib.mjs'
import { DISPOSITION_RE, LATE_LINE_RE, REVIEW_VERDICTS } from '../../hooks/lib/parsed-formats.mjs'
import { handOff, sweepSeats } from './run-step-common.mjs'
import { gatherItemReads, stage1, stage2, stage3 } from './run-step-verify.mjs'
import { stage4 } from './run-step-work-exit.mjs'
import { stage5Entry, stage5 } from './run-step-review.mjs'
import { stage7, postMerge, closedEvent } from './run-step-close.mjs'

export { fixSeatsOf } from './run-step-common.mjs'
export { liveOwedOpen, matrixLiveOwed } from './run-step-work-exit.mjs'
export { declaredPlannerOf } from './run-step-review.mjs'
export { mergeProvenanceBody } from './run-step-fix-cycle.mjs'
export { findTokenKey, waitWord, REQUEST_CONTRACT, validateRequest }

export const STEP_CONTRACT = 'run-wave/step-v1'

export const EXECUTOR_CONTRACT = 'run-wave/executor-v1'

export const EXECUTOR_KINDS = ['user-session', 'background-agent', 'repl']

export const DECIDE_KINDS = [
  'red-proof', 'closure-lines', 'route-unowned', 'review-outcome', 'dispositions', 'project-step',
  'scopes', 'late-carry-ins', 'snapshot-by-hand', 'workflow-status',
  'observation-fix', 'orchestrator-step', 'unowned-writes',
]

const CHECKPOINT_NEEDS = 'reissue run token'

// ---------------------------------------------------------------------------------------
// decide output schemas and their checks beyond the schema
// ---------------------------------------------------------------------------------------

const STR = { type: 'string' }

const STRS = { type: 'array', items: STR }

export const DECIDE_SCHEMAS = {
  'red-proof': {
    type: 'object', required: ['items'],
    properties: { items: { type: 'array', items: { type: 'object', required: ['short', 'ok', 'proofs', 'gaps', 'minutes'],
      properties: { short: STR, ok: { type: 'boolean' }, proofs: { type: ['array', 'string', 'integer'] }, gaps: { type: ['array', 'string', 'integer'] },
        minutes: { type: ['number', 'integer', 'string'] },
        verified: { type: 'object', required: ['command', 'sha', 'green'], properties: { command: STR, sha: STR, green: { type: 'boolean' } } } } } } },
  },
  'closure-lines': {
    type: 'object', required: ['items', 'runFriction'],
    properties: { items: { type: 'array', items: { type: 'object', required: ['short', 'deviations', 'friction'],
      properties: { short: STR, deviations: STR, friction: STR, observations: STR } } }, runFriction: STR },
  },
  'route-unowned': {
    type: 'object', required: ['routes'],
    properties: { routes: { type: 'array', items: { type: 'object', required: ['file', 'owner'], properties: { file: STR, owner: STR } } } },
  },
  'review-outcome': {
    type: 'object', required: ['verdict', 'blocking', 'observations', 'fixObservations'],
    properties: { verdict: { type: 'string', enum: [...REVIEW_VERDICTS] }, blocking: STRS, observations: STRS,
      class: { type: 'string', enum: REVIEW_FAIL_CLASSES }, reason: STR, fixSeat: STR, fixObservations: STRS },
  },
  dispositions: {
    type: 'object', required: ['lines', 'count'], properties: { lines: STRS, count: STR },
  },
  'project-step': {
    type: 'object', required: ['step', 'outcome'], properties: { step: STR, outcome: { type: 'string', enum: ['done', 'not-run', 'failed'] }, reason: STR },
  },
  scopes: {
    type: 'object', required: ['scopes'], properties: { scopes: { type: 'object' } },
  },
  'late-carry-ins': {
    type: 'object', required: ['lines'],
    properties: { lines: { type: 'array', items: { type: 'object', required: ['itemId', 'key', 'line'], properties: { itemId: STR, key: STR, line: STR } } } },
  },
  'snapshot-by-hand': {
    type: 'object', required: ['out'], properties: { out: STR },
  },
  'workflow-status': {
    type: 'object', required: ['status'], properties: { status: { type: 'string', enum: ['running', 'gone'] } },
  },
  'observation-fix': {
    type: 'object', required: ['beyondFinding'], properties: { beyondFinding: { type: 'boolean' }, reason: STR },
  },
  'orchestrator-step': {
    type: 'object', required: ['text'], properties: { text: STR },
  },
  'unowned-writes': {
    type: 'object', required: ['items'],
    properties: { items: { type: 'array', items: { type: 'object', required: ['short', 'verdict', 'reason'],
      properties: { short: STR, verdict: { type: 'string', enum: ['declared', 'undeclared'] }, reason: STR } } } },
  },
}

/** checkDecide(kind, inputs, output) -> string[] of problems (empty when the output is good). */
export function checkDecide(kind, inputs, output) {
  const problems = validateAgainst(DECIDE_SCHEMAS[kind], output)
  if (problems.length > 0) return problems
  const asked = (inputs && inputs.items ? inputs.items.map((i) => i.short) : [])
  if (kind === 'red-proof' || kind === 'closure-lines' || kind === 'unowned-writes') {
    const got = output.items.map((i) => i.short)
    for (const s of asked) if (got.filter((g) => g === s).length !== 1) problems.push(`items: ${s} must appear once`)
    for (const g of got) if (!asked.includes(g)) problems.push(`items: ${g} was not asked`)
    if (kind === 'unowned-writes') {
      for (const r of output.items) if (r.verdict === 'declared' && !r.reason.trim()) problems.push(`items: ${r.short} declared needs a reason`)
    }
  } else if (kind === 'orchestrator-step') {
    const accept = inputs && Array.isArray(inputs.accept) ? inputs.accept : []
    if (!accept.includes(String(output.text).trim().split(/\s+/)[0].toLowerCase())) problems.push(`text: must start with one of: ${accept.join(', ')}`)
  } else if (kind === 'route-unowned') {
    const files = output.routes.map((r) => r.file)
    for (const f of inputs.files) if (files.filter((x) => x === f).length !== 1) problems.push(`routes: ${f} must appear once`)
    for (const f of files) if (!inputs.files.includes(f)) problems.push(`routes: ${f} was not asked`)
    for (const r of output.routes) if (!/^(amendment:[0-9a-f]{8}|follow-up:\S+)$/.test(r.owner)) problems.push(`routes: owner ${r.owner}`)
  } else if (kind === 'review-outcome') {
    if (output.verdict === 'fail' && !output.class) problems.push('class: required on fail')
    // The reason is recorded on one line (its whitespace collapsed), so only an empty one is refused.
    if (output.verdict === 'fail' && !(typeof output.reason === 'string' && output.reason.trim())) {
      problems.push('reason: a fail states the reason for its class')
    }
    if (output.verdict === 'fail' && output.blocking.length === 0) problems.push('blocking: a fail names its blocking findings')
    // The fix seat is one of the item's declared work seats the run can reseat (inputs.fixSeats), never a fixed name.
    // It is used only by a mechanical Fail and an observation fix, so only those check it.
    const seats = inputs && Array.isArray(inputs.fixSeats) ? inputs.fixSeats : null
    const seated = (output.verdict === 'fail' && output.class === 'mechanical') || output.fixObservations.length > 0
    if (seats && seated && output.fixSeat !== undefined && !seats.includes(output.fixSeat)) {
      problems.push(`fixSeat: ${output.fixSeat} is not a fix seat of ${inputs.short} (${seats.join(', ') || 'none'})`)
    }
    for (const id of output.fixObservations) if (!output.observations.includes(id)) problems.push(`fixObservations: ${id} is not an observation`)
  } else if (kind === 'dispositions') {
    const ids = []
    for (const line of output.lines) {
      const m = DISPOSITION_RE.exec(line)
      if (!m) {
        problems.push(`lines: "${line}" is not <id>: fixed <sha|PR> | follow-up <item-id> | accepted: <reason>`)
        continue
      }
      if (ids.includes(m[1])) problems.push(`lines: ${m[1]} disposed twice`)
      ids.push(m[1])
      if ((inputs.blocking || []).includes(m[1]) && !m[2].startsWith('fixed ')) problems.push(`lines: blocking ${m[1]} can only be fixed`)
    }
    for (const id of inputs.findings || []) if (!ids.includes(id)) problems.push(`lines: ${id} is not disposed`)
    const n = output.lines.length
    if (output.count !== `${n} of ${n} disposed`) problems.push(`count: must be "${n} of ${n} disposed"`)
  } else if (kind === 'project-step') {
    if (output.step !== inputs.step) problems.push(`step: must be ${inputs.step}`)
  } else if (kind === 'scopes') {
    const got = Object.keys(output.scopes)
    for (const id of inputs.ids || []) if (!got.includes(id)) problems.push(`scopes: ${id} must appear once`)
    for (const id of got) {
      if (!(inputs.ids || []).includes(id)) problems.push(`scopes: ${id} was not asked`)
      const v = output.scopes[id]
      if (!v || typeof v !== 'object' || Array.isArray(v) || !Array.isArray(v.files) || v.files.some((f) => typeof f !== 'string')) problems.push(`scopes: ${id}.files must be an array of paths`)
      else if (v.dependsOn !== undefined && (!Array.isArray(v.dependsOn) || v.dependsOn.some((d) => typeof d !== 'string'))) problems.push(`scopes: ${id}.dependsOn must be an array of ids`)
    }
  } else if (kind === 'late-carry-ins') {
    const pair = (x) => `${x.itemId} ${x.key}`
    const got = output.lines.map(pair)
    for (const a of inputs.items || []) if (got.filter((g) => g === pair(a)).length !== 1) problems.push(`lines: ${a.short || a.itemId} ${a.key} must appear once`)
    for (const l of output.lines) {
      if (!(inputs.items || []).some((a) => pair(a) === pair(l))) problems.push(`lines: ${l.itemId} ${l.key} was not asked`)
      const m = LATE_LINE_RE.exec(l.line)
      if (!m || m[1] !== l.key) problems.push(`lines: "${l.line}" is not ${l.key}: in scope (AC n) | deferred to <item-id> | rejected because <reason>`)
    }
  } else if (kind === 'snapshot-by-hand') {
    if (output.out !== inputs.out) problems.push(`out: must be ${inputs.out}`)
  }
  return problems
}

// ---------------------------------------------------------------------------------------
// The step context: saved answers, the batch being built, and state
// ---------------------------------------------------------------------------------------

/** Step 0: the result, the notified phase, the run view; paused and decision reports. */
function stage0(ctx) {
  const runId = ctx.plan.serverRunId
  const upd = ctx.call('notified', updatePhaseOps(ctx, 'notified'))
  const run = ctx.call('run', runTokenCall(ctx, { tool: 'runs_read', args: { select: 'get', runId } }))
  if (upd === PENDING || run === PENDING) return false
  ctx.state.phase = 'notified'
  ctx.pr.run = dataOf(run)
  const runView = dataOf(run).run || dataOf(run)
  if (runPausedError(upd) || runView.status === 'paused') {
    ctx.pr.paused = true
    ctx.report('report-paused', 'paused', reportText(ctx, 'paused', { run, paused: runPausedError(upd) ? upd : undefined }))
  }
  const decisions = (ctx.result.items || []).some((it) => (it.stages || []).some((s) => typeof s.decisionId === 'string' && s.decisionId))
  if (decisions) ctx.report('report-decisions', 'decision', reportText(ctx, 'decision', { run }))
  return true
}

/** Step 6: an item stopped awaiting a decision that no seat raised waits on a human. */
function stage6(ctx) {
  const unraised = (ctx.result.items || []).filter((it) => (it.stages || []).some((st) =>
    st.status === 'stopped' && /awaiting_decision/.test(String(st.reason || '')) && !(typeof st.decisionId === 'string' && st.decisionId)))
  if (unraised.length === 0) return true
  const shorts = unraised.map((i) => i.short)
  const w = handOff(ctx, {
    report: 'report-unraised', wait: 'unraised-ruling', accept: ['ruled'], stopWord: null, step: 'unraised', items: shorts,
    needs: `the orchestrator raises the decision for ${shorts.join(', ')}, then answers ruled`,
  })
  if (w === PENDING) return false
  if (w.bad) {
    // the orchestrator's answer was invalid twice: no decision was raised, and the closed report says so
    const gap = `decision for ${shorts.join(', ')} not raised`
    if (!ctx.gaps.includes(gap)) (ctx.pr.gaps = ctx.pr.gaps || []).push(gap)
    return true
  }
  // a decision now waits on the director, so this one is a decision report
  // the orchestrator raised it, so step does not know its id: the shorts are in the needs line
  ctx.report('report-unraised-raised', 'decision', reportText(ctx, 'decision', { headline: `decision raised for ${shorts.join(', ')}`, needs: `answer the decision raised for ${shorts.join(', ')}` }))
  return true
}

const STAGES = [
  ['0', stage0],
  ['0b', (ctx) => (ctx.result.started === false ? true : sweepSeats(ctx, ''))],
  ['reads', (ctx) => (ctx.result.started === false ? true : gatherItemReads(ctx))],
  ['1', (ctx) => (ctx.result.started === false ? true : stage1(ctx))],
  ['2', (ctx) => (ctx.result.started === false ? true : stage2(ctx))],
  ['3', (ctx) => (ctx.result.started === false ? true : stage3(ctx))],
  ['4', (ctx) => (ctx.result.started === false ? true : stage4(ctx))],
  ['5', (ctx) => (ctx.result.started === false ? true : stage5Entry(ctx) && stage5(ctx))],
  ['6', (ctx) => (ctx.result.started === false ? true : stage6(ctx))],
  ['7', stage7],
]

const EARLY = new Set(['0b', 'reads'])

// ---------------------------------------------------------------------------------------
// Entry, validation and the driver
// ---------------------------------------------------------------------------------------

/** validateExecutor(doc) -> null when it is a run-wave/executor-v1 document, else the problem. */
export function validateExecutor(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return 'not an object'
  if (x.contract !== EXECUTOR_CONTRACT) return `contract must be ${EXECUTOR_CONTRACT}`
  if (!EXECUTOR_KINDS.includes(x.kind)) return `kind must be one of ${EXECUTOR_KINDS.join(', ')}`
  if (typeof x.workflow !== 'boolean') return 'workflow must be a boolean'
  if (typeof x.reissue !== 'boolean') return 'reissue must be a boolean'
  if (typeof x.reportTo !== 'string' || !x.reportTo) return 'reportTo must be a non-empty string'
  if (!Array.isArray(x.skills)) return 'skills must be an array'
  if (x.coordinatorLabel !== undefined && (typeof x.coordinatorLabel !== 'string' || !x.coordinatorLabel)) return 'coordinatorLabel must be a non-empty string when present'
  return null
}

/** Method A notification (a result-v1, or {outputFile} whose file holds {result}) -> the result-v1. */
function resultFromNotification(io, n) {
  if (n && n.contract === 'implement-wave/result-v1') return n
  if (n && n.result && n.result.contract === 'implement-wave/result-v1') return n.result
  if (n && typeof n.outputFile === 'string') {
    const out = readJsonFile(io, n.outputFile, 'notification output file')
    if (out && out.result && out.result.contract === 'implement-wave/result-v1') return out.result
  }
  return null
}

// ---------------------------------------------------------------------------------------
// A Ship folder rebuilt without its run folder
// ---------------------------------------------------------------------------------------

const shipReadyText = (folder) => `ship: send ship or merged with step --run ${folder}`

/** `--ship`: a folder already rebuilt for the request is named as it is; else the reads start over. */
function startShipSource(io, executor, path) {
  const request = readJsonFile(io, path, '--ship')
  const problem = validateShipRequest(request)
  if (problem) throw invalid(`step: ship request ${problem}`)
  const dir = shipFolder(request)
  const doc = readJsonFile(io, `${dir}/ship.json`, 'ship')
  const state = readJsonFile(io, `${dir}/state.json`, 'state')
  if (doc && state && state.phase === 'closed') {
    const other = otherShip(doc, request)
    if (other) throw refused(`step: ${dir} ${other}; remove it to rebuild`)
    // rebuilt again for a request that names a worktree when the folder took no `ship` as built, or when it names
    // another tree and the folder's takes none now
    const elsewhere = () => worktreeKey(normDir(request.worktree)) !== worktreeKey(doc.items[0].worktree) && shipRefusal({ io }, doc)
    if (!(request.worktree && (doc.meta.shipRefused || elsewhere()))) {
      return { out: { contract: STEP_CONTRACT, run: dir, actions: [{ id: '0.0', kind: 'done', report: shipReadyText(dir) }] }, state: null }
    }
  }
  // answers saved by an earlier attempt are stale: they are not read now, and are removed before this batch is written
  const unsaved = { ...io, readText: (p) => (p.startsWith(`${dir}/step/`) ? null : io.readText(p)) }
  // the folder's earlier state, which a request that builds nothing puts back
  const prior = state && (state.phase === 'closed' ? state : (state.shipSource || {}).prior)
  const fresh = { contract: STATE_CONTRACT, phase: 'ship-source', shipSource: { request, prior, seq: 0, pending: [], retries: {}, failed: {} } }
  return { ...shipSourceStep(unsaved, executor, { dir, state: fresh, results: undefined }), preRemoveDirs: [`${dir}/step/ship-source`] }
}

/** One entry of a folder at phase ship-source: its reads, then a refusal, the run's own folder, or ship.json. */
function shipSourceStep(io, executor, { dir, state, results }) {
  const st = JSON.parse(JSON.stringify(state))
  const source = st.shipSource
  const batch = (actions, extra = {}) => ({ out: { contract: STEP_CONTRACT, run: dir, actions }, stateDir: dir, state: st, ...extra })
  if (results !== undefined) {
    checkResults(results, source.pending)
    results.forEach((r, i) => {
      const a = source.pending[i]
      if (!r.ok && a.saveAs && typeof io.readText(a.saveAs) !== 'string') source.failed[a.saveAs] = r.error || { code: 'action_failed' }
    })
  } else {
    const absent = source.pending.filter((a) => a.saveAs && typeof io.readText(a.saveAs) !== 'string')
    if (absent.length > 0) return batch(absent)
  }
  const ctx = makeCtx({ io, runDir: dir, doc: null, core: null, plan: null, state: st, executor, justAnswered: [], seq: source, decide: null })
  const built = rebuild(ctx, source.request)
  source.seq += 1
  const numbered = (actions) => actions.map((a, i) => ({ id: `${source.seq}.${i}`, ...a }))
  if (built === PENDING) {
    source.pending = numbered(ctx.actions)
    return batch(source.pending)
  }
  source.pending = []
  const unbuilt = (r) => (source.prior ? { ...r, state: source.prior } : r)
  if (built.refused) {
    const text = formatCoordinatorReport({
      event: 'notice', label: 'ship', runId: source.request.run, headline: 'ship folder not rebuilt', needs: built.refused,
    })
    return unbuilt(batch(numbered([
      { kind: 'report', event: 'notice', text, to: ctx.to, saveAs: ctx.file('ship-source/report') },
      { kind: 'done', report: text },
    ])))
  }
  if (built.folder) {
    const done = batch(numbered([{ kind: 'done', report: shipReadyText(built.folder) }]))
    done.out.run = built.folder
    return unbuilt(done)
  }
  const { doc, closeReason } = built
  const closedReport = reportBlock(doc, { event: 'closed', result: { items: [], started: true }, close: { reason: closeReason } })
  const done = batch(numbered([{ kind: 'done', report: shipReadyText(dir) }]), {
    result: { items: [] },
    files: [{ path: `${dir}/ship.json`, text: JSON.stringify(doc) }],
    // the answers of an earlier build's Ship are not read by this one
    preRemoveDirs: [`${dir}/step`],
  })
  done.state = {
    contract: STATE_CONTRACT, runId: doc.args.runId, phase: 'closed', turns: 0,
    postRun: { seq: source.seq, pending: [], done: [], items: {}, retries: {}, failed: {}, closedReport },
  }
  return done
}

/**
 * step(argv, io) -> {code, out, writes:[{path, text}]} - computes the next batch without side effects;
 * execStep performs the writes and prints. Throws StepExit for exit 2 and 3.
 */
export function step(argv, io) {
  const runFlag = flagValue(argv, '--run')
  const startFlag = flagValue(argv, '--start')
  const shipFlag = flagValue(argv, '--ship')
  const exFlag = flagValue(argv, '--executor')
  if (!exFlag || [runFlag, startFlag, shipFlag].filter(Boolean).length !== 1) throw invalid('step: --executor and one of --start, --run or --ship are required')
  const executor = readJsonFile(io, exFlag, '--executor')
  const exProblem = validateExecutor(executor)
  if (exProblem) throw invalid(`step: executor ${exProblem}`)
  const resultFlag = flagValue(argv, '--result')
  const results = resultFlag !== undefined ? readJsonFile(io, resultFlag, '--result') : undefined
  if (resultFlag !== undefined && results === undefined) throw invalid(`--result ${resultFlag} could not be read`)
  const deps = { decide: { schemas: DECIDE_SCHEMAS, check: checkDecide } }
  if (shipFlag) {
    if (resultFlag !== undefined) throw invalid('step: --ship takes no --result')
    return startShipSource(io, executor, shipFlag)
  }
  let planned
  if (startFlag) {
    if (resultFlag !== undefined) throw invalid('step: --start takes no --result')
    planned = startPlanning(argv, io, executor, deps)
  } else {
    const runDir = normDir(runFlag)
    if (!isAbsolute(runDir)) throw invalid('step: --run must be an absolute path')
    const state = readJsonFile(io, `${runDir}/state.json`, 'state')
    if (!state || typeof state !== 'object') throw refused('step: no state.json: the run was never launched')
    if (state.contract !== undefined && state.contract !== STATE_CONTRACT) throw invalid(`step: state contract ${state.contract}`)
    if (state.phase === 'ship-source') return shipSourceStep(io, executor, { dir: runDir, state, results })
    if (state.phase === 'planning' || state.phase === 'moved') {
      planned = continuePlanning({ argv, io, executor, deps, dir: runDir, state, doc: null, results })
    } else {
      // a rebuilt folder holds ship.json instead of a plan, and is always closed
      const doc = readJsonFile(io, `${runDir}/plan.json`, 'plan') || readJsonFile(io, `${runDir}/ship.json`, 'ship')
      if (!doc || !doc.args) throw refused('step: no plan.json in the run folder')
      if (state.runId !== undefined && state.runId !== doc.args.runId) throw invalid('step: state runId mismatch')
      const phase = state.phase || 'planned'
      const method = state.method || (doc.meta && doc.meta.method) || 'A'
      // the planning half owns planned, an unfinished planning record, and Method B's dispatch loop
      const open = state.planning && !state.planning.finished
      const bLoop = phase === 'launched' && method === 'B' && !next(io.loadCore(), doc, state).complete
      if (doc.contract !== SHIP_DOC_CONTRACT && (phase === 'planned' || open || bLoop)) planned = continuePlanning({ argv, io, executor, deps, dir: runDir, state, doc, results })
      else return postRunStep(argv, io, { runDir, executor, doc, state, results })
    }
  }
  if (planned.handoff) {
    const h = planned.handoff
    const r = postRunStep(argv, io, { runDir: h.dir, executor, doc: h.doc, state: h.state, results: undefined, handoff: true })
    return { ...r, files: [...h.files, ...(r.files || [])] }
  }
  return {
    out: { contract: STEP_CONTRACT, run: planned.dir, actions: planned.out.actions }, stateDir: planned.dir, state: planned.state,
    result: null, files: planned.files, removeDirs: [], preRemoveDirs: planned.preRemoveDirs || [],
  }
}

/** The one builder of postRunStep's batch return (its three return sites): the step output over `actions`, the state to save, and what the batch writes or removes. shipSourceStep and the planned half build their own. */
function batchReturn(runDir, st, actions, { result = null, files = [], removeDirs = [] } = {}) {
  return { out: { contract: STEP_CONTRACT, run: runDir, actions }, stateDir: runDir, state: st, result, files, removeDirs }
}

/** The plan the post-run half works from: a rebuilt folder carries only what Ship reads, and work done without a run has no server run. */
function postRunPlan(core, doc) {
  const rebuilt = doc.contract === SHIP_DOC_CONTRACT
  const plan = rebuilt
    ? { items: doc.items, rootId: doc.args.rootId, baseSha: doc.args.baseSha, serverRunId: doc.args.serverRunId }
    : resolvePlan(core, doc).plan
  if (!rebuilt && !plan.serverRunId) throw refused('step: the plan is not bound to a server run')
  return plan
}

/** A working copy of the saved state with its post-run block and the stored or flagged --prior-result in place. */
function intakeState(argv, io, doc, state) {
  const st = JSON.parse(JSON.stringify(state))
  st.contract = STATE_CONTRACT
  st.runId = doc.args.runId
  st.turns = Number.isInteger(st.turns) ? st.turns : 0
  const method = st.method || (doc.meta && doc.meta.method) || 'A'
  if (!st.postRun) st.postRun = { seq: 0, pending: [], done: [], items: {}, retries: {}, failed: {} }
  const pr = st.postRun
  pr.failed = pr.failed || {}
  pr.retries = pr.retries || {}
  const priorFlag = flagValue(argv, '--prior-result')
  if (priorFlag !== undefined) {
    const abs = normDir(resolvePath(priorFlag))
    if (pr.priorResult && pr.priorResult !== abs) throw invalid(`step: --prior-result ${abs} differs from the stored ${pr.priorResult}`)
    const prior = readJsonFile(io, abs, '--prior-result')
    if (prior === undefined) throw invalid(`step: --prior-result ${priorFlag} could not be read`)
    const problem = priorResultProblem(prior, priorFlag)
    if (problem) throw invalid(`step: ${problem}`)
    pr.priorResult = abs
  }
  return { st, pr, method }
}

/** What this entry answers: the re-entering event of a closed run, the batch's results, and any absent answer to send again. */
function intakeAnswers(io, { phase, st, pr, plan, results, handoff }) {
  // Closed: only a ship, merged or closure event re-enters (Ship follows the close).
  let event = null
  if (phase === 'closed' && pr.pending.length === 0) {
    const sent = closedEvent(results, plan)
    if (!sent) throw invalid('step: a closed run takes only --result [{"event":"ship","items"?}], [{"event":"merged","sha","items"?}] or [{"event":"closure"}], items naming plan shorts')
    pr.finished = false
    st.turns += 1
    const ship = pr.ship || (pr.ship = { pass: 0, items: {}, pre: {}, checked: {}, decisions: {} })
    // the entry's pass and turn name its answers, so they are fixed here and kept across its batches
    if (sent.event === 'ship') ship.pass += 1
    event = { ...sent, pass: ship.pass, turn: st.turns }
    pr.event = event
  }

  // Every saved answer of the last batch is scanned for a token key before anything else reads it.
  for (const a of pr.pending) {
    if (!a.saveAs) continue
    const text = io.readText(a.saveAs)
    if (typeof text !== 'string') continue
    const hit = findTokenKey(parseJsonText(text))
    if (hit) throw refused(`saved answer ${a.saveAs} still holds a token key at ${hit}`)
  }
  if (!event) pr.finished = false

  let justAnswered = []
  let reEmit = null
  if (!event) {
    if (results !== undefined) {
      checkResults(results, pr.pending)
      results.forEach((r, i) => {
        const a = pr.pending[i]
        if (!r.ok && a.saveAs && typeof io.readText(a.saveAs) !== 'string') pr.failed[a.saveAs] = r.error || { code: 'action_failed' }
      })
      justAnswered = pr.pending
      if (pr.pending.some((a) => a.kind === 'wait')) st.turns += 1
    } else {
      // a hand-off from the planning half was counted there
      if (!handoff) st.turns += 1
      if (pr.pending.length > 0) {
        const absent = pr.pending.filter((a) => a.saveAs && typeof io.readText(a.saveAs) !== 'string')
        if (absent.length > 0) reEmit = absent
        else justAnswered = pr.pending
      }
    }
  }
  if (phase === 'closed' && !event && pr.event) event = pr.event
  return { event, justAnswered, reEmit }
}

/** Load result.json, or on a launched run build it from the notification (Method A) or the state (Method B); `wait` is the batch that asks for the notification. */
function loadResult(io, { runDir, doc, core, state, st, pr, phase, method }) {
  let result = readJsonFile(io, `${runDir}/result.json`, 'result')
  let built = false
  if (phase === 'launched') {
    if (method === 'A') {
      const n = readJsonFile(io, `${runDir}/notification.json`, 'notification')
      if (n === undefined) {
        const action = { kind: 'wait', for: 'notification', accept: ['task-orchestrator:implement-wave'], saveAs: `${runDir}/notification.json` }
        pr.seq += 1
        const wait = [{ id: `${pr.seq}.0`, ...action }]
        pr.pending = wait
        return { wait }
      }
      result = resultFromNotification(io, n)
      if (!result) throw invalid('step: notification.json carries no implement-wave/result-v1')
    } else {
      const nx = next(core, doc, state)
      if (!nx.complete) throw refused('step: Method B has not reached next complete')
      result = resultFromState(core, doc, state)
    }
    built = true
    st.phase = 'notified'
  }
  if (!result) throw refused('step: no result.json for a run past launch')
  if (findTokenKey(result)) throw refused('step: result.json holds a token key')
  return { result, built }
}

/** Run the stages (or the ship or merged event); returns whether the run finished. A lost run token is left to the caller. */
function runStages(ctx, pr, event, lostForGood) {
  if (lostForGood) throw new TokenLost()
  if (event) return event.event === 'ship' ? shipAccept(ctx, event) : postMerge(ctx, event)
  // A stage that needs only the plan and the result (EARLY) joins the batch of a stage still waiting.
  let blocked = false
  for (const [id, fn] of STAGES) {
    if (pr.done.includes(id)) continue
    if (blocked && !EARLY.has(id)) break
    if (fn(ctx)) pr.done.push(id)
    else blocked = true
  }
  return pr.done.includes('7')
}

/** A lost run token: note the refused calls for a resend, then ask for a reissue or, with none, end with a decision report. */
function recoverTokenLost(ctx, e, { pr, runDir, plan, doc, result, executor, justAnswered, lostForGood }) {
  const io = ctx.io
  ctx.actions = []
  // Every run-token call refused unauthenticated is sent again, under a new saveAs, once the token is back.
  const prefix = `${runDir}/step/`
  const names = new Set(e.callName ? [e.callName] : [])
  for (const a of justAnswered) {
    if (a.kind !== 'call' || a.tokenFile !== ctx.runToken || !a.saveAs.startsWith(prefix)) continue
    const top = callError(parseJsonText(io.readText(a.saveAs)))
    if (top && top.code === 'unauthenticated') names.add(a.saveAs.slice(prefix.length).replace(/\.json$/, '').replace(/\.r\d+$/, ''))
  }
  for (const name of names) {
    const r = pr.retries[name]
    pr.retries[name] = { ...(r || {}), n: (r ? r.n : 0) + 1, last: 'unauthenticated' }
  }
  if (executor.reissue && !lostForGood) {
    const saveAs = ctx.file(`reissue-${pr.seq}`)
    ctx.actions.push({
      kind: 'call', tool: 'runs_write', ops: [{ op: 'reissue', runId: plan.serverRunId }], profile: 'director',
      tokenOut: [{ path: ctx.runToken, field: 'data.results.0.orchestratorToken' }], saveAs,
    })
    pr.reissue = saveAs
  } else {
    pr.reissue = null
    const text = reportBlock(doc, { event: 'decision', result, needs: `${CHECKPOINT_NEEDS} ${plan.serverRunId.slice(0, 8)}, then re-enter` })
    ctx.actions.push({ kind: 'report', event: 'decision', text, to: ctx.to, saveAs: ctx.file('report-token-lost') })
    ctx.actions.push({ kind: 'done', report: text })
    pr.finished = true
  }
}

/** The batch's actions in send order, numbered, with the done or refusal rules applied; saves what stays pending. */
function numberActions(ctx, { pr, doc, finished, event }) {
  // An assign backed off on run_at_capacity with nothing else in flight is re-sent at once.
  if (ctx.actions.length === 0 && ctx.capacity.length > 0) for (const resend of ctx.capacity) resend()
  let actions = ctx.actions
  if (finished) {
    actions = actions.filter((a) => !TERMINAL_KINDS.has(a.kind))
    actions.push({ kind: 'done', report: pr.closedReport || reportBlock(doc, { event: 'closed', result: ctx.result }) })
    pr.finished = true
    if (event) pr.event = null
  } else if (actions.length === 0 && !pr.finished) {
    throw refused('step: nothing to do and the sequence is not finished')
  }
  const firstTerminal = actions.findIndex((a) => TERMINAL_KINDS.has(a.kind))
  if (firstTerminal !== -1) {
    const terminal = actions[firstTerminal]
    actions = actions.filter((a) => !TERMINAL_KINDS.has(a.kind)).concat([terminal])
  }
  pr.seq += 1
  actions = actions.map((a, i) => ({ id: `${pr.seq}.${i}`, ...a }))
  // After a done the executor reports no results: nothing stays pending.
  pr.pending = actions.some((a) => a.kind === 'done') ? [] : actions
  return actions
}

/** The post-run sequence over a launched run folder; `handoff` is an entry the planning half passed on this turn. */
function postRunStep(argv, io, { runDir, executor, doc, state, results, handoff }) {
  const phase = state.phase || 'planned'
  if (!['launched', 'notified', 'post-run', 'review', 'closed'].includes(phase)) throw refused(`step: phase ${phase}`)
  const core = io.loadCore()
  const plan = postRunPlan(core, doc)
  const { st, pr, method } = intakeState(argv, io, doc, state)
  const { event, justAnswered, reEmit } = intakeAnswers(io, { phase, st, pr, plan, results, handoff })
  if (reEmit) {
    st.postRun.pending = reEmit
    return batchReturn(runDir, st, reEmit)
  }

  const loaded = loadResult(io, { runDir, doc, core, state, st, pr, phase, method })
  if (loaded.wait) return batchReturn(runDir, st, loaded.wait)
  const { result } = loaded
  const ctx = makeCtx({ io, runDir, doc, core, plan, state: st, executor, justAnswered, seq: st.postRun, decide: { schemas: DECIDE_SCHEMAS, check: checkDecide } })
  ctx.result = result
  for (const it of plan.items) ctx.item(it.short)
  for (const r of result.items || []) if (r.status === 'stopped' && ctx.item(r.short).status === 'active') {
    ctx.item(r.short).status = 'stopped'
    ctx.item(r.short).reason = r.reason || 'stopped'
  }

  // A reissue answered: an error ends the run's orchestration with a decision report; a token was written.
  let lostForGood = false
  if (pr.reissue) {
    const ans = ctx.read(pr.reissue)
    if (ans !== undefined && firstError(ans)) lostForGood = true
    else if (ans !== undefined) pr.reissue = null
  }
  let finished = false
  try {
    finished = runStages(ctx, pr, event, lostForGood)
  } catch (e) {
    if (!(e instanceof TokenLost)) throw e
    recoverTokenLost(ctx, e, { pr, runDir, plan, doc, result, executor, justAnswered, lostForGood })
  }
  const actions = numberActions(ctx, { pr, doc, finished, event })
  return batchReturn(runDir, st, actions, {
    result: loaded.built || ctx.resultDirty ? ctx.result : null, files: ctx.files,
    removeDirs: finished && !event && st.phase === 'closed' ? ctx.removeDirs : [],
  })
}

/**
 * execStep(argv, io): the `step` subcommand. Writes only on exit 0: a --start first clears its pre folder's step/,
 * then result.json, the other files, and state.json of the folder the output names as `run`.
 */
export function execStep(argv, io) {
  let r
  try {
    r = step(argv, io)
  } catch (e) {
    if (e instanceof StepExit) {
      io.fail(e.code, e.code === 2 ? 'invalid args' : 'refused', e.message)
      return
    }
    throw e
  }
  const runDir = r.stateDir
  for (const d of r.preRemoveDirs || []) io.removeDir(d)
  if (r.result) io.writeFile(`${runDir}/result.json`, JSON.stringify(r.result))
  for (const f of r.files || []) io.writeFile(f.path, f.text)
  if (r.state) io.writeFile(`${runDir}/state.json`, JSON.stringify(r.state))
  // tokens/ goes only after the state that records the close is on disk
  for (const d of r.removeDirs || []) io.removeDir(d)
  io.writeOut(JSON.stringify(r.out))
  io.exit(0)
}
