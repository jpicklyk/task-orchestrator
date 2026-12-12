// run-step.mjs - the run helper's `step` subcommand: the run sequence as a state machine that answers
// batches of actions (contract run-wave/step-v1) for an executor to carry out. The planning half (Steps
// 0-5a, the launch, Method B's loop, resume) is run-step-plan.mjs; this file is the entry and
// the post-run sequence (post-run Steps 0 to 7b). It is the only writer of state.json and result.json.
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
// Exit 0 with the batch; 2 invalid input; 3 refused. Every exit 2 or 3 returns before any write.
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
import {
  resultFromState, runOps, reportBlock, advanceFollowUps, runPausedError, reviewPrompt, reviewWaveArgs,
  reseat, validateAgainst, next,
} from '../run-exec-lib.mjs'
import { STATE_CONTRACT, resolvePlan, findItem, laneReviewNotes, noteOwnerOf, ORCHESTRATOR_NOTES_FEATURE } from './run-kernel.mjs'
import {
  verify, notesAudit, provenance, gatherGitFacts, ownedDiffCommand, priorResultProblem, redProofHasWork,
} from './run-verify.mjs'
import { collectDispatchMeta, dispatchMetaLabels, layerMeters } from './session-meters.mjs'
import { resolveDispatch, deriveStages, worktreeKey } from '../run-planner-lib.mjs'
import {
  StepExit, invalid, refused, flagValue, normDir, isAbsolute, parseJsonText, findTokenKey, callError, dataOf, elementsOf,
  elementError, firstError, waitWord, readJsonFile, reportText, PENDING, BAD, makeCtx, TokenLost, checkResults,
  TERMINAL_KINDS, runTokenCall, updatePhaseOps, SHIP_DOC_CONTRACT,
} from './run-step-ctx.mjs'
import { validateShipRequest, shipFolder, otherShip, shipRefusal, rebuild } from './run-step-ship-source.mjs'
import { formatCoordinatorReport } from './coordinator-report.mjs'
import { startPlanning, continuePlanning, REQUEST_CONTRACT, validateRequest } from './run-step-plan.mjs'
import { changedFiles, projectSteps, followUpNeeds, shipAccept, shipAfterMerge } from './run-step-ship.mjs'
import { REVIEW_FAIL_CLASSES, REVIEW_FAIL_RE, STRUCTURED_RE, formatReviewFail } from '../provenance-lib.mjs'
import { purposeKey } from '../../hooks/lib/note-purpose.mjs'
import { DISPOSITION_RE, DISPOSED_COUNT_RE, LATE_LINE_RE, REVIEW_VERDICTS, RULING_LINE_RE } from '../../hooks/lib/parsed-formats.mjs'

/** The key an item's schema gives a note purpose (the legacy key on a plan that carries no map). */
const keyOf = (item, purpose) => purposeKey(item.notePurposes, purpose)

export { findTokenKey, waitWord, REQUEST_CONTRACT, validateRequest }

export const STEP_CONTRACT = 'run-wave/step-v1'
export const EXECUTOR_CONTRACT = 'run-wave/executor-v1'
export const EXECUTOR_KINDS = ['user-session', 'background-agent', 'repl']
export const DECIDE_KINDS = [
  'red-proof', 'closure-lines', 'route-unowned', 'review-outcome', 'dispositions', 'project-step',
  'scopes', 'late-carry-ins', 'snapshot-by-hand', 'workflow-status',
  'observation-fix', 'orchestrator-step', 'unowned-writes',
]
const REVIEW_NOTE_RULE = 'Review: pending - verdict in'
const CHECKPOINT_NEEDS = 'reissue run token'

// ---------------------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------------------

function hasReviewPhase(schemaAns) {
  return (dataOf(schemaAns).notes || []).some((n) => n && n.role === 'review')
}

function schemaNote(schemaAns, key) {
  return (dataOf(schemaAns).notes || []).find((n) => n && n.key === key) || null
}

/**
 * The seats a fix cycle reseats, from the plan's stages and never from seat names (decision 0024): `planner` is the
 * seat of the item's planner-v1 stage (its first queue seat, which owns the amendment) or null when it has none;
 * `work` the writing work seats in stage order, the run-inserted extractor left out; `entry` the seat entering work
 * (the implementer-v1 stage), else the first work seat.
 */
export function fixSeatsOf(item) {
  const stages = (item && item.stages) || []
  const planner = stages.find((x) => x.output === 'planner-v1')
  const work = stages.filter((x) => x.phase === 'work' && x.inserted !== true && x.writes !== false).map((x) => x.seat)
  const entering = stages.find((x) => x.output === 'implementer-v1' && work.includes(x.seat))
  return { planner: planner ? planner.seat : null, work, entry: entering ? entering.seat : (work[0] || null) }
}

/** The open entries of a **Live-owed**: line, or of a State matrix's live-owed cells when no line exists. */
export function liveOwedOpen(trackingBody, specBodies) {
  const m = /\*\*Live-owed\*\*:([^\n]*(?:\n[ \t]+[^\n]*)*)/.exec(String(trackingBody || ''))
  if (m) {
    const entries = m[1].split(/;|\n/).map((e) => e.trim()).filter((e) => e !== '' && !/^(none|n\/a)\b/i.test(e))
    return entries.some((e) => !/\brun \d{4}-\d{2}-\d{2}:/.test(e) && !/\bdeferred:/.test(e))
  }
  for (const body of specBodies) {
    const text = String(body || '')
    const at = text.search(/State matrix/i)
    if (at !== -1 && /\blive-owed:/i.test(text.slice(at))) return true
  }
  return false
}

/** The text of each `live-owed:` cell of a spec note's State matrix, in order (the cell ends at `|` or a line break). */
export function matrixLiveOwed(specBodies) {
  const out = []
  for (const body of specBodies) {
    const text = String(body || '')
    const at = text.search(/State matrix/i)
    if (at === -1) continue
    // a `;` inside a cell would split it into two Live-owed entries, so it becomes `,`
    for (const m of text.slice(at).matchAll(/\blive-owed:([^|\n]*)/gi)) out.push(m[1].replace(/;/g, ',').trim() || 'live-owed cell')
  }
  return out
}

/** The lines of a session-tracking body step keeps: `run-wave:` and `**Live-owed**:` with continuations. */
function keptTrackingLines(body) {
  const out = []
  const lines = String(body || '').split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i]
    if (/^run-wave:/.test(l)) out.push(l)
    else if (/^\*\*Live-owed\*\*:/.test(l)) {
      out.push(l)
      while (i + 1 < lines.length && /^[ \t]+\S/.test(lines[i + 1])) out.push(lines[++i])
    }
  }
  return out
}

function commitsLine(resItem) {
  const stages = (resItem && resItem.stages) || []
  const pres = stages.map((s) => s.commits && s.commits.pre).filter((x) => typeof x === 'string' && x)
  const posts = stages.map((s) => s.commits && s.commits.post).filter((x) => typeof x === 'string' && x)
  const post = posts[posts.length - 1]
  if (!post) return 'none'
  return pres[0] && pres[0] !== post ? `${pres[0]}..${post}` : post
}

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

// ---------------------------------------------------------------------------------------
// The post-run stages, each (ctx) -> true when finished, false while waiting on answers
// ---------------------------------------------------------------------------------------

/** The name a step's notice is saved under: its report's name with `notice-` before the last segment. */
const noticeName = (report) => report.replace(/[^/]*$/, (last) => `notice-${last}`)

/**
 * The orchestrator's own step (the waits answered resolved, routed, amended, ruled, retry or abandon). In the user's
 * session it stays a decision report and a wait, the text saying the orchestrator does the step. A background
 * orchestrator or a Code Mode loop does it as its own action: a decide of kind orchestrator-step saved under the
 * wait's own name (an answer an earlier folder saved at that name still reads), no decision report before it, and a
 * notice after it. -> {word, text} (`bad` set when the answer was invalid twice and `word` is the step's stop word,
 * null when it has none), or PENDING.
 */
function handOff(ctx, { report, wait, accept, stopWord, step, items, needs, routes }) {
  if (ctx.executor.kind === 'user-session') {
    ctx.report(report, 'decision', reportText(ctx, 'decision', routes ? { needs, routes } : { needs }))
    return ctx.ask(wait, accept)
  }
  const out = ctx.decide(wait, 'orchestrator-step', { step, needs, accept, items, ...(routes ? { routes } : {}) })
  if (out === PENDING) return PENDING
  if (out === BAD) return { word: stopWord, text: stopWord || '', bad: true }
  const text = out.text.trim()
  const word = text.split(/\s+/)[0].toLowerCase()
  ctx.report(noticeName(report), 'notice', reportText(ctx, 'notice', { headline: `${step} ${items.join(',')}: ${word} by the orchestrator`, needs: 'nothing' }))
  return { word, text }
}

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

/** Step 0b (and the sweeps before close): one end_seat per active member seat, under its own token file. */
function sweepSeats(ctx, tag) {
  const runId = ctx.plan.serverRunId
  const seats = ctx.call(`seats${tag}`, runTokenCall(ctx, { tool: 'runs_read', args: { select: 'seats', runId } }))
  if (seats === PENDING) return false
  const r = runOps(ctx.core, ctx.doc, { phase: 'end-seats', seats: dataOf(seats), result: ctx.result })
  let waiting = false
  r.ops.forEach((op, i) => {
    // unauthenticated: the seat was superseded or ended meanwhile; recorded by its saved answer, never retried
    if (ctx.call(`end-seat${tag}-${i}`, { tool: r.tool, ops: [op], tokenFile: r.tokenFiles[i] }) === PENDING) waiting = true
  })
  return !waiting
}

/** Steps 1 and 2 inputs: per item its schema, its seat-note list, and the notes step 4 reads. */
function gatherItemReads(ctx) {
  let waiting = false
  for (const item of ctx.plan.items) {
    const s = item.short
    const keys = []
    for (const st of item.stages) for (const k of st.notes || []) if (!keys.includes(k)) keys.push(k)
    const calls = [
      [`${s}/schema`, { tool: 'items_read', args: { select: 'schema', itemId: item.id } }],
      [`${s}/notes`, { tool: 'notes_read', args: { select: 'list', itemId: item.id, keys } }],
      [`${s}/${keyOf(item, 'closure-record')}`, { tool: 'notes_read', args: { select: 'get', itemId: item.id, key: keyOf(item, 'closure-record') } }],
    ]
    for (const key of ['task-scope', 'diagnosis', 'specification']) calls.push([`${s}/spec-${key}`, { tool: 'notes_read', args: { select: 'get', itemId: item.id, key } }])
    const answers = []
    for (const [name, payload] of calls) {
      const ans = ctx.call(name, runTokenCall(ctx, payload))
      if (ans === PENDING) waiting = true
      else answers.push([name, ans])
    }
    if (answers.length < calls.length) continue
    // A failed read stops its item with the code; a note get answered not_found is a note never written.
    for (const [name, ans] of answers) {
      const e = callError(ans)
      const optional = !name.endsWith('/schema') && !name.endsWith('/notes')
      if (e && !(optional && e.code === 'not_found')) {
        ctx.stop(s, `read ${name.slice(s.length + 1)} ${e.code || 'failed'}`)
        break
      }
    }
  }
  return !waiting
}

const UNOWNED_RE = /^\S+ wrote unowned (\S.*)$/

/** A failed verify row whose findings are all `<seat> wrote unowned <file>`: judged, not stopped at once. */
const ownershipOnly = (row) => row.ok === false && Array.isArray(row.findings) && row.findings.length > 0 && row.findings.every((f) => UNOWNED_RE.test(String(f)))

/** The items a judgement declared to have written files outside their declared set: {<short>: {reason, files}}. */
const declaredOwnership = (ctx) => ctx.pr.unowned || {}

/** Step 1: verify (git facts gathered here), the ownership-only findings judged, then the red-proof judgement for the items whose budget has orchestrator work. */
function stage1(ctx) {
  if (!ctx.pr.verify) {
    const out = verify(ctx.doc, ctx.result, gatherGitFacts(ctx.doc, ctx.result, ctx.io), ctx.prior())
    ctx.pr.verify = out
    for (const it of out.items || []) {
      if (it.ok === false && !ownershipOnly(it)) ctx.stop(it.short, `verify: ${(it.findings || [])[0] || 'failed'}`)
    }
  }
  const unowned = (ctx.pr.verify.items || []).filter((it) => ownershipOnly(it) && ctx.live(it.short))
  if (unowned.length > 0 && !ctx.pr.unowned) {
    const inputs = {
      items: unowned.map((it) => ({
        short: it.short, worktree: findItem(ctx.plan, it.short).worktree,
        files: it.findings.map((f) => UNOWNED_RE.exec(String(f))[1]), findings: it.findings,
      })),
    }
    const judged = ctx.decide('unowned-writes', 'unowned-writes', inputs)
    if (judged === PENDING) return false
    ctx.pr.unowned = {}
    for (const row of inputs.items) {
      const verdict = judged === BAD ? null : judged.items.find((r) => r.short === row.short)
      if (verdict && verdict.verdict === 'declared') ctx.pr.unowned[row.short] = { reason: verdict.reason.trim(), files: row.files }
      else ctx.stop(row.short, `verify: ${row.findings[0]}`)
    }
  }
  const budget = (ctx.pr.verify.items || []).filter((it) => ctx.live(it.short) && redProofHasWork(it.redProof))
  if (budget.length === 0) return true
  const inputs = {
    baseSha: ctx.plan.baseSha,
    knownRed: ctx.pr.verify.knownRed || [],
    items: budget.map((it) => {
      const item = findItem(ctx.plan, it.short)
      return { short: it.short, worktree: item.worktree, shape: it.redProof.shape || null, commands: it.redProof.commands || [] }
    }),
  }
  const out = ctx.decide('red-proof', 'red-proof', inputs)
  if (out === PENDING) return false
  if (out === BAD) {
    for (const i of inputs.items) ctx.stop(i.short, 'red-proof judgement invalid twice')
    return true
  }
  ctx.pr.redProof = {}
  for (const r of out.items) {
    ctx.pr.redProof[r.short] = r
    if (!r.ok) ctx.stop(r.short, 'red-proof failed')
  }
  return true
}

/** Step 2: the notes audit over the saved lists. */
function stage2(ctx) {
  if (ctx.pr.audit) return true
  const observed = []
  for (const item of ctx.plan.items) {
    const list = ctx.answer(`${item.short}/notes`)
    for (const row of dataOf(list).items || []) if (row && row.key) observed.push({ itemId: item.id, key: row.key })
  }
  const out = notesAudit(ctx.doc, observed, undefined, { result: ctx.result })
  ctx.pr.audit = out
  for (const it of out.items) if (!it.ok) ctx.stop(it.short, `notes-audit missing ${it.missing.join(', ')}`)
  return true
}

function stageOwns(item, key) {
  return item.stages.some((st) => (st.notes || []).includes(key))
}

/** Step 3: the dispatch-provenance note (provenance lines) and the closure record (closure lines judged). */
function stage3(ctx) {
  const items = ctx.plan.items
  const runView = ctx.pr.run && (ctx.pr.run.run || ctx.pr.run)
  const openedAt = runView && typeof runView.openedAt === 'string' ? Date.parse(runView.openedAt) : NaN
  if (!ctx.pr.provenance) {
    const meta = collectDispatchMeta({
      io: ctx.io,
      roots: [`${ctx.io.homeDir()}/.claude/projects`],
      labels: dispatchMetaLabels(ctx.doc),
      since: Number.isNaN(openedAt) ? undefined : openedAt,
    })
    const method = ctx.state.method === 'B' || (ctx.doc.meta && ctx.doc.meta.method === 'B') ? 'B' : 'A'
    ctx.pr.provenance = provenance({ core: ctx.core, doc: ctx.doc, result: ctx.result, method, turns: ctx.state.turns, meta, warnings: [] })
    // The layers above the seats: the executor's coordinator and the launching session (its folder is the part
    // of a dispatch transcript before /subagents/). No transcript and no label: no line.
    let sessionTranscript
    for (const rec of Object.values(meta || {})) {
      const t = rec && typeof rec.transcript === 'string' ? rec.transcript.split(String.fromCharCode(92)).join('/') : ''
      const at = t.indexOf('/subagents/')
      if (at !== -1) {
        sessionTranscript = `${t.slice(0, at)}.jsonl`
        break
      }
    }
    const coordinator = ctx.executor.coordinatorLabel
    if (coordinator !== undefined || sessionTranscript !== undefined) {
      ctx.pr.layerMeters = layerMeters({
        io: ctx.io, runId: ctx.doc.args.runId, coordinator, roots: [`${ctx.io.homeDir()}/.claude/projects`],
        sessionTranscript, since: Number.isNaN(openedAt) ? undefined : openedAt, windowFlag: !Number.isNaN(openedAt), warnings: [],
      })
    }
    const byShort = {}
    for (const it of items) if (typeof ctx.pr.provenance[it.id] === 'string') byShort[it.short] = ctx.pr.provenance[it.id]
    ctx.files.push({
      path: `${ctx.runDir}/provenance.json`,
      text: JSON.stringify({ items: byShort, ...(ctx.pr.layerMeters ? { layerMeters: ctx.pr.layerMeters } : {}) }),
    })
  }
  const asked = items.filter((it) => {
    const schema = ctx.answer(`${it.short}/schema`)
    return schemaNote(schema, keyOf(it, 'closure-record')) && !stageOwns(it, keyOf(it, 'closure-record'))
  })
  let lines = null
  if (asked.length > 0) {
    const inputs = {
      items: asked.map((it) => {
        const v = (ctx.pr.verify.items || []).find((x) => x.short === it.short) || {}
        const a = (ctx.pr.audit.items || []).find((x) => x.short === it.short) || {}
        return { short: it.short, status: ctx.item(it.short).status, reason: ctx.item(it.short).reason, verifyFindings: v.findings || [], auditMissing: a.missing || [] }
      }),
      warnings: ctx.pr.verify.warnings || [],
    }
    lines = ctx.decide('closure-lines', 'closure-lines', inputs)
    if (lines === PENDING) return false
    if (lines === BAD) {
      for (const it of asked) ctx.stop(it.short, 'closure-lines judgement invalid twice')
      lines = null
    } else ctx.pr.runFriction = lines.runFriction
  }
  let waiting = false
  for (const it of items) {
    const schema = ctx.answer(`${it.short}/schema`)
    const dmKey = keyOf(it, 'dispatch-provenance')
    const dm = schemaNote(schema, dmKey)
    const line = ctx.pr.provenance[it.id]
    if (dm && typeof line === 'string' && !stageOwns(it, dmKey)) {
      // created once (expectedVersion 0); a version_conflict answer means the line is already there
      const op = { op: 'upsert', itemId: it.id, key: dmKey, role: dm.role || 'work', body: line, expectedVersion: 0 }
      if (upsertOrphanAware(ctx, `${it.short}/${dmKey}`, op) === PENDING) waiting = true
    }
    const stKey = keyOf(it, 'closure-record')
    const st = schemaNote(schema, stKey)
    // a seat owns this record, so step cannot write the declared ownership finding into its Deviations line
    if (st && stageOwns(it, stKey) && declaredOwnership(ctx)[it.short]) {
      const gap = `${it.short} ownership declared, Deviations not written`
      if (!ctx.gaps.includes(gap)) (ctx.pr.gaps = ctx.pr.gaps || []).push(gap)
    }
    const judged = lines && lines.items.find((x) => x.short === it.short)
    if (st && judged && !stageOwns(it, stKey)) {
      const op = { op: 'upsert', itemId: it.id, key: stKey, role: st.role || 'work', body: trackingBody(ctx, it, schema, judged) }
      const ans = upsertOrphanAware(ctx, `${it.short}/${stKey}-write`, op)
      if (ans === PENDING) waiting = true
      // Step 4 judges the hold on the body written here, not on the read taken before it
      else if (ans !== BAD && !firstError(ans)) (ctx.pr.trackingWritten = ctx.pr.trackingWritten || {})[it.short] = op.body
    }
  }
  if (ctx.pr.layerMeters) {
    const line = ctx.pr.layerMeters
    const runTag = ` run=${ctx.doc.args.runId}`
    const edit = (body) => {
      const lines = String(body || '').split('\n')
      const at = lines.findIndex((l) => l.startsWith('layer-meters=') && (l.endsWith(runTag) || l.includes(`${runTag} `)))
      if (at !== -1) lines[at] = line
      else {
        while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
        lines.push(line)
      }
      return lines.join('\n')
    }
    if (!parentMerge(ctx, 'dispatch-provenance', edit)) waiting = true
  }
  return !waiting
}

/**
 * The wave parent (meta.scopeId) when it is neither a run item nor the root, else null: the target of the
 * run's token-less parent notes.
 */
function parentTarget(ctx) {
  const id = ctx.doc.meta && ctx.doc.meta.scopeId
  if (typeof id !== 'string' || !id) return null
  const flat = id.replace(/-/g, '')
  const same = (x) => typeof x === 'string' && x.replace(/-/g, '') === flat
  if (ctx.plan.items.some((it) => same(it.id)) || same(ctx.plan.rootId)) return null
  return { id, p: flat.slice(0, 8) }
}

/**
 * parentMerge(ctx, purpose, edit) -> true when settled, false while a call is pending. Reads the parent's schema
 * (token-less), skips a parent whose schema does not declare the purpose's key (from `meta.scopeNotePurposes`, the
 * legacy key without it), reads the note, and writes edit(body) whole
 * under the version it read. Any error is a gap named in the closed report's needs. `tag` keeps a second merge of the
 * same key apart from the first: its read and write are saved under their own names.
 */
function parentMerge(ctx, purpose, edit, tag = '') {
  const t = parentTarget(ctx)
  if (!t) return true
  const key = purposeKey(ctx.doc.meta && ctx.doc.meta.scopeNotePurposes, purpose)
  const gap = (code) => {
    const text = `parent ${t.p} ${key} not updated (${code})`
    if (!ctx.gaps.includes(text)) (ctx.pr.gaps = ctx.pr.gaps || []).push(text)
    return true
  }
  const schema = ctx.call(`parent-${t.p}/schema`, { tool: 'items_read', args: { select: 'schema', itemId: t.id } })
  if (schema === PENDING) return false
  const se = callError(schema)
  if (se) return gap(se.code || 'failed')
  const decl = schemaNote(schema, key)
  if (!decl) return true
  const cur = ctx.call(`parent-${t.p}/${key}${tag}-read`, { tool: 'notes_read', args: { select: 'get', itemId: t.id, key } })
  if (cur === PENDING) return false
  const ce = callError(cur)
  if (ce && ce.code !== 'not_found') return gap(ce.code || 'failed')
  const body = ce ? '' : String(dataOf(cur).body || '')
  const next = edit(body)
  if (next === body) return true
  const version = ce ? 0 : dataOf(cur).version
  const op = { op: 'upsert', itemId: t.id, key, role: decl.role || 'work', body: next }
  if (Number.isInteger(version)) op.expectedVersion = version
  const w = ctx.call(`parent-${t.p}/${key}${tag}-write`, { tool: 'notes_write', ops: [op] })
  if (w === PENDING) return false
  const we = firstError(w)
  return we ? gap(we.code || 'failed') : true
}

/** An upsert under the run token; a note_owned_by_other with no ownerSeat is re-sent once token-less. */
function upsertOrphanAware(ctx, name, op) {
  const ans = ctx.call(name, runTokenCall(ctx, { tool: 'notes_write', ops: [op] }))
  if (ans === PENDING || ans === BAD) return ans
  const err = firstError(ans)
  if (err && err.code === 'note_owned_by_other' && !(err.detail && err.detail.ownerSeat)) {
    return ctx.call(`${name}.tokenless`, { tool: 'notes_write', ops: [op] })
  }
  return ans
}

function trackingBody(ctx, item, schema, judged) {
  const resItem = (ctx.result.items || []).find((r) => r.id === item.id)
  const st = ctx.item(item.short)
  const review = hasReviewPhase(schema)
  const reviewKey = ((dataOf(schema).notes || []).find((n) => n.role === 'review' && n.key === keyOf(item, 'findings-register')) ||
    (dataOf(schema).notes || []).find((n) => n.role === 'review') || {}).key
  const failed = st.status === 'stopped' || st.status === 'failed'
  const outcome = failed ? `stopped: ${st.reason}` : review ? 'implemented, review pending' : 'success'
  const rp = ctx.pr.redProof && ctx.pr.redProof[item.short]
  const verified = rp && rp.verified && rp.verified.command
    ? `${rp.verified.command} ${rp.verified.green ? 'green' : 'red'} at ${rp.verified.sha}`
    : 'not run (no orchestrator verify command)'
  const existing = ctx.answer(`${item.short}/${keyOf(item, 'closure-record')}`)
  // a declared ownership finding joins the judged deviations (judgement unowned-writes)
  const own = declaredOwnership(ctx)[item.short]
  const judgedDeviations = String(judged.deviations || 'none')
  const ownership = own ? `wrote ${own.files.join(', ')} outside its declared files: ${own.reason}` : ''
  const deviations = ownership ? (/^none$/i.test(judgedDeviations.trim()) ? ownership : `${judgedDeviations}; ${ownership}`) : judgedDeviations
  const out = [
    `Outcome: ${outcome}`,
    `Commits: ${commitsLine(resItem)}`,
    `Verified: ${verified}`,
    `Deviations: ${deviations}`,
    `Friction: ${judged.friction || 'none'}`,
  ]
  if (judged.observations) out.push(`Observations: ${judged.observations}`)
  out.push(`Follow-ups: see ${keyOf(item, 'finding-dispositions')}`)
  const kept = keptTrackingLines(callError(existing) ? '' : dataOf(existing).body)
  // rule live-checks: the first fill writes the **Live-owed** line from the spec note's matrix
  if (!kept.some((l) => /^\*\*Live-owed\*\*:/.test(l))) {
    const cells = matrixLiveOwed(specBodiesOf(ctx, item))
    if (cells.length > 0) out.push(`**Live-owed**: ${cells.join('; ')}`)
  }
  out.push(...kept)
  // the Review line ends the body
  if (review && reviewKey) out.push(`${REVIEW_NOTE_RULE} ${reviewKey}; fix cycles are recorded in the item's ${keyOf(item, 'fix-cycle-rulings')} note or its planning note's Amendment A<n> sections`)
  return out.join('\n')
}

function specBodiesOf(ctx, item) {
  return ['task-scope', 'diagnosis', 'specification'].map((k) => {
    const ans = ctx.answer(`${item.short}/spec-${k}`)
    return callError(ans) ? '' : dataOf(ans).body
  })
}

function advanceOpOf(ctx, item) {
  const schema = ctx.answer(`${item.short}/schema`)
  return { op: 'transition', itemId: item.id, trigger: hasReviewPhase(schema) ? 'start' : 'complete' }
}

/** One advance call named `name` over `ops`, its per-element outcome and follow-ups. -> true when settled. */
function sendAdvance(ctx, name, ops) {
  if (ops.length === 0) return true
  const ans = ctx.call(name, runTokenCall(ctx, { tool: 'advance', ops }))
  if (ans === PENDING) return false
  const top = callError(ans)
  const els = elementsOf(ans)
  ops.forEach((op, i) => {
    const item = ctx.plan.items.find((x) => x.id === op.itemId)
    const e = top || elementError(els.find((el) => el && el.index === i) || els[i])
    if (e) ctx.stop(item.short, `advance ${e.code}`)
    else {
      ctx.item(item.short).status = op.trigger === 'start' ? 'reviewing' : 'advanced'
      if (op.trigger === 'start') ctx.item(item.short).inReview = true
    }
  })
  const followUps = ctx.pr.followUps || (ctx.pr.followUps = {})
  if (!followUps[name]) followUps[name] = advanceFollowUps(ans)
  // A parent another run holds back, or a note it lacks, needs a person; unblocked and review-pending are by design.
  const parts = followUpNeeds(followUps[name])
  if (parts.length > 0) {
    ctx.report(name === 'advance' ? 'report-follow-ups' : `report-follow-ups-${name}`, 'notice', reportText(ctx, 'notice', { needs: parts.join('; ') }))
  }
  return true
}

/**
 * The held items wait for the orchestrator with the run open: a decision report, then `resolved` (each held item's
 * session-tracking is read again, and an item with no open entry left is advanced, so it reaches the review)
 * or `hold` (they stay in work, unreviewed). Round r's names carry `-r` after the first. -> true when settled.
 */
function liveOwedWait(ctx) {
  const lw = ctx.pr.liveOwed
  if (!lw || lw.hold) return true
  for (;;) {
    const tag = lw.round === 0 ? '' : `-${lw.round}`
    if (lw.ops[lw.round]) {
      if (!sendAdvance(ctx, `advance-live-owed${tag}`, lw.ops[lw.round])) return false
      lw.round += 1
      continue
    }
    const held = ctx.plan.items.filter((it) => ctx.item(it.short).status === 'held' && ctx.item(it.short).reason === 'live-owed')
    if (held.length === 0) return true
    const shorts = held.map((it) => it.short).join(',')
    const w = handOff(ctx, {
      report: `report-live-owed${tag}`, wait: `live-owed-wait${tag}`, accept: ['hold', 'resolved'], stopWord: 'hold', step: 'live-owed',
      items: held.map((it) => it.short),
      needs: `live-owed ${shorts}: the orchestrator runs or defers the open entries, then answers resolved (or hold: stays in work)`,
    })
    if (w === PENDING) return false
    if (w.word === 'hold') {
      lw.hold = true
      return true
    }
    const bodies = []
    let pending = false
    for (const item of held) {
      const ans = ctx.call(`${item.short}/${keyOf(item, 'closure-record')}-live${lw.round + 1}`, runTokenCall(ctx, { tool: 'notes_read', args: { select: 'get', itemId: item.id, key: keyOf(item, 'closure-record') } }))
      if (ans === PENDING) pending = true
      else bodies.push([item, callError(ans) ? '' : dataOf(ans).body])
    }
    if (pending) return false
    const ops = []
    for (const [item, body] of bodies) {
      if (liveOwedOpen(body, specBodiesOf(ctx, item))) continue
      ctx.item(item.short).status = 'active'
      ctx.item(item.short).reason = ''
      ops.push(advanceOpOf(ctx, item))
    }
    // an empty round still moves on, to the next report and wait
    lw.ops[lw.round] = ops.length > 0 ? ops : []
    if (ops.length === 0) lw.round += 1
  }
}

/** Whether the served schemas carry each note's computed owner (the plan's capabilities, as the planner read them). */
const ownerServedOf = (ctx) => Boolean(ctx.plan.capabilities && Array.isArray(ctx.plan.capabilities.features) && ctx.plan.capabilities.features.includes(ORCHESTRATOR_NOTES_FEATURE))

/** The required orchestrator-owned work notes of an item that nothing in the run writes: not the helper's own notes, not a seat's. */
function owedOrchestratorNotes(ctx, item) {
  const served = ownerServedOf(ctx)
  const owned = new Set(item.orchestratorNotes || [])
  const helper = ['closure-record', 'dispatch-provenance', 'run-pointer'].map((p) => keyOf(item, p))
  return (dataOf(ctx.answer(`${item.short}/schema`)).notes || [])
    .filter((n) => n && n.role === 'work' && n.required === true && (noteOwnerOf(n, served) === 'orchestrator' || owned.has(n.key)) &&
      !helper.includes(n.key) && !stageOwns(item, n.key))
    .map((n) => n.key)
}

/**
 * Step 4, before the work-exit advance: the orchestrator writes each required orchestrator-owned work note the helper does
 * not write (a decide of kind orchestrator-step, or a decision report and wait in the user's session). One list read per
 * item that owes any; `written` is checked by a second read. -> true when settled, false while an answer is pending.
 */
function orchestratorNotesStep(ctx) {
  if (ctx.pr.orchestratorNotesDone) return true
  const owed = []
  for (const item of ctx.plan.items) {
    if (!ctx.live(item.short)) continue
    const keys = owedOrchestratorNotes(ctx, item)
    if (keys.length > 0) owed.push({ item, keys })
  }
  // `tag` names the read: '' for the first, '-r1' for the check after `written`. -> the rows still missing a key, or PENDING.
  const missingAfter = (rows, tag) => {
    const out = []
    let pending = false
    for (const row of rows) {
      const ans = ctx.call(`${row.item.short}/orchestrator-notes${tag}`, runTokenCall(ctx, { tool: 'notes_read', args: { select: 'list', itemId: row.item.id, keys: row.keys } }))
      if (ans === PENDING) {
        pending = true
        continue
      }
      const err = callError(ans)
      if (err) {
        ctx.stop(row.item.short, `read orchestrator-notes ${err.code || 'failed'}`)
        continue
      }
      const have = (dataOf(ans).items || []).map((r) => r && r.key)
      const keys = row.keys.filter((k) => !have.includes(k))
      if (keys.length > 0) out.push({ item: row.item, keys })
    }
    return pending ? PENDING : out
  }
  const missing = missingAfter(owed, '')
  if (missing === PENDING) return false
  if (missing.length > 0) {
    const w = handOff(ctx, {
      report: 'report-orchestrator-notes', wait: 'orchestrator-notes-wait', accept: ['written', 'stop'], stopWord: 'stop', step: 'orchestrator-notes',
      items: missing.map((m) => m.item.short),
      needs: `orchestrator notes ${missing.map((m) => `${m.item.short} ${m.keys.join(',')}`).join('; ')}: the orchestrator writes each note under the run token, then answers written (or stop)`,
    })
    if (w === PENDING) return false
    if (w.word === 'stop') {
      for (const m of missing) ctx.stop(m.item.short, w.bad ? 'orchestrator-notes: orchestrator answer invalid twice' : 'orchestrator notes not written')
    } else {
      const still = missingAfter(missing, '-r1')
      if (still === PENDING) return false
      for (const m of still) ctx.stop(m.item.short, `orchestrator note ${m.keys.join(',')} not written`)
    }
  }
  ctx.pr.orchestratorNotesDone = true
  return true
}

/** Step 4: the live-owed hold, one batched advance, the follow-ups, the held items' wait, the post-run phase. */
function stage4(ctx) {
  // only before the advance ops are built, so a re-advance after the live-owed wait, and a folder an older step saved, skip it
  if (!ctx.pr.advanceOps && !orchestratorNotesStep(ctx)) return false
  if (!ctx.pr.advanceOps) {
    const ops = []
    for (const item of ctx.plan.items) {
      if (!ctx.live(item.short)) continue
      const written = ctx.pr.trackingWritten && ctx.pr.trackingWritten[item.short]
      const read = ctx.answer(`${item.short}/${keyOf(item, 'closure-record')}`)
      const tracking = typeof written === 'string' ? written : callError(read) ? '' : dataOf(read).body
      if (liveOwedOpen(tracking, specBodiesOf(ctx, item))) {
        const it = ctx.item(item.short)
        it.status = 'held'
        it.reason = 'live-owed'
        continue
      }
      ops.push(advanceOpOf(ctx, item))
    }
    ctx.pr.advanceOps = ops
  }
  // created here, not with advanceOps, so a state saved by an earlier step version that holds an item waits too
  if (!ctx.pr.liveOwed && ctx.plan.items.some((it) => ctx.item(it.short).status === 'held')) ctx.pr.liveOwed = { round: 0, ops: {} }
  if (!sendAdvance(ctx, 'advance', ctx.pr.advanceOps)) return false
  if (!liveOwedWait(ctx)) return false
  const upd = ctx.call('phase-post-run', updatePhaseOps(ctx, 'post-run'))
  if (upd === PENDING) return false
  ctx.state.phase = 'post-run'
  return true
}

/**
 * The amendment routes step applies itself, in plan order: {<T>: {n, keys}}. T must be a plan item in review
 * with a planner-v1 stage and a work seat (fixSeatsOf); n is the next amendment index of T (1 + the
 * highest cycle of its reseat ledger); keys are one carry-in-route-<hit> per hit item whose file routes to T.
 */
function planRouteApply(ctx, routes, hits) {
  const out = {}
  for (const item of ctx.plan.items) {
    const mine = routes.filter((r) => r.owner === `amendment:${item.short}`)
    if (mine.length === 0 || ctx.item(item.short).status !== 'reviewing') continue
    const seats = fixSeatsOf(item)
    if (!seats.planner || !seats.entry) continue
    const keys = []
    for (const h of hits) {
      if (!mine.some((r) => r.file === h.file)) continue
      const key = `carry-in-route-${h.short}`
      if (!keys.includes(key)) keys.push(key)
    }
    const resItem = (ctx.result.items || []).find((r) => r.id === item.id) || {}
    const cycles = (Array.isArray(resItem.reseats) ? resItem.reseats : []).map((e) => e.cycle).filter(Number.isInteger)
    out[item.short] = { n: 1 + Math.max(0, ...cycles), keys }
  }
  return out
}

/** The carry-in note body for hit item `hit` routed to amendment A<n> of its target. */
function routeNoteBody(ctx, hit, files, n) {
  return `Source: run ${ctx.doc.args.runId} verify, docs sweep of item ${hit}: unowned ${files.join(', ')}. ` +
    "Routed to this item's amendment by the route-unowned judgement.\n" +
    `Do: in amendment A${n}, rule what each file needs to match ${hit}'s change (its planning notes and commits), or reject it with a reason.`
}

/**
 * Per applied target, in order: write the carry-in notes (one atomic notes_write, created, never overwritten),
 * then the planner-a<n> and implementer-a<n> carry-in reseats. A write error moves the target's routes to the
 * human list. -> false while an answer is pending.
 */
function applyAmendmentRoutes(ctx, routes, hits) {
  for (const item of ctx.plan.items) {
    const ra = ctx.pr.routeApply[item.short]
    if (!ra || ra.failed) continue
    const mine = routes.filter((r) => r.owner === `amendment:${item.short}`)
    const ops = ra.keys.map((key) => {
      const hit = key.slice('carry-in-route-'.length)
      const files = mine.filter((r) => hits.some((h) => h.short === hit && h.file === r.file)).map((r) => r.file)
      return { op: 'upsert', itemId: item.id, key, role: 'queue', expectedVersion: 0, body: routeNoteBody(ctx, hit, files, ra.n) }
    })
    const ans = ctx.call(`${item.short}/route-carry-in`, runTokenCall(ctx, { tool: 'notes_write', args: { ops, atomic: true } }))
    if (ans === PENDING) return false
    if (ans === BAD || firstError(ans)) {
      ra.failed = true
      continue
    }
    const it = ctx.item(item.short)
    if (it.amendBase === undefined) it.amendBase = ra.n
    const seats = fixSeatsOf(item)
    if (!fixSeat(ctx, item, seats.planner, ra.n, 'carry-in', undefined, ra.keys)) {
      if (it.status === 'stopped') {
        ra.stopped = true
        continue
      }
      return false
    }
    if (!fixSeat(ctx, item, seats.entry, ra.n, 'carry-in', undefined, undefined)) {
      if (it.status === 'stopped') {
        ra.stopped = true
        continue
      }
      return false
    }
  }
  return true
}

/** An item with no review lane: its saved schema holds no review note a lane could take (never read from item.reviewSeats, which a legacy plan lacks). */
function lanelessIn(ctx, item) {
  const schema = dataOf(ctx.answer(`${item.short}/schema`))
  return laneReviewNotes(schema, ownerServedOf(ctx), item.orchestratorNotes).length === 0
}

/** The items just advanced into review that have no review lane are reviewed: no assign, no reviewer, no project step. */
function settleLaneless(ctx) {
  for (const item of ctx.plan.items) {
    const it = ctx.item(item.short)
    if (it.status !== 'reviewing' || !lanelessIn(ctx, item)) continue
    it.status = 'reviewed'
    it.reason = NO_LANE
  }
}

const NO_LANE = 'no review lane'

/** Step 5 entry: route the unowned docs hits, record the review phase. */
function stage5Entry(ctx) {
  settleLaneless(ctx)
  const files = []
  const hits = []
  for (const w of ctx.pr.verify.warnings || []) {
    const m = /^([0-9a-f]{8}) docs sweep unowned (.+)$/.exec(String(w))
    if (!m) continue
    hits.push({ short: m[1], file: m[2] })
    if (!files.includes(m[2])) files.push(m[2])
  }
  if (files.length > 0 && !ctx.pr.routes) {
    const out = ctx.decide('route-unowned', 'route-unowned', { files, hits })
    if (out === PENDING) return false
    if (out === BAD) {
      for (const h of hits) ctx.stop(h.short, 'route-unowned judgement invalid twice')
      ctx.pr.routes = []
    } else ctx.pr.routes = out.routes
  }
  // The orchestrator's own step (in the user's session the same wait is a decision report, its text naming the orchestrator): an
  // amendment route step cannot apply, one whose target stopped while step applied it, and a follow-up item that does not exist or cannot be read.
  const routes = ctx.pr.routes || []
  if (routes.length > 0) {
    const missing = []
    for (const r of routes) {
      const m = /^follow-up:(\S+)$/.exec(r.owner)
      if (!m) continue
      const safe = m[1].replace(/[^A-Za-z0-9-]/g, '_')
      const got = ctx.call(`route-${safe}`, runTokenCall(ctx, { tool: 'items_read', args: { select: 'get', itemId: m[1] } }))
      if (got === PENDING) return false
      const err = firstError(got)
      if (err) {
        const fid = m[1].replace(/-/g, '').toLowerCase().slice(0, 8)
        const code = err.code
        missing.push({ route: r, mark: code === 'not_found' ? `follow-up:${fid} not found` : `follow-up:${fid} error ${code || 'unknown'}` })
      }
    }
    if (!ctx.pr.routeApply) ctx.pr.routeApply = planRouteApply(ctx, routes, hits)
    if (!applyAmendmentRoutes(ctx, routes, hits)) return false
    const applied = (r) => {
      const m = /^amendment:([0-9a-f]{8})$/.exec(r.owner)
      const ra = m && ctx.pr.routeApply[m[1]]
      return Boolean(ra && !ra.failed && !ra.stopped)
    }
    const markOf = (r) => {
      const m = /^amendment:([0-9a-f]{8})$/.exec(r.owner)
      const ra = m && ctx.pr.routeApply[m[1]]
      return ra && ra.stopped ? `${r.owner} stopped` : r.owner
    }
    const needed = routes.filter((r) => (r.owner.startsWith('amendment:') && !applied(r)) || missing.some((x) => x.route === r))
    if (needed.length > 0) {
      const w = handOff(ctx, {
        report: 'report-routes', wait: 'routes-wait', accept: ['routed', 'stop'], stopWord: 'stop', step: 'routes',
        items: [...new Set(hits.filter((h) => needed.some((r) => r.file === h.file)).map((h) => h.short))],
        needs: 'the orchestrator applies the routes, then answers routed (or stop)',
        routes: needed.map((r) => ({ file: r.file, owner: (missing.find((x) => x.route === r) || {}).mark || markOf(r) })),
      })
      if (w === PENDING) return false
      if (w.word === 'stop') {
        const why = w.bad ? 'route-unowned: orchestrator answer invalid twice' : 'route-unowned stopped by ruling'
        for (const h of hits) if (needed.some((r) => r.file === h.file)) ctx.stop(h.short, why)
      }
    }
  }
  const upd = ctx.call('phase-review', updatePhaseOps(ctx, 'review'))
  if (upd === PENDING) return false
  ctx.state.phase = 'review'
  return true
}

function laneOf(item) {
  return (item.reviewSeats || ['reviewer'])[0]
}

/** The seat name of cycle `n`'s in-run re-review (n >= 1, counted after any carry-in amendment). */
function reReviewSeat(n) {
  return `reviewer-a${n}`
}

/** The review lane's Agent call, or null when its seat's dispatch resolves with no model or effort (decision 0024). */
function reviewerDispatch(ctx, item, label, prompt) {
  const schema = dataOf(ctx.answer(`${item.short}/schema`))
  const d = resolveDispatch(schema, laneOf(item), 'review', { implicitOwner: true })
  if (!d.model || !d.effort) return null
  return { subagent_type: d.agent || 'task-orchestrator:reviewer', model: d.model, effort: d.effort, description: label, prompt }
}

/** The name of a schema's declared review-phase seat (the first), else 'reviewer'. */
function reviewSeatOf(schema) {
  const seat = ((schema && schema.seats) || []).find((x) => x && x.phase === 'review' && x.name !== 'orchestrator')
  return seat ? seat.name : 'reviewer'
}

function assignCall(ctx, item, seat) {
  const r = runOps(ctx.core, ctx.doc, { phase: 'assign', item: item.short, seat })
  return runTokenCall(ctx, { tool: r.tool, ops: r.ops, tokenOut: [{ path: r.tokenFiles[0], field: 'data.results.0.seatToken' }] })
}

/** assigned(ans) -> true when the assign's element is ok; stops the item on a permanent error. */
function assignedOk(ctx, item, ans) {
  if (ans === PENDING) return false
  if (ans === BAD) {
    ctx.stop(item.short, 'run_paused')
    return false
  }
  const e = firstError(ans)
  if (e) {
    ctx.stop(item.short, `assign ${e.code}`)
    return false
  }
  return true
}

function headOf(ctx, item) {
  const r = ctx.io.git(item.worktree, ['rev-parse', 'HEAD'])
  return r && r.status === 0 ? String(r.stdout || '').trim() : ''
}

/**
 * The HEAD cycle k's reviewer judges, recorded on the entry that dispatches it and never moved: a
 * replay after the fix seat committed must still name it as the re-review's base.
 */
function recordReviewedSha(ctx, item, k) {
  const it = ctx.item(item.short)
  if (!it.reviewedShas) it.reviewedShas = {}
  if (typeof it.reviewedShas[k] !== 'string') it.reviewedShas[k] = headOf(ctx, item)
}

/**
 * The orchestrator-confirmation body: the current body upserted whole, never dropping a line. `A<n>:`
 * ruling lines stay first, a finding line the new dispositions cover is replaced in place, new ones
 * follow, and the `N of N disposed` count is recomputed over finding lines only.
 */
function mergeConfirmation(current, lines) {
  const fresh = new Map(lines.map((l) => [DISPOSITION_RE.exec(l)[1], l]))
  const rulings = []
  const other = []
  const findingLines = []
  for (const l of String(current || '').split('\n')) {
    if (!l.trim() || DISPOSED_COUNT_RE.test(l.trim())) continue
    if (RULING_LINE_RE.test(l)) {
      rulings.push(l)
      continue
    }
    const m = DISPOSITION_RE.exec(l)
    if (!m) other.push(l)
    else if (fresh.has(m[1])) {
      findingLines.push(fresh.get(m[1]))
      fresh.delete(m[1])
    } else findingLines.push(l)
  }
  findingLines.push(...fresh.values())
  const n = findingLines.length
  return [...rulings, ...other, ...findingLines, `${n} of ${n} disposed`].join('\n')
}

/** The orchestrator-confirmation upsert, after reading the current body. -> the write's answer, or PENDING. */
function writeConfirmation(ctx, name, itemId, role, disp, tokened, key) {
  const wrap = (payload) => (tokened ? runTokenCall(ctx, payload) : payload)
  const cur = ctx.call(`${name}-read`, wrap({ tool: 'notes_read', args: { select: 'get', itemId, key } }))
  if (cur === PENDING) return PENDING
  const e = callError(cur)
  // A body that could not be read is never overwritten: its lines would be lost.
  if (e && e.code !== 'not_found') return cur
  const op = { op: 'upsert', itemId, key, role, body: mergeConfirmation(e ? '' : dataOf(cur).body, disp.lines) }
  return ctx.call(name, wrap({ tool: 'notes_write', ops: [op] }))
}

/**
 * The planner seat the item's type declares (its served schema): the first queue seat with no `after`, else the first
 * queue seat, the orchestrator excluded; null when the type declares none. It rules a ruling-needed Fail (record 0025)
 * even when the plan has no planner stage, as on an item resumed in work.
 */
export function declaredPlannerOf(schemaData) {
  const seats = ((schemaData && schemaData.seats) || [])
    .filter((x) => x && typeof x.name === 'string' && x.name && x.name !== 'orchestrator' && x.phase === 'queue')
  const first = seats.find((x) => !(Array.isArray(x.after) && x.after.length > 0)) || seats[0]
  return first ? first.name : null
}

/**
 * The stage a fix seat of `base` reseats: the plan's stage of that seat, else (a declared seat the plan did not stage,
 * such as the planner of an item resumed in work) the stage the run planner derives for it from the item's served schema.
 */
function fixStageOf(ctx, item, base) {
  const own = item.stages.find((x) => x.seat === base)
  if (own) return own
  const schema = dataOf(ctx.answer(`${item.short}/schema`))
  if (!(schema.seats || []).some((x) => x && x.name === base)) return null
  const snapshot = ctx.read(`${ctx.runDir}/snapshot.json`)
  const derived = deriveStages({ id: item.id, short: item.short, role: 'queue' }, schema, {
    features: (ctx.plan.capabilities && ctx.plan.capabilities.features) || [],
    rulesServed: (snapshot && Array.isArray(snapshot.rulesServed)) ? snapshot.rulesServed : [],
    noteOwners: [],
  })
  return (derived.stages || []).find((x) => x.seat === base && !x.inserted) || null
}

/** One fix-cycle seat: re-assign the base seat, render with reseat, dispatch fresh. -> true when its answer is saved. */
function fixSeat(ctx, item, base, cycle, cause, findings, carryIns) {
  const s = item.short
  if (!base) {
    ctx.stop(s, `no work seat of ${s} to fix it: declare one`)
    return false
  }
  const seat = `${base}-a${cycle}`
  const stage = fixStageOf(ctx, item, base)
  if (!stage) {
    ctx.stop(s, `fix seat ${base} is not a stage of ${s}`)
    return false
  }
  const a = ctx.call(`${s}/assign-${seat}`, assignCall(ctx, item, base), { kind: 'assign' })
  if (!assignedOk(ctx, item, a)) return false
  const name = `${s}/${seat}`
  const saved = ctx.read(ctx.file(name))
  if (saved !== undefined) return true
  const el = elementsOf(a)[0] || {}
  const out = reseat(ctx.core, ctx.doc, ctx.result, s, seat, {
    cause, findings, carryIns, pre: headOf(ctx, item), assignment: typeof el.assignmentId === 'string' ? el.assignmentId : undefined,
    baseStage: stage,
  })
  if (!out.ok) {
    ctx.stop(s, out.error)
    return false
  }
  ctx.result = out.result
  ctx.resultDirty = true
  ctx.dispatch(name, {
    subagent_type: (stage.dispatch && stage.dispatch.agent) || 'general-purpose',
    model: stage.dispatch.model, effort: out.effort, description: `${seat}:${s}`, prompt: out.prompt,
  })
  return false
}

/**
 * Keeps a review Fail on the result item (`reviewFails`, one record per cycle, replaced on a replay), so provenance
 * renders its review-fail line with the fix seats the reseat ledger holds for that cycle.
 */
function recordReviewFail(ctx, item, rec) {
  const resItem = (ctx.result.items || []).find((r) => r.id === item.id)
  if (!resItem) return
  const reason = String(rec.reason || '').replace(/\s+/g, ' ').trim()
  const row = { cycle: rec.cycle, cls: rec.cls, reason, ruledBy: rec.ruledBy }
  const list = Array.isArray(resItem.reviewFails) ? resItem.reviewFails.filter((f) => f && f.cycle !== rec.cycle) : []
  resItem.reviewFails = [...list, row].sort((a, b) => a.cycle - b.cycle)
  ctx.resultDirty = true
}

/**
 * A provenance body with `fresh` (the item's provenance lines: grammar line, extra-seats, review-fail lines) in place
 * of the current body's grammar lines; any other line of the current body (prose) is kept after them.
 */
export function mergeProvenanceBody(current, fresh) {
  const freshLines = String(fresh).replace(/\r\n/g, '\n').split('\n')
  const lines = String(current || '').replace(/\r\n/g, '\n').split('\n')
  // Only a structured grammar line is replaced; a prose first line is kept.
  if (lines.length > 0 && STRUCTURED_RE.test(lines[0])) lines.shift()
  const freshHasExtra = freshLines.some((l) => l.startsWith('extra-seats='))
  // A review-fail line is keyed by its cycle and run: the fresh line of the same key replaces it, and a line of another
  // run is kept. A malformed review-fail line is kept unless it repeats a fresh line exactly.
  const failKey = (l) => {
    const m = REVIEW_FAIL_RE.exec(l)
    if (!m) return null
    const run = / run=(\S*)/.exec(l)
    return `A${m[1]} ${run ? run[1] : ''}`
  }
  const freshKeys = new Set(freshLines.map((l) => failKey(l.trim())).filter(Boolean))
  const kept = lines.filter((l) => {
    const t = l.trim()
    if (t === '' || freshLines.includes(t)) return false
    if (t.startsWith('extra-seats=')) return !freshHasExtra
    const key = failKey(t)
    return !(key && freshKeys.has(key))
  })
  return [...freshLines, ...kept].join('\n')
}

/**
 * After an item that took a fix cycle or recorded a Fail settles, its delegation-metadata is rewritten under the run
 * token with the item's provenance (the fix seats and in-run re-reviews as extra-seats rows, then the review-fail
 * lines), keeping any prose; a failed write is a gap. -> true when settled, false while a call is pending.
 */
function writeCycleProvenance(ctx, item) {
  const s = item.short
  const schema = ctx.answer(`${s}/schema`)
  const dmKey = keyOf(item, 'dispatch-provenance')
  const dm = schemaNote(schema, dmKey)
  if (!dm || stageOwns(item, dmKey)) return true
  const failBodies = ctx.pr.failProvenance || (ctx.pr.failProvenance = {})
  if (typeof failBodies[s] !== 'string') {
    const runView = ctx.pr.run && (ctx.pr.run.run || ctx.pr.run)
    const openedAt = runView && typeof runView.openedAt === 'string' ? Date.parse(runView.openedAt) : NaN
    const meta = collectDispatchMeta({
      io: ctx.io,
      roots: [`${ctx.io.homeDir()}/.claude/projects`],
      labels: dispatchMetaLabels(ctx.doc),
      since: Number.isNaN(openedAt) ? undefined : openedAt,
    })
    const method = ctx.state.method === 'B' || (ctx.doc.meta && ctx.doc.meta.method === 'B') ? 'B' : 'A'
    // One row per re-review dispatched: cycle k >= 1 is recorded in reviewedShas only on the dispatch branch.
    const schemaData = dataOf(schema)
    const d = resolveDispatch(schemaData, laneOf(item), 'review', { implicitOwner: true })
    const off = ctx.item(s).amendBase || 0
    const reviews = Object.keys(ctx.item(s).reviewedShas || {}).map(Number).filter((k) => Number.isInteger(k) && k >= 1).sort((x, y) => x - y)
    const extraSeats = !d.model || !d.effort ? [] : reviews.map((k) => ({ seat: reReviewSeat(off + k), model: d.model, effort: d.effort, cause: 'review' }))
    const out = provenance({ core: ctx.core, doc: ctx.doc, result: ctx.result, method, turns: ctx.state.turns, meta, item: s, extraSeats, warnings: [] })
    failBodies[s] = out[item.id]
  }
  const cur = ctx.call(`${s}/fail-provenance-read`, runTokenCall(ctx, { tool: 'notes_read', args: { select: 'get', itemId: item.id, key: dmKey } }))
  if (cur === PENDING) return false
  const gap = (code) => {
    const text = `${s} ${dmKey} fix-cycle lines not written (${code})`
    if (!ctx.gaps.includes(text)) (ctx.pr.gaps = ctx.pr.gaps || []).push(text)
    return true
  }
  const ce = callError(cur)
  if (ce && ce.code !== 'not_found') return gap(ce.code || 'failed')
  const body = mergeProvenanceBody(ce ? '' : dataOf(cur).body, failBodies[s])
  const op = { op: 'upsert', itemId: item.id, key: dmKey, role: dm.role || 'work', body }
  const version = ce ? 0 : dataOf(cur).version
  if (Number.isInteger(version)) op.expectedVersion = version
  const w = upsertOrphanAware(ctx, `${s}/fail-provenance-write`, op)
  if (w === PENDING) return false
  const we = w === BAD ? { code: 'run_paused' } : firstError(w)
  return we ? gap(we.code || 'failed') : true
}

/**
 * Under onFail stop a review Fail is a ruling the orchestrator cannot give itself: it is raised as a deviation decision
 * (the pattern Ship uses for a failed post-merge step, under the run token and not blocking), reported, waited on and
 * read. The wait takes the item's id, its short or `answered`; the step reads the decision after it. A decision still
 * open is waited on again under the next names (the report's name, report-fail-decision-<k>, is never the legacy
 * ruling-word report's report-fail-<k>); a withdrawn one, or an option the item does not offer, is raised anew
 * under the next key. -> PENDING, {stop: reason}, or {cls, reason, fixBase}.
 */
function ruleReviewFail(ctx, item, k, n, outcome, seats) {
  const s = item.short
  const it = ctx.item(s)
  const book = it.failDecisions || (it.failDecisions = {})
  const fd = book[k] || (book[k] = { r: 0 })
  const judgedSeat = outcome.fixSeat || seats.entry
  const options = [
    ...seats.work.map((w) => ({ key: `mechanical-${w}`, label: `Fix it mechanically: ${w}`, consequence: `${w}-a${n} fixes the blocking findings, then the item is reviewed again.` })),
    { key: 'ruling-needed', label: 'Rule a fix cycle', consequence: 'The ruling seat amends the plan, then the work seats fix it and the item is reviewed again.' },
    { key: 'stop', label: 'Stop the item', consequence: 'The item stops with the review fail unresolved.' },
  ]
  const wanted = outcome.class === 'mechanical' ? `mechanical-${judgedSeat}` : outcome.class
  const recommended = options.some((o) => o.key === wanted) ? wanted : 'ruling-needed'
  const note = keyOf(item, 'findings-register')
  for (;;) {
    const tag = fd.r === 0 ? '' : `-${fd.r}`
    if (!fd.id) {
      const raised = ctx.call(`${s}/fail-raise-${k}${tag}`, runTokenCall(ctx, {
        tool: 'decisions_write',
        ops: [{
          op: 'raise',
          rootId: ctx.plan.rootId,
          runId: ctx.plan.serverRunId,
          itemId: item.id,
          class: 'deviation',
          dedupeKey: `review-fail-${ctx.plan.serverRunId}-${s}-${k}-${fd.r}`,
          block: false,
          question: `Review of ${s} failed (cycle A${n}), judged ${outcome.class}. Fix it mechanically, rule a fix cycle, or stop the item?`.slice(0, 500),
          options,
          recommended,
          context: `Judged ${outcome.class}: ${String(outcome.reason || '').replace(/\s+/g, ' ').trim()}. Blocking: ${outcome.blocking.join(', ')}. Run ${ctx.doc.args.runId}.`.slice(0, 1000),
          links: [{ kind: 'note', ref: `item:${item.id}#${note}` }],
        }],
      }))
      if (raised === PENDING) return PENDING
      const error = firstError(raised)
      const id = !error && (elementsOf(raised)[0] || {}).id
      if (!id) return { stop: `review fail decision not raised (${(error && error.code) || 'no id'})` }
      fd.id = id
    }
    ctx.report(`${s}/report-fail-decision-${k}${tag}`, 'decision', reportText(ctx, 'decision', {
      decisions: [{ decisionId: fd.id, itemId: item.id }],
      needs: `answer decision ${String(fd.id).replace(/-/g, '').toLowerCase().slice(0, 8)} (mechanical-<seat>, ruling-needed or stop) on review fail of ${s} (A${n}), then send ${s}`,
    }))
    const w = ctx.ask(`${s}/fail-answered-${k}-${fd.r}`, [item.id.toLowerCase(), s, 'answered'])
    if (w === PENDING) return PENDING
    const read = ctx.call(`${s}/fail-read-${k}-${fd.r}`, { tool: 'decisions_read', args: { select: 'list', decisionIds: [fd.id] } })
    if (read === PENDING) return PENDING
    const error = callError(read)
    const decision = error ? null : (dataOf(read).items || [])[0]
    if (!decision) return { stop: `review fail decision unreadable (${(error && error.code) || 'not found'})` }
    if (decision.status === 'open' || decision.status === 'acknowledged') {
      fd.r += 1
      continue
    }
    const answer = decision.status === 'answered' && decision.answer ? decision.answer : {}
    const option = typeof answer.option === 'string' ? answer.option : ''
    const rationale = typeof answer.rationale === 'string' ? answer.rationale.replace(/\s+/g, ' ').trim() : ''
    if (option === 'stop') return { stop: 'review fail stopped by ruling' }
    const mechanical = /^mechanical-(.+)$/.exec(option)
    const seat = mechanical && seats.work.find((x) => x.toLowerCase() === mechanical[1].toLowerCase())
    const cls = option === 'ruling-needed' ? 'ruling-needed' : seat ? 'mechanical' : null
    if (cls) {
      // An answer that changes the judged class carries its rationale as the reason, else says it was ruled by decision.
      const reason = rationale || (cls === outcome.class ? outcome.reason : `ruled ${cls} by decision`)
      return { cls, reason, fixBase: seat || judgedSeat }
    }
    // withdrawn, or an option the item does not offer: raised anew
    fd.id = null
    fd.r += 1
  }
}

/** Step 5, per item in review: reviewer, verdict, fix cycles on the same run, dispositions. -> true when settled. */
function reviewItem(ctx, item, reviewWave) {
  const s = item.short
  const it = ctx.item(s)
  const lane = laneOf(item)
  const seats = fixSeatsOf(item)
  // A carry-in amendment applied by step took A1..A<amendBase>: the review cycles number after it.
  const off = it.amendBase || 0
  const onFail = (ctx.doc.meta && ctx.doc.meta.review && ctx.doc.meta.review.onFail) || 'fix-cycle'
  // Every register id of every cycle is disposed once; an id any cycle called blocking can only be fixed.
  const findings = []
  const blocking = []
  // Observation ids fixed in any cycle, and the ones the previous cycle's fix sent to a re-review (null after a Fail).
  const fixed = []
  let reviewedFixed = null
  const addIds = (into, ids) => {
    for (const id of ids) if (!into.includes(id)) into.push(id)
  }
  for (let k = 0; k < 1000; k += 1) {
    it.cycle = k
    let reviewAns
    if (k === 0 && reviewWave) {
      reviewAns = reviewWave
    } else {
      const label = k === 0 ? `reviewer:${s}` : `${reReviewSeat(off + k)}:${s}`
      if (!assignedOk(ctx, item, ctx.call(`${s}/assign-${lane}-${k}`, assignCall(ctx, item, lane), { kind: 'assign' }))) return it.status === 'stopped'
      let prompt = reviewPrompt(ctx.core, ctx.doc, s, ctx.result, ctx.prior())
      if (k > 0) {
        const prev = (it.reviewedShas && it.reviewedShas[k - 1]) || ctx.plan.baseSha
        const target = reviewedFixed ? `fixed observations ${reviewedFixed.join(', ')}` : `blocking findings ${(it.blocking || []).join(', ')}`
        prompt += `\nRE-REVIEW A${off + k}: judge only git diff ${prev}..HEAD of the owned files against ${target}.`
      }
      recordReviewedSha(ctx, item, k)
      const reviewCall = reviewerDispatch(ctx, item, label, prompt)
      if (!reviewCall) {
        ctx.stop(s, `review seat ${laneOf(item)} has no model or effort: declare them on the seat`)
        return true
      }
      reviewAns = ctx.dispatch(`${s}/review-${k}`, reviewCall)
      if (reviewAns === PENDING) return false
      if (reviewAns === BAD) {
        ctx.stop(s, 'run_paused')
        return true
      }
    }
    const outcome = ctx.decide(`${s}/outcome-${k}`, 'review-outcome', {
      short: s, cycle: k, review: ctx.file(k === 0 && reviewWave ? 'review-wave' : `${s}/review-${k}`), fixSeats: seats.work,
    })
    if (outcome === PENDING) return false
    if (outcome === BAD) {
      ctx.stop(s, 'review-outcome judgement invalid twice')
      return true
    }
    addIds(findings, [...outcome.blocking, ...outcome.observations])
    addIds(blocking, outcome.blocking)
    if (outcome.verdict !== 'fail') {
      if (outcome.fixObservations.length > 0) {
        const done = fixSeat(ctx, item, outcome.fixSeat || seats.entry, off + k + 1, 'review', outcome.fixObservations)
        if (!done) return it.status === 'stopped'
        addIds(fixed, outcome.fixObservations)
        const base = (it.reviewedShas && it.reviewedShas[k]) || ctx.plan.baseSha
        const beyond = ctx.decide(`${s}/observation-fix-${k}`, 'observation-fix', { short: s, cycle: off + k + 1, findings: outcome.fixObservations, base, worktree: item.worktree, diff: ownedDiffCommand(ctx.core, ctx.doc, s, ctx.result, ctx.prior(), base) })
        if (beyond === PENDING) return false
        if (beyond === BAD) {
          ctx.stop(s, 'observation-fix judgement invalid twice')
          return true
        }
        if (beyond.beyondFinding) {
          reviewedFixed = outcome.fixObservations
          continue
        }
      }
      const disp = ctx.decide(`${s}/dispositions`, 'dispositions', { short: s, findings, blocking, fixed })
      if (disp === PENDING) return false
      if (disp === BAD) {
        ctx.stop(s, 'dispositions judgement invalid twice')
        return true
      }
      const schema = ctx.answer(`${s}/schema`)
      const ocKey = keyOf(item, 'finding-dispositions')
      const oc = schemaNote(schema, ocKey)
      if (oc) {
        const w = writeConfirmation(ctx, `${s}/${ocKey}`, item.id, oc.role || 'review', disp, true, ocKey)
        if (w === PENDING) return false
        const we = firstError(w)
        if (we) {
          ctx.stop(s, `${ocKey} ${we.code}`)
          return true
        }
      }
      it.status = 'reviewed'
      it.reason = outcome.verdict
      return true
    }
    it.blocking = outcome.blocking
    reviewedFixed = null
    // The ruling replaces the judged class when onFail is stop: mechanical [<work seat>], ruling-needed or stop.
    let cls = outcome.class
    let reason = outcome.reason
    let fixBase = outcome.fixSeat || seats.entry
    if (onFail === 'stop' && ctx.read(ctx.file(`${s}/ruling-${k}`)) !== undefined) {
      // A folder that saved a ruling word before the fail became a decision keeps asking for the word.
      ctx.report(`${s}/report-fail-${k}`, 'decision', reportText(ctx, 'decision', { needs: `rule the review fail class of ${s} (cycle A${off + k + 1}): mechanical [seat], ruling-needed or stop` }))
      const ruling = ctx.ask(`${s}/ruling-${k}`, ['mechanical', 'ruling-needed', 'stop'])
      if (ruling === PENDING) return false
      if (ruling.word === 'stop') {
        ctx.stop(s, 'review fail stopped by ruling')
        return true
      }
      // A ruling that changes the judged class carries its own reason: the answer's words after the class word.
      if (ruling.word !== cls) {
        const words = String(ruling.text || '').trim().split(/\s+/).slice(1)
        if (words.length > 0 && seats.work.some((w) => w.toLowerCase() === words[0].toLowerCase())) words.shift()
        reason = words.join(' ') || `ruled ${ruling.word} by decision`
      }
      cls = ruling.word
      const seatWord = String(ruling.text.split(/\s+/)[1] || '').toLowerCase()
      fixBase = seats.work.find((w) => w.toLowerCase() === seatWord) || seats.entry
    } else if (onFail === 'stop') {
      const ruled = ruleReviewFail(ctx, item, k, off + k + 1, outcome, seats)
      if (ruled === PENDING) return false
      if (ruled.stop) {
        ctx.stop(s, ruled.stop)
        return true
      }
      cls = ruled.cls
      reason = ruled.reason
      fixBase = ruled.fixBase
    }
    const n = off + k + 1
    // Record 0025: the class, its reason and who rules the fix. A ruling-needed Fail is ruled by the planner seat the
    // item's type declares (dispatched as <planner>-a<n> even when the plan has no planner stage, as on an item resumed
    // in work), else by the orchestrator; a mechanical Fail needs no ruling beyond its class.
    const planner = seats.planner || declaredPlannerOf(dataOf(ctx.answer(`${s}/schema`)))
    recordReviewFail(ctx, item, { cycle: n, cls, reason, ruledBy: cls === 'ruling-needed' && planner ? planner : 'orchestrator' })
    if (cls === 'mechanical') {
      if (!fixSeat(ctx, item, fixBase, n, 'review', outcome.blocking)) return it.status === 'stopped'
    } else {
      const bases = [...(planner ? [planner] : []), ...seats.work]
      if (!planner) {
        // No planner seat (a story without one): the orchestrator rules the Fail and writes amendment A<n>, then the
        // fix seats run. No planner-a<n> seat is dispatched for an item that declares no planner.
        const amended = handOff(ctx, {
          report: `${s}/report-ruling-${k}`, wait: `${s}/amended-${k}`, accept: ['amended', 'stop'], stopWord: 'stop', step: 'amended', items: [s],
          needs: `the orchestrator rules fail A${n} of ${s} (no planner seat): write amendment A${n}, then answer amended`,
        })
        if (amended === PENDING) return false
        if (amended.word === 'stop') {
          ctx.stop(s, amended.bad ? 'ruling-needed fix cycle: orchestrator answer invalid twice' : 'ruling-needed fix cycle stopped by ruling')
          return true
        }
      }
      for (const b of bases) if (!fixSeat(ctx, item, b, n, 'review', undefined)) return it.status === 'stopped'
      const v = (ctx.pr.verify.items || []).find((x) => x.short === s) || {}
      // A shape the project lists as needing no orchestrator turn asks for no re-proof after the cycle.
      const noTurn = !!(v.redProof && v.redProof.shape && v.redProof.orchestratorTurn === false)
      if (!noTurn) {
        const rp = ctx.decide(`${s}/red-proof-a${n}`, 'red-proof', { baseSha: ctx.plan.baseSha, items: [{ short: s, worktree: item.worktree, shape: (v.redProof && v.redProof.shape) || null, commands: [] }] })
        if (rp === PENDING) return false
        if (rp === BAD || !rp.items[0].ok) {
          ctx.stop(s, `red-proof A${n} failed`)
          return true
        }
      }
    }
  }
  return true
}

/** The first review lane assign of every item still in review. -> true when none is waiting on an answer. */
function assignLanes(ctx, reviewing) {
  let waiting = false
  for (const it of reviewing) {
    if (ctx.item(it.short).status !== 'reviewing') continue
    const a = ctx.call(`${it.short}/assign-${laneOf(it)}-0`, assignCall(ctx, it, laneOf(it)), { kind: 'assign' })
    if (a === PENDING) waiting = true
    else assignedOk(ctx, it, a)
  }
  return !waiting
}

/** Step 5: hand-off, review wave or one reviewer per item; then Step 6. */
function stage5(ctx) {
  const reviewing = ctx.plan.items.filter((it) => ctx.item(it.short).inReview)
  if (reviewing.length === 0) return true
  const review = (ctx.doc.meta && ctx.doc.meta.review) || {}
  if (review.mode === 'handoff') {
    // a review lane seat per item, then the project's own review step with the run open
    if (!assignLanes(ctx, reviewing)) return false
    const asked = reviewing.filter((i) => !(ctx.item(i.short).status === 'reviewed' && ctx.item(i.short).reason === NO_LANE))
    if (asked.length === 0) return true
    const out = ctx.decide('handoff', 'project-step', { step: review.step || review.skill || 'review', skill: review.skill || null, items: asked.map((i) => i.short) })
    if (out === PENDING) return false
    for (const it of reviewing) {
      const st = ctx.item(it.short)
      if (st.status !== 'reviewing') continue
      if (out === BAD) ctx.stop(it.short, 'hand-off judgement invalid twice')
      else {
        st.status = 'reviewed'
        st.reason = `hand-off ${out.outcome}`
      }
    }
    return true
  }
  let wave = null
  if (ctx.executor.workflow && ctx.plan.serverRunId && !ctx.pr.paused) {
    // The review-wave args read the items' schemas: the run's snapshot, else the schema answers step saved.
    let snapshot = ctx.read(`${ctx.runDir}/snapshot.json`)
    if (!snapshot) {
      const schemas = {}
      for (const it of reviewing) schemas[it.id] = dataOf(ctx.answer(`${it.short}/schema`))
      snapshot = { schemas, features: (ctx.plan.capabilities && ctx.plan.capabilities.features) || [], rulesServed: [] }
    }
    if (!assignLanes(ctx, reviewing)) return false
    const active = reviewing.filter((it) => ctx.item(it.short).status === 'reviewing')
    const path = ctx.file('review-wave')
    wave = ctx.read(path)
    if (wave === undefined) {
      if (active.length === 0) return true
      const args = reviewWaveArgs(ctx.core, ctx.doc, snapshot, ctx.result, active.map((i) => i.short), ctx.prior())
      for (const it of active) recordReviewedSha(ctx, it, 0)
      ctx.emit({ kind: 'workflow', name: 'task-orchestrator:review-wave', args, saveAs: path })
      return false
    }
  }
  let settled = true
  for (const it of reviewing) {
    if (ctx.item(it.short).status !== 'reviewing') continue
    if (!reviewItem(ctx, it, wave)) settled = false
  }
  // A settled item with a recorded Fail or a fix-cycle reseat gets its fix-cycle lines in its dispatch provenance while the run is open.
  for (const it of reviewing) {
    if (ctx.item(it.short).status === 'reviewing') continue
    const resItem = (ctx.result.items || []).find((r) => r.id === it.id)
    const fails = resItem && Array.isArray(resItem.reviewFails) ? resItem.reviewFails.length : 0
    const reseats = resItem && Array.isArray(resItem.reseats) ? resItem.reseats.length : 0
    if (fails === 0 && reseats === 0) continue
    if (!writeCycleProvenance(ctx, it)) settled = false
  }
  return settled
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

/**
 * The close, once more after a re-sweep on invalid_run_state. run_closed means the run was closed elsewhere.
 * Any other refusal leaves the run open: a decision report and a wait for `retry` or `abandon`; retry sends the
 * close again under the next attempt's names, abandon ends the sequence with the close left to a person.
 * -> {close}, {close, elsewhere: true}, {abandoned: true}, or PENDING.
 */
function closeRun(ctx) {
  const c = runOps(ctx.core, ctx.doc, { phase: 'close', result: ctx.result })
  const send = (name) => ctx.call(name, runTokenCall(ctx, { tool: c.tool, ops: c.ops }))
  const run8 = ctx.plan.serverRunId.slice(0, 8)
  for (let a = 0; ; a += 1) {
    const tag = a === 0 ? '' : `-${a}`
    let close = send(`close${tag}`)
    if (close === PENDING) return PENDING
    let e = firstError(close)
    if (e && e.code === 'invalid_run_state' && c.ops[0].reason === 'completed') {
      if (!sweepSeats(ctx, `-close2${tag}`)) return PENDING
      close = send(`close-again${tag}`)
      if (close === PENDING) return PENDING
      e = firstError(close)
    }
    if (e && e.code === 'run_closed') return { close, elsewhere: true }
    if (!e) return { close }
    const w = handOff(ctx, {
      report: `report-close-failed${tag}`, wait: `close-retry${tag}`, accept: ['retry', 'abandon'], stopWord: 'abandon', step: 'close', items: [run8],
      needs: `the close of run ${run8} was refused ${e.code || 'failed'}; the orchestrator clears the cause, then answers retry (or abandon)`,
    })
    if (w === PENDING) return PENDING
    if (w.word === 'abandon') {
      const text = reportText(ctx, 'decision', { needs: `close run ${run8} by hand` })
      ctx.report(`report-close-abandoned${tag}`, 'decision', text)
      return { abandoned: true, text }
    }
  }
}

/** The closed report's needs: the decisions the close snapshot counts open, the items still held, then the gaps. */
function closedNeeds(ctx, close) {
  const needs = []
  const d = dataOf(close)
  const snap = (d && d.snapshot) || (d && Array.isArray(d.results) && d.results[0] && d.results[0].snapshot) || {}
  const open = snap.openDecisions
  if (Number.isInteger(open) && open > 0) needs.push(`${open} open decision${open === 1 ? '' : 's'}`)
  const held = ctx.plan.items.filter((it) => ctx.item(it.short).status === 'held').map((it) => it.short)
  if (held.length > 0) needs.push(`held live-owed ${held.join(',')}`)
  // the gaps first: the line is clipped, and a gap is the one a person cannot see elsewhere
  return [...ctx.gaps, ...needs]
}

/**
 * What the orchestrator settled, counted from the answers saved in the run folder: the item dispositions (the second
 * answer when the first was re-asked; an item stopped on invalid dispositions counts none), the late carry-ins
 * rejected, and the ownership findings declared. Feature dispositions come after the close and are not counted.
 */
function settledLine(ctx) {
  let fixed = 0
  let followUp = 0
  let accepted = 0
  for (const item of ctx.plan.items) {
    const it = ctx.item(item.short)
    if (it.status === 'stopped' && it.reason === 'dispositions judgement invalid twice') continue
    const out = ctx.read(ctx.file(`${item.short}/dispositions.r1`)) || ctx.read(ctx.file(`${item.short}/dispositions`))
    for (const line of out && Array.isArray(out.lines) ? out.lines : []) {
      const m = DISPOSITION_RE.exec(String(line))
      if (!m) continue
      if (m[2].startsWith('fixed ')) fixed += 1
      else if (m[2].startsWith('follow-up ')) followUp += 1
      else accepted += 1
    }
  }
  // every planning generation saved its own late carry-in answers: plan/ first, then plan/g<gen> of each resume
  const gens = ctx.state.planning && Number.isInteger(ctx.state.planning.gen) ? ctx.state.planning.gen : 0
  let rejected = 0
  for (let g = 0; g <= gens; g += 1) {
    const base = g === 0 ? 'plan' : `plan/g${g}`
    const late = ctx.read(ctx.file(`${base}/late-carry-ins.r1`)) || ctx.read(ctx.file(`${base}/late-carry-ins`))
    rejected += (late && Array.isArray(late.lines) ? late.lines : []).filter((l) => l && /^\S+: rejected because /.test(String(l.line))).length
  }
  // the ownership findings of the declared items, one per file
  const declared = Object.values(declaredOwnership(ctx)).reduce((n, o) => n + ((o && o.files) || []).length, 0)
  return `findings fixed ${fixed}, follow-up ${followUp}, accepted ${accepted}; carry-ins rejected ${rejected}; ownership declared ${declared}`
}

/** Step 7: the sweep, the declared post-run steps, close, the closed report, done. */
function stage7(ctx) {
  if (ctx.result.started !== false) {
    if (!sweepSeats(ctx, '-close')) return false
    if (!projectSteps(ctx, 'post-run', changedFiles(ctx, `${ctx.plan.baseSha}..HEAD`), 'post-run')) return false
  }
  const closed = closeRun(ctx)
  if (closed === PENDING) return false
  if (closed.abandoned) {
    // the run stays open and the phase unchanged; the sequence ends with the close left to a person
    ctx.pr.closedReport = closed.text
    return true
  }
  const close = closed.elsewhere ? { reason: 'closed elsewhere' } : closed.close
  if (closed.elsewhere) {
    // stage 7 re-runs while the parent merge is pending, so the gap goes in once
    const text = `run ${ctx.plan.serverRunId.slice(0, 8)} was closed elsewhere`
    if (!ctx.gaps.includes(text)) ctx.pr.gaps = [text, ...ctx.gaps]
  }
  ctx.state.phase = 'closed'
  // Recovery snapshots of items whose seats committed are deleted (git reads here, deletes as actions).
  for (const item of ctx.plan.items) {
    const st = ctx.item(item.short)
    if (st.status === 'stopped') continue
    const r = ctx.io.git(item.worktree, ['for-each-ref', '--format=%(refname)', `refs/wip/${item.short}`, `refs/wip/${item.short}-*`])
    String((r && r.stdout) || '').split('\n').map((x) => x.trim()).filter(Boolean).forEach((ref, i) => {
      const path = ctx.file(`${item.short}/wip-delete-${i}`)
      if (ctx.read(path) === undefined) ctx.emit({ kind: 'git', argv: ['-C', item.worktree, 'update-ref', '-d', ref], saveAs: path })
    })
  }
  // The run's friction joins the parent's session-tracking Friction line, per run, so an earlier run's stays.
  // the planning half's friction (fallbacks, other runs left alone, scan hits) joins the judged run friction
  const planned = ((ctx.state.planning && ctx.state.planning.friction) || []).filter((x) => typeof x === 'string' && x)
  const judged = String(ctx.pr.runFriction || '').replace(/\s+/g, ' ').trim()
  const friction = [/^none$/i.test(judged) ? '' : judged, ...planned].filter(Boolean).join('; ') || judged
  if (friction && !/^none$/i.test(friction)) {
    const run8 = ctx.plan.serverRunId.slice(0, 8)
    const edit = (body) => {
      const lines = String(body || '').split('\n')
      const at = lines.findIndex((l) => l.startsWith('Friction:'))
      const entry = `run ${run8}: ${friction}`
      if (at === -1) {
        while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
        lines.push(`Friction: ${entry}`)
      } else if (lines[at].includes(`run ${run8}`)) return body
      else if (/^Friction:\s*none\s*$/i.test(lines[at])) lines[at] = `Friction: ${entry}`
      else lines[at] = `${lines[at]}; ${entry}`
      return lines.join('\n')
    }
    if (!parentMerge(ctx, 'closure-record', edit)) return false
  }
  const text = reportText(ctx, 'closed', { close, friction: planned.length > 0 ? friction : ctx.pr.runFriction, settled: settledLine(ctx), needs: closedNeeds(ctx, close).join('; ') })
  ctx.report('report-closed', 'closed', text)
  ctx.pr.closedReport = text
  ctx.removeDirs.push(`${ctx.runDir}/tokens`)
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

/** Ship's after-merge half and Step 7b, entered on a closed run by a merged or closure event. */
function postMerge(ctx, event) {
  if (event.event === 'merged') {
    const shipped = shipAfterMerge(ctx, event)
    if (!shipped.settled) return false
    // a held item is not terminal, and a feature is not reviewed while a post-merge step waits
    if (shipped.held) return true
  }
  return featureClosure(ctx, event.turn)
}

/** The event of a closed run's --result, or null when it is not one `step` takes. */
function closedEvent(results, plan) {
  const e = Array.isArray(results) && results.length === 1 ? results[0] : null
  if (!e) return null
  if (e.event === 'closure') return e
  if (e.items !== undefined && !(Array.isArray(e.items) && e.items.length > 0 && e.items.every((s) => plan.items.some((it) => it.short === s)))) return null
  if (e.event === 'ship') return e
  return e.event === 'merged' && typeof e.sha === 'string' && /^[0-9a-f]{7,64}$/.test(e.sha) ? e : null
}

/**
 * Step 7b: one feature reviewer over a parent with a review phase and every child terminal. The parent and its
 * children are read again on each entry (`turn`): a later merge can be the one that finishes the last child.
 */
function featureClosure(ctx, turn) {
  const parentId = ctx.doc.meta && ctx.doc.meta.scopeId
  if (typeof parentId !== 'string' || !parentId) return true
  const p = parentId.replace(/-/g, '').slice(0, 8)
  const context = ctx.call(`feature-${p}/context-t${turn}`, { tool: 'items_read', args: { select: 'context', itemId: parentId } })
  const kids = ctx.call(`feature-${p}/children-t${turn}`, { tool: 'items_read', args: { select: 'list', parentId } })
  if (context === PENDING || kids === PENDING) return false
  const cx = dataOf(context)
  const children = dataOf(kids).items || []
  const schemaHasReview = (cx.schema || []).some((n) => n && n.role === 'review')
  // Every parent with a review phase is reviewed, one child or many (record 0025): the server keeps it in review.
  const allTerminal = children.length >= 1 && children.every((c) => c && c.role === 'terminal')
  if (!schemaHasReview || !allTerminal) return true
  // The parent's own schema names its reviewer seat's agent, model and effort (decision 0024). It is read and checked
  // before the parent is started, so a parent is never moved into review that no reviewer can be dispatched for.
  const parentSchema = ctx.call(`feature-${p}/schema`, { tool: 'items_read', args: { select: 'schema', itemId: parentId } })
  if (parentSchema === PENDING) return false
  const se = callError(parentSchema)
  if (se) {
    ctx.report(`feature-${p}/report-schema`, 'notice', reportBlock(ctx.doc, { event: 'notice', needs: `read the schema of the feature ${p} (${se.code || 'failed'}), then retry the feature review` }))
    return true
  }
  const parentData = dataOf(parentSchema)
  const d = resolveDispatch(parentData, reviewSeatOf(parentData), 'review', { implicitOwner: true })
  if (!d.model || !d.effort) {
    ctx.report(`feature-${p}/report-dispatch`, 'notice', reportBlock(ctx.doc, { event: 'notice', needs: `declare model and effort on the review seat of ${p}` }))
    return true
  }
  const role = cx.item && cx.item.role
  if (role === 'work') {
    const adv = ctx.call(`feature-${p}/start`, { tool: 'advance', ops: [{ op: 'transition', itemId: parentId, trigger: 'start' }] })
    if (adv === PENDING) return false
    const ae = firstError(adv)
    if (ae) {
      // no reviewer is dispatched at a parent that did not enter review
      ctx.report(`feature-${p}/report-start`, 'notice', reportBlock(ctx.doc, { event: 'notice', needs: `start the feature ${p} into review (${ae.code})` }))
      return true
    }
  }
  const review = ctx.dispatch(`feature-${p}/review`, {
    subagent_type: d.agent || 'task-orchestrator:reviewer',
    model: d.model,
    effort: d.effort,
    description: `reviewer:${p}`,
    prompt: `SEAT: reviewer for the feature ${parentId} (${p}). Fill its review-phase notes over the merged range of its children's owned files; write feature-level findings only.`,
  })
  if (review === PENDING) return false
  const outcome = ctx.decide(`feature-${p}/outcome`, 'review-outcome', { short: p, cycle: 0, review: ctx.file(`feature-${p}/review`) })
  if (outcome === PENDING) return false
  if (outcome !== BAD && outcome.verdict === 'fail') {
    // Record 0025: a feature has no planner seat, so the orchestrator rules its Fail; the run dispatches no fix seat, and
    // the orchestrator's fix seats (each a child's declared seat) are written into the line's fix-seats later.
    const runId = ctx.doc.args.runId
    const edit = (body) => {
      const lines = String(body || '').split('\n')
      while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
      const runTag = ` run=${runId} `
      const at = lines.findIndex((l) => REVIEW_FAIL_RE.test(l.trim()) && l.includes(runTag))
      const n = at !== -1 ? Number(REVIEW_FAIL_RE.exec(lines[at].trim())[1]) : 1 + lines.filter((l) => REVIEW_FAIL_RE.test(l.trim())).length
      const line = formatReviewFail({ cycle: n, cls: outcome.class, ruledBy: 'orchestrator', fixSeats: [], run: runId, reason: outcome.reason })
      if (at !== -1) lines[at] = line
      else lines.push(line)
      return lines.join('\n')
    }
    if (!parentMerge(ctx, 'dispatch-provenance', edit, '-review-fail')) return false
    ctx.report(`feature-${p}/report`, 'notice', reportBlock(ctx.doc, { event: 'notice', needs: `feature review of ${p} failed (${outcome.class}): the orchestrator rules its fix cycle` }))
    return true
  }
  if (outcome === BAD) {
    ctx.report(`feature-${p}/report`, 'notice', reportBlock(ctx.doc, { event: 'notice', needs: `feature review of ${p} needs a fix cycle` }))
    return true
  }
  const findings = [...outcome.blocking, ...outcome.observations]
  const disp = ctx.decide(`feature-${p}/dispositions`, 'dispositions', { short: p, findings, blocking: outcome.blocking })
  if (disp === PENDING) return false
  if (disp === BAD) {
    // the parent is not completed without its dispositions
    ctx.report(`feature-${p}/report-dispositions`, 'notice', reportBlock(ctx.doc, { event: 'notice', needs: `feature dispositions of ${p} invalid twice` }))
    return true
  }
  const confirmKey = purposeKey(ctx.doc.meta && ctx.doc.meta.scopeNotePurposes, 'finding-dispositions')
  const w = writeConfirmation(ctx, `feature-${p}/confirmation`, parentId, 'review', disp, false, confirmKey)
  if (w === PENDING) return false
  const we = firstError(w)
  if (we) {
    // the parent is not completed without its dispositions
    ctx.report(`feature-${p}/report-confirmation`, 'notice', reportBlock(ctx.doc, { event: 'notice', needs: `write the ${confirmKey} of ${p} (${we.code})` }))
    return true
  }
  const done = ctx.call(`feature-${p}/complete`, { tool: 'advance', ops: [{ op: 'transition', itemId: parentId, trigger: 'complete' }] })
  if (done === PENDING) return false
  const de = firstError(done)
  if (de) {
    // the feature is not closed: its complete was refused
    ctx.report(`feature-${p}/report-complete`, 'notice', reportBlock(ctx.doc, { event: 'notice', needs: `complete the feature ${p} (${de.code})` }))
  }
  return true
}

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

/** The post-run sequence over a launched run folder; `handoff` is an entry the planning half passed on this turn. */
function postRunStep(argv, io, { runDir, executor, doc, state, results, handoff }) {
  const phase = state.phase || 'planned'
  if (!['launched', 'notified', 'post-run', 'review', 'closed'].includes(phase)) throw refused(`step: phase ${phase}`)
  const core = io.loadCore()
  // a rebuilt folder carries only what Ship reads, and work done without a run has no server run
  const rebuilt = doc.contract === SHIP_DOC_CONTRACT
  const plan = rebuilt
    ? { items: doc.items, rootId: doc.args.rootId, baseSha: doc.args.baseSha, serverRunId: doc.args.serverRunId }
    : resolvePlan(core, doc).plan
  if (!rebuilt && !plan.serverRunId) throw refused('step: the plan is not bound to a server run')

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

  if (reEmit) {
    st.postRun.pending = reEmit
    return { out: { contract: STEP_CONTRACT, run: runDir, actions: reEmit }, stateDir: runDir, state: st, result: null, files: [], removeDirs: [] }
  }

  // Load or build result.json.
  let result = readJsonFile(io, `${runDir}/result.json`, 'result')
  const writes = {}
  if (phase === 'launched') {
    if (method === 'A') {
      const n = readJsonFile(io, `${runDir}/notification.json`, 'notification')
      if (n === undefined) {
        const action = { kind: 'wait', for: 'notification', accept: ['task-orchestrator:implement-wave'], saveAs: `${runDir}/notification.json` }
        pr.seq += 1
        const actions = [{ id: `${pr.seq}.0`, ...action }]
        pr.pending = actions
        return { out: { contract: STEP_CONTRACT, run: runDir, actions }, stateDir: runDir, state: st, result: null, files: [], removeDirs: [] }
      }
      result = resultFromNotification(io, n)
      if (!result) throw invalid('step: notification.json carries no implement-wave/result-v1')
    } else {
      const nx = next(core, doc, state)
      if (!nx.complete) throw refused('step: Method B has not reached next complete')
      result = resultFromState(core, doc, state)
    }
    writes.result = true
    st.phase = 'notified'
  }
  if (!result) throw refused('step: no result.json for a run past launch')
  if (findTokenKey(result)) throw refused('step: result.json holds a token key')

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
    if (lostForGood) throw new TokenLost()
    if (event) {
      finished = event.event === 'ship' ? shipAccept(ctx, event) : postMerge(ctx, event)
    } else {
      // A stage that needs only the plan and the result (EARLY) joins the batch of a stage still waiting.
      let blocked = false
      for (const [id, fn] of STAGES) {
        if (pr.done.includes(id)) continue
        if (blocked && !EARLY.has(id)) break
        if (fn(ctx)) pr.done.push(id)
        else blocked = true
      }
      finished = pr.done.includes('7')
    }
  } catch (e) {
    if (!(e instanceof TokenLost)) throw e
    ctx.actions = []
    // Every run-token call refused unauthenticated is sent again, under a new saveAs, once the token is back.
    {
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
  const removeDirs = finished && !event && st.phase === 'closed' ? ctx.removeDirs : []
  return {
    out: { contract: STEP_CONTRACT, run: runDir, actions }, stateDir: runDir, state: st,
    result: writes.result || ctx.resultDirty ? ctx.result : null, files: ctx.files, removeDirs,
  }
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
