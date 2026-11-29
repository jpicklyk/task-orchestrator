// run-step.mjs - the run helper's `step` subcommand: the post-run sequence (post-run Steps 0 to 7b)
// as a state machine that answers batches of actions (contract run-wave/step-v1) for an executor to
// carry out. It is the only writer of the run folder's state.json and result.json from post-run
// entry to `done`.
//
//   step --run <run folder> --executor <capabilities file> [--result <file>] [--prior-result <file>]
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

import { fileURLToPath } from 'node:url'
import { resolve as resolvePath } from 'node:path'
import {
  STATE_CONTRACT, resolvePlan, findItem, resultFromState, verify, notesAudit, provenance, collectDispatchMeta,
  dispatchMetaLabels, gatherGitFacts, runOps, reportBlock, advanceFollowUps, runPausedError, reviewPrompt,
  reviewWaveArgs, reseat, validateAgainst, next, layerMeters, priorResultProblem,
} from '../run-exec-lib.mjs'
import { selectPostRunSteps, resolveDispatch } from '../run-planner-lib.mjs'

export const STEP_CONTRACT = 'run-wave/step-v1'
export const EXECUTOR_CONTRACT = 'run-wave/executor-v1'
export const EXECUTOR_KINDS = ['user-session', 'background-agent', 'repl']
export const DECIDE_KINDS = ['red-proof', 'closure-lines', 'route-unowned', 'review-outcome', 'dispositions', 'project-step']
const TOKEN_KEYS = new Set(['seatToken', 'orchestratorToken', 'coordinatorToken'])
const TERMINAL_KINDS = new Set(['decide', 'wait', 'done'])
const PLUGIN_ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/\\/g, '/').replace(/\/+$/, '')
const REVIEW_NOTE_RULE = 'Review: pending - verdict in'
const CHECKPOINT_NEEDS = 'reissue run token'

class StepExit extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}
const invalid = (m) => new StepExit(2, m)
const refused = (m) => new StepExit(3, m)

// ---------------------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------------------

function flagValue(argv, name) {
  const i = argv.indexOf(name)
  return i !== -1 && argv[i + 1] !== undefined ? argv[i + 1] : undefined
}

function normDir(p) {
  return String(p).replace(/\\/g, '/').replace(/\/+$/, '')
}

function isAbsolute(p) {
  return /^\//.test(p) || /^[A-Za-z]:\//.test(p)
}

function parseJsonText(text) {
  if (typeof text !== 'string') return undefined
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}

/** The dotted path of the first token-named key in value, at any depth (arrays included), or null. */
export function findTokenKey(value, path = '$') {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const hit = findTokenKey(value[i], `${path}[${i}]`)
      if (hit) return hit
    }
    return null
  }
  if (!value || typeof value !== 'object') return null
  for (const [k, v] of Object.entries(value)) {
    if (TOKEN_KEYS.has(k)) return `${path}.${k}`
    const hit = findTokenKey(v, `${path}.${k}`)
    if (hit) return hit
  }
  return null
}

/** The call-level error of a saved answer; a partial_failure next to data.results is per element, so not one. */
function callError(ans) {
  if (!ans || typeof ans !== 'object') return null
  const e = ans.error && typeof ans.error === 'object' ? ans.error : ans.ok === false && typeof ans.code === 'string' ? ans : null
  if (e && e.code === 'partial_failure' && ans.data && Array.isArray(ans.data.results)) return null
  return e
}

function dataOf(ans) {
  return ans && typeof ans === 'object' && ans.data && typeof ans.data === 'object' ? ans.data : ans || {}
}

function elementsOf(ans) {
  const d = dataOf(ans)
  return Array.isArray(d.results) ? d.results : []
}

function elementError(el) {
  if (!el || typeof el !== 'object') return { code: 'missing' }
  if (el.error && typeof el.error === 'object') return el.error
  if (el.ok === false) return { code: 'unknown' }
  return null
}

/** The first error of an answer: the call-level one, else the first failing element's. */
function firstError(ans) {
  const top = callError(ans)
  if (top) return top
  for (const el of elementsOf(ans)) {
    const e = elementError(el)
    if (e) return e
  }
  return null
}

/** waitWord(ans, accept) -> the first word of a saved wait answer's text, lowercased, when in accept; else null. */
export function waitWord(ans, accept) {
  const text = ans && typeof ans === 'object' && typeof ans.text === 'string' ? ans.text.trim() : ''
  const word = text.split(/\s+/)[0].toLowerCase()
  return word && accept.includes(word) ? word : null
}

function hasReviewPhase(schemaAns) {
  return (dataOf(schemaAns).notes || []).some((n) => n && n.role === 'review')
}

function schemaNote(schemaAns, key) {
  return (dataOf(schemaAns).notes || []).find((n) => n && n.key === key) || null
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
    properties: { verdict: { type: 'string', enum: ['pass', 'pass-with-observations', 'fail'] }, blocking: STRS, observations: STRS,
      class: { type: 'string', enum: ['mechanical', 'ruling-needed'] }, fixSeat: { type: 'string', enum: ['implementer', 'test-author'] }, fixObservations: STRS },
  },
  dispositions: {
    type: 'object', required: ['lines', 'count'], properties: { lines: STRS, count: STR },
  },
  'project-step': {
    type: 'object', required: ['step', 'outcome'], properties: { step: STR, outcome: { type: 'string', enum: ['done', 'not-run'] }, reason: STR },
  },
}

const DISPOSITION_RE = /^(\S+): (fixed \S+|follow-up \S+|accepted: \S.*)$/

/** checkDecide(kind, inputs, output) -> string[] of problems (empty when the output is good). */
export function checkDecide(kind, inputs, output) {
  const problems = validateAgainst(DECIDE_SCHEMAS[kind], output)
  if (problems.length > 0) return problems
  const asked = (inputs && inputs.items ? inputs.items.map((i) => i.short) : [])
  if (kind === 'red-proof' || kind === 'closure-lines') {
    const got = output.items.map((i) => i.short)
    for (const s of asked) if (got.filter((g) => g === s).length !== 1) problems.push(`items: ${s} must appear once`)
    for (const g of got) if (!asked.includes(g)) problems.push(`items: ${g} was not asked`)
  } else if (kind === 'route-unowned') {
    const files = output.routes.map((r) => r.file)
    for (const f of inputs.files) if (files.filter((x) => x === f).length !== 1) problems.push(`routes: ${f} must appear once`)
    for (const f of files) if (!inputs.files.includes(f)) problems.push(`routes: ${f} was not asked`)
    for (const r of output.routes) if (!/^(amendment:[0-9a-f]{8}|follow-up:\S+)$/.test(r.owner)) problems.push(`routes: owner ${r.owner}`)
  } else if (kind === 'review-outcome') {
    if (output.verdict === 'fail' && !output.class) problems.push('class: required on fail')
    if (output.verdict === 'fail' && output.blocking.length === 0) problems.push('blocking: a fail names its blocking findings')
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
  }
  return problems
}

// ---------------------------------------------------------------------------------------
// The step context: saved answers, the batch being built, and state
// ---------------------------------------------------------------------------------------

const PENDING = Symbol('pending')
const BAD = Symbol('bad')

function makeCtx({ io, runDir, doc, core, plan, state, executor, justAnswered }) {
  const pr = state.postRun
  const runToken = `${runDir}/tokens/coordinator.token`
  const ctx = {
    io, runDir, doc, core, plan, state, executor, pr, runToken, justAnswered,
    actions: [],
    files: [],
    removeDirs: [],
    // the closed report's needs, kept in postRun.gaps (created on the first gap) so a gap named in an earlier entry survives
    get gaps() { return pr.gaps || [] },
    pendingCount: 0,
    resultDirty: false,
    to: executor.kind === 'user-session' ? 'user' : executor.reportTo,
    file: (name) => `${runDir}/step/${name}.json`,
  }
  ctx.read = (path) => {
    const failed = pr.failed && pr.failed[path]
    const text = io.readText(path)
    if (typeof text !== 'string') return failed ? { error: failed } : undefined
    const v = parseJsonText(text)
    if (v === null) throw invalid(`saved answer ${path} is not JSON`)
    const hit = findTokenKey(v)
    if (hit) throw refused(`saved answer ${path} still holds a token key at ${hit}`)
    return v
  }
  /** answer(name) -> the saved answer of call `name`'s latest attempt (a retry saves under `.r<n>`), or undefined. */
  ctx.answer = (name) => {
    const r = pr.retries[name]
    return ctx.read(ctx.file(r ? `${name}.r${r.n}` : name))
  }
  ctx.emit = (action) => {
    if (!ctx.actions.some((a) => a.saveAs && a.saveAs === action.saveAs)) ctx.actions.push(action)
    ctx.pendingCount += 1
    return PENDING
  }
  /**
   * call(name, payload, {kind}) -> the saved answer, or PENDING (the action was added to the batch).
   * Retries an `unavailable` answer once (afterMs = retryAfterMs). A run-token call answered
   * `unauthenticated` throws a TokenLost the driver turns into a reissue or a stop.
   */
  ctx.capacity = []
  ctx.call = (name, payload, opts = {}) => {
    if (pr.paused && opts.kind === 'assign') return BAD
    // A run-token call waits for a pending reissue's answer before it is sent again.
    if (pr.reissue && payload.tokenFile === runToken) return PENDING
    const r = pr.retries[name]
    const path = ctx.file(r ? `${name}.r${r.n}` : name)
    const ans = ctx.read(path)
    if (ans === undefined) {
      const action = { kind: 'call', ...payload, saveAs: path }
      if (r && r.afterMs !== undefined && r.last === 'unavailable') action.afterMs = r.afterMs
      return ctx.emit(action)
    }
    const top = callError(ans)
    if (top && top.code === 'unauthenticated' && payload.tokenFile === runToken) throw new TokenLost(name)
    const err = firstError(ans)
    const bump = (extra) => {
      pr.retries[name] = { ...(r || {}), n: (r ? r.n : 0) + 1, ...extra }
      return ctx.call(name, payload, opts)
    }
    if (err && err.code === 'unavailable' && !(r && r.unavailable)) {
      const afterMs = Number.isFinite(err.retryAfterMs) ? err.retryAfterMs : err.detail && Number.isFinite(err.detail.retryAfterMs) ? err.detail.retryAfterMs : undefined
      return bump({ unavailable: true, last: 'unavailable', afterMs })
    }
    if (err && err.code === 'run_at_capacity' && opts.kind === 'assign') {
      // re-sent after the next dispatch result; with nothing else to wait on, at once
      if (justAnswered.some((a) => a.kind === 'dispatch')) return bump({ last: 'run_at_capacity' })
      ctx.capacity.push(() => bump({ last: 'run_at_capacity' }))
      return PENDING
    }
    const paused = runPausedError(ans)
    if (paused || (err && err.code === 'run_paused')) {
      pr.paused = true
      if (!pr.pausedSaved) {
        // the first run_paused answer is kept verbatim for the report and the director, and reported once
        pr.pausedSaved = true
        ctx.files.push({ path: `${runDir}/paused.json`, text: JSON.stringify(ans) })
        ctx.report('report-paused', 'paused', reportText(ctx, 'paused', { run: pr.run, paused: ans }))
      }
    }
    return ans
  }
  ctx.dispatch = (name, agent) => {
    const path = ctx.file(name)
    const ans = ctx.read(path)
    if (ans !== undefined) return ans
    if (pr.paused) return BAD
    return ctx.emit({ kind: 'dispatch', agent, background: ctx.executor.kind !== 'user-session', saveAs: path })
  }
  ctx.report = (name, event, text) => {
    const path = ctx.file(name)
    if (ctx.read(path) !== undefined) return true
    ctx.emit({ kind: 'report', event, text, to: ctx.to, saveAs: path })
    ctx.pendingCount -= 1 // a report blocks nothing after it
    return true
  }
  /**
   * ask(name, accept) -> {word, text} (the saved answer's first word is in accept) or PENDING. Any other
   * answer is asked again under `<name>.r<n>` with a reason: a human answer has no attempt cap.
   */
  ctx.ask = (name, accept) => {
    for (;;) {
      const r = pr.retries[name]
      const path = ctx.file(r ? `${name}.r${r.n}` : name)
      const ans = ctx.read(path)
      if (ans === undefined) {
        const action = { kind: 'wait', for: 'message', accept, saveAs: path }
        if (r) action.reason = r.reason
        return ctx.emit(action)
      }
      const word = waitWord(ans, accept)
      if (word) return { word, text: String(ans.text).trim() }
      pr.retries[name] = { n: (r ? r.n : 0) + 1, reason: `the answer must start with one of: ${accept.join(', ')}` }
    }
  }
  ctx.prior = () => {
    if (!pr.priorResult) return undefined
    if (ctx.priorDoc === undefined) {
      const v = readJsonFile(io, pr.priorResult, '--prior-result')
      if (v === undefined) throw invalid(`step: --prior-result ${pr.priorResult} could not be read`)
      ctx.priorDoc = v
    }
    return ctx.priorDoc
  }
  /** decide(name, kind, inputs) -> the checked output, PENDING, or BAD (the second bad answer). */
  ctx.decide = (name, kind, inputs) => {
    const first = ctx.read(ctx.file(name))
    const action = (path, reason) => {
      const a = { kind: 'decide', decideKind: kind, inputs, method: `${PLUGIN_ROOT}/skills/run-wave/references/methods/${kind}.md`, outputSchema: DECIDE_SCHEMAS[kind], saveAs: path }
      if (reason) a.reason = reason
      return a
    }
    if (first === undefined) return ctx.emit(action(ctx.file(name)))
    const p1 = checkDecide(kind, inputs, first)
    if (p1.length === 0) return first
    const second = ctx.read(ctx.file(`${name}.r1`))
    if (second === undefined) return ctx.emit(action(ctx.file(`${name}.r1`), p1.join('; ')))
    return checkDecide(kind, inputs, second).length === 0 ? second : BAD
  }
  ctx.item = (short) => {
    if (!pr.items[short]) pr.items[short] = { status: 'active', reason: '', cycle: 0 }
    return pr.items[short]
  }
  ctx.stop = (short, reason) => {
    const it = ctx.item(short)
    if (it.status === 'stopped' || it.status === 'failed') return
    it.status = 'stopped'
    it.reason = reason
    const r = (ctx.result.items || []).find((x) => x.short === short)
    if (r) {
      r.status = 'stopped'
      r.reason = reason
      ctx.resultDirty = true
    }
  }
  ctx.live = (short) => ['active', 'advanced', 'reviewing'].includes(ctx.item(short).status)
  return ctx
}

/** A run-token call answered unauthenticated; `name` is the refused call's answer name. */
class TokenLost extends Error {
  constructor(name) {
    super('run token lost')
    this.callName = name
  }
}

function runTokenCall(ctx, payload) {
  return { ...payload, tokenFile: ctx.runToken }
}

function updatePhaseOps(ctx, phase) {
  const r = runOps(ctx.core, ctx.doc, { phase: 'update', runPhase: phase })
  return runTokenCall(ctx, { tool: r.tool, ops: r.ops })
}

function reportText(ctx, event, extra = {}) {
  return reportBlock(ctx.doc, { event, result: ctx.result, ...extra })
}

// ---------------------------------------------------------------------------------------
// The post-run stages, each (ctx) -> true when finished, false while waiting on answers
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
      [`${s}/session-tracking`, { tool: 'notes_read', args: { select: 'get', itemId: item.id, key: 'session-tracking' } }],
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

/** Step 1: verify (git facts gathered here), then the red-proof judgement where a budget applies. */
function stage1(ctx) {
  if (!ctx.pr.verify) {
    const out = verify(ctx.doc, ctx.result, gatherGitFacts(ctx.doc, ctx.result, ctx.io), ctx.prior())
    ctx.pr.verify = out
    for (const it of out.items || []) {
      if (it.ok === false) ctx.stop(it.short, `verify: ${(it.findings || [])[0] || 'failed'}`)
    }
  }
  const budget = (ctx.pr.verify.items || []).filter((it) => ctx.live(it.short) && it.redProof &&
    (it.redProof.shape || (Array.isArray(it.redProof.commands) && it.redProof.commands.length > 0)))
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

/** Step 3: delegation-metadata (provenance lines) and session-tracking (closure lines judged). */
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
    return schemaNote(schema, 'session-tracking') && !stageOwns(it, 'session-tracking')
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
    const dm = schemaNote(schema, 'delegation-metadata')
    const line = ctx.pr.provenance[it.id]
    if (dm && typeof line === 'string' && !stageOwns(it, 'delegation-metadata')) {
      // created once (expectedVersion 0); a version_conflict answer means the line is already there
      const op = { op: 'upsert', itemId: it.id, key: 'delegation-metadata', role: dm.role || 'work', body: line, expectedVersion: 0 }
      if (upsertOrphanAware(ctx, `${it.short}/delegation-metadata`, op) === PENDING) waiting = true
    }
    const st = schemaNote(schema, 'session-tracking')
    const judged = lines && lines.items.find((x) => x.short === it.short)
    if (st && judged && !stageOwns(it, 'session-tracking')) {
      const op = { op: 'upsert', itemId: it.id, key: 'session-tracking', role: st.role || 'work', body: trackingBody(ctx, it, schema, judged) }
      const ans = upsertOrphanAware(ctx, `${it.short}/session-tracking-write`, op)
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
    if (!parentMerge(ctx, 'delegation-metadata', edit)) waiting = true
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
 * parentMerge(ctx, key, edit) -> true when settled, false while a call is pending. Reads the parent's schema
 * (token-less), skips a parent whose schema does not declare `key`, reads the note, and writes edit(body) whole
 * under the version it read. Any error is a gap named in the closed report's needs.
 */
function parentMerge(ctx, key, edit) {
  const t = parentTarget(ctx)
  if (!t) return true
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
  const cur = ctx.call(`parent-${t.p}/${key}-read`, { tool: 'notes_read', args: { select: 'get', itemId: t.id, key } })
  if (cur === PENDING) return false
  const ce = callError(cur)
  if (ce && ce.code !== 'not_found') return gap(ce.code || 'failed')
  const body = ce ? '' : String(dataOf(cur).body || '')
  const next = edit(body)
  if (next === body) return true
  const version = ce ? 0 : dataOf(cur).version
  const op = { op: 'upsert', itemId: t.id, key, role: decl.role || 'work', body: next }
  if (Number.isInteger(version)) op.expectedVersion = version
  const w = ctx.call(`parent-${t.p}/${key}-write`, { tool: 'notes_write', ops: [op] })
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
  const reviewKey = ((dataOf(schema).notes || []).find((n) => n.role === 'review' && n.key === 'review-checklist') ||
    (dataOf(schema).notes || []).find((n) => n.role === 'review') || {}).key
  const failed = st.status === 'stopped' || st.status === 'failed'
  const outcome = failed ? `stopped: ${st.reason}` : review ? 'implemented, review pending' : 'success'
  const rp = ctx.pr.redProof && ctx.pr.redProof[item.short]
  const verified = rp && rp.verified && rp.verified.command
    ? `${rp.verified.command} ${rp.verified.green ? 'green' : 'red'} at ${rp.verified.sha}`
    : 'not run (no orchestrator verify command)'
  const existing = ctx.answer(`${item.short}/session-tracking`)
  const out = [
    `Outcome: ${outcome}`,
    `Commits: ${commitsLine(resItem)}`,
    `Verified: ${verified}`,
    `${review ? 'Deviations (before review)' : 'Deviations'}: ${judged.deviations || 'none'}`,
    `Friction: ${judged.friction || 'none'}`,
  ]
  if (judged.observations) out.push(`Observations: ${judged.observations}`)
  out.push('Follow-ups: see orchestrator-confirmation')
  const kept = keptTrackingLines(callError(existing) ? '' : dataOf(existing).body)
  // rule live-checks: the first fill writes the **Live-owed** line from the spec note's matrix
  if (!kept.some((l) => /^\*\*Live-owed\*\*:/.test(l))) {
    const cells = matrixLiveOwed(specBodiesOf(ctx, item))
    if (cells.length > 0) out.push(`**Live-owed**: ${cells.join('; ')}`)
  }
  out.push(...kept)
  // the Review line ends the body
  if (review && reviewKey) out.push(`${REVIEW_NOTE_RULE} ${reviewKey}; fix cycles are recorded in the item's amendments note or its planning note's Amendment A<n> sections`)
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
  const fu = followUps[name]
  if (fu.seatBlocked.length > 0 || fu.gateBlocked.length > 0) {
    const id8 = (x) => String(x).replace(/-/g, '').slice(0, 8)
    const parts = []
    if (fu.seatBlocked.length > 0) parts.push(`seat-blocked ${fu.seatBlocked.map(id8).join(',')}: another open run advances it`)
    for (const id of fu.gateBlocked) parts.push(`gate-blocked ${id8(id)}: missing ${(fu.gateMissing[id] || []).join(',') || 'notes'}`)
    ctx.report(name === 'advance' ? 'report-follow-ups' : `report-follow-ups-${name}`, 'decision', reportText(ctx, 'decision', { needs: parts.join('; ') }))
  }
  return true
}

/**
 * The held items wait for a person with the run open: a decision report, then `resolved` (each held item's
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
    ctx.report(`report-live-owed${tag}`, 'decision', reportText(ctx, 'decision', {
      needs: `live-owed ${shorts}: run or defer the open entries, then answer resolved (or hold: stays in work)`,
    }))
    const w = ctx.ask(`live-owed-wait${tag}`, ['hold', 'resolved'])
    if (w === PENDING) return false
    if (w.word === 'hold') {
      lw.hold = true
      return true
    }
    const bodies = []
    let pending = false
    for (const item of held) {
      const ans = ctx.call(`${item.short}/session-tracking-live${lw.round + 1}`, runTokenCall(ctx, { tool: 'notes_read', args: { select: 'get', itemId: item.id, key: 'session-tracking' } }))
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

/** Step 4: the live-owed hold, one batched advance, the follow-ups, the held items' wait, the post-run phase. */
function stage4(ctx) {
  if (!ctx.pr.advanceOps) {
    const ops = []
    for (const item of ctx.plan.items) {
      if (!ctx.live(item.short)) continue
      const written = ctx.pr.trackingWritten && ctx.pr.trackingWritten[item.short]
      const read = ctx.answer(`${item.short}/session-tracking`)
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

/** Step 5 entry: route the unowned docs hits, record the review phase. */
function stage5Entry(ctx) {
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
  // Applying a route stays a human step: an amendment route, or a follow-up item that does not exist, waits.
  const routes = ctx.pr.routes || []
  if (routes.length > 0) {
    const missing = []
    for (const r of routes) {
      const m = /^follow-up:(\S+)$/.exec(r.owner)
      if (!m) continue
      const safe = m[1].replace(/[^A-Za-z0-9-]/g, '_')
      const got = ctx.call(`route-${safe}`, runTokenCall(ctx, { tool: 'items_read', args: { select: 'get', itemId: m[1] } }))
      if (got === PENDING) return false
      if (firstError(got)) missing.push(r)
    }
    const needed = routes.filter((r) => r.owner.startsWith('amendment:') || missing.includes(r))
    if (needed.length > 0) {
      ctx.report('report-routes', 'decision', reportText(ctx, 'decision', {
        needs: 'apply the routes, then answer routed', routes: routes.map((r) => ({ file: r.file, owner: r.owner })),
      }))
      const w = ctx.ask('routes-wait', ['routed', 'stop'])
      if (w === PENDING) return false
      if (w.word === 'stop') for (const h of hits) if (needed.some((r) => r.file === h.file)) ctx.stop(h.short, 'route-unowned stopped by ruling')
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

function reviewerDispatch(ctx, item, label, prompt) {
  const schema = dataOf(ctx.answer(`${item.short}/schema`))
  const d = resolveDispatch(schema, laneOf(item), 'review', {})
  return { subagent_type: d.agent || 'task-orchestrator:reviewer', model: d.model, effort: d.effort, description: label, prompt }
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
    if (!l.trim() || /^\d+ of \d+ disposed$/.test(l.trim())) continue
    if (/^A\d+:/.test(l)) {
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
function writeConfirmation(ctx, name, itemId, role, disp, tokened) {
  const wrap = (payload) => (tokened ? runTokenCall(ctx, payload) : payload)
  const cur = ctx.call(`${name}-read`, wrap({ tool: 'notes_read', args: { select: 'get', itemId, key: 'orchestrator-confirmation' } }))
  if (cur === PENDING) return PENDING
  const e = callError(cur)
  // A body that could not be read is never overwritten: its lines would be lost.
  if (e && e.code !== 'not_found') return cur
  const op = { op: 'upsert', itemId, key: 'orchestrator-confirmation', role, body: mergeConfirmation(e ? '' : dataOf(cur).body, disp.lines) }
  return ctx.call(name, wrap({ tool: 'notes_write', ops: [op] }))
}

/** One fix-cycle seat: re-assign the base seat, render with reseat, dispatch fresh. -> true when its answer is saved. */
function fixSeat(ctx, item, base, cycle, cause, findings) {
  const s = item.short
  const seat = `${base}-a${cycle}`
  if (!item.stages.some((x) => x.seat === base)) {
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
    cause, findings, pre: headOf(ctx, item), assignment: typeof el.assignmentId === 'string' ? el.assignmentId : undefined,
  })
  if (!out.ok) {
    ctx.stop(s, out.error)
    return false
  }
  ctx.result = out.result
  ctx.resultDirty = true
  const stage = item.stages.find((x) => x.seat === base)
  ctx.dispatch(name, {
    subagent_type: (stage.dispatch && stage.dispatch.agent) || 'general-purpose',
    model: stage.dispatch.model, effort: out.effort, description: `${seat}:${s}`, prompt: out.prompt,
  })
  return false
}

/** Step 5, per item in review: reviewer, verdict, fix cycles on the same run, dispositions. -> true when settled. */
function reviewItem(ctx, item, reviewWave) {
  const s = item.short
  const it = ctx.item(s)
  const lane = laneOf(item)
  const onFail = (ctx.doc.meta && ctx.doc.meta.review && ctx.doc.meta.review.onFail) || 'fix-cycle'
  // Every register id of every cycle is disposed once; an id any cycle called blocking can only be fixed.
  const findings = []
  const blocking = []
  const addIds = (into, ids) => {
    for (const id of ids) if (!into.includes(id)) into.push(id)
  }
  for (let k = 0; k < 1000; k += 1) {
    it.cycle = k
    let reviewAns
    if (k === 0 && reviewWave) {
      reviewAns = reviewWave
    } else {
      const label = k === 0 ? `reviewer:${s}` : `reviewer-a${k}:${s}`
      if (!assignedOk(ctx, item, ctx.call(`${s}/assign-${lane}-${k}`, assignCall(ctx, item, lane), { kind: 'assign' }))) return it.status === 'stopped'
      let prompt = reviewPrompt(ctx.core, ctx.doc, s, ctx.result, ctx.prior())
      if (k > 0) {
        const prev = (it.reviewedShas && it.reviewedShas[k - 1]) || ctx.plan.baseSha
        prompt += `\nRE-REVIEW A${k}: judge only git diff ${prev}..HEAD of the owned files against blocking findings ${(it.blocking || []).join(', ')}.`
      }
      recordReviewedSha(ctx, item, k)
      reviewAns = ctx.dispatch(`${s}/review-${k}`, reviewerDispatch(ctx, item, label, prompt))
      if (reviewAns === PENDING) return false
      if (reviewAns === BAD) {
        ctx.stop(s, 'run_paused')
        return true
      }
    }
    const outcome = ctx.decide(`${s}/outcome-${k}`, 'review-outcome', { short: s, cycle: k, review: ctx.file(k === 0 && reviewWave ? 'review-wave' : `${s}/review-${k}`) })
    if (outcome === PENDING) return false
    if (outcome === BAD) {
      ctx.stop(s, 'review-outcome judgement invalid twice')
      return true
    }
    addIds(findings, [...outcome.blocking, ...outcome.observations])
    addIds(blocking, outcome.blocking)
    if (outcome.verdict !== 'fail') {
      if (outcome.fixObservations.length > 0) {
        const done = fixSeat(ctx, item, 'implementer', k + 1, 'review', outcome.fixObservations)
        if (!done) return it.status === 'stopped'
      }
      const disp = ctx.decide(`${s}/dispositions`, 'dispositions', { short: s, findings, blocking, fixed: outcome.fixObservations })
      if (disp === PENDING) return false
      if (disp === BAD) {
        ctx.stop(s, 'dispositions judgement invalid twice')
        return true
      }
      const schema = ctx.answer(`${s}/schema`)
      const oc = schemaNote(schema, 'orchestrator-confirmation')
      if (oc) {
        const w = writeConfirmation(ctx, `${s}/orchestrator-confirmation`, item.id, oc.role || 'review', disp, true)
        if (w === PENDING) return false
        const we = firstError(w)
        if (we) {
          ctx.stop(s, `orchestrator-confirmation ${we.code}`)
          return true
        }
      }
      it.status = 'reviewed'
      it.reason = outcome.verdict
      return true
    }
    it.blocking = outcome.blocking
    // The ruling replaces the judged class when onFail is stop: mechanical [implementer|test-author], ruling-needed or stop.
    let cls = outcome.class
    let fixBase = outcome.fixSeat || 'implementer'
    if (onFail === 'stop') {
      ctx.report(`${s}/report-fail-${k}`, 'decision', reportText(ctx, 'decision', { needs: `rule the review fail class of ${s} (cycle A${k + 1}): mechanical [seat], ruling-needed or stop` }))
      const ruling = ctx.ask(`${s}/ruling-${k}`, ['mechanical', 'ruling-needed', 'stop'])
      if (ruling === PENDING) return false
      if (ruling.word === 'stop') {
        ctx.stop(s, 'review fail stopped by ruling')
        return true
      }
      cls = ruling.word
      const seatWord = ruling.text.split(/\s+/)[1]
      fixBase = ['implementer', 'test-author'].includes(String(seatWord).toLowerCase()) ? String(seatWord).toLowerCase() : 'implementer'
    }
    const n = k + 1
    if (cls === 'mechanical') {
      if (!fixSeat(ctx, item, fixBase, n, 'review', outcome.blocking)) return it.status === 'stopped'
    } else {
      const bases = ['planner', 'implementer', 'test-author'].filter((b) => item.stages.some((x) => x.seat === b))
      if (!bases.includes('planner')) {
        // No planner seat to render the amendment: the ruling is written by a person, then the fix seats run.
        ctx.report(`${s}/report-ruling-${k}`, 'decision', reportText(ctx, 'decision', { needs: `write amendment A${n} of ${s} (no planner stage), then answer amended` }))
        const amended = ctx.ask(`${s}/amended-${k}`, ['amended', 'stop'])
        if (amended === PENDING) return false
        if (amended.word === 'stop') {
          ctx.stop(s, 'ruling-needed fix cycle stopped by ruling')
          return true
        }
      }
      for (const b of bases) if (!fixSeat(ctx, item, b, n, 'review', undefined)) return it.status === 'stopped'
      const v = (ctx.pr.verify.items || []).find((x) => x.short === s) || {}
      const rp = ctx.decide(`${s}/red-proof-a${n}`, 'red-proof', { baseSha: ctx.plan.baseSha, items: [{ short: s, worktree: item.worktree, shape: (v.redProof && v.redProof.shape) || null, commands: [] }] })
      if (rp === PENDING) return false
      if (rp === BAD || !rp.items[0].ok) {
        ctx.stop(s, `red-proof A${n} failed`)
        return true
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
    const out = ctx.decide('handoff', 'project-step', { step: review.step || review.skill || 'review', skill: review.skill || null, items: reviewing.map((i) => i.short) })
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
  return settled
}

/** Step 6: an item stopped awaiting a decision that no seat raised waits on a human. */
function stage6(ctx) {
  const unraised = (ctx.result.items || []).filter((it) => (it.stages || []).some((st) =>
    st.status === 'stopped' && /awaiting_decision/.test(String(st.reason || '')) && !(typeof st.decisionId === 'string' && st.decisionId)))
  if (unraised.length === 0) return true
  ctx.report('report-unraised', 'decision', reportText(ctx, 'decision', { needs: `raise the decision for ${unraised.map((i) => i.short).join(', ')}` }))
  return ctx.ask('unraised-ruling', ['ruled']) !== PENDING
}

function changedFiles(ctx, range) {
  const files = []
  const wts = Array.from(new Set(ctx.plan.items.map((it) => it.worktree)))
  for (const wt of wts) {
    const r = ctx.io.git(wt, ['diff', '--name-only', range])
    for (const l of String((r && r.stdout) || '').split('\n')) {
      const f = l.replace(/\r$/, '').trim()
      if (f && !files.includes(f)) files.push(f)
    }
  }
  return files
}

/** The declared steps of `when`: fetch each one's rule, then judge it. -> true when every step is settled. */
function projectSteps(ctx, when, files, tag) {
  const sel = selectPostRunSteps(ctx.doc, when, files)
  let settled = true
  for (const step of sel.steps) {
    const name = `${tag}-${step.step}`
    // After the close the run token is dead: a post-merge step's rule is read token-less.
    const payload = { tool: 'config', ops: [{ op: 'rules', rootId: ctx.plan.rootId, key: step.rule }] }
    const rule = ctx.call(`${name}-rule`, when === 'post-merge' ? payload : runTokenCall(ctx, payload))
    if (rule === PENDING) {
      settled = false
      continue
    }
    const out = ctx.decide(name, 'project-step', { step: step.step, when, rule: ctx.file(`${name}-rule`), command: step.command || null })
    if (out === PENDING) {
      settled = false
      break
    }
    if (out === BAD) {
      for (const item of ctx.plan.items) if (ctx.item(item.short).status !== 'stopped') ctx.stop(item.short, `project-step ${step.step} judgement invalid twice`)
    }
  }
  return settled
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
    const needs = `the close of run ${run8} was refused ${e.code || 'failed'}; clear the cause, then answer retry, or abandon`
    ctx.report(`report-close-failed${tag}`, 'decision', reportText(ctx, 'decision', { needs }))
    const w = ctx.ask(`close-retry${tag}`, ['retry', 'abandon'])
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
  const friction = String(ctx.pr.runFriction || '').replace(/\s+/g, ' ').trim()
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
    if (!parentMerge(ctx, 'session-tracking', edit)) return false
  }
  const text = reportText(ctx, 'closed', { close, friction: ctx.pr.runFriction, needs: closedNeeds(ctx, close).join('; ') })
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

/** Steps 7a and 7b, entered on a closed run by a merged or closure event. */
function postMerge(ctx, event) {
  if (event.event === 'merged') {
    const files = changedFiles(ctx, `${event.sha}^1..${event.sha}`)
    if (!projectSteps(ctx, 'post-merge', files, `post-merge-${event.sha.slice(0, 12)}`)) return false
  }
  return featureClosure(ctx)
}

/** Step 7b: one feature reviewer over a parent with a review phase and every child terminal. */
function featureClosure(ctx) {
  const parentId = ctx.doc.meta && ctx.doc.meta.scopeId
  if (typeof parentId !== 'string' || !parentId) return true
  const p = parentId.replace(/-/g, '').slice(0, 8)
  const context = ctx.call(`feature-${p}/context`, { tool: 'items_read', args: { select: 'context', itemId: parentId } })
  const kids = ctx.call(`feature-${p}/children`, { tool: 'items_read', args: { select: 'list', parentId } })
  if (context === PENDING || kids === PENDING) return false
  const cx = dataOf(context)
  const children = dataOf(kids).items || []
  const schemaHasReview = (cx.schema || []).some((n) => n && n.role === 'review')
  const allTerminal = children.length >= 2 && children.every((c) => c && c.role === 'terminal')
  if (!schemaHasReview || !allTerminal) return true
  const role = cx.item && cx.item.role
  if (role === 'work') {
    const adv = ctx.call(`feature-${p}/start`, { tool: 'advance', ops: [{ op: 'transition', itemId: parentId, trigger: 'start' }] })
    if (adv === PENDING) return false
  }
  // The parent's own schema names its reviewer seat's agent, model and effort.
  const parentSchema = ctx.call(`feature-${p}/schema`, { tool: 'items_read', args: { select: 'schema', itemId: parentId } })
  if (parentSchema === PENDING) return false
  const d = resolveDispatch(callError(parentSchema) ? {} : dataOf(parentSchema), 'reviewer', 'review', {})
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
  if (outcome === BAD || outcome.verdict === 'fail') {
    ctx.report(`feature-${p}/report`, 'decision', reportBlock(ctx.doc, { event: 'decision', needs: `feature review of ${p} needs a fix cycle` }))
    return true
  }
  const findings = [...outcome.blocking, ...outcome.observations]
  const disp = ctx.decide(`feature-${p}/dispositions`, 'dispositions', { short: p, findings, blocking: outcome.blocking })
  if (disp === PENDING) return false
  if (disp === BAD) {
    // the parent is not completed without its dispositions
    ctx.report(`feature-${p}/report-dispositions`, 'decision', reportBlock(ctx.doc, { event: 'decision', needs: `feature dispositions of ${p} invalid twice` }))
    return true
  }
  const w = writeConfirmation(ctx, `feature-${p}/confirmation`, parentId, 'review', disp, false)
  if (w === PENDING) return false
  const we = firstError(w)
  if (we) {
    // the parent is not completed without its dispositions
    ctx.report(`feature-${p}/report-confirmation`, 'decision', reportBlock(ctx.doc, { event: 'decision', needs: `write the orchestrator-confirmation of ${p} (${we.code})` }))
    return true
  }
  const done = ctx.call(`feature-${p}/complete`, { tool: 'advance', ops: [{ op: 'transition', itemId: parentId, trigger: 'complete' }] })
  return done !== PENDING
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

function readJsonFile(io, path, what) {
  const text = io.readText(path)
  if (typeof text !== 'string') return undefined
  const v = parseJsonText(text)
  if (v === null) throw invalid(`${what} ${path} is not JSON`)
  return v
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

function checkResults(results, pending) {
  if (!Array.isArray(results)) throw invalid('--result must be a JSON array')
  if (results.length !== pending.length) throw invalid(`--result has ${results.length} entries for ${pending.length} actions`)
  results.forEach((r, i) => {
    if (!r || typeof r !== 'object') throw invalid(`--result[${i}] is not an object`)
    if (r.id !== pending[i].id) throw invalid(`--result[${i}].id ${JSON.stringify(r.id)} is not ${pending[i].id}`)
    if (typeof r.ok !== 'boolean') throw invalid(`--result[${i}].ok must be a boolean`)
  })
}

/**
 * step(argv, io) -> {code, out, writes:[{path, text}]} - computes the next batch without side effects;
 * execStep performs the writes and prints. Throws StepExit for exit 2 and 3.
 */
export function step(argv, io) {
  const runFlag = flagValue(argv, '--run')
  const exFlag = flagValue(argv, '--executor')
  if (!runFlag || !exFlag) throw invalid('step: --run and --executor are required')
  const runDir = normDir(runFlag)
  if (!isAbsolute(runDir)) throw invalid('step: --run must be an absolute path')
  const executor = readJsonFile(io, exFlag, '--executor')
  const exProblem = validateExecutor(executor)
  if (exProblem) throw invalid(`step: executor ${exProblem}`)
  const doc = readJsonFile(io, `${runDir}/plan.json`, 'plan')
  if (!doc || !doc.args) throw refused('step: no plan.json in the run folder')
  const state = readJsonFile(io, `${runDir}/state.json`, 'state')
  if (!state || typeof state !== 'object') throw refused('step: no state.json: the run was never launched')
  if (state.contract !== undefined && state.contract !== STATE_CONTRACT) throw invalid(`step: state contract ${state.contract}`)
  if (state.runId !== undefined && state.runId !== doc.args.runId) throw invalid('step: state runId mismatch')
  const phase = state.phase || 'planned'
  if (phase === 'planned') throw refused('step: the run is planned, not launched')
  if (!['launched', 'notified', 'post-run', 'review', 'closed'].includes(phase)) throw refused(`step: phase ${phase}`)
  const core = io.loadCore()
  const { plan } = resolvePlan(core, doc)
  if (!plan.serverRunId) throw refused('step: the plan is not bound to a server run')
  const resultFlag = flagValue(argv, '--result')
  const results = resultFlag !== undefined ? readJsonFile(io, resultFlag, '--result') : undefined
  if (resultFlag !== undefined && results === undefined) throw invalid(`--result ${resultFlag} could not be read`)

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

  // Closed: only a merged or closure event re-enters (Steps 7a and 7b).
  let event = null
  if (phase === 'closed' && pr.pending.length === 0) {
    const ok = Array.isArray(results) && results.length === 1 && results[0] &&
      ((results[0].event === 'merged' && typeof results[0].sha === 'string' && /^[0-9a-f]{7,64}$/.test(results[0].sha)) || results[0].event === 'closure')
    if (!ok) throw invalid('step: a closed run takes only --result [{"event":"merged","sha"}] or [{"event":"closure"}]')
    event = results[0]
    pr.event = event
    pr.finished = false
    st.turns += 1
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
      st.turns += 1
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
    return { out: { contract: STEP_CONTRACT, actions: reEmit }, state: st, result: null, files: [], removeDirs: [] }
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
        return { out: { contract: STEP_CONTRACT, actions }, state: st, result: null, files: [], removeDirs: [] }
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

  const ctx = makeCtx({ io, runDir, doc, core, plan, state: st, executor, justAnswered })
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
      finished = postMerge(ctx, event)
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
  return { out: { contract: STEP_CONTRACT, actions }, state: st, result: writes.result || ctx.resultDirty ? ctx.result : null, files: ctx.files, removeDirs }
}

/** execStep(argv, io): the `step` subcommand. Writes state.json (and result.json) only on exit 0. */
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
  const runDir = normDir(flagValue(argv, '--run'))
  if (r.result) io.writeFile(`${runDir}/result.json`, JSON.stringify(r.result))
  for (const f of r.files || []) io.writeFile(f.path, f.text)
  io.writeFile(`${runDir}/state.json`, JSON.stringify(r.state))
  // tokens/ goes only after the state that records the close is on disk
  for (const d of r.removeDirs || []) io.removeDir(d)
  io.writeOut(JSON.stringify(r.out))
  io.exit(0)
}
