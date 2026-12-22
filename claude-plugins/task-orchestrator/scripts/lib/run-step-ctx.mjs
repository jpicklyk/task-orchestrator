// run-step-ctx.mjs - the step context shared by the run helper's `step` sequences (the planning half in
// run-step-plan.mjs, post-run in run-step.mjs): saved answers under <folder>/step/, the batch being built,
// the call, ask, decide and report primitives, and the small pure helpers both sequences read answers with.
// Pure except through the injected io; it never reads a file under a run folder's tokens/ directory.

import { fileURLToPath } from 'node:url'
import { reportBlock, runPausedError, runOps } from '../run-exec-lib.mjs'
import { discoverPriorResult } from './run-verify.mjs'

export const PLUGIN_ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/\\/g, '/').replace(/\/+$/, '')
const TOKEN_KEYS = new Set(['seatToken', 'orchestratorToken', 'coordinatorToken'])

export class StepExit extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}
export const invalid = (m) => new StepExit(2, m)
export const refused = (m) => new StepExit(3, m)

export function flagValue(argv, name) {
  const i = argv.indexOf(name)
  return i !== -1 && argv[i + 1] !== undefined ? argv[i + 1] : undefined
}

export function normDir(p) {
  return String(p).replace(/\\/g, '/').replace(/\/+$/, '')
}

export function isAbsolute(p) {
  return /^\//.test(p) || /^[A-Za-z]:\//.test(p)
}

export function parseJsonText(text) {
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
export function callError(ans) {
  if (!ans || typeof ans !== 'object') return null
  const e = ans.error && typeof ans.error === 'object' ? ans.error : ans.ok === false && typeof ans.code === 'string' ? ans : null
  if (e && e.code === 'partial_failure' && ans.data && Array.isArray(ans.data.results)) return null
  return e
}

export function dataOf(ans) {
  return ans && typeof ans === 'object' && ans.data && typeof ans.data === 'object' ? ans.data : ans || {}
}

export function elementsOf(ans) {
  const d = dataOf(ans)
  return Array.isArray(d.results) ? d.results : []
}

export function elementError(el) {
  if (!el || typeof el !== 'object') return { code: 'missing' }
  if (el.error && typeof el.error === 'object') return el.error
  if (el.ok === false) return { code: 'unknown' }
  return null
}

/** The first error of an answer: the call-level one, else the first failing element's. */
export function firstError(ans) {
  const top = callError(ans)
  if (top) return top
  for (const el of elementsOf(ans)) {
    const e = elementError(el)
    if (e) return e
  }
  return null
}

/** The saved-answer name of try `n` (from 0) at the plan's worktree `i`: a retry never reads an earlier failure. */
export const worktreeAnswer = (i, n) => (n === 0 ? `plan/worktree-${i}` : `plan/worktree-${i}.r${n}`)

/** The exit code of a saved helper or git answer: a failed action with nothing saved reads as {error}, never as exit 0. */
export function exitOf(ans) {
  if (Number.isInteger(ans.exit)) return ans.exit
  if (Number.isInteger(ans.status)) return ans.status
  return ans.ok === false || ans.error ? 1 : 0
}

/** waitWord(ans, accept) -> the first word of a saved wait answer's text, lowercased, when in accept; else null. */
export function waitWord(ans, accept) {
  const text = ans && typeof ans === 'object' && typeof ans.text === 'string' ? ans.text.trim() : ''
  const word = text.split(/\s+/)[0].toLowerCase()
  return word && accept.includes(word) ? word : null
}

/** checkResults(results, pending): the --result array holds one {id, ok, error?} per pending action, in order. */
export function checkResults(results, pending) {
  if (!Array.isArray(results)) throw invalid('--result must be a JSON array')
  if (results.length !== pending.length) throw invalid(`--result has ${results.length} entries for ${pending.length} actions`)
  results.forEach((r, i) => {
    if (!r || typeof r !== 'object') throw invalid(`--result[${i}] is not an object`)
    if (r.id !== pending[i].id) throw invalid(`--result[${i}].id ${JSON.stringify(r.id)} is not ${pending[i].id}`)
    if (typeof r.ok !== 'boolean') throw invalid(`--result[${i}].ok must be a boolean`)
  })
}

export function readJsonFile(io, path, what) {
  const text = io.readText(path)
  if (typeof text !== 'string') return undefined
  const v = parseJsonText(text)
  if (v === null) throw invalid(`${what} ${path} is not JSON`)
  return v
}

export function reportText(ctx, event, extra = {}) {
  return reportBlock(ctx.doc, { event, result: ctx.result, ...extra })
}

/** The document of a Ship folder rebuilt without its run folder; it stands where a run folder has plan.json. */
export const SHIP_DOC_CONTRACT = 'run-wave/ship-v1'

export const PENDING = Symbol('pending')
export const BAD = Symbol('bad')
/** The action kinds that end a batch: at most one, always last. */
export const TERMINAL_KINDS = new Set(['decide', 'wait', 'done'])

/** payload sent under the run token. */
export function runTokenCall(ctx, payload) {
  return { ...payload, tokenFile: ctx.runToken }
}

/** The runs_write update that records run phase `phase` in the run's hints, under the run token. */
export function updatePhaseOps(ctx, phase) {
  const r = runOps(ctx.core, ctx.doc, { phase: 'update', runPhase: phase })
  return runTokenCall(ctx, { tool: r.tool, ops: r.ops })
}

/**
 * makeCtx({..., seq, decide}) -> the step context over one sequence record: `seq` is state.postRun or
 * state.planning (retries, failed, pending live there); `decide` is {schemas, check}, the decide output
 * schemas and checkDecide of run-step.mjs.
 */
export function makeCtx({ io, runDir, doc, core, plan, state, executor, justAnswered, seq, decide }) {
  const pr = seq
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
    if (!pr.priorResult) {
      // no --prior-result: the planner outputs of earlier runs' folders stand in for it (an item with no planner stage)
      if (ctx.foundPrior === undefined) ctx.foundPrior = discoverPriorResult(io, runDir, doc) || null
      return ctx.foundPrior || undefined
    }
    if (ctx.priorDoc === undefined) {
      const v = readJsonFile(io, pr.priorResult, '--prior-result')
      if (v === undefined) throw invalid(`step: --prior-result ${pr.priorResult} could not be read`)
      ctx.priorDoc = v
    }
    return ctx.priorDoc
  }
  /**
   * decide(name, kind, inputs, extra?) -> the checked output, PENDING, or BAD (the second bad answer). `extra(output)`
   * returns the problems of a check that needs io (a file the judgement wrote), after the schema check passed.
   */
  ctx.decide = (name, kind, inputs, extra) => {
    const check = (k, i, o) => {
      const p = decide.check(k, i, o)
      return p.length === 0 && extra ? extra(o) : p
    }
    const first = ctx.read(ctx.file(name))
    const action = (path, reason) => {
      const a = { kind: 'decide', decideKind: kind, inputs, method: `${PLUGIN_ROOT}/skills/run-wave/references/methods/${kind}.md`, outputSchema: decide.schemas[kind], saveAs: path }
      if (reason) a.reason = reason
      return a
    }
    if (first === undefined) return ctx.emit(action(ctx.file(name)))
    const p1 = check(kind, inputs, first)
    if (p1.length === 0) return first
    const second = ctx.read(ctx.file(`${name}.r1`))
    if (second === undefined) return ctx.emit(action(ctx.file(`${name}.r1`), p1.join('; ')))
    return check(kind, inputs, second).length === 0 ? second : BAD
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
    const r = ((ctx.result && ctx.result.items) || []).find((x) => x.short === short)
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
export class TokenLost extends Error {
  constructor(name) {
    super('run token lost')
    this.callName = name
  }
}
