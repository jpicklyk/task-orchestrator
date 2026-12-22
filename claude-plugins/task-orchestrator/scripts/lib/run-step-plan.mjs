// run-step-plan.mjs - the planning half of the run helper's `step` subcommand: SKILL.md Steps 0-5a, the
// Method A launch, the Method B dispatch loop and resume, as batches of step-v1 actions over the
// sequence record `state.planning`. run-step.mjs dispatches here and takes over at post-run.
//
//   step --start <request.json> --executor <file> [--now <iso>]
//   step --run <pre folder | run folder> --executor <file> [--result <file>] [--now <iso>]
//
// A --start works in <scratchpad>/run-wave/pre-<key>/ until the plan exists; then it writes the run folder
// (the plan's project.scratchDir: snapshot.json, plan.json, state.json) before any open, turns the pre state
// into {phase: moved, run}, and goes on in the run folder. Every output names that folder as `run`, the
// folder the next --run takes. Pure except through the injected io; it never reads a file under tokens/
// (io.exists only tests that a seat's token file is there).

import { posix } from 'node:path'
import { isPlain as isObj } from '../../hooks/lib/plain.mjs'
import { next, prompt, stageResult, runOps, reportBlock, reportFields, scanReport } from '../run-exec-lib.mjs'
import { STATE_CONTRACT, resolvePlan, findItem } from './run-kernel.mjs'
import { buildPlanDoc, explainPlan, bindRun, validatePlanDoc } from '../run-planner-lib.mjs'
import { validateSnapshot } from './run-snapshot.mjs'
import { projectFacts } from '../../hooks/lib/config-reader.mjs'
import { fallbackLine, purposeKey, resolveNotePurposes } from '../../hooks/lib/note-purpose.mjs'
import {
  invalid, refused, flagValue, normDir, isAbsolute, parseJsonText, findTokenKey, callError, dataOf, elementsOf,
  elementError, firstError, readJsonFile, PENDING, BAD, makeCtx, TokenLost, PLUGIN_ROOT, checkResults,
  TERMINAL_KINDS, runTokenCall, updatePhaseOps, exitOf,
} from './run-step-ctx.mjs'

export const REQUEST_CONTRACT = 'run-wave/request-v1'
export const CHECKPOINTS = ['collaborative', 'autonomous', 'post-plan']
const PROTOCOL_RULES = ['protocol.entry-seat', 'protocol.in-phase-seat', 'protocol.read-only-agent']
const REQUIRED_FEATURES = ['seats', 'dispatchBySeat', 'rules', 'seatDispatch']
const HELPER = `${PLUGIN_ROOT}/scripts/run-planner.mjs`
const WORKFLOW = 'task-orchestrator:implement-wave'

const idKey = (s) => String(s || '').toLowerCase().replace(/-/g, '')
const sameId = (a, b) => {
  const x = idKey(a)
  const y = idKey(b)
  return x !== '' && y !== '' && (x.startsWith(y) || y.startsWith(x))
}

/** validateRequest(doc) -> null when it is a run-wave/request-v1 document, else the problem. */
export function validateRequest(x) {
  if (!isObj(x)) return 'not an object'
  if (x.contract !== REQUEST_CONTRACT) return `contract must be ${REQUEST_CONTRACT}`
  if (typeof x.scratchpad !== 'string' || !isAbsolute(normDir(x.scratchpad))) return 'scratchpad must be an absolute path'
  if (!isObj(x.target)) return 'target must be an object'
  const t = x.target
  const keys = Object.keys(t)
  if (keys.length > 1) return 'target holds ancestorId or itemIds, not both'
  if (keys.length === 1) {
    if (keys[0] === 'ancestorId') {
      if (typeof t.ancestorId !== 'string' || !t.ancestorId) return 'target.ancestorId must be a non-empty string'
    } else if (keys[0] === 'itemIds') {
      if (!Array.isArray(t.itemIds) || t.itemIds.length === 0 || t.itemIds.some((i) => typeof i !== 'string' || !i)) return 'target.itemIds must be a non-empty array of ids'
    } else return `target.${keys[0]} is not a target`
  }
  if (x.resume !== undefined && (typeof x.resume !== 'string' || !/^r-\S+$/.test(x.resume))) return 'resume must be a plan id r-...'
  for (const k of ['rootId', 'configPath']) if (x[k] !== undefined && (typeof x[k] !== 'string' || !x[k])) return `${k} must be a non-empty string when present`
  if (!isObj(x.flags)) return 'flags must be an object'
  const f = x.flags
  if (f.method !== undefined && !['A', 'B'].includes(f.method)) return 'flags.method must be A or B'
  if (f.mode !== undefined && !['shared', 'per-item', 'auto'].includes(f.mode)) return 'flags.mode must be shared, per-item or auto'
  if (f.entry !== undefined && !['auto', 'seat', 'pre-entered'].includes(f.entry)) return 'flags.entry must be auto, seat or pre-entered'
  for (const k of ['worktree', 'branch']) if (f[k] !== undefined && (typeof f[k] !== 'string' || !f[k])) return `flags.${k} must be a non-empty string when present`
  if (f.altitudeSafe !== undefined && typeof f.altitudeSafe !== 'boolean') return 'flags.altitudeSafe must be a boolean'
  if (!CHECKPOINTS.includes(x.checkpoint)) return `checkpoint must be one of ${CHECKPOINTS.join(', ')}`
  return null
}

/** The pre folder key: the first 8 hex of the ancestor id, else of the first item id, else `root`. */
export function preKey(target) {
  const id = target && target.ancestorId ? target.ancestorId : target && Array.isArray(target.itemIds) ? target.itemIds[0] : ''
  return idKey(id).slice(0, 8) || 'root'
}

function freshSeq(extra = {}) {
  return { seq: 0, pending: [], done: [], retries: {}, failed: {}, friction: [], ...extra }
}

function friction(ctx, text) {
  if (!ctx.pr.friction.includes(text)) ctx.pr.friction.push(text)
}

/** done(ctx, report) -> the stop sentinel: a done action ends the batch and the sequence. */
function done(ctx, report) {
  ctx.emit({ kind: 'done', report })
  ctx.pr.finished = true
  return 'stop'
}

/**
 * A report, then done: the planning half stops. The report is a notice, since no decision is raised and no answer is awaited;
 * `event` 'decision' is for a stop that asks the director for a run action (a reissue).
 */
function stopWith(ctx, needs, event = 'notice') {
  const text = ctx.doc && ctx.doc.args ? reportBlock(ctx.doc, { event, needs }) : `run-wave stopped: ${needs}`
  if (ctx.doc && ctx.doc.args) ctx.report(`plan/report-stop-${ctx.pr.done.length}`, event, text)
  return done(ctx, text)
}

// ---------------------------------------------------------------------------------------
// The pre folder: root, F7, Step 2 (decisions, snapshot), F1-F3, Step 3 (the plan) and the move
// ---------------------------------------------------------------------------------------

/** Step 1: rootId from the request, else the config file's project.rootId, else the repo's config. */
function stageRoot(ctx) {
  const P = ctx.pr
  if (P.rootId) return true
  let rootId = P.request.rootId
  const fromFile = (path) => {
    const text = ctx.io.readText(path)
    if (typeof text !== 'string' || !text) return null
    return projectFacts(text).rootId
  }
  if (!rootId && P.request.configPath) rootId = fromFile(P.request.configPath)
  if (!rootId) {
    const top = ctx.io.git('.', ['rev-parse', '--show-toplevel'])
    const repo = top && top.status === 0 ? normDir(String(top.stdout || '').trim()) : ''
    if (repo) rootId = fromFile(`${repo}/.taskorchestrator/config.yaml`)
  }
  if (!rootId) return done(ctx, 'run-wave: no project root resolves (request rootId, configPath or .taskorchestrator/config.yaml); run /task-orchestrator:start first')
  P.rootId = rootId
  return true
}

/** F7: the target's own open or paused run resumes (item 10); other runs are left alone as friction. */
function stageF7(ctx) {
  const P = ctx.pr
  if (P.f7) return true
  const lists = ['open', 'paused'].map((status) => ctx.call(`plan/f7-list-${status}`, { tool: 'runs_read', args: { select: 'list', rootId: P.rootId, status, limit: 200 } }))
  if (lists.includes(PENDING)) return false
  for (const l of lists) {
    const e = callError(l)
    if (e) return done(ctx, `run-wave: runs_read list failed ${e.code || 'failed'}`)
  }
  const runs = lists.flatMap((l) => dataOf(l).items || []).filter((r) => r && r.hints && typeof r.hints.plan === 'string' && /^r-/.test(r.hints.plan))
  const t = P.request.target
  const items = t.itemIds || []
  const own = []
  const others = []
  let waiting = false
  for (const run of runs) {
    const run8 = String(run.runId || run.id || '').slice(0, 8)
    let mine = P.request.resume ? run.hints.plan === P.request.resume : !t.ancestorId && items.length === 0
    if (!P.request.resume) {
      if (!mine && t.ancestorId && run.scopeId) mine = sameId(run.scopeId, t.ancestorId)
      if (!mine && items.length > 0) {
        const f = ctx.call(`plan/f7-frontier-${run8}`, { tool: 'runs_read', args: { select: 'frontier', runId: run.runId || run.id } })
        if (f === PENDING) {
          waiting = true
          continue
        }
        const ids = ['ready', 'inFlight', 'waiting'].flatMap((k) => (dataOf(f)[k] || []).map((row) => row && row.id))
        mine = ids.some((s) => items.some((id) => sameId(s, id)))
      }
      if (!mine && (t.ancestorId || items.length === 1)) {
        const target = t.ancestorId || items[0]
        const sch = ctx.call('plan/f7-pointer-schema', { tool: 'items_read', args: { select: 'schema', itemId: target } })
        if (sch === PENDING) {
          waiting = true
          continue
        }
        const resolved = resolveNotePurposes(callError(sch) ? [] : dataOf(sch).notes)
        const fb = fallbackLine(String(dataOf(sch).type || 'target'), resolved.fallbacks)
        if (fb) friction(ctx, fb)
        const pointerKeys = [purposeKey(resolved.keys, 'run-pointer'), purposeKey(resolved.keys, 'closure-record')]
        const notes = pointerKeys.filter((key, i) => pointerKeys.indexOf(key) === i).map((key) => ctx.call(`plan/f7-pointer-${key}`, { tool: 'notes_read', args: { select: 'get', itemId: target, key } }))
        if (notes.includes(PENDING)) {
          waiting = true
          continue
        }
        const body = notes.map((n) => (callError(n) ? '' : String(dataOf(n).body || ''))).join('\n')
        mine = [...body.matchAll(/run-wave: \S+ run=([0-9a-fA-F]+)/g)].some((m) => sameId(m[1], run.runId || run.id))
      }
    }
    if (mine) own.push(run)
    else others.push(`${run.label || run.hints.plan || run8} (${run.status || 'open'})`)
  }
  if (waiting) return false
  if (P.request.resume && own.length === 0) return done(ctx, `run-wave: no open or paused run has plan ${P.request.resume}`)
  if (own.length > 1) return done(ctx, `run-wave: ${own.length} own runs are open (${own.map((r) => r.hints.plan).join(', ')}); run again with --resume <runId> naming one of them`)
  if (others.length > 0) friction(ctx, `other open runs left alone: ${others.join(', ')}`)
  P.f7 = { own: own[0] || null }
  return true
}

/** F7 found an own run: its run view, then the move into its run folder (Resume, item 10). */
function stageResumeRead(ctx) {
  const P = ctx.pr
  const run = P.f7.own
  if (!run) return true
  const runId = run.runId || run.id
  const dir = `${normDir(P.request.scratchpad)}/run-wave/${run.hints.plan}`
  const doc = readJsonFile(ctx.io, `${dir}/plan.json`, 'plan')
  if (!doc || !doc.args) throw refused(`step: resume ${run.hints.plan} has no ${dir}/plan.json`)
  const reads = ['get', 'frontier', 'seats'].map((select) => ctx.call(`plan/resume-${select}`, { tool: 'runs_read', args: { select, runId } }))
  if (reads.includes(PENDING)) return false
  const state = readJsonFile(ctx.io, `${dir}/state.json`, 'state') || {}
  return { moved: { dir: normDir(doc.args.project.scratchDir || dir), doc, state, resume: { view: dataOf(reads[0]), frontier: dataOf(reads[1]), seats: dataOf(reads[2]) } } }
}

/**
 * Step 2: resume each answered decision and carry its ruling into a fix-decisions-<n> note: token-less before the
 * plan; on a resume (a run folder), only the run's members, under the run token, and a Method B stage stopped on
 * that decision goes back to pending so the loop re-dispatches it.
 */
function stageDecisions(ctx) {
  const P = ctx.pr
  if (P.decisionsDone) return true
  const member = !!ctx.doc
  const t = (P.request && P.request.target) || {}
  const wrap = (payload) => (member ? runTokenCall(ctx, payload) : payload)
  const args = { select: 'blocked', limit: 200 }
  const scope = member ? ctx.doc.meta && ctx.doc.meta.scopeId : t.ancestorId
  if (scope) args.ancestorId = scope
  const blocked = ctx.call('plan/blocked', { tool: 'items_read', args })
  if (blocked === PENDING) return false
  if (callError(blocked)) {
    friction(ctx, `items_read blocked failed ${callError(blocked).code || 'failed'}`)
    P.decisionsDone = true
    return true
  }
  const inTarget = (id) => (member ? ctx.plan.items.some((it) => sameId(it.id, id)) : !t.itemIds || t.itemIds.some((x) => sameId(x, id)))
  const entries = (dataOf(blocked).items || []).filter((e) => e && e.reason === 'awaiting_decision' && e.resumable === true && inTarget(e.id))
  P.resumed = P.resumed || []
  let waiting = false
  for (const e of entries) {
    const s = idKey(e.id).slice(0, 8)
    const r = ctx.call(`plan/resume-${s}`, wrap({ tool: 'advance', ops: [{ op: 'transition', itemId: e.id, trigger: 'resume' }] }))
    if (r === PENDING) {
      waiting = true
      continue
    }
    const err = firstError(r)
    if (err) {
      friction(ctx, err.code === 'seat_forbidden' ? `${s} is in another open run: not resumed` : `resume ${s} ${err.code || 'failed'}`)
      continue
    }
    const newRole = (elementsOf(r)[0] || {}).newRole || 'work'
    const list = ctx.call(`plan/resume-${s}-notes`, { tool: 'notes_read', args: { select: 'list', itemId: e.id, limit: 200 } })
    const cx = ctx.call(`plan/resume-${s}-context`, { tool: 'items_read', args: { select: 'context', itemId: e.id } })
    if (list === PENDING || cx === PENDING) {
      waiting = true
      continue
    }
    let n = 1
    for (const row of dataOf(list).items || []) {
      const m = /^fix-decisions-(\d+)$/.exec(String((row && row.key) || ''))
      if (m) n = Math.max(n, Number(m[1]) + 1)
    }
    const decisions = dataOf(cx).decisions || []
    const entry = decisions.find((d) => d && sameId(d.decisionId || d.id, e.decisionId)) || null
    const body = [`Decision: ${e.decisionId || 'unknown'}`, `Ruling: ${entry ? JSON.stringify(entry).slice(0, 1500) : 'answered or withdrawn; a withdrawn decision means proceed per the queue notes'}`].join('\n')
    const w = ctx.call(`plan/resume-${s}-fix`, wrap({ tool: 'notes_write', ops: [{ op: 'upsert', itemId: e.id, key: `fix-decisions-${n}`, role: newRole, body }] }))
    if (w === PENDING) {
      waiting = true
      continue
    }
    if (firstError(w)) friction(ctx, `fix-decisions-${n} of ${s} not written (${firstError(w).code})`)
    else if (!P.resumed.includes(s)) P.resumed.push(s)
    if (member) {
      for (const [key, entry] of Object.entries(ctx.state.stages || {})) {
        if (key.startsWith(`${s}:`) && entry && entry.status === 'stopped' && sameId(entry.decisionId, e.decisionId)) ctx.state.stages[key] = { ...entry, status: undefined, reason: undefined }
      }
    }
  }
  if (waiting) return false
  P.decisionsDone = true
  return true
}

function preDir(ctx) {
  return ctx.runDir
}

function snapshotArgv(ctx, out, scopes) {
  const t = ctx.pr.request.target
  const argv = ['snapshot', '--root', ctx.pr.rootId]
  if (t.ancestorId) argv.push('--ancestor', t.ancestorId)
  else argv.push('--items', t.itemIds.join(','))
  if (scopes) argv.push('--scopes', scopes)
  // the pre folder is step's own: a re-planned target overwrites its earlier snapshot
  argv.push('--out', out, '--force')
  return argv
}

/** Step 2: the snapshot by the helper, the scopes judgement, or the snapshot by hand. */
function stageSnapshot(ctx) {
  const P = ctx.pr
  if (P.snapshotPath) return true
  const pre = preDir(ctx)
  const t = P.request.target
  const byHand = () => {
    const out = `${pre}/snapshot.json`
    const inputs = { out, rootId: P.rootId, target: t, contract: 'run-wave/snapshot-v1', reference: `${PLUGIN_ROOT}/skills/run-wave/references/snapshot.md` }
    const extra = () => {
      const v = parseJsonText(ctx.io.readText(out))
      if (!v) return [`${out} is not a JSON snapshot`]
      const c = validateSnapshot(v)
      return c.ok ? [] : c.errors.map((e) => `snapshot: ${e}`)
    }
    const got = ctx.decide('plan/snapshot-by-hand', 'snapshot-by-hand', inputs, extra)
    if (got === PENDING) return false
    if (got === BAD) return stopWith(ctx, 'the snapshot by hand failed its check twice')
    P.snapshotPath = out
    return true
  }
  // no target: the subcommand needs a scope, so the hand reads list the root's ready items
  if (!t.ancestorId && !t.itemIds) return byHand()
  const first = ctx.helper('plan/snapshot', snapshotArgv(ctx, `${pre}/snapshot.json`))
  if (first === PENDING) return false
  if (first.exit === 2) return byHand()
  if (first.exit !== 0) return done(ctx, `run-wave: snapshot exited ${first.exit}: ${String(first.stderr || '').trim().slice(0, 600)}`)
  const summary = parseJsonText(String(first.stdout || '').trim().split('\n').pop()) || {}
  const ids = (summary.needs && Array.isArray(summary.needs.scopes) ? summary.needs.scopes : []).filter((x) => typeof x === 'string')
  if (ids.length === 0) {
    P.snapshotPath = `${pre}/snapshot.json`
    return true
  }
  const scopes = ctx.decide('plan/scopes', 'scopes', { ids, snapshot: `${pre}/snapshot.json` })
  if (scopes === PENDING) return false
  if (scopes === BAD) return stopWith(ctx, 'the scopes judgement was invalid twice')
  const scopesPath = `${pre}/scopes.json`
  // written with this entry's state, before the batch whose re-run reads it is printed
  if (!P.scopesWritten) {
    ctx.files.push({ path: scopesPath, text: JSON.stringify(scopes.scopes) })
    P.scopesWritten = true
  }
  const second = ctx.helper('plan/snapshot-r1', snapshotArgv(ctx, `${pre}/snapshot.r1.json`, scopesPath))
  if (second === PENDING) return false
  if (second.exit !== 0) return done(ctx, `run-wave: snapshot with scopes exited ${second.exit}: ${String(second.stderr || '').trim().slice(0, 600)}`)
  P.snapshotPath = `${pre}/snapshot.r1.json`
  return true
}

/**
 * F1 for a Method A launch, read from the executor of this entry (a resume may run under another one): `inline`
 * with the Workflow tool, `tier2` for a background agent without it (the director makes the call), else null.
 */
function methodATier(executor) {
  if (executor.workflow) return 'inline'
  return executor.kind === 'background-agent' ? 'tier2' : null
}

/** F1-F3: the method from the executor and the snapshot's served facts. */
function stageGates(ctx) {
  const P = ctx.pr
  if (P.gates) return true
  const snap = parseJsonText(ctx.io.readText(P.snapshotPath))
  if (!snap) throw invalid(`step: snapshot ${P.snapshotPath} is not JSON`)
  const probe = snap.probe || {}
  if (typeof probe.serverCompat === 'string' && probe.serverCompat) return done(ctx, `run-wave: server incompatible: ${probe.serverCompat}`)
  const feats = new Set(snap.features || [])
  const missing = REQUIRED_FEATURES.filter((f) => !feats.has(f))
  if (missing.length > 0) return done(ctx, `run-wave: the server lacks ${missing.join(', ')}: runs and seat tokens need them`)
  // snapshot-v1 lists each served rule as {key, rulesVersion}; a bare key string is read the same way
  const served = new Set((snap.rulesServed || []).map((r) => (typeof r === 'string' ? r : r && r.key)))
  const unserved = PROTOCOL_RULES.filter((k) => !served.has(k))
  if (unserved.length > 0) return done(ctx, `run-wave: protocol rules not served for this root (${unserved.join(', ')}); a new session's config-sync or the init rule seeding serves them`)
  const ex = ctx.executor
  const flags = P.request.flags
  let method = flags.method
  if (!ex.workflow) {
    if (flags.method !== 'A') method = 'B'
    else if (!methodATier(ex)) return done(ctx, 'run-wave: Method A needs the Workflow tool, which this executor lacks; re-enter with method B')
  }
  P.gates = { method }
  return true
}

/** Step 3: the plan in-process; then the run folder is written and the sequence moves into it. */
function stagePlan(ctx) {
  const P = ctx.pr
  const snap = parseJsonText(ctx.io.readText(P.snapshotPath))
  const f = P.request.flags
  const opts = {
    now: P.now,
    maxItems: snap && snap.profile && Number.isFinite(snap.profile.maxItems) && snap.profile.maxItems > 0 ? snap.profile.maxItems : 5,
    mode: f.mode || 'auto', entry: f.entry || 'auto', method: P.gates.method, scratchpad: normDir(P.request.scratchpad),
    worktree: f.worktree, branch: f.branch, altitudeSafe: f.altitudeSafe === true || undefined,
  }
  const r = buildPlanDoc(snap, opts)
  if (!r.ok) {
    const deferred = r.doc && r.doc.meta ? (r.doc.meta.deferred || []).map((d) => `${d.id}: ${d.reason}`) : []
    const excluded = r.doc && r.doc.meta ? (r.doc.meta.excluded || []).map((d) => `${d.id}: ${d.reason}`) : []
    return done(ctx, `run-wave: plan ${r.refused ? 'refused' : 'invalid'}: ${(r.errors || []).join('; ')}${deferred.length ? `; deferred ${deferred.join('; ')}` : ''}${excluded.length ? `; excluded ${excluded.join('; ')}` : ''}`)
  }
  const doc = r.doc
  const dir = normDir(doc.args.project.scratchDir)
  // a plan id taken in the same minute names the same folder: a folder that already holds a run is never overwritten
  const held = parseJsonText(ctx.io.readText(`${dir}/state.json`))
  if (held && held.phase && held.phase !== 'planned') throw refused(`step: ${dir} already holds a run in phase ${held.phase}`)
  const heldPlan = parseJsonText(ctx.io.readText(`${dir}/plan.json`))
  if (heldPlan && heldPlan.args && heldPlan.args.serverRunId) throw refused(`step: ${dir} already holds a plan bound to run ${String(heldPlan.args.serverRunId).slice(0, 8)}`)
  const state = {
    contract: STATE_CONTRACT, runId: doc.args.runId, phase: 'planned', method: doc.meta.method, turns: ctx.state.turns, stages: {}, outs: {},
    planning: freshSeq({
      kind: 'launch', request: P.request, rootId: P.rootId, now: P.now, resumed: P.resumed || [],
      friction: [...P.friction], from: ctx.runDir,
    }),
  }
  ctx.files.push({ path: `${dir}/snapshot.json`, text: JSON.stringify(snap) })
  ctx.files.push({ path: `${dir}/plan.json`, text: JSON.stringify(doc) })
  return { moved: { dir, doc, state, fresh: true } }
}

const PRE_STAGES = [
  ['root', stageRoot],
  ['f7', stageF7],
  ['resume', stageResumeRead],
  ['decisions', stageDecisions],
  ['snapshot', stageSnapshot],
  ['gates', stageGates],
  ['plan', stagePlan],
]

// ---------------------------------------------------------------------------------------
// The run folder: carry-ins, Checkpoint 1, Steps 4-5a, the launch
// ---------------------------------------------------------------------------------------

function snapshotOf(ctx) {
  if (ctx.snapCache === undefined) ctx.snapCache = readJsonFile(ctx.io, `${ctx.runDir}/snapshot.json`, 'snapshot') || null
  return ctx.snapCache
}

/** Step 3: the late carry-ins' disposition lines, upserted token-less into orchestrator-carry-in-dispositions. */
function stageLateCarryIns(ctx) {
  const P = ctx.pr
  const late = (ctx.doc.meta && ctx.doc.meta.lateCarryIns) || []
  if (late.length === 0 || P.lateDone) return true
  const inputs = { items: late.map((l) => ({ itemId: l.id, short: l.short, key: l.key })) }
  const out = ctx.decide('plan/late-carry-ins', 'late-carry-ins', inputs)
  if (out === PENDING) return false
  if (out === BAD) return stopWith(ctx, 'the late carry-in dispositions were invalid twice')
  const snap = snapshotOf(ctx) || {}
  const byItem = new Map()
  for (const l of out.lines) {
    if (!byItem.has(l.itemId)) byItem.set(l.itemId, [])
    byItem.get(l.itemId).push(l.line)
  }
  let waiting = false
  for (const [itemId, lines] of byItem) {
    const planItem = (ctx.doc.args.items || []).find((it) => sameId(it.id, itemId))
    const recKey = (planItem && planItem.lateCarryInRecord) || resolveNotePurposes([]).lateCarryInRecord
    const decl = (((snap.schemas || {})[itemId] || {}).notes || []).find((n) => n && n.key === recKey)
    const op = { op: 'upsert', itemId, key: recKey, role: (decl && decl.role) || 'queue', body: lines.join('\n') }
    const w = ctx.call(`plan/late-${idKey(itemId).slice(0, 8)}`, { tool: 'notes_write', ops: [op] })
    if (w === PENDING) waiting = true
    else if (firstError(w)) friction(ctx, `${recKey} of ${idKey(itemId).slice(0, 8)} not written (${firstError(w).code})`)
  }
  if (waiting) return false
  P.lateDone = true
  return true
}

/** F8: the explain table's `Seat skills:` names missing from the executor's skills, matched exactly. */
export function missingSeatSkills(explainText, skills) {
  const m = /^Seat skills: (.*)$/m.exec(String(explainText || ''))
  if (!m || m[1].trim() === 'none') return []
  const have = new Set((skills || []).map(String))
  return m[1].split(',').map((s) => s.trim()).filter((s) => s && !have.has(s))
}

/** Checkpoint 1: the explain table, F8, and the approval wait the checkpoint mode asks for. */
function stageCheckpoint(ctx) {
  const P = ctx.pr
  if (P.checkpointDone) return true
  const explain = explainPlan(ctx.doc)
  for (const line of (ctx.doc.meta && ctx.doc.meta.purposeFallbacks) || []) friction(ctx, line)
  const missing = missingSeatSkills(explain, ctx.executor.skills)
  const user = ctx.executor.kind === 'user-session'
  const resumed = (P.resumed || []).length > 0 ? `\nResumed decisions: ${P.resumed.join(', ')}` : ''
  const other = P.friction.length > 0 ? `\nNotes: ${P.friction.join('; ')}` : ''
  if (missing.length > 0) {
    const needs = `seat skills not loaded: ${missing.join(', ')}; reload the skills (or start a new session), then answer recheck`
    if (!user) return done(ctx, `run-wave: Checkpoint 1 stopped before Step 4, nothing opened: seat skills not loaded: ${missing.join(', ')}; a skill reload or a new session loads them, then re-enter on this run folder`)
    const round = P.f8Round || 0
    ctx.report(`plan/checkpoint-f8-${round}`, 'checkpoint', `${explain}${resumed}${other}\nF8: ${needs}`)
    const w = ctx.ask(`plan/f8-wait-${round}`, ['recheck', 'stop'])
    if (w === PENDING) return false
    if (w.word === 'stop') return done(ctx, `run-wave: stopped at Checkpoint 1 (seat skills not loaded: ${missing.join(', ')}); nothing was opened`)
    // recheck: this entry read the executor file after the answer, so the check runs again on it
    P.f8Round = round + 1
    return stageCheckpoint(ctx)
  }
  if (user) {
    ctx.report('plan/checkpoint', 'checkpoint', `${explain}${resumed}${other}`)
    const meta = ctx.doc.meta || {}
    const look = (meta.excluded || []).length > 0 || (meta.degradations || []).length > 0
    if ((P.request || {}).checkpoint === 'collaborative' || look) {
      const w = ctx.ask('plan/approve', ['approve', 'stop'])
      if (w === PENDING) return false
      if (w.word === 'stop') return done(ctx, 'run-wave: stopped at Checkpoint 1; nothing was opened')
    }
  }
  P.checkpointDone = true
  return true
}

/** What git or the refusal said about a failed worktree add, on one line. */
function gitFailure(ans) {
  const err = isObj(ans.error) ? ans.error : {}
  const said = [ans.stderr, ans.stdout, err.fix, err.message, err.code].find((t) => typeof t === 'string' && t.trim())
  return said ? said.trim().replace(/\s+/g, ' ').slice(0, 300) : `exit ${exitOf(ans)}`
}

/**
 * Step 4: a worktree add for each meta.worktreesToCreate path git does not list yet. A failed add stops the run
 * before it opens; only the failed adds are tried again, and the worktrees already made stay.
 */
function stageWorktrees(ctx) {
  const P = ctx.pr
  if (P.worktreesDone) return true
  const want = (ctx.doc.meta && ctx.doc.meta.worktreesToCreate) || []
  // from the plan: on the entry that made the run folder, its snapshot file is not written yet
  const repo = ctx.doc.args.repoRoot || '.'
  const listed = ctx.io.git(repo, ['worktree', 'list', '--porcelain'])
  const treeKey = (p) => posix.normalize(normDir(p)).toLowerCase() // a worktreeRoot may hold `..`, which git resolves
  const paths = String((listed && listed.stdout) || '').split('\n').filter((l) => l.startsWith('worktree ')).map((l) => treeKey(l.slice(9).trim()))
  const tries = P.worktreeTries || (P.worktreeTries = {})
  const made = []
  const failed = []
  let waiting = false
  want.forEach((w, i) => {
    const name = `plan/worktree-${i}`
    // each retry saves under its own name, so it never reads the earlier failure
    const path = ctx.file(tries[i] ? `${name}.r${tries[i]}` : name)
    const ans = ctx.read(path)
    if (ans !== undefined && exitOf(ans) === 0) {
      made.push(w.path)
      // Ship reads the first name to tell which worktrees this run made
      if (tries[i]) ctx.files.push({ path: ctx.file(name), text: JSON.stringify(ans) })
    } else if (paths.includes(treeKey(w.path))) return
    else if (ans === undefined) {
      const argv = ['-C', repo, 'worktree', 'add', w.path]
      if (w.branch) argv.push('-b', w.branch)
      if (w.base) argv.push(w.base)
      ctx.emit({ kind: 'git', argv, saveAs: path })
      waiting = true
    } else failed.push({ i, text: `${w.path} (${gitFailure(ans)})` })
  })
  if (waiting) return false
  if (failed.length > 0) {
    const what = `git worktree add failed for ${failed.map((f) => f.text).join('; ')}${made.length > 0 ? `; created and left in place: ${made.join(', ')}` : ''}`
    let word = 'stop'
    if (ctx.executor.kind === 'user-session') {
      const round = P.worktreeRound || 0
      ctx.report(`plan/worktrees-failed-${round}`, 'notice', `run-wave: nothing was opened: ${what}. Fix the cause, then answer recheck to try the failed ones again, or stop.`)
      const w = ctx.ask(`plan/worktrees-wait-${round}`, ['recheck', 'stop'])
      if (w === PENDING) return false
      word = w.word
      P.worktreeRound = round + 1
    }
    // counted before a stop too: a later entry on this run folder tries again instead of reading the old failure
    for (const f of failed) tries[f.i] = (tries[f.i] || 0) + 1
    if (word === 'stop') return done(ctx, `run-wave: stopped at Step 4, nothing was opened: ${what}; fix the cause, then re-enter on this run folder`)
    return stageWorktrees(ctx)
  }
  P.worktreesDone = true
  return true
}

/** Step 5: open (the run token lands by tokenOut), bind-run, and the bound plan written back. */
function stageOpen(ctx) {
  const P = ctx.pr
  if (ctx.doc.args.serverRunId) return true
  const r = runOps(ctx.core, ctx.doc, { phase: 'open' })
  const token = r.tokenFile || ctx.runToken
  const ans = ctx.call('plan/open', {
    tool: r.tool, ops: r.ops,
    tokenOut: [{ path: token, field: 'data.results.0.orchestratorToken' }],
  })
  if (ans === PENDING) return false
  const err = firstError(ans)
  if (err) return done(ctx, `run-wave: open refused ${err.code || 'failed'}${err.code === 'duplicate' ? ' (an item is already in another open run)' : ''}: ${String(err.message || '').slice(0, 300)}`)
  const runId = (elementsOf(ans)[0] || {}).runId
  let bound
  try {
    bound = bindRun(ctx.doc, runId)
  } catch (e) {
    return done(ctx, `run-wave: bind-run failed: ${e.message}`)
  }
  ctx.doc = bound
  ctx.plan = resolvePlan(ctx.core, bound).plan
  ctx.files.push({ path: `${ctx.runDir}/plan.json`, text: JSON.stringify(bound) })
  P.opened = true
  return true
}

/**
 * The item the pointer line goes on and the parent check's target: the scope parent unless it is a run item or
 * the root, else the single item of a one-item run; null when neither applies.
 */
function pointerTarget(ctx) {
  const scopeId = ctx.doc.meta && ctx.doc.meta.scopeId
  const items = ctx.doc.args.items
  const member = (id) => items.some((it) => sameId(it.id, id))
  if (typeof scopeId === 'string' && scopeId && !member(scopeId) && !sameId(scopeId, ctx.doc.args.rootId)) return { id: scopeId, parent: true, member: false }
  if (items.length === 1) return { id: items[0].id, parent: false, member: true }
  return null
}

/** Step 5: the parent check and the pointer line (appended, or its parent= field rewritten on resume). */
function stagePointer(ctx) {
  const P = ctx.pr
  if (P.pointerDone) return true
  const t = pointerTarget(ctx)
  if (!t) {
    P.pointerDone = true
    return true
  }
  const t8 = idKey(t.id).slice(0, 8)
  let parentField = 'skipped'
  if (t.parent) {
    const cx = ctx.call(`plan/parent-${t8}-context`, { tool: 'items_read', args: { select: 'context', itemId: t.id } })
    if (cx === PENDING) return false
    const d = dataOf(cx)
    const role = (d.item && d.item.role) || 'unknown'
    if (role === 'queue' && d.gateStatus && d.gateStatus.canAdvance) {
      const adv = ctx.call(`plan/parent-${t8}-start`, runTokenCall(ctx, { tool: 'advance', ops: [{ op: 'transition', itemId: t.id, trigger: 'start' }] }))
      if (adv === PENDING) return false
      const e = firstError(adv)
      parentField = e ? `blocked:${e.code || 'failed'}` : 'started'
    } else if (role === 'queue') {
      const keys = ((d.gateStatus && d.gateStatus.missing) || []).map((m) => (typeof m === 'string' ? m : m && m.key)).filter(Boolean)
      parentField = `blocked:${keys.join(',') || 'gate'}`
      friction(ctx, `parent ${t8} stays in queue: missing ${keys.join(', ') || 'notes'}`)
    } else parentField = role
  }
  const schema = ctx.call(`plan/pointer-${t8}-schema`, { tool: 'items_read', args: { select: 'schema', itemId: t.id } })
  if (schema === PENDING) return false
  const item = t.member ? ctx.plan.items.find((it) => sameId(it.id, t.id)) : null
  const purposes = item ? item.notePurposes : ctx.doc.meta && ctx.doc.meta.scopeNotePurposes
  const pointerKey = purposeKey(purposes, 'run-pointer')
  const closureKey = purposeKey(purposes, 'closure-record')
  const declared = (dataOf(schema).notes || []).some((n) => n && n.key === pointerKey)
  const key = declared ? pointerKey : closureKey
  if (!declared && item && item.stages.some((s) => (s.notes || []).includes(closureKey))) {
    P.pointerDone = true
    return true
  }
  const wrap = (payload) => (t.member ? runTokenCall(ctx, payload) : payload)
  const cur = ctx.call(`plan/pointer-${t8}-read`, wrap({ tool: 'notes_read', args: { select: 'get', itemId: t.id, key } }))
  if (cur === PENDING) return false
  const ce = callError(cur)
  const body = ce ? '' : String(dataOf(cur).body || '')
  const line = `run-wave: ${ctx.doc.args.runId} run=${String(ctx.doc.args.serverRunId).slice(0, 8)} parent=${parentField}`
  const lines = body.split('\n').filter((l) => l !== '' && !l.startsWith(`run-wave: ${ctx.doc.args.runId} `))
  lines.push(line)
  const role = ((dataOf(schema).notes || []).find((n) => n && n.key === key) || {}).role || 'work'
  const op = { op: 'upsert', itemId: t.id, key, role, body: lines.join('\n') }
  if (!ce && Number.isInteger(dataOf(cur).version)) op.expectedVersion = dataOf(cur).version
  const w = ctx.call(`plan/pointer-${t8}-write`, wrap({ tool: 'notes_write', ops: [op] }))
  if (w === PENDING) return false
  if (firstError(w)) friction(ctx, `pointer line on ${t8} not written (${firstError(w).code})`)
  P.pointerDone = true
  return true
}

/**
 * Step 5a: under entryMode pre-entered, every queue-role run item moves to work in one advance; an item that did
 * not enter is left out of the launch and reported.
 */
function stagePreEntered(ctx) {
  const P = ctx.pr
  if (P.preEnteredDone || ctx.doc.args.entryMode !== 'pre-entered' || P.kind !== 'launch') return true
  let queue
  if (P.planResume) {
    // a resumed plan reads each item's live role: the snapshot's is stale, and a start on a work item would move it past its phase
    const gets = ctx.doc.args.items.map((it) => ctx.call(`plan/pre-entered-${it.short}-role`, runTokenCall(ctx, { tool: 'items_read', args: { select: 'get', itemId: it.id } })))
    if (gets.includes(PENDING)) return false
    queue = ctx.doc.args.items.filter((it, i) => !callError(gets[i]) && dataOf(gets[i]).role === 'queue')
  } else {
    const snap = snapshotOf(ctx) || {}
    queue = ctx.doc.args.items.filter((it) => {
      const c = (snap.candidates || []).find((x) => x.id === it.id)
      return c && c.role === 'queue'
    })
  }
  if (queue.length > 0) {
    const ans = ctx.call('plan/pre-entered', runTokenCall(ctx, { tool: 'advance', ops: queue.map((it) => ({ op: 'transition', itemId: it.id, trigger: 'start' })) }))
    if (ans === PENDING) return false
    const top = callError(ans)
    const failed = []
    queue.forEach((it, i) => {
      const e = top || elementError(elementsOf(ans)[i])
      if (e) failed.push({ it, code: e.code || 'failed' })
    })
    const named = failed.map((f) => `${f.it.short} (${f.code})`).join(', ')
    if (failed.length === ctx.doc.args.items.length) return stopWith(ctx, `not launched: no item entered work: ${named}`)
    if (failed.length > 0 && ctx.doc.meta.method === 'B') {
      // Method B keeps the item in the plan: its first stage settles stopped, so the loop never dispatches it
      for (const f of failed) {
        const first = ctx.plan.items.find((x) => x.id === f.it.id).stages[0]
        if (first) ctx.state.stages[`${f.it.short}:${first.seat}`] = { status: 'stopped', reason: `did not enter work (${f.code})` }
      }
    } else if (failed.length > 0) {
      // Method A launches every args item, so the item leaves the plan (no seat is assigned to it) and joins args.deferred
      const out = new Set(failed.map((f) => f.it.id))
      const deferred = [...(ctx.doc.args.deferred || []), ...failed.map((f) => ({ id: f.it.id, reason: `did not enter work (${f.code})` }))]
      ctx.doc = { ...ctx.doc, args: { ...ctx.doc.args, items: ctx.doc.args.items.filter((it) => !out.has(it.id)), deferred } }
      ctx.plan = resolvePlan(ctx.core, ctx.doc).plan
      ctx.files.push({ path: `${ctx.runDir}/plan.json`, text: JSON.stringify(ctx.doc) })
    }
    if (failed.length > 0) friction(ctx, `did not enter work, left out of the launch: ${named}`)
  }
  P.preEnteredDone = true
  return true
}

function assignTokenOut(r) {
  return r.tokenFiles.map((path, i) => ({ path, field: `data.results.${i}.seatToken` }))
}

/**
 * The schema seats to (re-)assign: those `stalled` (frontier inFlight rows) names, and those whose token file is
 * missing (io.exists; the file is never read).
 */
function seatsWanting(ctx, stalled) {
  const want = []
  for (const item of ctx.plan.items) for (const s of item.stages) {
    if (s.inserted) continue
    const file = ctx.core.seatTokenFile(ctx.plan, item, s)
    if (!file) continue
    const isStalled = stalled.some((r) => sameId(r.id || r.itemId, item.id) && (!r.seat || r.seat === s.seat))
    if (isStalled || !ctx.io.exists(file)) want.push({ item: item.short, seat: s.seat })
  }
  return want
}

/** One runs_write call assigning each `want` seat under the run token; every seat token lands by tokenOut. */
function assignSeatsCall(ctx, name, want) {
  const rs = want.map((d) => runOps(ctx.core, ctx.doc, { phase: 'assign', item: d.item, seat: d.seat }))
  const r = { tool: 'runs_write', ops: rs.map((x) => x.ops[0]), tokenFiles: rs.map((x) => x.tokenFiles[0]) }
  return ctx.call(name, runTokenCall(ctx, { tool: r.tool, ops: r.ops, tokenOut: assignTokenOut(r) }))
}

/**
 * Method A: every schema seat assigned in one call (a resumed plan: only the seats with no token file, so a seat
 * already assigned is not superseded); any failed element means no launch.
 */
function stageAssignA(ctx) {
  const P = ctx.pr
  if (P.assignDone || ctx.doc.meta.method === 'B') return true
  const name = `plan/assign-${P.assignRound || 0}`
  let r = null
  if (P.planResume) {
    // chosen once: after the answer the assigned seats have token files, so a second look would see none
    if (!P.assignWant) P.assignWant = seatsWanting(ctx, [])
  } else r = runOps(ctx.core, ctx.doc, { phase: 'assign' })
  if (r ? r.ops.length > 0 : P.assignWant.length > 0) {
    const ans = r ? ctx.call(name, runTokenCall(ctx, { tool: r.tool, ops: r.ops, tokenOut: assignTokenOut(r) })) : assignSeatsCall(ctx, name, P.assignWant)
    if (ans === PENDING) return false
    const err = firstError(ans)
    if (err && err.code === 'run_paused') {
      ctx.report('plan/report-paused', 'paused', reportBlock(ctx.doc, { event: 'paused', paused: ans }))
      return done(ctx, reportBlock(ctx.doc, { event: 'paused', paused: ans }))
    }
    if (err) return stopWith(ctx, `assign ${err.code || 'failed'}: not launched (a seat has no token file)${err.code === 'run_at_capacity' ? '; end the earlier seats, then re-enter' : ''}`)
  }
  P.assignDone = true
  return true
}

/**
 * Adopt the pre-filled planner notes of `items`: gets token-less, then each delete, then each upsert, every op its
 * own call. -> true when settled; a failure is recorded in P.adoptFailed[short].
 */
function adoptNotes(ctx, items, tag) {
  const P = ctx.pr
  P.adoptFailed = P.adoptFailed || {}
  const observed = {}
  let waiting = false
  for (const item of items) {
    const stage = item.stages.find((s) => s.output === 'planner-v1')
    if (!stage) continue
    const got = []
    for (const key of stage.notes || []) {
      const ans = ctx.call(`plan/${tag}adopt-${item.short}-get-${key}`, { tool: 'notes_read', args: { select: 'get', itemId: item.id, key } })
      if (ans === PENDING) waiting = true
      else if (!callError(ans)) got.push(dataOf(ans))
    }
    observed[item.id] = got
  }
  if (waiting) return false
  const deletes = []
  const upserts = []
  for (const item of items) {
    if (!observed[item.id]) continue
    let r
    try {
      r = runOps(ctx.core, ctx.doc, { phase: 'adopt-notes', notes: { [item.id]: observed[item.id] }, item: item.short })
    } catch (e) {
      P.adoptFailed[item.short] = e.message
      continue
    }
    for (let i = 0; i < r.ops.length; i += 2) {
      deletes.push({ item, op: r.ops[i], file: r.tokenFiles[i] })
      upserts.push({ item, op: r.ops[i + 1], file: r.tokenFiles[i + 1] })
    }
  }
  const withToken = (payload, file) => (file ? { ...payload, tokenFile: file } : payload)
  const okDelete = []
  deletes.forEach((d, i) => {
    const ans = ctx.call(`plan/${tag}adopt-${d.item.short}-del-${d.op.key}`, withToken({ tool: 'notes_write', ops: [d.op] }, d.file))
    if (ans === PENDING) {
      waiting = true
      return
    }
    const e = firstError(ans)
    if (!e) okDelete.push(i)
    else if (e.code === 'version_conflict') friction(ctx, `${d.item.short} ${d.op.key} changed since the get: not adopted`)
    else P.adoptFailed[d.item.short] = `delete ${d.op.key} ${e.code || 'failed'}`
  })
  if (waiting) return false
  for (const i of okDelete) {
    const u = upserts[i]
    const ans = ctx.call(`plan/${tag}adopt-${u.item.short}-put-${u.op.key}`, withToken({ tool: 'notes_write', ops: [u.op] }, u.file))
    if (ans === PENDING) {
      waiting = true
      continue
    }
    if (!firstError(ans)) continue
    // the held body goes back token-less, so the note is not lost
    const back = ctx.call(`plan/${tag}adopt-${u.item.short}-back-${u.op.key}`, { tool: 'notes_write', ops: [u.op] })
    if (back === PENDING) {
      waiting = true
      continue
    }
    P.adoptFailed[u.item.short] = `upsert ${u.op.key} ${firstError(ans).code || 'failed'}`
  }
  return !waiting
}

function stageAdoptA(ctx) {
  const P = ctx.pr
  if (P.adoptDone || ctx.doc.meta.method === 'B') return true
  if (!adoptNotes(ctx, ctx.plan.items, '')) return false
  const failed = Object.entries(P.adoptFailed || {})
  if (failed.length > 0) return stopWith(ctx, `planner notes not adopted (${failed.map(([s, why]) => `${s}: ${why}`).join('; ')}): not launched`)
  P.adoptDone = true
  return true
}

/** The planned report: its needs line from the plan (missing allow rules, a human look), then extraNeeds. */
function plannedReport(ctx, extraNeeds) {
  const base = reportFields(ctx.doc, { event: 'planned' }).needs
  const needs = [base, extraNeeds].filter(Boolean).join('; ')
  return { needs, text: reportBlock(ctx.doc, { event: 'planned', needs: needs || undefined }) }
}

/** `k=v` words of a launched message: taskId, runId (the Workflow run) and scriptPath. */
function launchedKeys(text) {
  const out = {}
  for (const m of String(text || '').matchAll(/\b(taskId|runId|scriptPath)=(\S+)/g)) out[m[1]] = m[2]
  return out
}

function closeWith(ctx, name, reason, why) {
  const c = runOps(ctx.core, ctx.doc, { phase: 'close', reason })
  const ans = ctx.call(name, runTokenCall(ctx, { tool: c.tool, ops: c.ops }))
  if (ans === PENDING) return PENDING
  const text = reportBlock(ctx.doc, { event: 'closed', close: ans, needs: why })
  ctx.report(`${name}-report`, 'closed', text)
  return done(ctx, text)
}

/** Step 5a's end and Step 6: the phase, the planned report, and the launch the method and tier name. */
function stageLaunch(ctx) {
  const P = ctx.pr
  if (P.launchDone) return true
  const method = ctx.doc.meta.method === 'B' ? 'B' : 'A'
  const background = ctx.executor.kind === 'background-agent'
  const tier = method === 'A' ? methodATier(ctx.executor) : null
  // a resumed plan's method is bound: an executor without Workflow that cannot hand over stops with the run open
  if (method === 'A' && !tier) return stopWith(ctx, 'Method A needs the Workflow tool, which this executor lacks: re-enter on this run folder from a session that has it')
  if (tier === 'inline') {
    if (!ctx.state.taskId) {
      const upd = ctx.call('plan/launched', updatePhaseOps(ctx, 'launched'))
      ctx.report('plan/report-planned', 'planned', plannedReport(ctx).text)
      const path = ctx.file('plan/workflow')
      const wf = ctx.read(path)
      if (upd === PENDING) return false
      if (firstError(upd)) return stopWith(ctx, `update launched ${firstError(upd).code || 'failed'}`)
      if (wf === undefined) {
        ctx.emit({ kind: 'workflow', name: WORKFLOW, args: ctx.doc.args, saveAs: path })
        return false
      }
      const d = isObj(wf.data) ? { ...wf, ...wf.data } : wf
      ctx.state.taskId = d.taskId || null
      ctx.state.wfRunId = d.runId || d.wfRunId || null
      ctx.state.wfScriptPath = d.scriptPath || d.wfScriptPath || null
    }
    ctx.state.phase = 'launched'
    P.launchDone = true
    return { handoff: true }
  }
  if (method === 'A') {
    // tier 2: the director makes the Workflow call and answers launched
    const upd = ctx.call('plan/planned', updatePhaseOps(ctx, 'planned'))
    if (upd === PENDING) return false
    const rep = plannedReport(ctx, 'make the Workflow call, then answer launched taskId=<id> runId=<id> scriptPath=<path>')
    ctx.report('plan/report-planned', 'planned', rep.text)
    const hp = ctx.file('plan/handoff')
    if (ctx.read(hp) === undefined) ctx.emit({ kind: 'workflow', handoff: 'director', name: WORKFLOW, args: ctx.doc.args, saveAs: hp })
    const w = ctx.ask('plan/launched-wait', ['launched', 'stop'])
    if (w === PENDING) return false
    if (w.word === 'stop') return closeWith(ctx, 'plan/close-stop', 'cancelled', 'stopped before launch')
    const keys = launchedKeys(w.text)
    ctx.state.taskId = keys.taskId || null
    ctx.state.wfRunId = keys.runId || null
    ctx.state.wfScriptPath = keys.scriptPath || null
    const up2 = ctx.call('plan/launched', updatePhaseOps(ctx, 'launched'))
    if (up2 === PENDING) return false
    ctx.state.phase = 'launched'
    P.launchDone = true
    return { handoff: true }
  }
  // Method B: planned now, launched on the first dispatch round; a background agent with needs waits for approval
  const upd = ctx.call('plan/planned', updatePhaseOps(ctx, 'planned'))
  if (upd === PENDING) return false
  const rep = plannedReport(ctx)
  ctx.report('plan/report-planned', 'planned', rep.text)
  if (background && rep.needs) {
    const w = ctx.ask('plan/approved-wait', ['approved', 'stop'])
    if (w === PENDING) return false
    if (w.word === 'stop') return closeWith(ctx, 'plan/close-stop', 'cancelled', 'stopped before launch')
  }
  P.launchDone = true
  P.kind = 'b-loop'
  return true
}

// ---------------------------------------------------------------------------------------
// Method B: the dispatch loop (method-b.md steps 1-6)
// ---------------------------------------------------------------------------------------

function tokenFilesOf(ctx) {
  const files = [ctx.runToken]
  for (const item of ctx.plan.items) for (const s of item.stages) {
    const f = ctx.core.seatTokenFile(ctx.plan, item, s)
    if (f && !files.includes(f)) files.push(f)
  }
  return files
}

function agentOf(ctx, d, fallback) {
  const model = d.model
  const effort = d.effort
  return {
    subagent_type: fallback ? 'general-purpose' : d.agentType || 'general-purpose',
    model, effort, description: `${d.seat}:${d.item} [${model}/${effort}]`,
    prompt: prompt(ctx.core, ctx.doc, ctx.state, d.item, d.seat),
  }
}

function emitDispatch(ctx, name, agent, extra = {}) {
  const path = ctx.file(name)
  if (ctx.read(path) !== undefined) return
  ctx.emit({ kind: 'dispatch', agent, background: ctx.executor.kind !== 'user-session', redactTokenFiles: tokenFilesOf(ctx), saveAs: path, ...extra })
}

function stopStage(ctx, key, reason) {
  ctx.state.stages[key] = { ...(ctx.state.stages[key] || {}), status: 'stopped', reason }
}

/** One dispatched stage's answer through stage-result; -> true when the stage left flight. */
function collectStage(ctx, key) {
  const P = ctx.pr
  const entry = ctx.state.stages[key]
  const [short, seat] = key.split(':')
  const b = P.b.stages[key] || {}
  const name = `plan/b/${short}.${seat}.a${entry.dispatches}`
  const ans = ctx.read(ctx.file(name))
  if (ans === undefined) {
    if (b.agent) emitDispatch(ctx, name, b.agent)
    return false
  }
  // unknown agent type: once more as general-purpose, recorded as a fallback
  const failed = ans && (ans.ok === false || ans.error) ? (ans.error || {}) : null
  if (failed && failed.code === 'unknown_agent_type') {
    const fb = `${name}.fallback`
    const again = ctx.read(ctx.file(fb))
    b.fallback = true
    P.b.stages[key] = b
    if (again === undefined) {
      emitDispatch(ctx, fb, { ...b.agent, subagent_type: 'general-purpose' })
      return false
    }
    return finishStage(ctx, key, again, name)
  }
  return finishStage(ctx, key, ans, name)
}

function finishStage(ctx, key, ans, name) {
  const P = ctx.pr
  const [short, seat] = key.split(':')
  const b = P.b.stages[key] || {}
  // the executor already wrote each token file's value as [redacted-token] (redactTokenFiles): no token reaches here
  const opts = { agentTypeUsed: b.fallback ? (b.agent && b.agent.subagent_type) || null : null, agentTypeFallback: !!b.fallback, knownTokens: [] }
  const textOf = (a) => (a && a.ok !== false && typeof a.text === 'string' ? a.text : '')
  let res = stageResult(ctx.core, ctx.doc, ctx.state, short, seat, textOf(ans), opts)
  if (res.status === 'retry') {
    const agentId = ans && typeof ans.agentId === 'string' && ans.agentId ? ans.agentId : null
    if (!agentId) {
      stopStage(ctx, key, 'invalid envelope')
      return true
    }
    const sendName = `${name}.send`
    const sent = ctx.read(ctx.file(sendName))
    if (sent === undefined) {
      // the retry state is kept only once the re-emitted envelope arrives
      ctx.emit({
        kind: 'dispatch', sendTo: agentId,
        message: `${res.reason}. Re-emit only the envelope JSON as your final message, nothing else.`,
        saveAs: ctx.file(sendName),
      })
      return false
    }
    if (sent.ok === false) {
      stopStage(ctx, key, 'invalid envelope')
      return true
    }
    res = stageResult(ctx.core, ctx.doc, res.state, short, seat, textOf(sent), opts)
    if (res.status === 'retry') {
      ctx.state.stages = res.state.stages
      stopStage(ctx, key, 'invalid envelope')
      return true
    }
  }
  ctx.state.stages = res.state.stages
  ctx.state.outs = res.state.outs
  if (res.status === 'stopped' && /awaiting_decision|run_paused/.test(String(res.reason || ''))) {
    const event = /run_paused/.test(String(res.reason)) ? 'paused' : 'decision'
    ctx.report(`plan/b/report-${short}.${seat}`, event, reportBlock(ctx.doc, { event, needs: `${seat}:${short} stopped ${res.reason}` }))
  }
  if (seat === 'declarations-extractor') {
    const scan = scanReport(ctx.core, textOf(ans))
    if (scan.hits.length > 0) friction(ctx, `declarations scan ${short}: ${scan.hits.length} hit(s) (${[...new Set(scan.hits.map((h) => h.word))].join(', ')})`)
  }
  return true
}

/** The Method B loop: collect, then the next round's assign, adoption and one dispatch batch. -> handoff at complete. */
function stageBLoop(ctx) {
  const P = ctx.pr
  if (ctx.doc.meta.method !== 'B') return true
  P.b = P.b || { round: 0, stages: {} }
  if (ctx.state.phase !== 'launched') {
    const upd = ctx.call('plan/b-launched', updatePhaseOps(ctx, 'launched'))
    if (upd === PENDING) return false
    const e = firstError(upd)
    if (e && e.code === 'run_paused') return done(ctx, reportBlock(ctx.doc, { event: 'paused', paused: upd }))
    ctx.state.phase = 'launched'
  }
  // a resumed run re-assigns and re-dispatches every stage that was in flight with no answer saved
  if (P.resetFlight) {
    for (const [key, entry] of Object.entries(ctx.state.stages || {})) {
      if (entry && entry.status === 'dispatched') {
        const [short, seat] = key.split(':')
        if (ctx.read(ctx.file(`plan/b/${short}.${seat}.a${entry.dispatches}`)) === undefined) ctx.state.stages[key] = { ...entry, status: undefined }
      }
    }
    P.resetFlight = false
  }
  let waiting = false
  for (const [key, entry] of Object.entries(ctx.state.stages || {})) {
    if (entry && (entry.status === 'dispatched' || entry.status === 'retry-pending')) if (!collectStage(ctx, key)) waiting = true
  }
  if (waiting) return false
  for (;;) {
    if (!P.b.cur) {
      const nx = next(ctx.core, ctx.doc, ctx.state)
      if (nx.complete) {
        P.kind = 'done'
        return { handoff: true }
      }
      if (nx.dispatch.length === 0) return stopWith(ctx, `nothing to dispatch and nothing in flight: ${nx.waiting.map((w) => `${w.seat}:${w.item} on ${w.on}`).join('; ') || 'no stage ready'}`)
      P.b.cur = { n: P.b.round, entries: nx.dispatch }
      P.b.round += 1
    }
    const cur = P.b.cur
    const tag = `b${cur.n}/`
    const stageOf = (d) => findItem(ctx.plan, d.item).stages.find((s) => s.seat === d.seat)
    const schema = cur.entries.filter((d) => !stageOf(d).inserted)
    const assigned = new Set(cur.entries.filter((d) => stageOf(d).inserted).map((d) => `${d.item}:${d.seat}`))
    if (schema.length > 0) {
      const rs = schema.map((d) => runOps(ctx.core, ctx.doc, { phase: 'assign', item: d.item, seat: d.seat }))
      const r = { tool: 'runs_write', ops: rs.map((x) => x.ops[0]), tokenFiles: rs.map((x) => x.tokenFiles[0]) }
      const ans = ctx.call(`plan/${tag}assign`, runTokenCall(ctx, { tool: r.tool, ops: r.ops, tokenOut: assignTokenOut(r) }))
      if (ans === PENDING) return false
      const top = callError(ans)
      for (let i = 0; i < schema.length; i += 1) {
        const d = schema[i]
        const e = top || elementError(elementsOf(ans)[i])
        if (!e) assigned.add(`${d.item}:${d.seat}`)
        else if (e.code === 'run_paused') {
          ctx.report('plan/b/report-paused', 'paused', reportBlock(ctx.doc, { event: 'paused', paused: ans }))
          return done(ctx, reportBlock(ctx.doc, { event: 'paused', paused: ans }))
        } else if (e.code !== 'run_at_capacity') stopStage(ctx, `${d.item}:${d.seat}`, `assign ${e.code || 'failed'}`)
      }
    }
    const planners = cur.entries.filter((d) => assigned.has(`${d.item}:${d.seat}`) && stageOf(d).output === 'planner-v1').map((d) => findItem(ctx.plan, d.item))
    if (planners.length > 0 && !adoptNotes(ctx, planners, tag)) return false
    const go = cur.entries.filter((d) => assigned.has(`${d.item}:${d.seat}`) && !((P.adoptFailed || {})[d.item] && stageOf(d).output === 'planner-v1'))
    for (const d of cur.entries) if ((P.adoptFailed || {})[d.item] && stageOf(d).output === 'planner-v1') stopStage(ctx, `${d.item}:${d.seat}`, `adopt-notes ${P.adoptFailed[d.item]}`)
    for (const d of go) {
      const key = `${d.item}:${d.seat}`
      const n = ((ctx.state.stages[key] || {}).dispatches || 0) + 1
      const agent = agentOf(ctx, d, false)
      ctx.state.stages[key] = { ...(ctx.state.stages[key] || {}), status: 'dispatched', dispatches: n }
      P.b.stages[key] = { agent, agentType: d.agentType || null }
      emitDispatch(ctx, `plan/b/${d.item}.${d.seat}.a${n}`, agent)
    }
    P.b.cur = null
    if (go.length > 0) return false
    // every entry was held (run_at_capacity) or stopped: with nothing in flight, the next round goes at once
  }
}

// ---------------------------------------------------------------------------------------
// Resume, entered from F7 in the run folder
// ---------------------------------------------------------------------------------------

/** Dirty worktrees with no `[<short>]` seat commit: the refs/wip snapshot, one git action per batch. */
function stageWip(ctx) {
  const P = ctx.pr
  if (P.wipDone) return true
  if (!P.wip) {
    P.wip = []
    const base = ctx.doc.args.baseSha
    for (const item of ctx.plan.items) {
      const wt = item.worktree
      const st = ctx.io.git(wt, ['status', '--porcelain'])
      if (!st || st.status !== 0 || String(st.stdout || '').trim() === '') continue
      const log = ctx.io.git(wt, ['log', '--format=%s%x1f%b%x1e', base ? `${base}..HEAD` : 'HEAD'])
      const seatCommit = String((log && log.stdout) || '').split('\x1e').some((c) => c.includes(`[${item.short}]`) && /(^|\n)Seat: \S/.test(c.split('\x1f')[1] || ''))
      if (!seatCommit) P.wip.push({ short: item.short, wt, step: 0 })
    }
  }
  for (const w of P.wip) {
    const index = `${ctx.runDir}/step/plan/wip-${w.short}.index`
    const env = { GIT_INDEX_FILE: index }
    const steps = [
      { argv: ['-C', w.wt, 'read-tree', 'HEAD'], env },
      { argv: ['-C', w.wt, 'add', '-A'], env },
      { argv: ['-C', w.wt, 'write-tree'], env },
    ]
    while (w.step < 5) {
      const name = `plan/wip-${w.short}-${w.step}`
      const ans = ctx.read(ctx.file(name))
      if (ans === undefined) {
        let action
        if (w.step < 3) action = steps[w.step]
        else if (w.step === 3) action = { argv: ['-C', w.wt, 'commit-tree', String(w.tree), '-p', 'HEAD', '-m', `wip ${w.short}: interrupted attempt`] }
        else action = { argv: ['-C', w.wt, 'update-ref', `refs/wip/${w.short}`, String(w.commit)] }
        ctx.emit({ kind: 'git', ...action, saveAs: ctx.file(name) })
        return false
      }
      if (Number.isInteger(ans.status) && ans.status !== 0) {
        friction(ctx, `refs/wip/${w.short} snapshot failed at step ${w.step}`)
        w.step = 5
        break
      }
      if (w.step === 2) w.tree = String(ans.stdout || '').trim()
      if (w.step === 3) w.commit = String(ans.stdout || '').trim()
      w.step += 1
    }
  }
  P.wipDone = true
  return true
}

/** Method A resume: re-assign the stalled seats and the seats whose token file is missing. */
function stageReassign(ctx) {
  const P = ctx.pr
  if (P.reassignDone) return true
  const stalled = ((P.resume && P.resume.frontier && P.resume.frontier.inFlight) || []).filter((r) => r && r.stalled)
  if (!P.reassignWant) P.reassignWant = seatsWanting(ctx, stalled)
  if (P.reassignWant.length > 0) {
    const ans = assignSeatsCall(ctx, 'plan/reassign', P.reassignWant)
    if (ans === PENDING) return false
    const e = firstError(ans)
    if (e && e.code === 'run_paused') return done(ctx, reportBlock(ctx.doc, { event: 'paused', paused: ans }))
    if (e) friction(ctx, `re-assign ${e.code || 'failed'}`)
  }
  P.reassignDone = true
  return true
}

/** The resume row of the run's phase. -> the stage outcome. */
function stageResume(ctx) {
  const P = ctx.pr
  if (P.kind !== 'resume') return true
  const phase = ctx.state.phase || 'planned'
  const method = ctx.doc.meta && ctx.doc.meta.method === 'B' ? 'B' : 'A'
  if (!P.resumeChecked) {
    // a paused run is surfaced first: its pause decision is a director's or a human's
    const view = (P.resume && P.resume.view) || {}
    const run = view.run && typeof view.run === 'object' ? view.run : view
    if (run.status === 'paused') {
      const text = reportBlock(ctx.doc, { event: 'paused', run: view })
      ctx.report('plan/report-paused', 'paused', text)
      return done(ctx, text)
    }
    // a missing run token is reissued (director profile) before the run goes on; an executor without reissue reports it
    if (!ctx.io.exists(ctx.runToken)) {
      if (!ctx.executor.reissue) return stopWith(ctx, `reissue run token ${String(ctx.doc.args.serverRunId).slice(0, 8)}, then re-enter`, 'decision')
      const ans = ctx.call('plan/reissue', {
        tool: 'runs_write', ops: [{ op: 'reissue', runId: ctx.doc.args.serverRunId }], profile: 'director',
        tokenOut: [{ path: ctx.runToken, field: 'data.results.0.orchestratorToken' }],
      })
      if (ans === PENDING) return false
      if (firstError(ans)) return stopWith(ctx, `reissue run token ${String(ctx.doc.args.serverRunId).slice(0, 8)} by hand: the reissue failed ${firstError(ans).code || 'failed'}, then re-enter`, 'decision')
    }
    P.resumeChecked = true
  }
  // a member whose decision is answered is resumed under the run token and its ruling carried
  if (!stageDecisions(ctx)) return false
  if (phase === 'planned') {
    if (!P.validated) {
      const v = validatePlanDoc(ctx.doc, null)
      if (!v.ok) return done(ctx, `run-wave: plan ${ctx.doc.args.runId} no longer validates: ${v.errors.join('; ')}`)
      P.validated = true
    }
    // the parent check and the pointer's parent= rewrite, then Step 5a: the late carry-ins, Checkpoint 1 and the
    // worktrees came before the open; the pre-entered advance runs on the items' live roles
    P.kind = 'launch'
    P.planResume = true
    P.lateDone = true
    P.checkpointDone = true
    P.worktreesDone = true
    return true
  }
  if (phase === 'launched' && method === 'B') {
    if (!stageWip(ctx)) return false
    P.kind = 'b-loop'
    P.resetFlight = true
    P.launchDone = true
    return true
  }
  if (phase === 'launched') {
    const keys = { taskId: ctx.state.taskId || null, wfRunId: ctx.state.wfRunId || null, wfScriptPath: ctx.state.wfScriptPath || null }
    const status = ctx.decide('plan/workflow-status', 'workflow-status', { runId: ctx.doc.args.runId, ...keys })
    if (status === PENDING) return false
    if (status === BAD) return stopWith(ctx, 'the workflow status judgement was invalid twice')
    if (status.status === 'running') {
      P.kind = 'done'
      return { handoff: true }
    }
    if (!keys.wfRunId || !keys.wfScriptPath) return closeWith(ctx, 'plan/close-abandoned', 'abandoned', `the Workflow run of ${ctx.doc.args.runId} is gone with no resume keys: re-plan the target`)
    // the relaunch is a Workflow call this executor must make (a director's guard denies a resume): without the tool, stop with the keys kept
    if (!ctx.executor.workflow) return stopWith(ctx, `the Workflow run of ${ctx.doc.args.runId} is gone and this executor lacks the Workflow tool: re-enter on this run folder from a session that has it, which relaunches it from state.wfRunId`)
    if (!stageWip(ctx)) return false
    if (!stageReassign(ctx)) return false
    const path = ctx.file('plan/workflow-resume')
    const wf = ctx.read(path)
    if (wf === undefined) {
      const action = { kind: 'workflow', resume: { scriptPath: keys.wfScriptPath, resumeFromRunId: keys.wfRunId }, saveAs: path }
      if (keys.taskId) action.stopTask = keys.taskId
      ctx.emit(action)
      return false
    }
    const d = isObj(wf.data) ? { ...wf, ...wf.data } : wf
    if (d.taskId) ctx.state.taskId = d.taskId
    if (d.runId) ctx.state.wfRunId = d.runId
    if (d.scriptPath) ctx.state.wfScriptPath = d.scriptPath
    P.kind = 'done'
    return { handoff: true }
  }
  // notified, post-run, review: post-run re-emits what is pending
  P.kind = 'done'
  return { handoff: true }
}

const RUN_STAGES = [
  ['resume', stageResume],
  ['late-carry-ins', (ctx) => (ctx.pr.kind === 'launch' ? stageLateCarryIns(ctx) : true)],
  ['checkpoint', (ctx) => (ctx.pr.kind === 'launch' ? stageCheckpoint(ctx) : true)],
  ['worktrees', (ctx) => (ctx.pr.kind === 'launch' ? stageWorktrees(ctx) : true)],
  ['open', (ctx) => (ctx.pr.kind === 'launch' ? stageOpen(ctx) : true)],
  ['pointer', (ctx) => (ctx.pr.kind === 'launch' ? stagePointer(ctx) : true)],
  ['pre-entered', (ctx) => (ctx.pr.kind === 'launch' ? stagePreEntered(ctx) : true)],
  ['assign', (ctx) => (ctx.pr.kind === 'launch' ? stageAssignA(ctx) : true)],
  ['adopt', (ctx) => (ctx.pr.kind === 'launch' ? stageAdoptA(ctx) : true)],
  ['launch', (ctx) => (ctx.pr.kind === 'launch' ? stageLaunch(ctx) : true)],
  ['b-loop', (ctx) => (ctx.pr.kind === 'b-loop' ? stageBLoop(ctx) : true)],
]

// ---------------------------------------------------------------------------------------
// The driver
// ---------------------------------------------------------------------------------------

/**
 * One planning entry over the sequence record `state.planning` of folder `dir`.
 * -> {out, dir, state, files, preRemoveDirs} for a batch, {handoff: {dir, doc, state, files}} for post-run.
 */
function drive(env) {
  const { io, executor, deps } = env
  let { dir, doc, state, results, files = [], preRemoveDirs = [], noResult } = env
  for (let hop = 0; hop < 4; hop += 1) {
    const seq = state.planning
    const core = doc ? io.loadCore() : null
    const plan = doc ? resolvePlan(core, doc).plan : null
    let justAnswered = []
    if (results !== undefined) {
      checkResults(results, seq.pending)
      results.forEach((r, i) => {
        const a = seq.pending[i]
        if (!r.ok && a.saveAs && typeof io.readText(a.saveAs) !== 'string') seq.failed[a.saveAs] = r.error || { code: 'action_failed' }
      })
      justAnswered = seq.pending
      if (seq.pending.some((a) => a.kind === 'wait')) state.turns += 1
    } else if (noResult) {
      state.turns += 1
      if (seq.pending.length > 0) {
        const absent = seq.pending.filter((a) => a.saveAs && typeof io.readText(a.saveAs) !== 'string')
        if (absent.length > 0) {
          seq.pending = absent
          return { out: { actions: absent }, dir, state, files, preRemoveDirs }
        }
        justAnswered = seq.pending
      }
    }
    for (const a of seq.pending) {
      if (!a.saveAs) continue
      const text = io.readText(a.saveAs)
      if (typeof text !== 'string') continue
      const hit = findTokenKey(parseJsonText(text))
      if (hit) throw refused(`saved answer ${a.saveAs} still holds a token key at ${hit}`)
    }
    const ctx = makeCtx({ io, runDir: dir, doc, core, plan, state, executor, justAnswered, seq, decide: deps.decide })
    ctx.result = null
    if (seq.gen) {
      // Method B's dispatch answers (plan/b/) stay shared across generations: a resume collects them
      const base = ctx.file
      ctx.file = (name) => base(name.startsWith('plan/') && !name.startsWith('plan/b/') ? `plan/g${seq.gen}/${name.slice(5)}` : name)
    }
    ctx.helper = (name, argv) => {
      const path = ctx.file(name)
      const ans = ctx.read(path)
      if (ans !== undefined) {
        return { ...ans, exit: exitOf(ans) }
      }
      return ctx.emit({ kind: 'helper', script: HELPER, argv, saveAs: path })
    }
    let outcome = null
    try {
      const stages = doc ? RUN_STAGES : PRE_STAGES
      for (const [id, fn] of stages) {
        if (seq.done.includes(id)) continue
        const r = fn(ctx)
        if (r === true) {
          seq.done.push(id)
          continue
        }
        if (r && typeof r === 'object') {
          if (!r.handoff) seq.done.push(id)
          outcome = r
        }
        break
      }
    } catch (e) {
      if (!(e instanceof TokenLost)) throw e
      // the run token was refused: a person reissues it on the director profile, then re-enters (resume)
      ctx.actions = []
      const needs = `reissue run token ${String((doc && doc.args.serverRunId) || '').slice(0, 8)}, then re-enter`
      const text = doc ? reportBlock(doc, { event: 'decision', needs }) : `run-wave: ${needs}`
      if (doc) ctx.report('plan/report-token-lost', 'decision', text)
      done(ctx, text)
    }
    files = files.concat(ctx.files)
    if (ctx.doc !== doc) doc = ctx.doc
    if (outcome && outcome.moved) {
      const m = outcome.moved
      // the pre folder only names the run folder from now on
      const preState = { contract: STATE_CONTRACT, phase: 'moved', run: m.dir, turns: state.turns }
      files.push({ path: `${dir}/state.json`, text: JSON.stringify(preState) })
      let next = m.state
      if (!m.fresh) {
        next = JSON.parse(JSON.stringify(m.state))
        next.contract = next.contract || STATE_CONTRACT
        next.runId = next.runId || m.doc.args.runId
        next.turns = Number.isInteger(next.turns) ? next.turns : 0
        const earlier = (m.state.planning && m.state.planning.friction) || []
        // a new generation: answers an earlier resume of this run saved under plan/ are not read again
        const gen = ((m.state.planning && m.state.planning.gen) || 0) + 1
        next.planning = freshSeq({ kind: 'resume', gen, request: state.planning.request, rootId: state.planning.rootId, now: state.planning.now, friction: [...earlier, ...seq.friction.filter((f) => !earlier.includes(f))], resume: m.resume, from: dir })
      }
      dir = m.dir
      doc = m.doc
      state = next
      results = undefined
      noResult = false
      continue
    }
    if (outcome && outcome.handoff) {
      state.planning = { ...seq, pending: [], finished: true }
      return { handoff: { dir, doc, state, files } }
    }
    let actions = ctx.actions
    if (actions.length === 0 && !seq.finished) throw refused('step: nothing to do and the planning sequence is not finished')
    const first = actions.findIndex((a) => TERMINAL_KINDS.has(a.kind))
    if (first !== -1) actions = actions.filter((a) => !TERMINAL_KINDS.has(a.kind)).concat([actions[first]])
    seq.seq += 1
    actions = actions.map((a, i) => ({ id: `${seq.seq}.${i}`, ...a }))
    seq.pending = actions.some((a) => a.kind === 'done') ? [] : actions
    return { out: { actions }, dir, state, files, preRemoveDirs }
  }
  throw refused('step: the planning sequence moved too often in one entry')
}

/** step --start: a fresh pre folder for the request's target, then the first planning batch. */
export function startPlanning(argv, io, executor, deps) {
  const reqPath = flagValue(argv, '--start')
  const request = readJsonFile(io, reqPath, '--start')
  if (request === undefined) throw invalid(`step: --start ${reqPath} could not be read`)
  const problem = validateRequest(request)
  if (problem) throw invalid(`step: request ${problem}`)
  if (executor.skills.length === 0) throw invalid('step: executor skills must list the skills this session can load')
  const pre = `${normDir(request.scratchpad)}/run-wave/pre-${preKey(request.target)}`
  const now = flagValue(argv, '--now') || io.now()
  const state = { contract: STATE_CONTRACT, phase: 'planning', turns: 1, planning: freshSeq({ request, now }) }
  // the earlier answers under <pre>/step/ are cleared before this entry's writes, so this entry reads none of them
  const stale = `${pre}/step/`
  const freshIo = { ...io, readText: (p) => (normDir(p).startsWith(stale) ? null : io.readText(p)) }
  return drive({ io: freshIo, executor, deps, dir: pre, doc: null, state, results: undefined, noResult: false, preRemoveDirs: [`${pre}/step`] })
}

/** step --run on a pre folder, or on a run folder whose planning record is not finished. */
export function continuePlanning({ argv, io, executor, deps, dir, state, doc, results }) {
  if (state.phase === 'moved') return { out: { actions: [] }, dir: normDir(state.run), state: null, files: [], preRemoveDirs: [], moved: true }
  const st = JSON.parse(JSON.stringify(state))
  st.turns = Number.isInteger(st.turns) ? st.turns : 0
  if (!st.planning) st.planning = freshSeq({ kind: doc && doc.args.serverRunId ? (doc.meta && doc.meta.method === 'B' ? 'b-loop' : 'launch') : 'launch', from: dir })
  const seq = st.planning
  seq.failed = seq.failed || {}
  seq.retries = seq.retries || {}
  seq.friction = seq.friction || []
  if (flagValue(argv, '--now') && !seq.now) seq.now = flagValue(argv, '--now')
  // a bound plan entered at planned skips what Steps 3-5 already did
  if (doc && doc.args.serverRunId && seq.kind === 'launch' && !seq.request) Object.assign(seq, { checkpointDone: true, worktreesDone: true, pointerDone: true, preEnteredDone: true, lateDone: true })
  return drive({ io, executor, deps, dir, doc, state: st, results, noResult: results === undefined })
}
