// Coverage for item 003298a6 (run-planner `step`, contract run-wave/step-v1, post-run first).
// Scenario ids S1-S17 and the probes match the item's frozen `test-plan` note; S18 was dropped by the plan
// (moved to ffb4fb7d) and has no test here.
//
// BLIND test author (this header covers only the 003298a6 scenarios above the 4d338a11 banner: S1-S17, the probes,
// FC1-FC7 and O12; commits 7e3b08a7e and 172364ea2): no production source (scripts/run-planner.mjs,
// scripts/lib/run-step.mjs, scripts/run-exec-lib.mjs, scripts/run-planner-lib.mjs) was opened by any tool. Oracles are
// design/orchestrator-design.md (removed; in git history) "The `step` contract" (D), post-run.md at 276871f31 (P), the task-scope
// items (T) and the existing tests/fixtures named in the test-manifest. Every expected value is a literal
// derived from those, never from running the code under test.
//
// The tests drive the real CLI (`run-planner.mjs step --run <dir> --executor <file> [--result <file>]`) by
// spawnSync over a run folder built from scripts/tests/fixtures/run-planner/independent-two.json, through a
// small executor simulator (`Executor` below) that carries out each action the way the design says an
// executor does: it saves every answer at the action's saveAs, writes tokenOut values to their files, and
// answers with one `{id, ok}` per action in batch order.

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadWaveCore } from '../lib/wave-core.mjs'
import { initState, next, stageResult, resultFromState } from '../run-exec-lib.mjs'
import { sessionTrackingClean } from '../../hooks/lib/parsed-formats.mjs'
import { retroMetrics } from '../lib/retro-metrics.mjs'
import {
  STEP_CONTRACT, EXECUTOR_CONTRACT, EXECUTOR_KINDS, DECIDE_KINDS, DECIDE_SCHEMAS, findTokenKey, liveOwedOpen,
  checkDecide, mergeProvenanceBody, declaredPlannerOf,
} from '../lib/run-step.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = join(HERE, '..', '..')
const CLI = join(PLUGIN_ROOT, 'scripts', 'run-planner.mjs')
const FIXTURES = join(HERE, 'fixtures', 'run-planner')
const NOW = '2026-09-28T12:00:00Z'
const SERVER_RUN = '8f14e45f-ceea-4672-8a3e-5e8f4a9b7c10'
const A = 'aaaaaaaa-1111-4111-8111-111111111111'
const B = 'bbbbbbbb-2222-4222-8222-222222222222'
const SHA_B = 'b'.repeat(40)
const BS = String.fromCharCode(92)

// Every temp dir a fixture makes is removed when the file's tests end (a81f3b63 AC10).
const TMP_DIRS = []
const tmpDir = (prefix) => { const d = mkdtempSync(join(tmpdir(), prefix)); TMP_DIRS.push(d); return d }
after(() => { for (const d of TMP_DIRS) rmSync(d, { recursive: true, force: true, maxRetries: 5 }) })

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

const norm = (p) => String(p).split(BS).join('/').toLowerCase()
const isTool = (a, name) => a.kind === 'call' && new RegExp(name + '$').test(String(a.tool || ''))
const opsOf = (a) => (Array.isArray(a.ops) ? a.ops : (a.args && Array.isArray(a.args.ops) ? a.args.ops : []))
const hasOp = (a, tool, op) => isTool(a, tool) && opsOf(a).some((o) => o.op === op)
const opOf = (a, op) => opsOf(a).find((o) => o.op === op)
function collect(value, pred, out = []) {
  if (Array.isArray(value)) value.forEach((v) => collect(v, pred, out))
  else if (value && typeof value === 'object') {
    if (pred(value)) out.push(value)
    Object.values(value).forEach((v) => collect(v, pred, out))
  }
  return out
}
const transitionsOf = (a) => collect(a, (o) => typeof o.trigger === 'string')
const kindsOf = (batch) => batch.map((a) => a.kind)
const isFinal = (a) => a.kind === 'decide' || a.kind === 'wait' || a.kind === 'done'

function planFor(dir, { method = 'B', mutate, fixture = 'independent-two.json' } = {}) {
  const sp = join(dir, 'sp')
  const draft = join(dir, 'draft.json')
  let r = spawnSync(process.execPath, [CLI, 'plan', '--in', join(FIXTURES, fixture), '--now', NOW, '--scratchpad', sp, '--method', method, '--out', draft], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  r = spawnSync(process.execPath, [CLI, 'bind-run', '--in', draft, '--server-run', SERVER_RUN], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  const bound = JSON.parse(r.stdout)
  if (mutate) mutate(bound)
  const runDir = bound.args.project.scratchDir
  mkdirSync(runDir, { recursive: true })
  writeFileSync(join(runDir, 'plan.json'), JSON.stringify(bound))
  return { bound, runDir }
}

// ---- stage envelopes as in run-ops.test.mjs AC12 (implementer-v1 / planner-v1) ----
function envelope(output, extra = {}) {
  return {
    status: 'done', reason: 'ok', notes: [], commits: { pre: '', post: '' }, files: [],
    modelReported: 'fake', entry: { applied: true, newRole: 'work' }, output, ...extra,
  }
}
function plannerOut({ sweep = [], redProofShape = 'none', short = 'x', mainFiles } = {}) {
  return {
    proceed: true, blockReason: 'none', diagnosisCorrections: 'none', defectClassSiblings: 'none',
    decisions: 'none', missingApiOrSeam: 'none', testPlanStatus: 'none',
    mainFiles: mainFiles || [`src/${short}.js`], docFiles: [], testFiles: [], existingTestEdits: [], redProofShape, sweep,
  }
}
function implementerOut() {
  return {
    mainFilesChanged: [], docFilesChanged: [], verify: [], failingExistingTests: [],
    preExistingFailures: [], publicSurface: 'none', deviations: 'none',
  }
}

// A Method B run whose execution half is complete (every stage done), state phase `launched`.
function completedMethodB(bound, { commitsB = false, sweepA = [], sweepB = [], shape = 'none', postB, mainFiles, declarations } = {}) {
  const core = loadWaveCore()
  let state = initState(bound, 'B')
  for (let i = 0; i < 20; i += 1) {
    const r = next(core, bound, state)
    if (r.complete) break
    for (const d of r.dispatch) {
      const stage = bound.args.items.find((it) => it.short === d.item).stages.find((st) => st.seat === d.seat)
      const out = d.seat === 'declarations-extractor' ? { declarations: declarations === undefined ? 'none' : declarations, harnessPointers: 'none', gaps: 'none' }
        : d.seat === 'test-author' && stage.output === 'independent-author-v1' ? { returnLine: 'none', testFiles: [], scenariosCovered: 'none', manifestScenarios: [], verify: [], redAuthorTests: [], missingDeclaration: 'none', breachDisclosure: 'none' }
        : d.seat === 'planner' ? plannerOut({ sweep: d.item === 'aaaaaaaa' ? sweepA : (d.item === 'bbbbbbbb' ? sweepB : []), redProofShape: shape, short: d.item, mainFiles: mainFiles && mainFiles[d.item] }) : implementerOut()
      const extra = { notes: stage.notes.map((key) => ({ key })) }
      if (commitsB && d.item === 'bbbbbbbb' && d.seat === 'implementer') extra.commits = { pre: '', post: postB || SHA_B }
      const res = stageResult(core, bound, state, d.item, d.seat, JSON.stringify(envelope(out, extra)))
      assert.equal(res.status, 'done', `${d.seat}:${d.item} -> ${res.status}/${res.reason}`)
      state = res.state
    }
  }
  assert.equal(next(core, bound, state).complete, true)
  assert.equal(resultFromState(core, bound, state).started, true)
  return state
}

// The schema shape where the orchestrator owns session-tracking (so step writes it and decides its closure lines).
const ORCH_OWNS_TRACKING = (b) => b.args.items.forEach((it) => {
  it.orchestratorNotes = ['session-tracking']
  it.stages.find((st) => st.seat === 'implementer').notes = []
})

// Runs git in a throwaway repo and returns the repo's HEAD after the command.
function gitIn(dir, args) {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' })
  assert.equal(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr)
  const h = spawnSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' })
  return h.status === 0 ? h.stdout.trim() : ''
}

const EXECUTOR = { contract: 'run-wave/executor-v1', kind: 'user-session', workflow: false, reissue: true, reportTo: 'main', skills: [] }

// ---------------------------------------------------------------------------------------------
// The executor simulator
// ---------------------------------------------------------------------------------------------

class Executor {
  constructor(opts = {}) {
    // answer queues are consumed per executor, so a setup object shared by several executors stays whole
    this.opts = { ...opts }
    for (const k of ['reviewOutcomes', 'observationFixes']) if (Array.isArray(opts[k])) this.opts[k] = [...opts[k]]
    this.dir = tmpDir('run-step-')
    const method = opts.method || 'B'
    let mutate = opts.mutatePlan
    if (opts.testAuthorStage) {
      // item aaaaaaaa gets a full copy of its implementer stage under seat test-author (dispatch, contract and notes kept)
      const inner = mutate
      mutate = (b) => {
        if (inner) inner(b)
        const it = b.args.items.find((i) => i.short === 'aaaaaaaa')
        const copy = { ...JSON.parse(JSON.stringify(it.stages.find((st) => st.seat === 'implementer'))), seat: 'test-author' }
        delete copy.enters
        delete copy.implicitOwner
        it.stages.push(copy)
      }
    }
    if (opts.orchLaneless || opts.orchWorkNotes) {
      // f92c1dce: the keys the stub schema gives the orchestrator are in the item's planned orchestratorNotes
      const inner = mutate
      mutate = (b) => {
        if (inner) inner(b)
        for (const it of b.args.items) {
          const keys = [...((opts.orchLaneless || []).includes(it.short) ? ['merge-check'] : []), ...((opts.orchWorkNotes || {})[it.short] || [])]
          if (keys.length > 0) it.orchestratorNotes = [...(it.orchestratorNotes || []), ...keys]
        }
      }
    }
    if (opts.headRepo) {
      // every item's worktree is one real git repo the test controls; `this.heads` lists its HEADs in order
      this.repo = join(this.dir, 'repo')
      mkdirSync(this.repo, { recursive: true })
      gitIn(this.repo, ['init', '-q'])
      this.heads = [gitIn(this.repo, ['commit', '--allow-empty', '-q', '-m', 'base'])]
      const inner = mutate
      mutate = (b) => {
        b.args.items.forEach((it) => { it.worktree = this.repo })
        if (opts.baseFromRepo) b.args.baseSha = this.heads[0]
        if (inner) inner(b)
      }
    }
    const { bound, runDir } = planFor(this.dir, { method, mutate, fixture: opts.fixture })
    this.bound = bound
    this.runDir = runDir
    this.executorPath = join(this.dir, 'executor.json')
    this.executor = { ...EXECUTOR, ...(opts.executor || {}) }
    writeFileSync(this.executorPath, JSON.stringify(this.executor))
    if (method === 'B') {
      // opts.commitB(repo) -> the sha of a commit item bbbbbbbb's implementer made (made before its stage result is built)
      const state = completedMethodB(bound, opts.commitB ? { ...opts, commitsB: true, postB: opts.commitB(this.repo) } : opts)
      writeFileSync(join(runDir, 'state.json'), JSON.stringify({ ...state, phase: 'launched' }))
    } else {
      writeFileSync(join(runDir, 'state.json'), JSON.stringify({ contract: 'run-wave/state-v1', runId: bound.args.runId, phase: 'launched', method: 'A', turns: 1, stages: {}, outs: {} }))
    }
    this.batches = []
    this.all = []
    this.reports = []
    this.calls = []
    this.endSeats = []
    this.ended = new Set()
    this.tokenOuts = []
    this.turnsSeen = []
    this.initialTurns = this.readState().turns || 0
    this.prevEndedInWait = false
    this.doneAction = null
    this.pending = null
    this.counts = {}
    this.badLeft = {}
    this.fixDispatched = 0
    this.raised = []
    this.reads = []
  }

  get statePath() { return join(this.runDir, 'state.json') }
  readState() { return JSON.parse(readFileSync(this.statePath, 'utf8')) }

  invoke(resultArray, { raw, extra } = {}) {
    const args = [CLI, 'step', '--run', this.runDir, '--executor', this.executorPath]
    if (this.opts.priorResult && !this.priorSent) {
      // the first entry carries --prior-result; later entries read the stored path
      this.priorSent = true
      const pp = join(this.dir, 'prior.json')
      writeFileSync(pp, JSON.stringify(this.opts.priorResult))
      args.push('--prior-result', pp)
    }
    if (resultArray !== undefined || raw !== undefined) {
      const rp = join(this.dir, 'result-' + Math.random().toString(16).slice(2) + '.json')
      writeFileSync(rp, raw !== undefined ? raw : JSON.stringify(resultArray))
      args.push('--result', rp)
    }
    if (extra) args.push(...extra)
    const home = this.opts.home
    const r = spawnSync(process.execPath, args, { encoding: 'utf8', ...(home ? { env: { ...process.env, HOME: home, USERPROFILE: home } } : {}) })
    let out = null
    try { out = JSON.parse(r.stdout) } catch { /* not JSON */ }
    return { code: r.status, out, stdout: r.stdout, stderr: r.stderr }
  }

  // One step call; records the batch and the turns counter.
  step(resultArray, opts) {
    const r = this.invoke(resultArray, opts)
    if (r.code === 0 && r.out && Array.isArray(r.out.actions)) {
      this.batches.push(r.out.actions)
      this.all.push(...r.out.actions)
      for (const a of r.out.actions) if (a.kind === 'report') this.reports.push(a)
      for (const a of r.out.actions) if (a.kind === 'done') this.doneAction = a
      let turns = null
      try { turns = this.readState().turns } catch { /* absent */ }
      this.turnsSeen.push({ noResult: resultArray === undefined && (opts || {}).raw === undefined, afterWait: this.prevEndedInWait, turns })
      const last = r.out.actions[r.out.actions.length - 1]
      this.prevEndedInWait = Boolean(last && last.kind === 'wait')
    }
    return r
  }

  save(action, answer) {
    mkdirSync(dirname(action.saveAs), { recursive: true })
    writeFileSync(action.saveAs, JSON.stringify(answer))
  }

  // Carries out one action, saves its answer, returns its result entry.
  perform(a) {
    const h = this.opts
    if (a.kind === 'done') return null
    let answer = { ok: true, data: {} }
    if (a.kind === 'call') answer = this.answerCall(a)
    else if (a.kind === 'git') answer = this.answerGit(a)
    else if (a.kind === 'dispatch') {
      if (/^(implementer|test-author|planner)-a\d+:/.test(String((a.agent || {}).description))) {
        this.fixDispatched += 1
        // a fix seat commits: the item worktree's HEAD moves (opts.headRepo)
        if (this.repo) this.heads.push(gitIn(this.repo, ['commit', '--allow-empty', '-q', '-m', 'fix seat commit ' + this.fixDispatched]))
      }
      answer = { ok: true, text: 'seat final text' }
    }
    else if (a.kind === 'workflow') answer = { ok: true }
    else if (a.kind === 'report') answer = { ok: true }
    else if (a.kind === 'wait') answer = this.answerWait(a)
    else if (a.kind === 'decide') answer = this.answerDecide(a)
    if (h.save !== false) this.save(a, answer)
    return { id: a.id, ok: true }
  }

  answerGit(a) {
    const argv = (a.argv || a.args || []).map(String)
    if (argv.includes('cat-file') && argv.includes(SHA_B) && this.opts.missingCommit) return { status: 1, stdout: '' }
    return { status: 0, stdout: '' }
  }

  answerWait(a) {
    // the executor saves the notification itself at the wait's saveAs (which is notification.json)
    if (a.for === 'notification' && this.opts.notification) return this.opts.notification
    // a message wait is answered with {text}: a per-test override, else its first accept word
    if (Array.isArray(a.accept)) {
      const text = this.opts.waitText ? this.opts.waitText(a, this) : undefined
      return { ok: true, text: text !== undefined ? text : a.accept[0] }
    }
    return { ok: true }
  }

  itemRows() {
    return this.bound.args.items
  }

  answerCall(a) {
    const h = this.opts
    this.calls.push(a)
    if (h.fault) { const f = h.fault(a, this); if (f) return f }
    const items = this.itemRows()
    const wrap = (data) => ({ ok: true, data })
    if (isTool(a, 'runs_read')) {
      const select = (a.args || {}).select
      if (select === 'seats') {
        const rows = [{ assignmentId: 'asg-coord', seat: 'orchestrator', attempt: 1, status: 'active', assignedAt: NOW, usage: { tokens: 0, costUsd: 0 } }]
        for (const it of items) for (const st of it.stages.filter((s) => !s.inserted)) {
          if (this.ended.has(it.short + '.' + st.seat)) continue
          rows.push({ assignmentId: `asg-${st.seat}-${it.short}`, itemId: it.id, seat: st.seat, attempt: 1, status: 'active', assignedAt: NOW, usage: { tokens: 0, costUsd: 0 } })
        }
        return wrap({ runId: SERVER_RUN, seats: rows })
      }
      return wrap({ id: SERVER_RUN, status: 'open', openedAt: NOW, label: this.bound.args.runId })
    }
    if (isTool(a, 'runs_write')) {
      const ops = opsOf(a)
      for (const o of ops) if (o.op === 'end_seat') { this.endSeats.push({ op: o, tokenFile: a.tokenFile }); const m = /([0-9a-f]{8}.[a-z0-9-]+).token$/.exec(norm(a.tokenFile || '')); if (m) this.ended.add(m[1]) }
      for (const t of a.tokenOut || []) { this.tokenOuts.push(t); mkdirSync(dirname(t.path), { recursive: true }); writeFileSync(t.path, 'TOKEN-VALUE\n') }
      if (h.unauthenticatedOn && ops.some((o) => o.op === h.unauthenticatedOn) && !this.counts.unauth) {
        this.counts.unauth = 1
        return { ok: false, error: { code: 'unauthenticated', kind: 'permanent', message: 'The seat token is not accepted.' } }
      }
      if (h.pausedOn && ops.some((o) => o.op === 'update') && !this.counts.paused) {
        this.counts.paused = 1
        return { ok: false, error: { code: 'partial_failure', kind: 'permanent', message: '1 of 1 elements failed.' }, data: { results: [{ index: 0, ok: false, error: { code: 'run_paused', fix: 'f', detail: { pauseReason: 'manual', pauseDecisionId: null } } }], summary: { ok: 0, failed: 1 } } }
      }
      return wrap({ results: ops.map((o) => ({ ok: true, ...(o.op === 'close' ? { snapshot: { openDecisions: 0 } } : {}) })), ...(ops.some((o) => o.op === 'close') ? { snapshot: { openDecisions: 0 } } : {}) })
    }
    if (isTool(a, 'notes_read')) {
      const args = a.args || {}
      if (args.select === 'list') {
        const item = items.find((it) => it.id === args.itemId || it.short === String(args.itemId).slice(0, 8))
        const skip = h.missingNote && item && item.short === h.missingNote.short ? h.missingNote.key : null
        const keys = (args.keys || []).filter((k) => k !== skip)
        return wrap({ items: keys.map((key) => ({ key, role: 'work', version: 1 })) })
      }
      const item = items.find((it) => it.id === args.itemId || it.short === String(args.itemId).slice(0, 8))
      const body = (h.bodies && item && h.bodies[item.short + ':' + args.key]) || ''
      return wrap({ id: 'n-' + args.key, key: args.key, role: 'work', version: 1, body })
    }
    if (isTool(a, 'notes_write')) return wrap({ results: opsOf(a).map(() => ({ ok: true })) })
    if (isTool(a, 'items_read')) {
      const args = a.args || {}
      const item = items.find((it) => it.id === args.itemId || it.short === String(args.itemId).slice(0, 8)) || items[0]
      if (args.select === 'schema') {
        // 0024: the type declares its seats with their dispatch; the review lane seat's model and effort come from its entry.
        const notes = [
          { key: 'specification', role: 'queue', required: true, seat: 'planner' },
          { key: 'session-tracking', role: 'work', required: true, seat: 'implementer' },
        ]
        const seats = [
          { name: 'planner', phase: 'queue', model: 'opus', effort: 'high' },
          { name: 'implementer', phase: 'work', enters: true, model: 'sonnet', effort: 'medium' },
        ]
        if ((h.reviewItems || []).includes(item.short)) {
          notes.push({ key: 'review-checklist', role: 'review', required: true, seat: 'reviewer' })
          notes.push({ key: 'orchestrator-confirmation', role: 'review', required: false, seat: 'orchestrator' })
          seats.push({ name: 'reviewer', phase: 'review', model: 'opus', effort: 'high' })
        }
        // f92c1dce: a review phase of orchestrator-owned notes only (no reviewer seat), and required orchestrator work notes
        if ((h.orchLaneless || []).includes(item.short)) notes.push({ key: 'merge-check', role: 'review', required: true, seat: 'orchestrator' })
        for (const key of (h.orchWorkNotes || {})[item.short] || []) notes.push({ key, role: 'work', required: true, seat: 'orchestrator' })
        if (h.delegationMetadata) notes.push({ key: 'delegation-metadata', role: 'work', required: false, seat: 'orchestrator' })
        // A type that declares no planner seat (a story without one): its queue note is the orchestrator's.
        if (h.noPlannerSeat) {
          seats.splice(seats.findIndex((x) => x.name === 'planner'), 1)
          notes[0] = { ...notes[0], seat: 'orchestrator' }
        }
        return wrap({ type: item.type, configFingerprint: 'fp1', configSource: 'per-root', notes, seats })
      }
      return wrap({ id: item.id, title: item.title, type: item.type, role: 'work', parentId: null, traits: [] })
    }
    if (isTool(a, 'advance')) {
      const ts = transitionsOf(a)
      return wrap({ results: ts.map((t) => ({ ok: true, itemId: t.itemId, previousRole: 'work', newRole: t.trigger === 'start' ? 'review' : 'terminal', trigger: t.trigger, cascades: [], unblocked: [] })) })
    }
    if (isTool(a, 'config')) return wrap({ results: [{ ok: true, key: 'live-checks', rulesVersion: '1', body: 'rule body' }] })
    if (isTool(a, 'decisions_write')) {
      // 8934e6dd: a raise answers the new decision's id; every raise is kept for the test to read
      return wrap({ results: opsOf(a).map((o) => { this.raised.push({ op: o, call: a }); return { ok: true, id: `dddddddd-0000-4000-8000-${String(this.raised.length).padStart(12, '0')}`, status: 'open' } }) })
    }
    if (isTool(a, 'decisions_read')) {
      // the decision a raised id names: answered with the option the test sets (failOption), or the test's own row
      const id = String(((a.args || {}).decisionIds || [])[0] || '')
      this.reads.push(id)
      const row = h.failDecision ? h.failDecision(id, this) : { status: 'answered', answer: { option: h.failOption || 'mechanical-implementer', ...(h.failRationale ? { rationale: h.failRationale } : {}) } }
      return wrap({ items: [{ id, ...row }] })
    }
    return wrap({ results: [{ ok: true }] })
  }

  goodDecide(a) {
    const inputs = a.inputs || {}
    const it = this.itemRows()
    const kind = this.kindOf(a)
    const asked = (Array.isArray(inputs.items) ? inputs.items : it).map((i) => i.short)
    if (kind === 'closure-lines') return { items: asked.map((short) => ({ short, deviations: this.opts.deviations || 'none', friction: 'none' })), runFriction: this.opts.runFriction || 'none' }
    if (kind === 'red-proof') return { items: asked.map((short) => ({ short, ok: true, proofs: 1, gaps: 0, minutes: 1 })) }
    if (kind === 'route-unowned' && this.opts.routes) return { routes: this.opts.routes }
    if (kind === 'route-unowned') return { routes: [{ file: 'docs/a.md', owner: this.opts.routeOwner || 'amendment:aaaaaaaa' }] }
    if (kind === 'review-outcome' && this.opts.reviewOutcomes && this.opts.reviewOutcomes.length) return this.opts.reviewOutcomes.shift()
    if (kind === 'dispositions' && this.opts.dispositionLines) return { lines: this.opts.dispositionLines, count: `${this.opts.dispositionLines.length} of ${this.opts.dispositionLines.length} disposed` }
    if (kind === 'review-outcome') return { verdict: 'pass-with-observations', blocking: [], observations: ['o1'], fixObservations: [] }
    if (kind === 'dispositions') return { lines: ['o1: accepted: noted'], count: '1 of 1 disposed' }
    if (kind === 'observation-fix') return (this.opts.observationFixes && this.opts.observationFixes.length) ? this.opts.observationFixes.shift() : { beyondFinding: false }
    if (kind === 'project-step') return { step: (inputs.step && (inputs.step.step || inputs.step)) || 'live-acceptance', outcome: 'done' }
    // 8934e6dd: the orchestrator's own step is answered with the test's word (stepText(a)), else the first accept word
    if (kind === 'orchestrator-step') return { text: (this.opts.stepText && this.opts.stepText(a, this)) || inputs.accept[0] }
    // undeclared by default, so every run that has an unowned write keeps today's stop; a test asks for `declared`
    if (kind === 'unowned-writes') return { items: asked.map((short) => ({ short, verdict: this.opts.unownedVerdict || 'undeclared', reason: 'the planning note names the file' })) }
    return {}
  }

  // The decide's kind is read from its method file name (task-scope item 3: `method` ends `/skills/run-wave/references/methods/<kind>.md`).
  kindOf(a) {
    const m = /methods[/\\]([\w-]+)\.md$/.exec(String(a.method || ''))
    return m ? m[1] : undefined
  }

  answerDecide(a) {
    // adb6cc21: a test may answer a decide itself (an accept step's runner commits before it answers)
    const own = this.opts.onDecide && this.opts.onDecide(a, this)
    if (own) return own
    const kind = this.kindOf(a)
    const bad = this.opts.badDecide && this.opts.badDecide[kind]
    if (bad) {
      this.counts['bad-' + kind] = (this.counts['bad-' + kind] || 0)
      const limit = this.opts.badDecide.times || 2
      if (this.counts['bad-' + kind] < limit) {
        this.counts['bad-' + kind] += 1
        return bad
      }
    }
    return this.goodDecide(a)
  }

  // Carries out one batch and calls step with its results.
  advance(res) {
    const results = []
    for (const a of res.out.actions) { const r = this.perform(a); if (r) results.push(r) }
    return this.step(results)
  }

  // From a given step answer, carries on to `done` (or a non-zero exit) and returns the last step answer.
  finish(res, { max = 60 } = {}) {
    for (let i = 0; i < max; i += 1) {
      if (res.code !== 0) return res
      if (res.out.actions.some((a) => a.kind === 'done')) return res
      res = this.advance(res)
    }
    throw new Error('run did not finish within ' + max + ' steps')
  }

  // Runs to `done` (or a non-zero exit, or a stop condition) and returns the last step answer.
  run({ max = 60, until } = {}) {
    let res = this.step()
    for (let i = 0; i < max; i += 1) {
      if (res.code !== 0) return res
      const batch = res.out.actions
      if (until && until(batch, this)) return res
      if (batch.some((a) => a.kind === 'done')) return res
      const results = []
      for (const a of batch) { const r = this.perform(a); if (r) results.push(r) }
      res = this.step(results)
    }
    throw new Error('run did not finish within ' + max + ' steps')
  }
}

function runToDone(opts) {
  const ex = new Executor(opts)
  const res = ex.run()
  assert.equal(res.code, 0, res.stderr + res.stdout)
  assert.ok(ex.doneAction, 'the run ends in a done action')
  return ex
}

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

// 6d985ea8: a review-handoff run whose item has a State matrix live-owed cell and no Live-owed line. Rule live-checks:
// the first fill of session-tracking writes the line from the matrix, and an open entry holds the item in work. The
// run stays open for a person to run or defer the entry; once it is deferred the item is advanced into review and
// reaches the handoff, and the closed report's needs names what is still owed.
const HANDOFF_LIVE_OWED = (b) => {
  ORCH_OWNS_TRACKING(b)
  b.meta.review = { mode: 'handoff', skill: 'implement', step: 'wave.md Step 5', onFail: 'stop' }
}
const MATRIX = '## State matrix\n| row | terminal | headless |\n| fresh session | live-owed: cd repo; claude -p probe after the cache refresh | n/a: none |'
const deferredOnReread = (a) => {
  if (!isTool(a, 'notes_read') || (a.args || {}).key !== 'session-tracking' || !/session-tracking-live/.test(String(a.saveAs))) return null
  return { ok: true, data: { key: 'session-tracking', role: 'work', version: 2, body: 'Outcome: x\n**Live-owed**: cd repo, claude -p probe after the cache refresh deferred: cccccccc' } }
}
const answerLiveOwed = (word) => (a) => (/live-owed-wait/.test(String(a.saveAs)) ? word : undefined)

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

// 8934e6dd: item bbbbbbbb's tagged commit writes b.js, which no planning note declares (an ownership-only verify finding)
const UNOWNED_COMMIT_B = (repo) => {
  writeFileSync(join(repo, 'b.js'), 'x')
  gitIn(repo, ['add', 'b.js'])
  return gitIn(repo, ['commit', '-q', '-m', 'feat: b [bbbbbbbb]', '-m', 'Seat: implementer'])
}
const BG = { kind: 'background-agent', reportTo: 'main' }

// Decide kinds (T9). Each has a good output, a bad one that is re-asked with a reason once, and a second bad one that ends it.
const DECIDE_SETUPS = {
  'orchestrator-step': { opts: { executor: BG, bodies: { 'bbbbbbbb:session-tracking': 'Outcome: x\n**Live-owed**: desktop check of the pane' } }, bad: { text: 'perhaps' } },
  'unowned-writes': { opts: { headRepo: true, baseFromRepo: true, commitB: UNOWNED_COMMIT_B }, bad: { items: [{ short: 'bbbbbbbb', verdict: 'maybe', reason: 'x' }] } },
  'closure-lines': { opts: { mutatePlan: ORCH_OWNS_TRACKING }, bad: { items: [{ short: 'aaaaaaaa', deviations: 'none', friction: 'none' }] } },
  'red-proof': { opts: { shape: 'bug-fix revert' }, bad: { nope: [] } },
  'route-unowned': { opts: { sweepA: [{ kind: 'docs', grep: 'g', hits: 1, disposed: 1, unowned: ['docs/a.md'] }] }, bad: { routes: [] } },
  'review-outcome': { opts: { reviewItems: ['aaaaaaaa'] }, bad: { verdict: 'maybe', blocking: [], observations: [], fixObservations: [] } },
  dispositions: { opts: { reviewItems: ['aaaaaaaa'] }, bad: { lines: ['o1: accepted: noted'], count: '2 of 2 disposed' } },
  'observation-fix': { opts: { reviewItems: ['aaaaaaaa'], headRepo: true, reviewOutcomes: [{ verdict: 'pass-with-observations', blocking: [], observations: ['O1'], fixSeat: 'implementer', fixObservations: ['O1'] }], dispositionLines: ['O1: fixed abc1234'] }, bad: { beyondFinding: 'yes' } },
}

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

function checkTurns(ex) {
  let expected = ex.initialTurns
  for (const t of ex.turnsSeen) {
    if (t.noResult || t.afterWait) expected += 1
    assert.equal(t.turns, expected, JSON.stringify(t))
  }
}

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

// =============================================================================================
// Fix cycle A1/A2 (finding O12): the fix-cycle branch and the six behaviours the fix introduced.
// Oracles: post-run.md "Fix cycle after a Fail" / "Re-review after fixes" / "Dispositions at child
// close" / SKILL.md retry classes (P, by section), the task-scope items 5, 9 and 10 (T), and the A1
// declarations of the dispatch. All NEW-SURFACE. The fix-cycle scenarios below are labelled FC1-FC7;
// the S-ids of the frozen plan are unchanged.
// =============================================================================================


const FAIL_B1 = () => ({ verdict: 'fail', blocking: ['B1'], observations: ['O1'], class: 'mechanical', reason: 'B1 pins its fix', fixSeat: 'implementer', fixObservations: [] })
const PASS_O2 = () => ({ verdict: 'pass-with-observations', blocking: [], observations: ['O2'], fixObservations: [] })
const GOOD_LINES = () => ['B1: fixed abc1234', 'O1: accepted: noted', 'O2: accepted: noted']

// A review Fail with blocking B1 (and observation O1), then a Pass with observation O2, on the reviewed item.
const fixCycleOpts = (extra = {}) => ({ reviewItems: ['aaaaaaaa'], headRepo: true, reviewOutcomes: [FAIL_B1(), PASS_O2()], dispositionLines: GOOD_LINES(), ...extra })

const dispatches = (ex, label) => ex.all.filter((a) => a.kind === 'dispatch' && String((a.agent || {}).description || '').startsWith(label))
const decidesOf = (ex, kind) => ex.all.filter((a) => a.kind === 'decide' && ex.kindOf(a) === kind)
const confirmationUpserts = (ex) => ex.all.filter((a) => hasOp(a, 'notes_write', 'upsert') && opsOf(a).some((o) => o.key === 'orchestrator-confirmation'))
const advanceIds = (ex) => ex.all.filter((a) => isTool(a, 'advance')).flatMap((a) => transitionsOf(a)).map((t) => t.itemId).sort()
const errorAnswer = (code, extra = {}) => ({ ok: false, error: { code, kind: 'permanent', message: 'refused', fix: 'f', detail: {}, ...extra } })
const forItem = (a, short) => String((a.args || {}).itemId || '').startsWith(short)
const isSchemaRead = (a, short) => isTool(a, 'items_read') && (a.args || {}).select === 'schema' && forItem(a, short)
const isListRead = (a, short) => isTool(a, 'notes_read') && (a.args || {}).select === 'list' && forItem(a, short)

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
  assert.ok(prompt.includes("work only findings B1 in the item's review register"), 'the ruling clause of a mechanical cycle names the blocking ids')
  const re = dispatches(ex, 'reviewer-a1:aaaaaaaa')
  assert.equal(re.length, 1, 'one fresh reviewer-a1')
  assert.ok(re[0].agent.prompt.includes('B1'), 'the re-review prompt carries the blocking finding')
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

function mergeFlow(ex, max = 14) {
  let res = ex.invoke([{ event: 'merged', sha: 'c'.repeat(40) }])
  const flat = []
  for (let i = 0; i < max; i += 1) {
    assert.equal(res.code, 0, res.stdout + res.stderr)
    flat.push(...res.out.actions)
    if (res.out.actions.some((a) => a.kind === 'done')) return flat
    const results = []
    for (const a of res.out.actions) { const r = ex.perform(a); if (r) results.push(r) }
    res = ex.invoke(results)
  }
  throw new Error('merge flow did not finish within ' + max + ' calls')
}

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

const PARENT = 'cccccccc-9999-4999-8999-999999999999'
const P8 = 'cccccccc'
const withParent = (b) => { b.meta.scopeId = PARENT }
const partialFailure = (code, extra = {}) => ({
  ok: false,
  error: { code: 'partial_failure', kind: 'permanent', message: '1 of 1 elements failed.' },
  data: { results: [{ index: 0, ok: false, error: { code, fix: 'f', detail: { pauseReason: 'manual', pauseDecisionId: null }, ...extra } }], summary: { ok: 0, failed: 1 } },
})
const savedAnswer = (ex, name) => JSON.parse(readFileSync(join(ex.runDir, 'step', name + '.json'), 'utf8'))
const closedText = (ex) => (ex.reports.find((r) => r.event === 'closed') || {}).text || ''
const decisionTexts = (ex) => ex.reports.filter((r) => r.event === 'decision').map((r) => r.text)
const parentWrites = (ex, key) => ex.calls.filter((a) => hasOp(a, 'notes_write', 'upsert') && opsOf(a).some((o) => o.key === key && String(o.itemId) === PARENT))
const waitsOf = (ex, re) => ex.all.filter((a) => a.kind === 'wait' && re.test(norm(a.saveAs)))

// Answers the reads of the wave parent (PARENT): its schema, its context and children, and its notes.
function parentFault({ schemaNotes, bodies = {}, feature = false, dispatchBySeat, seats, fault } = {}) {
  const notes = schemaNotes || [{ key: 'delegation-metadata', role: 'work' }, { key: 'session-tracking', role: 'work' }]
  return (a, ex) => {
    const args = a.args || {}
    if (isTool(a, 'items_read') && String(args.itemId) === PARENT) {
      if (args.select === 'schema') return { ok: true, data: { type: 'feature', notes, ...(seats ? { seats } : {}), ...(dispatchBySeat ? { dispatchBySeat } : {}) } }
      if (args.select === 'context') return { ok: true, data: { item: { id: PARENT, role: 'review' }, schema: feature ? [{ key: 'review-checklist', role: 'review' }] : [] } }
    }
    if (isTool(a, 'items_read') && args.select === 'list' && String(args.parentId) === PARENT) {
      return { ok: true, data: { items: feature ? [{ id: 'k1', role: 'terminal' }, { id: 'k2', role: 'terminal' }] : [] } }
    }
    if (isTool(a, 'notes_read') && args.select === 'get' && String(args.itemId) === PARENT) {
      const raw = bodies[args.key]
      return raw !== undefined ? { ok: true, data: { key: args.key, version: 3, body: typeof raw === 'function' ? raw(ex) : raw } } : errorAnswer('not_found')
    }
    return fault ? fault(a, ex) : undefined
  }
}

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

test('AC2: run_paused on the notified update and, separately, on the advance element copies the answer to paused.json and sends one paused report; no assign or dispatch follows', () => {
  const advancePaused = (a) => (isTool(a, 'advance') ? partialFailure('run_paused') : undefined)
  for (const [name, opts, saved] of [
    ['notified update', { pausedOn: true, reviewItems: ['aaaaaaaa'] }, 'notified'],
    ['advance element', { fault: advancePaused, reviewItems: ['aaaaaaaa'] }, 'advance'],
  ]) {
    const ex = runToDone(opts)
    assert.deepEqual(JSON.parse(readFileSync(join(ex.runDir, 'paused.json'), 'utf8')), savedAnswer(ex, saved), `${name}: paused.json is the saved answer`)
    assert.equal(ex.reports.filter((r) => r.event === 'paused').length, 1, `${name}: exactly one paused report`)
    const after = ex.all.slice(ex.all.findIndex((a) => a.kind === 'report' && a.event === 'paused') + 1)
    assert.ok(!after.some((a) => hasOp(a, 'runs_write', 'assign') || a.kind === 'dispatch'), `${name}: no assign or dispatch after the pause`)
  }
})

test('AC3: a close-retry answer outside accept is asked again as .r1 with a reason, and the step does not move on', () => {
  let refused = 0
  const fault = (a) => (hasOp(a, 'runs_write', 'close') && refused++ < 1 ? partialFailure('forbidden') : undefined)
  const waitText = (a) => (/close-retry\.json$/.test(norm(a.saveAs)) ? 'perhaps' : undefined)
  const ex = new Executor({ fault, waitText })
  let res = ex.run({ until: (batch) => batch.some((a) => hasOp(a, 'runs_write', 'close')) })
  res = ex.advance(res)
  assert.match(norm(res.out.actions.at(-1).saveAs), /\/close-retry\.json$/)
  res = ex.advance(res)
  assert.equal(res.code, 0, res.stderr)
  const again = res.out.actions.at(-1)
  assert.equal(again.kind, 'wait')
  assert.match(norm(again.saveAs), /\/close-retry\.r1\.json$/)
  assert.equal(typeof again.reason, 'string')
  assert.ok(!res.out.actions.some((a) => hasOp(a, 'runs_write', 'close')), 'no close is sent on a word outside accept')
  res = ex.advance(res)
  assert.ok(res.out.actions.some((a) => hasOp(a, 'runs_write', 'close')), 'the accepted answer moves on')
})

test('AC4 (8934e6dd): onFail stop raises a decision and reads its answer: mechanical-implementer dispatches implementer-a1 only, stop ends the item with no fix dispatch, ruling-needed dispatches planner-a1; a wait word outside accept is asked again', () => {
  const onFailStop = (b) => { b.meta.review = { ...(b.meta.review || {}), onFail: 'stop' } }
  const opts = (option) => fixCycleOpts({
    mutatePlan: onFailStop,
    reviewOutcomes: [{ ...FAIL_B1(), class: 'ruling-needed' }, PASS_O2()],
    failOption: option,
  })
  const mech = runToDone(opts('mechanical-implementer'))
  assert.equal(dispatches(mech, 'implementer-a1:aaaaaaaa').length, 1, 'mechanical runs the fix seat')
  assert.equal(dispatches(mech, 'planner-a1').length, 0, 'though the judged class was ruling-needed')
  const stopped = runToDone(opts('stop'))
  assert.equal(dispatches(stopped, 'implementer-a1').length + dispatches(stopped, 'planner-a1').length, 0, 'stop dispatches no fix seat')
  assert.match(JSON.stringify(stopped.readState().postRun.items.aaaaaaaa), /review fail stopped by ruling/)
  const ruled = runToDone(opts('ruling-needed'))
  assert.equal(dispatches(ruled, 'planner-a1:aaaaaaaa').length, 1, 'ruling-needed runs the ruling cycle')
  let asked = 0
  const reask = runToDone({ ...opts('mechanical-implementer'), waitText: (a) => (/\/aaaaaaaa\/fail-answered-0-0\.json$/.test(norm(a.saveAs)) && asked++ < 1 ? 'dunno' : undefined) })
  assert.equal(waitsOf(reask, /\/aaaaaaaa\/fail-answered-0-0\.r1\.json$/).length, 1, 'a word outside accept is asked again as .r1')
  assert.equal(dispatches(reask, 'implementer-a1:aaaaaaaa').length, 1)
})

test('0025: under onFail stop an answer that changes the class records its rationale as the reason (else ruled <class> by decision); one that keeps it keeps the judged reason', () => {
  const onFailStop = (b) => { b.meta.review = { ...(b.meta.review || {}), onFail: 'stop' } }
  const run = (option, failRationale) => runToDone(fixCycleOpts({
    mutatePlan: onFailStop, delegationMetadata: true,
    reviewOutcomes: [{ ...FAIL_B1(), class: 'ruling-needed', reason: 'B1 changes an oracle' }, PASS_O2()],
    failOption: option, failRationale,
  }))
  const failLine = (ex) => lastProvenanceBody(ex, 'aaaaaaaa').split(/\r?\n/).find((l) => l.startsWith('review-fail='))
  const changed = run('mechanical-implementer', 'the fix is pinned')
  assert.match(failLine(changed), / class=mechanical ruled-by=orchestrator fix-seats=implementer-a1 .* reason=the%20fix%20is%20pinned$/)
  assert.match(failLine(run('mechanical-implementer')), / class=mechanical .* reason=ruled%20mechanical%20by%20decision$/)
  const kept = run('ruling-needed')
  assert.match(failLine(kept), / class=ruling-needed ruled-by=planner .* reason=B1%20changes%20an%20oracle$/)
})

test('0025: a resumed item (no planner stage) whose type declares a planner seat: that seat rules the ruling-needed Fail as planner-a<n>, no decision', () => {
  const resumed = (b) => b.args.items.forEach((it) => { it.stages = it.stages.filter((st) => st.seat !== 'planner') })
  const ex = runToDone(fixCycleOpts({
    mutatePlan: resumed, delegationMetadata: true,
    reviewOutcomes: [{ ...FAIL_B1(), class: 'ruling-needed', reason: 'B1 changes an oracle' }, PASS_O2()],
  }))
  const planner = dispatches(ex, 'planner-a1:aaaaaaaa')
  assert.equal(planner.length, 1)
  assert.equal(planner[0].agent.model, 'opus')
  assert.equal(planner[0].agent.effort, 'high')
  assert.ok(ex.all.indexOf(planner[0]) < ex.all.indexOf(dispatches(ex, 'implementer-a1:aaaaaaaa')[0]))
  assert.equal(waitsOf(ex, /\/aaaaaaaa\/amended-0\.json$/).length, 0, 'no orchestrator ruling is asked')
  const fail = lastProvenanceBody(ex, 'aaaaaaaa').split(/\r?\n/).find((l) => l.startsWith('review-fail='))
  assert.match(fail, / class=ruling-needed ruled-by=planner fix-seats=planner-a1,implementer-a1 /)
})

test('AC5: a ruling-needed Fail on an item whose type declares no planner seat reports a decision and waits [amended, stop]; amended runs the fix seat then a re-review, stop ends the item', () => {
  const noPlanner = (b) => b.args.items.forEach((it) => { it.stages = it.stages.filter((st) => st.seat !== 'planner') })
  const opts = (text) => ({
    reviewItems: ['aaaaaaaa'], headRepo: true, mutatePlan: noPlanner, noPlannerSeat: true,
    reviewOutcomes: [{ ...FAIL_B1(), class: 'ruling-needed' }, PASS_O2()], dispositionLines: GOOD_LINES(),
    waitText: (a) => (/\/aaaaaaaa\/amended-0\.json$/.test(norm(a.saveAs)) ? text : undefined),
  })
  const ex = runToDone(opts('amended'))
  const wait = waitsOf(ex, /\/aaaaaaaa\/amended-0\.json$/)[0]
  assert.deepEqual(wait.accept, ['amended', 'stop'])
  assert.ok(decisionTexts(ex).some((t) => /needs: the orchestrator rules fail A1 of aaaaaaaa \(no planner seat\): write amendment A1, then answer amended/.test(t)))
  // Record 0025: no planner-a<n> seat is dispatched for a planner the item does not declare.
  assert.equal(dispatches(ex, 'planner-a1').length, 0)
  const at = (a) => ex.all.indexOf(a)
  const fix = dispatches(ex, 'implementer-a1:aaaaaaaa')
  const re = dispatches(ex, 'reviewer-a1:aaaaaaaa')
  assert.equal(fix.length, 1)
  assert.equal(re.length, 1)
  assert.ok(at(wait) < at(fix[0]) && at(fix[0]) < at(re[0]))
  assert.notEqual(ex.readState().postRun.items.aaaaaaaa.status, 'stopped')
  const stop = runToDone(opts('stop'))
  assert.equal(dispatches(stop, 'implementer-a1').length, 0)
  assert.equal(stop.readState().phase, 'closed')
  assert.match(JSON.stringify(stop.readState().postRun.items.aaaaaaaa), /stopped by ruling/)
})

// Record 0025: each review Fail's class, reason, ruler and fix seats go in the item's dispatch provenance.
const provenanceWrites = (ex, short) => ex.calls.filter((a) => hasOp(a, 'notes_write', 'upsert') && opsOf(a).some((o) => o.key === 'delegation-metadata' && String(o.itemId || '').startsWith(short)))
const lastProvenanceBody = (ex, short) => {
  const w = provenanceWrites(ex, short)
  return w.length ? opsOf(w[w.length - 1]).find((o) => o.key === 'delegation-metadata').body : ''
}

test('0025: a mechanical Fail is recorded in the item delegation-metadata as a review-fail line: class, reason, ruled-by orchestrator, its fix seat', () => {
  const ex = runToDone(fixCycleOpts({ delegationMetadata: true }))
  const asks = decidesOf(ex, 'review-outcome')
  assert.deepEqual(asks[0].inputs.fixSeats, ['implementer'])
  const body = lastProvenanceBody(ex, 'aaaaaaaa')
  const lines = body.split(/\r?\n/)
  assert.match(lines[0], /^adapter=/)
  const fail = lines.find((l) => l.startsWith('review-fail='))
  assert.equal(fail, `review-fail=A1 class=mechanical ruled-by=orchestrator fix-seats=implementer-a1 run=${ex.bound.args.runId} reason=B1%20pins%20its%20fix`)
  const write = provenanceWrites(ex, 'aaaaaaaa').pop()
  assert.equal(opsOf(write)[0].expectedVersion, 1, 'written under the version it read')
  assert.equal(ex.readState().phase, 'closed')
})

test('0025: a ruling-needed Fail on an item with a planner seat is ruled by that seat; its fix seats are the planner and the work seats', () => {
  const ex = runToDone(fixCycleOpts({ delegationMetadata: true, reviewOutcomes: [{ ...FAIL_B1(), class: 'ruling-needed', reason: 'B1 changes an oracle' }, PASS_O2()] }))
  const fail = lastProvenanceBody(ex, 'aaaaaaaa').split(/\r?\n/).find((l) => l.startsWith('review-fail='))
  assert.equal(fail, `review-fail=A1 class=ruling-needed ruled-by=planner fix-seats=planner-a1,implementer-a1 run=${ex.bound.args.runId} reason=B1%20changes%20an%20oracle`)
})

test('0025: a Fail without a reason is a bad review-outcome judgement, asked again with the reason named', () => {
  const noReason = { ...FAIL_B1() }
  delete noReason.reason
  const ex = runToDone(fixCycleOpts({ reviewOutcomes: [noReason, FAIL_B1(), PASS_O2()] }))
  const asks = decidesOf(ex, 'review-outcome')
  assert.ok(JSON.stringify(asks).includes('reason: a fail states the reason for its class'), JSON.stringify(asks))
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 1)
})

test('AC6: an amendment route reports and waits [routed, stop] before the first reviewer assign; stop ends the hit item; a follow-up route to an existing item waits for nothing', () => {
  const sweep = [{ kind: 'docs', grep: 'g', hits: 1, disposed: 1, unowned: ['docs/a.md'] }]
  const ex = runToDone({ reviewItems: ['aaaaaaaa'], sweepA: sweep, routeOwner: 'amendment:cccccccc' })
  const wait = waitsOf(ex, /\/routes-wait\.json$/)[0]
  assert.ok(wait, 'the routes wait is emitted')
  assert.deepEqual(wait.accept, ['routed', 'stop'])
  const report = ex.reports.find((r) => r.event === 'decision' && /routes: docs\/a\.md -> amendment:cccccccc/.test(r.text))
  assert.ok(report, 'a decision report lists <file> -> <owner>')
  assert.match(report.text, /needs: the orchestrator applies the routes, then answers routed \(or stop\)/)
  const firstAssign = ex.all.findIndex((a) => hasOp(a, 'runs_write', 'assign') && opsOf(a).some((o) => o.seat === 'reviewer'))
  assert.ok(ex.all.indexOf(wait) < firstAssign, 'the wait comes before the first reviewer assign')
  const stop = runToDone({ reviewItems: ['aaaaaaaa'], sweepA: sweep, routeOwner: 'amendment:cccccccc', waitText: (a) => (/routes-wait\.json$/.test(norm(a.saveAs)) ? 'stop' : undefined) })
  assert.match(JSON.stringify(stop.readState().postRun.items.aaaaaaaa), /route-unowned stopped by ruling/)
  const follow = runToDone({ reviewItems: ['aaaaaaaa'], sweepA: sweep, routeOwner: `follow-up:${B}` })
  assert.equal(waitsOf(follow, /routes-wait/).length, 0, 'an existing follow-up item needs no wait')
  const missing = runToDone({ reviewItems: ['aaaaaaaa'], sweepA: sweep, routeOwner: 'follow-up:dddddddd', fault: (a) => (isTool(a, 'items_read') && (a.args || {}).select === 'get' && String((a.args || {}).itemId) === 'dddddddd' ? errorAnswer('not_found') : undefined) })
  assert.equal(waitsOf(missing, /routes-wait\.json$/).length, 1, 'a follow-up that does not exist waits')
})

test('AC7: tokens/ is gone after done', () => {
  const ex = runToDone({ reviewItems: ['aaaaaaaa'] })
  const tokensDir = norm(join(ex.runDir, 'tokens')) + '/'
  assert.ok(ex.tokenOuts.some((t) => norm(t.path).startsWith(tokensDir)), 'a token file was written under tokens/ first')
  assert.equal(existsSync(join(ex.runDir, 'tokens')), false)
  assert.equal(ex.readState().phase, 'closed')
})

test('AC8: an advance answer with a seat-blocked and a gate-blocked cascade yields one decision report naming both ids and the missing keys', () => {
  const fault = (a) => (isTool(a, 'advance')
    ? { ok: true, data: { results: transitionsOf(a).map((t, i) => ({
      ok: true, itemId: t.itemId, previousRole: 'work', newRole: 'terminal', trigger: t.trigger, unblocked: [],
      cascades: i === 0 ? [{ itemId: '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa', applied: false, blocked: 'seat' }, { itemId: '22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb', applied: false, blocked: 'gate', reason: 'missing-notes', missing: [{ key: 'review-checklist' }] }] : [],
    })) } }
    : undefined)
  const ex = runToDone({ fault })
  const hits = ex.reports.filter((r) => r.event === 'notice' && /seat-blocked 11111111/.test(r.text))
  assert.equal(hits.length, 1)
  assert.match(hits[0].text, /gate-blocked 22222222: missing review-checklist/)
  assert.match(norm(hits[0].saveAs), /report-follow-ups\.json$/)
})

test('AC9: provenance.json is written, and with a coordinatorLabel the parent delegation-metadata gets one token-less layer-meters line, replacing an earlier line of the same run', () => {
  const old = (ex) => `layer-meters=coordinator:1/2/3/4 run=${ex.bound.args.runId}`
  const ex = new Executor({
    mutatePlan: withParent, executor: { coordinatorLabel: 'coordinator:aaaaaaaa' },
    fault: parentFault({ bodies: { 'delegation-metadata': (e) => `seats line
${old(e)}
other line` } }),
  })
  assert.equal(ex.run().code, 0)
  const prov = JSON.parse(readFileSync(join(ex.runDir, 'provenance.json'), 'utf8'))
  assert.deepEqual(Object.keys(prov.items).sort(), ['aaaaaaaa', 'bbbbbbbb'])
  assert.equal(prov.layerMeters, `layer-meters=coordinator:unknown run=${ex.bound.args.runId}`)
  const writes = parentWrites(ex, 'delegation-metadata')
  assert.equal(writes.length, 1)
  assert.equal(writes[0].tokenFile, undefined, 'token-less')
  const op = opsOf(writes[0])[0]
  assert.equal(op.expectedVersion, 3)
  const lines = op.body.split('\n')
  assert.deepEqual(lines.filter((l) => l.startsWith('layer-meters=')), [prov.layerMeters], 'the earlier line of the same run is replaced')
  assert.ok(lines.includes('seats line') && lines.includes('other line'))
  const none = runToDone({ mutatePlan: withParent, fault: parentFault({ bodies: {} }) })
  assert.equal(parentWrites(none, 'delegation-metadata').length, 0, 'no coordinator label and no transcript: no line')
  assert.equal(Object.keys(JSON.parse(readFileSync(join(none.runDir, 'provenance.json'), 'utf8'))).includes('layerMeters'), false)
})

test("B1: a refused parent delegation-metadata write is named on the closed report's needs line", () => {
  const refuse = (a) => (hasOp(a, 'notes_write', 'upsert') && opsOf(a).some((o) => o.key === 'delegation-metadata' && String(o.itemId) === PARENT)
    ? partialFailure('forbidden') : undefined)
  const ex = runToDone({
    mutatePlan: withParent, executor: { coordinatorLabel: 'coordinator:aaaaaaaa' },
    fault: parentFault({ bodies: {}, fault: refuse }),
  })
  const needs = closedText(ex).split(String.fromCharCode(10)).find((l) => l.startsWith('needs:')) || ''
  assert.ok(needs.includes(`parent ${P8} delegation-metadata not updated (forbidden)`), closedText(ex))
  assert.notEqual(needs, 'needs: nothing')
  const isParentWrite = (a) => hasOp(a, 'notes_write', 'upsert') && opsOf(a).some((o) => o.key === 'delegation-metadata' && String(o.itemId) === PARENT)
  const write = ex.batches.findIndex((b) => b.some(isParentWrite))
  const report = ex.batches.findIndex((b) => b.some((a) => a.kind === 'report' && a.event === 'closed'))
  assert.ok(write >= 0 && report > write, `the parent write (batch ${write}) comes before the closed report (batch ${report})`)
})

test('AC10: the closed report carries friction: before needs: when the run has friction, and the parent session-tracking Friction line takes it once per run', () => {
  const mutatePlan = (b) => { ORCH_OWNS_TRACKING(b); withParent(b) }
  const ex = runToDone({ mutatePlan, runFriction: 'two seats raced a lock', fault: parentFault({ bodies: { 'session-tracking': 'Outcome: x\nFriction: none\nFollow-ups: y' } }) })
  const lines = closedText(ex).split('\n')
  const at = lines.findIndex((l) => l === 'friction: two seats raced a lock')
  assert.ok(at > 0 && lines[at - 1].startsWith('close:') && lines[at + 1].startsWith('settled:') && lines[at + 2].startsWith('needs:'), closedText(ex))
  const body = opsOf(parentWrites(ex, 'session-tracking')[0])[0].body
  assert.ok(body.includes('Friction: run 8f14e45f: two seats raced a lock') && !body.includes('Friction: none'), body)
  const again = runToDone({ mutatePlan, runFriction: 'two seats raced a lock', fault: parentFault({ bodies: { 'session-tracking': 'Friction: run 8f14e45f: earlier' } }) })
  assert.equal(parentWrites(again, 'session-tracking').length, 0, 'a line already naming this run is left')
  const quiet = runToDone({ mutatePlan, fault: parentFault({ bodies: { 'session-tracking': 'Friction: none' } }) })
  assert.ok(!closedText(quiet).split('\n').some((l) => l.startsWith('friction:')), 'none: no line')
  assert.equal(parentWrites(quiet, 'session-tracking').length, 0)
})

test('AC11: a kept run-wave: line precedes the Review line, which ends the session-tracking body', () => {
  const ex = runToDone({ mutatePlan: ORCH_OWNS_TRACKING, reviewItems: ['aaaaaaaa'], bodies: { 'aaaaaaaa:session-tracking': 'Outcome: old\nrun-wave: r-1 kept' } })
  const body = ex.all.flatMap((a) => (hasOp(a, 'notes_write', 'upsert') ? opsOf(a) : [])).find((o) => o.key === 'session-tracking' && String(o.itemId).startsWith('aaaaaaaa')).body
  const lines = body.split('\n')
  assert.ok(lines.some((l) => l.startsWith('run-wave:')))
  assert.ok(lines.findIndex((l) => l.startsWith('run-wave:')) < lines.findIndex((l) => l.startsWith('Review: pending')))
  assert.ok(lines.at(-1).startsWith('Review: pending'), body)
})

test('AC12 and AC13: the feature reviewer takes model and effort from the parent schema, with no agent key; a second bad dispositions answer reports and completes nothing', () => {
  const ex = runToDone({ mutatePlan: withParent, fault: parentFault({ feature: true, dispatchBySeat: { review: { reviewer: { model: 'opus', effort: 'high' } } } }) })
  const flat = mergeFlow(ex)
  const d = flat.find((a) => a.kind === 'dispatch' && a.agent.description === `reviewer:${P8}`)
  assert.ok(d, 'the feature reviewer is dispatched')
  assert.equal(d.agent.model, 'opus')
  assert.equal(d.agent.effort, 'high')
  assert.equal(d.agent.subagent_type, 'task-orchestrator:reviewer')
  assert.equal('agent' in d.agent, false)
  // 0024: the feature reviewer runs only with a model and an effort, so the bad-dispositions case declares them too.
  const reviewerDispatch = { review: { reviewer: { model: 'opus', effort: 'high' } } }
  const bad = runToDone({ mutatePlan: withParent, fault: parentFault({ feature: true, dispatchBySeat: reviewerDispatch }), badDecide: { dispositions: DECIDE_SETUPS.dispositions.bad, times: 2 } })
  const flat2 = mergeFlow(bad)
  assert.ok(flat2.some((a) => a.kind === 'report' && new RegExp(`feature dispositions of ${P8} invalid twice`).test(a.text)))
  assert.equal(flat2.filter((a) => hasOp(a, 'notes_write', 'upsert') && opsOf(a).some((o) => o.key === 'orchestrator-confirmation')).length, 0)
  assert.ok(!flat2.some((a) => isTool(a, 'advance') && transitionsOf(a).some((t) => t.itemId === PARENT && t.trigger === 'complete')))
  // 0024: with no model or effort for the parent's review seat, no feature reviewer is dispatched and a decision says so.
  const none = mergeFlow(runToDone({ mutatePlan: withParent, fault: parentFault({ feature: true }) }))
  assert.equal(none.some((a) => a.kind === 'dispatch' && a.agent.description === `reviewer:${P8}`), false)
  assert.ok(none.some((a) => a.kind === 'report' && new RegExp(`declare model and effort on the review seat of ${P8}`).test(a.text)))
})

test('0025: a failed feature review is ruled by the orchestrator: a review-fail line on the parent delegation-metadata (token-less, after the existing lines) and a decision report', () => {
  const reviewerDispatch = { review: { reviewer: { model: 'opus', effort: 'high' } } }
  const fail = { verdict: 'fail', blocking: ['B1'], observations: [], class: 'ruling-needed', reason: 'B1 crosses two children', fixObservations: [] }
  const ex = runToDone({
    mutatePlan: withParent, reviewOutcomes: [fail],
    fault: parentFault({ feature: true, dispatchBySeat: reviewerDispatch, bodies: { 'delegation-metadata': 'prose line' } }),
  })
  const flat = mergeFlow(ex)
  const writes = flat.filter((a) => hasOp(a, 'notes_write', 'upsert') && opsOf(a).some((o) => o.key === 'delegation-metadata' && String(o.itemId) === PARENT))
  assert.equal(writes.length, 1)
  assert.equal(writes[0].seatToken, undefined)
  const op = opsOf(writes[0])[0]
  assert.equal(op.expectedVersion, 3)
  assert.equal(op.body, `prose line\nreview-fail=A1 class=ruling-needed ruled-by=orchestrator fix-seats=none run=${ex.bound.args.runId} reason=B1%20crosses%20two%20children`)
  assert.ok(flat.some((a) => a.kind === 'report' && new RegExp(`feature review of ${P8} failed \\(ruling-needed\\): the orchestrator rules its fix cycle`).test(a.text)))
  assert.ok(!flat.some((a) => isTool(a, 'advance') && transitionsOf(a).some((t) => t.itemId === PARENT && t.trigger === 'complete')))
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

// =============================================================================================
// Item 15ea3798: step applies an amendment route itself (scenarios S6-S9 of its frozen test-plan).
// Oracles: its task-scope Build 6-9 and AC5-AC8 and the test-plan literals, never the code's output.
// The routed file docs/a.md comes from item aaaaaaaa's sweep; the default routeOwner is amendment:aaaaaaaa.
// =============================================================================================

const ROUTE_SWEEP = [{ kind: 'docs', grep: 'g', hits: 1, disposed: 1, unowned: ['docs/a.md'] }]
const isCarryRouteWrite = (a) => hasOp(a, 'notes_write', 'upsert') && opsOf(a).some((o) => String(o.key || '').startsWith('carry-in-route-'))
const carryRouteOps = (ex) => ex.all.filter(isCarryRouteWrite).flatMap((a) => opsOf(a).filter((o) => String(o.key || '').startsWith('carry-in-route-')))
const firstReviewerAssign = (ex) => ex.all.findIndex((a) => hasOp(a, 'runs_write', 'assign') && opsOf(a).some((o) => o.seat === 'reviewer'))
const routeSetup = (extra = {}) => ({ reviewItems: ['aaaaaaaa'], headRepo: true, sweepA: ROUTE_SWEEP, ...extra })

test('S6 (AC5): a docs hit routed to amendment:aaaaaaaa, item in review: step upserts carry-in-route-aaaaaaaa, then dispatches planner-a1 and implementer-a1 in order, all before the first reviewer assign; no routes wait and no routes report', () => {
  const ex = runToDone(routeSetup())
  const writes = ex.all.filter(isCarryRouteWrite)
  assert.equal(writes.length, 1, 'one carry-in write')
  const ops = opsOf(writes[0]).filter((o) => String(o.key || '').startsWith('carry-in-route-'))
  assert.equal(ops.length, 1)
  const op = ops[0]
  assert.equal(op.op, 'upsert')
  assert.equal(op.key, 'carry-in-route-aaaaaaaa')
  assert.ok(String(op.itemId).startsWith('aaaaaaaa'), String(op.itemId))
  assert.equal(op.role, 'queue')
  assert.equal(op.expectedVersion, 0)
  assert.ok(op.body.includes('docs/a.md'), op.body)
  assert.ok(op.body.includes('aaaaaaaa'), op.body)
  assert.ok(op.body.includes('A1'), op.body)
  assert.equal((writes[0].args || {}).atomic, true, 'one atomic write, atomic inside the call args')
  assert.match(norm(writes[0].tokenFile || ''), /\/tokens\/coordinator\.token$/, 'under the run token')

  const planner = dispatches(ex, 'planner-a1:aaaaaaaa')
  const impl = dispatches(ex, 'implementer-a1:aaaaaaaa')
  assert.equal(planner.length, 1)
  assert.equal(impl.length, 1)
  assert.ok(planner[0].agent.prompt.includes('CARRY-INS'), 'the planner prompt has the CARRY-INS part')
  assert.ok(planner[0].agent.prompt.includes('carry-in-route-aaaaaaaa'), 'and names the routed key')
  const at = (a) => ex.all.indexOf(a)
  const assign = firstReviewerAssign(ex)
  assert.ok(assign >= 0)
  assert.ok(at(writes[0]) < at(planner[0]), 'the note is written before the planner dispatch')
  assert.ok(at(planner[0]) < at(impl[0]), 'planner-a1 before implementer-a1')
  assert.ok(at(impl[0]) < assign, 'implementer-a1 before the first reviewer assign')
  assert.equal(waitsOf(ex, /routes-wait/).length, 0, 'no routes wait')
  assert.equal(ex.reports.some((r) => r.event === 'decision' && /routes:/.test(r.text)), false, 'no routes decision report')
  assert.equal(dispatches(ex, 'test-author-a').length, 0, 'no test-author-a<n> for a carry-in amendment')
  assert.ok(ex.doneAction, 'the run still ends in done')
})

test('S7 (AC6): an owner that is not a run member, a target without a planner stage, and a target not in review each keep the report and the [routed, stop] wait, with no carry-in write and no planner-a dispatch', () => {
  const noPlannerB = (b) => { const it = b.args.items.find((i) => i.short === 'bbbbbbbb'); it.stages = it.stages.filter((st) => st.seat !== 'planner') }
  const cases = [
    ['owner not a member', routeSetup({ routeOwner: 'amendment:cccccccc' }), 'amendment:cccccccc'],
    ['target without a planner stage', routeSetup({ routeOwner: 'amendment:bbbbbbbb', reviewItems: ['aaaaaaaa', 'bbbbbbbb'], mutatePlan: noPlannerB }), 'amendment:bbbbbbbb'],
    ['target not in review', { sweepA: ROUTE_SWEEP, headRepo: true }, 'amendment:aaaaaaaa'],
  ]
  for (const [label, opts, owner] of cases) {
    const ex = runToDone(opts)
    const waits = waitsOf(ex, /\/routes-wait\.json$/)
    assert.equal(waits.length, 1, `${label}: one routes wait`)
    assert.deepEqual(waits[0].accept, ['routed', 'stop'], label)
    assert.ok(ex.reports.some((r) => r.event === 'decision' && r.text.includes(`routes: docs/a.md -> ${owner}`)), `${label}: the decision report lists the route`)
    assert.equal(carryRouteOps(ex).length, 0, `${label}: no carry-in write`)
    assert.equal(dispatches(ex, 'planner-a').length, 0, `${label}: no planner-a dispatch`)
  }
  // control: a follow-up route to an existing item writes no carry-in note and waits for nothing
  const follow = runToDone(routeSetup({ routeOwner: `follow-up:${B}` }))
  assert.equal(waitsOf(follow, /routes-wait/).length, 0)
  assert.equal(carryRouteOps(follow).length, 0, 'a follow-up route writes no carry-in note')
})

test('S8 (AC7): a carry-in write answered with a version_conflict element error falls back to the routes wait: no planner-a1, no implementer-a1', () => {
  const fault = (a) => (isCarryRouteWrite(a) ? partialFailure('version_conflict') : undefined)
  const ex = runToDone(routeSetup({ fault }))
  assert.equal(ex.all.filter(isCarryRouteWrite).length, 1, 'the write was attempted once')
  const waits = waitsOf(ex, /\/routes-wait\.json$/)
  assert.equal(waits.length, 1, 'the route moved to the human list')
  assert.deepEqual(waits[0].accept, ['routed', 'stop'])
  assert.ok(ex.reports.some((r) => r.event === 'decision' && /routes: docs\/a\.md -> amendment:aaaaaaaa/.test(r.text)))
  assert.equal(dispatches(ex, 'planner-a1').length, 0, 'no planner-a1')
  assert.equal(dispatches(ex, 'implementer-a1').length, 0, 'no implementer-a1')
})

test('S9 (AC8): after the carry-in amendment A1, a mechanical review Fail dispatches implementer-a2 and then reviewer-a2 with RE-REVIEW A2; implementer-a1 ran once and there is no reviewer-a1', () => {
  const ex = runToDone(routeSetup({ reviewOutcomes: [FAIL_B1(), PASS_O2()], dispositionLines: GOOD_LINES() }))
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 1, 'the carry-in implementer ran once')
  const fix = dispatches(ex, 'implementer-a2:aaaaaaaa')
  assert.equal(fix.length, 1, 'the review fix is cycle A2')
  assert.match(fix[0].agent.prompt, /FIX CYCLE A2/)
  const re = dispatches(ex, 'reviewer-a2:aaaaaaaa')
  assert.equal(re.length, 1)
  assert.ok(re[0].agent.prompt.includes('RE-REVIEW A2'), 'the re-review prompt carries RE-REVIEW A2')
  assert.equal(dispatches(ex, 'reviewer-a1').length, 0, 'no reviewer-a1')
  const at = (a) => ex.all.indexOf(a)
  assert.ok(at(dispatches(ex, 'implementer-a1:aaaaaaaa')[0]) < at(fix[0]) && at(fix[0]) < at(re[0]))
  assert.equal(decidesOf(ex, 'review-outcome').length, 2, 'the Fail and the re-review verdict')
})

const ROUTE_SWEEP_B = [{ kind: 'docs', grep: 'g', hits: 1, disposed: 1, unowned: ['docs/b.md'] }]

test('O1a: one route step can apply (amendment:aaaaaaaa) and one it cannot (amendment:cccccccc): the routes decision report lists only docs/b.md, the [routed, stop] wait stays, and aaaaaaaa still gets its planner-a1 and implementer-a1', () => {
  const routes = [{ file: 'docs/a.md', owner: 'amendment:aaaaaaaa' }, { file: 'docs/b.md', owner: 'amendment:cccccccc' }]
  const ex = runToDone(routeSetup({ sweepB: ROUTE_SWEEP_B, routes }))
  const reports = ex.reports.filter((r) => r.event === 'decision' && /routes:/.test(r.text))
  assert.equal(reports.length, 1, 'one routes decision report')
  assert.ok(reports[0].text.includes('docs/b.md -> amendment:cccccccc'), reports[0].text)
  assert.equal(reports[0].text.includes('docs/a.md'), false, 'the applied route is not listed: ' + reports[0].text)
  assert.equal(reports[0].text.includes('amendment:aaaaaaaa'), false, 'the applied owner is not listed: ' + reports[0].text)
  const waits = waitsOf(ex, /\/routes-wait\.json$/)
  assert.equal(waits.length, 1, 'the unapplied route keeps the wait')
  assert.deepEqual(waits[0].accept, ['routed', 'stop'])
  const planner = dispatches(ex, 'planner-a1:aaaaaaaa')
  const impl = dispatches(ex, 'implementer-a1:aaaaaaaa')
  assert.equal(planner.length, 1, 'the applied target still gets planner-a1')
  assert.equal(impl.length, 1, 'and implementer-a1')
  assert.ok(planner[0].agent.prompt.includes('carry-in-route-aaaaaaaa'), 'its prompt names the routed key')
  const keys = carryRouteOps(ex).map((o) => o.key)
  assert.deepEqual(keys, ['carry-in-route-aaaaaaaa'], 'only the applied route is written')
  assert.equal(dispatches(ex, 'planner-a1:cccccccc').length, 0, 'the non-member owner is dispatched nothing')
})

test('O1b: two hit items (aaaaaaaa docs/a.md, bbbbbbbb docs/b.md) whose files route to one target aaaaaaaa: one atomic notes_write carries both carry-in-route keys, and the target gets a single planner-a1 naming both', () => {
  const routes = [{ file: 'docs/a.md', owner: 'amendment:aaaaaaaa' }, { file: 'docs/b.md', owner: 'amendment:aaaaaaaa' }]
  const ex = runToDone(routeSetup({ sweepB: ROUTE_SWEEP_B, routes }))
  const writes = ex.all.filter(isCarryRouteWrite)
  assert.equal(writes.length, 1, 'one notes_write action for the target')
  assert.equal((writes[0].args || {}).atomic, true, 'atomic inside the call args')
  const ops = opsOf(writes[0])
  // the order of the two keys is not pinned: the task-scope says only `first-hit order` and defines no hit enumeration
  assert.deepEqual(ops.map((o) => o.key).sort(), ['carry-in-route-aaaaaaaa', 'carry-in-route-bbbbbbbb'], 'one upsert per hit item')
  for (const o of ops) {
    assert.equal(o.op, 'upsert')
    assert.ok(String(o.itemId).startsWith('aaaaaaaa'), String(o.itemId))
    assert.equal(o.role, 'queue')
    assert.equal(o.expectedVersion, 0)
    assert.ok(o.body.includes('A1'), o.body)
  }
  const byKey = (k) => ops.find((o) => o.key === k)
  assert.ok(byKey('carry-in-route-aaaaaaaa').body.includes('docs/a.md'), byKey('carry-in-route-aaaaaaaa').body)
  assert.ok(byKey('carry-in-route-bbbbbbbb').body.includes('docs/b.md'), byKey('carry-in-route-bbbbbbbb').body)
  assert.equal(byKey('carry-in-route-aaaaaaaa').body.includes('docs/b.md'), false, 'a hit note names only its own files')
  assert.equal(byKey('carry-in-route-bbbbbbbb').body.includes('docs/a.md'), false, 'a hit note names only its own files')
  assert.match(norm(writes[0].tokenFile || ''), /\/tokens\/coordinator\.token$/, 'under the run token')
  const planner = dispatches(ex, 'planner-a1:aaaaaaaa')
  assert.equal(planner.length, 1, 'one planner-a1 for the target')
  assert.ok(planner[0].agent.prompt.includes('carry-in-route-aaaaaaaa'), 'names the first key')
  assert.ok(planner[0].agent.prompt.includes('carry-in-route-bbbbbbbb'), 'and the second key')
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 1)
  assert.equal(waitsOf(ex, /routes-wait/).length, 0, 'no routes wait')
  assert.equal(ex.reports.some((r) => r.event === 'decision' && /routes:/.test(r.text)), false, 'no routes decision report')
})

// ---- the red-proof decide fires only for orchestrator work (redProofShapesWithoutOrchestrator) ----

const NO_TURN = (b) => { b.args.project.redProofShapesWithoutOrchestrator = ['seat-proved', 'none'] }
const ORCH_VERIFY = (b) => { b.args.project.verify = [{ name: 'suite', command: 'run suite', seats: ['orchestrator'] }] }
const both = (...fs) => (b) => fs.forEach((f) => f(b))
const redProofDecides = (ex) => decidesOf(ex, 'red-proof')

test('red-proof budget: a listed shape (exact or `<entry>: <category>`) with no orchestrator commands asks no red-proof decide; the run still finishes', () => {
  for (const shape of ['seat-proved', 'none: docs only']) {
    const ex = runToDone({ shape, mutatePlan: NO_TURN })
    assert.equal(redProofDecides(ex).length, 0, shape)
    const v = ex.readState().postRun.verify
    assert.ok(v.items.every((it) => it.redProof.shape === shape && it.redProof.orchestratorTurn === false), 'the shape stays recorded')
  }
})

test('red-proof budget: the same shape with orchestrator verify commands still asks the decide, carrying the shape and commands', () => {
  const ex = runToDone({ shape: 'seat-proved', mutatePlan: both(NO_TURN, ORCH_VERIFY) })
  const d = redProofDecides(ex)
  assert.equal(d.length, 1)
  assert.deepEqual(d[0].inputs.items.map((i) => i.shape), ['seat-proved', 'seat-proved'])
  assert.ok(d[0].inputs.items.every((i) => i.commands.length === 1))
})

test('red-proof budget: an unlisted shape asks the decide, and with no list at all every shape does (unchanged behaviour)', () => {
  assert.equal(redProofDecides(runToDone({ shape: 'revert the fix', mutatePlan: NO_TURN })).length, 1)
  assert.equal(redProofDecides(runToDone({ shape: 'seat-proved' })).length, 1)
})

test('red-proof budget: after a ruling-needed fix cycle a listed shape asks no red-proof-a<n> decide; an unlisted one does', () => {
  const onFailStop = (b) => { b.meta.review = { ...(b.meta.review || {}), onFail: 'stop' } }
  const opts = (shape, extra) => fixCycleOpts({
    shape,
    mutatePlan: both(onFailStop, ...extra),
    reviewOutcomes: [{ ...FAIL_B1(), class: 'ruling-needed' }, PASS_O2()],
    failOption: 'ruling-needed',
  })
  const cycleDecides = (ex) => redProofDecides(ex).filter((a) => /red-proof-a\d+/.test(norm(a.saveAs)))
  const skipped = runToDone(opts('seat-proved', [NO_TURN]))
  assert.equal(dispatches(skipped, 'planner-a1:aaaaaaaa').length, 1, 'the ruling cycle ran')
  assert.equal(cycleDecides(skipped).length, 0)
  assert.equal(skipped.readState().postRun.items.aaaaaaaa.status === 'stopped', false, 'the item is not stopped')
  const asked = runToDone(opts('revert the fix', [NO_TURN]))
  assert.equal(cycleDecides(asked).length, 1)
})

test('red-proof budget: an orchestrator verify entry whose appliesTo matches a file of the item\'s tagged commit asks the decide; one that matches none asks no decide', () => {
  const commitB = (repo) => {
    mkdirSync(join(repo, 'src'), { recursive: true })
    writeFileSync(join(repo, 'src', 'bbbbbbbb.js'), 'x')
    gitIn(repo, ['add', 'src/bbbbbbbb.js'])
    return gitIn(repo, ['commit', '-q', '-m', 'feat: b [bbbbbbbb]', '-m', 'Seat: implementer'])
  }
  const scoped = (patterns) => (b) => { b.args.project.verify = [{ name: 'suite', command: 'run suite', seats: ['orchestrator'], appliesTo: patterns }] }
  const run = (patterns) => runToDone({ shape: 'seat-proved', headRepo: true, baseFromRepo: true, commitB, mutatePlan: both(NO_TURN, scoped(patterns)) })
  const matching = run(['src/**'])
  const d = redProofDecides(matching)
  assert.equal(d.length, 1, 'the matching entry is orchestrator work')
  assert.deepEqual(d[0].inputs.items.map((i) => i.short), ['bbbbbbbb'], 'only the item whose commit matched is asked')
  assert.deepEqual(d[0].inputs.items[0].commands.map((c) => c.name), ['suite'])
  const other = run(['docs/**'])
  assert.equal(redProofDecides(other).length, 0, 'no item matched the entry, so no decide')
  assert.ok(other.readState().postRun.verify.items.every((it) => it.redProof.commands.length === 0))
})

// =============================================================================================
// Item c6d76e29: an observation fix seats the seat the triage names, and a fix that goes beyond
// the finding gets a re-review. Scenario ids OF-S1..OF-S9 are the item's frozen `test-plan` S1-S9
// (prefixed here because S1-S17 name an earlier item's scenarios in this file; S10 is in
// observation-triage-docs.test.mjs, S11 is the second half of OF-S2). Oracles: rule
// orchestration-discipline point 2 (R), the method text of review-outcome.md at 793acd257^ (H) and the
// item's task-scope acceptance criteria (T). BLIND test author: no implementation source was opened.
// =============================================================================================

const OBS = (seat, ids = ['O1']) => ({ verdict: 'pass-with-observations', blocking: [], observations: ids, ...(seat ? { fixSeat: seat } : {}), fixObservations: ids })
const PASS_NONE = () => ({ verdict: 'pass', blocking: [], observations: [], fixObservations: [] })
const FAIL_MECH = (seat = 'implementer') => ({ verdict: 'fail', blocking: ['B1'], observations: [], class: 'mechanical', reason: 'B1 pins its fix', fixSeat: seat, fixObservations: [] })
const obsOpts = (extra = {}) => ({ reviewItems: ['aaaaaaaa'], headRepo: true, dispositionLines: ['O1: fixed abc1234'], ...extra })
const promptLines = (a, needle) => a.agent.prompt.split(String.fromCharCode(10)).filter((l) => l.includes(needle))
const assignsOf = (ex, seat) => ex.all.filter((a) => hasOp(a, 'runs_write', 'assign') && opsOf(a).some((o) => o.op === 'assign' && o.seat === seat && String(o.itemId).startsWith('aaaaaaaa')))
const stoppedText = (ex) => JSON.stringify([ex.reports, ex.doneAction])

test('OF-S1 (AC1): an observation fix with fixSeat test-author seats test-author-a1 after a test-author assign, names the observation, and seats no implementer-a1', () => {
  const ex = runToDone(obsOpts({ testAuthorStage: true, reviewOutcomes: [OBS('test-author')] }))
  const fix = dispatches(ex, 'test-author-a1:aaaaaaaa')
  assert.equal(fix.length, 1)
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 0)
  const outcomeAt = ex.all.indexOf(decidesOf(ex, 'review-outcome')[0])
  const assign = assignsOf(ex, 'test-author').find((a) => ex.all.indexOf(a) > outcomeAt)
  assert.ok(assign, 'a test-author assign follows the verdict')
  assert.ok(ex.all.indexOf(assign) < ex.all.indexOf(fix[0]), 'the assign precedes the dispatch')
  assert.ok(fix[0].agent.prompt.includes('O1'), 'the prompt names the observation')
  assert.equal(ex.readState().phase, 'closed')
})

test('OF-S2 (AC2, S11): no fixSeat seats implementer-a1 even when a test-author stage exists; an empty fixObservations seats no fix seat and asks no observation-fix', () => {
  const ex = runToDone(obsOpts({ testAuthorStage: true, reviewOutcomes: [OBS(undefined)] }))
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 1)
  assert.equal(dispatches(ex, 'test-author-a1:aaaaaaaa').length, 0)
  const none = runToDone(obsOpts({ testAuthorStage: true, reviewOutcomes: [{ verdict: 'pass-with-observations', blocking: [], observations: ['O1'], fixSeat: 'test-author', fixObservations: [] }], dispositionLines: ['O1: accepted: noted'] }))
  assert.equal(dispatches(none, 'implementer-a1').length + dispatches(none, 'test-author-a1').length, 0, 'no fix seat for an empty fixObservations')
  assert.equal(decidesOf(none, 'observation-fix').length, 0)
})

test('OF-S3 (AC3): fixSeat test-author on an item without a test-author stage is a bad judgement (0024: inputs.fixSeats): asked again, then the item stops, seating nothing', () => {
  const ex = runToDone(obsOpts({ reviewOutcomes: [OBS('test-author')] }))
  assert.equal(dispatches(ex, 'test-author-a1').length + dispatches(ex, 'implementer-a1').length, 0)
  assert.equal(decidesOf(ex, 'observation-fix').length, 0)
  const asks = decidesOf(ex, 'review-outcome')
  assert.deepEqual(asks[0].inputs.fixSeats, ['implementer'])
  assert.ok(JSON.stringify(asks).includes('fixSeat: test-author is not a fix seat of aaaaaaaa (implementer)'), JSON.stringify(asks))
})

test('OF-S4 (AC4, AC5): after the fix seat answers, one observation-fix decide carries the findings, a base and the worktree; false seats no reviewer and the dispositions carry the fixed id', () => {
  const ex = runToDone(obsOpts({ reviewOutcomes: [OBS('implementer')], observationFixes: [{ beyondFinding: false }] }))
  const asks = decidesOf(ex, 'observation-fix')
  assert.equal(asks.length, 1)
  assert.ok(norm(asks[0].method).endsWith('/methods/observation-fix.md'))
  const fix = dispatches(ex, 'implementer-a1:aaaaaaaa')
  assert.equal(fix.length, 1)
  assert.ok(ex.all.indexOf(fix[0]) < ex.all.indexOf(asks[0]), 'the decide follows the fix dispatch')
  assert.deepEqual(asks[0].inputs.findings, ['O1'])
  assert.ok(String(asks[0].inputs.base).startsWith(ex.heads[0].slice(0, 8)), 'base is the HEAD the reviewer judged: ' + asks[0].inputs.base)
  assert.equal(asks[0].inputs.short, 'aaaaaaaa')
  assert.equal(asks[0].inputs.cycle, 1)
  assert.equal(norm(asks[0].inputs.worktree), norm(ex.repo))
  assert.equal(dispatches(ex, 'reviewer-a1').length, 0)
  assert.equal(decidesOf(ex, 'review-outcome').length, 1)
  const disp = decidesOf(ex, 'dispositions')
  assert.equal(disp.length, 1)
  assert.ok(JSON.stringify(disp[0].inputs.fixed).includes('O1'), JSON.stringify(disp[0].inputs))
  assert.equal(ex.readState().phase, 'closed')
})

test('OF-S5 (AC6): beyondFinding true seats reviewer-a1 with exactly one RE-REVIEW line naming the previous reviewer HEAD and the fixed observations, then a second review-outcome', () => {
  const ex = runToDone(obsOpts({ reviewOutcomes: [OBS('implementer'), PASS_NONE()], observationFixes: [{ beyondFinding: true, reason: 'changes an output' }] }))
  const fix = dispatches(ex, 'implementer-a1:aaaaaaaa')
  const re = dispatches(ex, 'reviewer-a1:aaaaaaaa')
  assert.equal(fix.length, 1)
  assert.equal(re.length, 1)
  const [first, second] = decidesOf(ex, 'review-outcome')
  const ask = decidesOf(ex, 'observation-fix')
  assert.equal(ask.length, 1)
  assert.ok(second, 'a second review-outcome')
  const at = (a) => ex.all.indexOf(a)
  assert.ok(at(first) < at(fix[0]) && at(fix[0]) < at(ask[0]) && at(ask[0]) < at(re[0]) && at(re[0]) < at(second), 'verdict, fix, judgement, re-review, second verdict')
  const lines = promptLines(re[0], 'RE-REVIEW')
  assert.equal(lines.length, 1)
  assert.ok(lines[0].includes('RE-REVIEW A1'), lines[0])
  assert.ok(lines[0].includes(ex.heads[0].slice(0, 8)), lines[0])
  assert.ok(!lines[0].includes(ex.heads[1].slice(0, 8)), 'never the HEAD after the fix: ' + lines[0])
  assert.ok(lines[0].includes('fixed observations'), lines[0])
  assert.ok(lines[0].includes('O1'), lines[0])
  assert.equal(ex.readState().phase, 'closed')
})

test('OF-S6 (AC7): after a re-review Pass with a new observation the dispositions findings carry the ids of both cycles and fixed keeps the earlier-cycle id', () => {
  const ex = runToDone(obsOpts({
    reviewOutcomes: [OBS('implementer'), { verdict: 'pass-with-observations', blocking: [], observations: ['O2'], fixObservations: [] }],
    observationFixes: [{ beyondFinding: true }], dispositionLines: ['O1: fixed abc1234', 'O2: accepted: noted'],
  }))
  const disp = decidesOf(ex, 'dispositions')
  assert.equal(disp.length, 1)
  const findings = JSON.stringify(disp[0].inputs.findings)
  assert.ok(findings.includes('O1') && findings.includes('O2'), findings)
  assert.ok(JSON.stringify(disp[0].inputs.fixed).includes('O1'), JSON.stringify(disp[0].inputs))
  assert.equal(disp[0].reason, undefined, 'the complete register is accepted at the first ask')
})

test('OF-S7 (AC7): a mechanical Fail after an observation re-review runs implementer-a2 then reviewer-a2 whose RE-REVIEW A2 line names B1 and not the fixed observations', () => {
  const ex = runToDone(obsOpts({
    reviewOutcomes: [OBS('implementer'), FAIL_MECH(), PASS_NONE()], observationFixes: [{ beyondFinding: true }], dispositionLines: ['O1: fixed abc1234', 'B1: fixed abc1234'],
  }))
  const fix2 = dispatches(ex, 'implementer-a2:aaaaaaaa')
  const re2 = dispatches(ex, 'reviewer-a2:aaaaaaaa')
  assert.equal(fix2.length, 1)
  assert.equal(re2.length, 1)
  assert.ok(ex.all.indexOf(fix2[0]) < ex.all.indexOf(re2[0]))
  const lines = promptLines(re2[0], 'RE-REVIEW')
  assert.equal(lines.length, 1)
  assert.ok(lines[0].includes('RE-REVIEW A2'), lines[0])
  assert.ok(lines[0].includes('B1'), lines[0])
  assert.ok(!lines[0].includes('fixed observations'), lines[0])
  assert.equal(decidesOf(ex, 'observation-fix').length, 1, 'a Fail fix is not judged for beyondFinding')
})

test('OF-S8 (AC8): a bad observation-fix answer is re-asked once with a reason and then accepted; a second bad one stops the item with no reviewer', () => {
  const once = runToDone(obsOpts({ reviewOutcomes: [OBS('implementer')], badDecide: { 'observation-fix': { beyondFinding: 'yes' }, times: 1 } }))
  const asks = decidesOf(once, 'observation-fix')
  assert.equal(asks.length, 2)
  assert.equal(asks[0].reason, undefined)
  assert.equal(typeof asks[1].reason, 'string')
  assert.ok(asks[1].reason.length > 0)
  assert.equal(decidesOf(once, 'dispositions').length, 1, 'the good second answer proceeds')
  const twice = runToDone(obsOpts({ reviewOutcomes: [OBS('implementer')], badDecide: { 'observation-fix': { beyondFinding: 'yes' }, times: 2 } }))
  assert.equal(decidesOf(twice, 'observation-fix').length, 2, 'never a third ask')
  assert.equal(dispatches(twice, 'reviewer-a1').length, 0)
  assert.ok(stoppedText(twice).includes('observation-fix judgement invalid twice'), stoppedText(twice))
})

test('OF-S9 (AC9): observation-fix is a decide kind whose schema requires beyondFinding and types it boolean', () => {
  assert.ok(DECIDE_KINDS.includes('observation-fix'))
  assert.deepEqual(DECIDE_SCHEMAS['observation-fix'].required, ['beyondFinding'])
  assert.equal(DECIDE_SCHEMAS['observation-fix'].properties.beyondFinding.type, 'boolean')
})

test('OF probe: a second observation cycle seats implementer-a2 and asks a second observation-fix', () => {
  const ex = runToDone(obsOpts({
    reviewOutcomes: [OBS('implementer'), OBS('implementer', ['O2']), PASS_NONE()],
    observationFixes: [{ beyondFinding: true }, { beyondFinding: false }], dispositionLines: ['O1: fixed abc1234', 'O2: fixed abc1234'],
  }))
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 1)
  assert.equal(dispatches(ex, 'implementer-a2:aaaaaaaa').length, 1)
  assert.equal(decidesOf(ex, 'observation-fix').length, 2)
  assert.equal(dispatches(ex, 'reviewer-a2').length, 0, 'the second judgement was false')
})

test('OF probe: fixSeat test-author on a mechanical Fail still seats test-author-a1 then reviewer-a1 and asks no observation-fix', () => {
  const ex = runToDone(obsOpts({ testAuthorStage: true, reviewOutcomes: [FAIL_MECH('test-author'), PASS_NONE()], dispositionLines: ['B1: fixed abc1234'] }))
  assert.equal(dispatches(ex, 'test-author-a1:aaaaaaaa').length, 1)
  assert.equal(dispatches(ex, 'reviewer-a1:aaaaaaaa').length, 1)
  assert.equal(decidesOf(ex, 'observation-fix').length, 0)
})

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

// =============================================================================================
// Item e3ee784c: the follow-ups of the 4d338a11 review. Scenario ids FU-S4..FU-S12 are the item's frozen
// `test-plan` S4-S12 (prefixed because S1-S17 name an earlier item's scenarios in this file; S1-S3 are the
// edits to the AC5, AC7 and AC14 tests above). Oracles: the item's task-scope (Build, Fixtures, D1),
// 4d338a11's task-scope items 4, 6, 9 and 12, and methods/review-outcome.md. BLIND test author: no
// implementation source was opened by any tool.
// =============================================================================================

const FU_SWEEP = [{ kind: 'docs', grep: 'g', hits: 1, disposed: 1, unowned: ['docs/a.md'] }]
const FU_ID = 'dddddddd-4444-4444-8444-444444444444'
const followFault = (answer) => (a) => (isTool(a, 'items_read') && (a.args || {}).select === 'get' && String((a.args || {}).itemId).startsWith('dddddddd') ? answer(a) : undefined)
const routesLines = (ex) => decisionTexts(ex).flatMap((t) => t.split('\n')).filter((l) => l.startsWith('routes:'))
const followOpts = (owner, answer, extra = {}) => ({ reviewItems: ['aaaaaaaa'], sweepA: FU_SWEEP, routeOwner: owner, fault: followFault(answer), ...extra })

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
const parentTransition = (a, trigger) => isTool(a, 'advance') && opsOf(a).some((o) => o.op === 'transition' && String(o.itemId) === PARENT && o.trigger === trigger)
const featureFault = ({ role = 'review', refuse = {} } = {}) => {
  // 0024: the feature type declares its reviewer seat with its dispatch, as a real config does.
  const base = parentFault({ feature: true, seats: [{ name: 'reviewer', phase: 'review', model: 'opus', effort: 'high' }] })
  return (a, ex) => {
    const args = a.args || {}
    if (isTool(a, 'items_read') && args.select === 'context' && String(args.itemId) === PARENT) {
      return { ok: true, data: { item: { id: PARENT, role }, schema: [{ key: 'review-checklist', role: 'review' }] } }
    }
    for (const [trigger, code] of Object.entries(refuse)) if (parentTransition(a, trigger)) return partialFailure(code)
    return base(a, ex)
  }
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

// =============================================================================================
// Item c48dcbbb: a route target that step's own fix seat stops falls back to the routes wait (scenarios S1-S4, S9
// of its frozen `test-plan`). Oracles: its task-scope D1, AC1, AC2, AC5, AC6 and the test-plan literals, never the
// code's output. BLIND test author: no implementation source was opened by any tool.
// Setup: items aaaaaaaa and bbbbbbbb are in review; the hit is bbbbbbbb's docs/b.md routed to amendment:aaaaaaaa.
// =============================================================================================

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

// =============================================================================================
// Item a81f3b63: step and R12 follow-ups (frozen test-plan S1-S12). BLIND test author: no production
// source was opened; oracles are the item's acceptance criteria, the test-plan literals and the
// existing tests cited per scenario. S1, S6 and S7 are regression pins that pass at base (D4).
// =============================================================================================

const gitArgvs = (ex) => ex.all.filter((a) => a.kind === 'git').map((a) => (a.argv || a.args || []).map(String))
const updateRefs = (ex) => gitArgvs(ex).filter((argv) => argv.includes('update-ref'))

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

// =============================================================================================
// Item adb6cc21: Ship. Written by the item's implementer with the production source open; the scenario ids are
// the item's task-scope test strategy. The fake server answers the closed run's reads once `server.on` is set.
// =============================================================================================

const DECISION = 'dddddddd-1111-4111-8111-111111111111'
const MERGE_SHA = 'c'.repeat(40)
const SHIP_A = 'aaaaaaaa'

const READY = { role: 'review', start: 'terminal', missing: [], filled: true }

// items: per short {gated, record, role, start, missing, filled}; bbbbbbbb is already terminal unless a test says so.
function shipServer({ items = {}, decision = () => ({ status: 'open' }) } = {}) {
  const server = { on: false, items: { aaaaaaaa: { ...READY }, bbbbbbbb: { role: 'terminal' }, ...items }, decision }
  server.fault = (a) => {
    if (!server.on) return undefined
    const args = a.args || {}
    const ok = (data) => ({ ok: true, data })
    if (isTool(a, 'items_read') && String(args.itemId) === PARENT) return ok(args.select === 'schema' ? { type: 'feature', notes: [] } : { item: { id: PARENT, role: 'review' }, schema: [] })
    if (isTool(a, 'items_read') && args.select === 'list') return ok({ items: [] })
    if (isTool(a, 'items_read') && (args.select === 'schema' || args.select === 'context')) {
      const s = server.items[String(args.itemId).slice(0, 8)]
      const notes = [{ key: 'session-tracking', role: 'work' }]
      if (s.gated) notes.push({ key: 'acceptance', role: 'review', satisfiedBy: { decision_class: 'acceptance' } })
      if (s.record) notes.push({ key: 'ship', role: 'work', purpose: 'ship-record', seat: 'orchestrator' })
      if (args.select === 'schema') return ok({ type: 'feature-task', notes })
      return ok({
        item: { id: args.itemId, role: s.role },
        schema: notes.map((n) => ({ key: n.key, role: n.role, filled: n.key === 'acceptance' ? s.filled === true : true })),
        gateStatus: { canAdvance: (s.missing || []).length === 0, missing: s.missing || [] },
        transitions: s.start ? { start: s.start } : {},
      })
    }
    if (isTool(a, 'decisions_write')) return ok({ results: [{ ok: true, id: DECISION, status: 'open' }] })
    if (isTool(a, 'decisions_read')) return ok({ items: [{ id: DECISION, ...server.decision() }] })
    return undefined
  }
  return server
}

// A closed run over a real repo, with the given declared steps, ready for Ship events.
function shipRun(postRun, serverOpts = {}, extra = {}) {
  const server = shipServer(serverOpts)
  const ex = runToDone({
    headRepo: true, baseFromRepo: true, fault: server.fault,
    mutatePlan: (b) => { b.meta.postRun = postRun; if (extra.parent) b.meta.scopeId = PARENT },
    ...extra,
  })
  assert.equal(ex.readState().phase, 'closed')
  server.on = true
  ex.server = server
  return ex
}

// Sends one event to the closed run and carries every batch to done. -> the actions of this entry
function shipFlow(ex, event, max = 20) {
  let res = ex.invoke([event])
  const flat = []
  for (let i = 0; i < max; i += 1) {
    assert.equal(res.code, 0, res.stdout + res.stderr)
    flat.push(...res.out.actions)
    if (res.out.actions.some((a) => a.kind === 'done')) return flat
    const results = []
    for (const a of res.out.actions) { const r = ex.perform(a); if (r) results.push(r) }
    res = ex.invoke(results)
  }
  throw new Error('ship flow did not finish within ' + max + ' calls')
}

const SHIP = { event: 'ship', items: [SHIP_A] }
const MERGED = { event: 'merged', sha: MERGE_SHA, items: [SHIP_A] }
const FOLD = [{ step: 'fold', when: 'accept', rule: 'fold-rule' }]
const LIVE = [{ step: 'live', when: 'post-merge' }]
const stepDecides = (flat) => flat.filter((a) => a.kind === 'decide' && a.decideKind === 'project-step')
const reportsOf = (flat) => flat.filter((a) => a.kind === 'report').map((a) => a.text)
const armed = (flat) => reportsOf(flat).some((t) => t.includes('arm the merge'))
const upserts = (flat) => flat.filter((a) => hasOp(a, 'notes_write', 'upsert'))
const advances = (flat) => flat.filter((a) => isTool(a, 'advance'))
const raises = (flat) => flat.filter((a) => hasOp(a, 'decisions_write', 'raise'))
const noToken = (flat) => assert.deepEqual(flat.filter((a) => a.tokenFile).map((a) => a.saveAs), [], 'RS-S9: no Ship action carries a token file')

test('adb6cc21 RS-S1 (AC7): ship and merged follow the close; an unknown or empty items list exits 2; nothing is written', () => {
  const open = new Executor({ reviewItems: [SHIP_A] })
  open.run({ until: (batch) => batch.some((a) => a.kind === 'dispatch') })
  assert.notEqual(open.readState().phase, 'closed')
  const before = readFileSync(open.statePath, 'utf8')
  for (const event of [SHIP, MERGED]) assert.equal(open.invoke([event]).code, 2, event.event + ' on an open run')
  assert.equal(readFileSync(open.statePath, 'utf8'), before)

  const ex = shipRun(FOLD)
  const closed = readFileSync(ex.statePath, 'utf8')
  for (const event of [{ event: 'ship', items: ['99999999'] }, { event: 'ship', items: [] }, { ...MERGED, items: ['99999999'] }, { event: 'merged', items: [SHIP_A] }, { event: 'bogus' }]) {
    assert.equal(ex.invoke([event]).code, 2, JSON.stringify(event))
  }
  assert.equal(readFileSync(ex.statePath, 'utf8'), closed)
})

test('adb6cc21 RS-S2 (AC1): a gated item that is not accepted runs no accept step; once accepted the step runs and the merge may be armed', () => {
  const no = shipRun(FOLD, { items: { aaaaaaaa: { ...READY, gated: true, filled: false, missing: ['acceptance'] } } })
  const flatNo = shipFlow(no, SHIP)
  assert.equal(stepDecides(flatNo).length, 0)
  assert.equal(armed(flatNo), false)
  assert.ok(reportsOf(flatNo).some((t) => t.includes('aaaaaaaa not accepted')), reportsOf(flatNo).join('|'))

  const yes = shipRun(FOLD, { items: { aaaaaaaa: { ...READY, gated: true } } })
  const flat = shipFlow(yes, SHIP)
  const rule = flat.findIndex((a) => isTool(a, 'config') && JSON.stringify(a).includes('fold-rule'))
  const decide = flat.indexOf(stepDecides(flat)[0])
  const arm = flat.findIndex((a) => a.kind === 'report' && a.text.includes('arm the merge'))
  assert.ok(rule >= 0 && rule < decide && decide < arm, `rule ${rule}, decide ${decide}, arm ${arm}`)
  noToken(flat)
})

test('703514b4: a Ship report says the run is closed, never open', () => {
  const reports = reportsOf(shipFlow(shipRun(FOLD), SHIP))
  assert.ok(reports.length > 0)
  for (const text of reports) assert.match(text, /^run: status closed /m)
})

test('adb6cc21 RS-S3 (AC2): on an ungated type the ship event runs the accept steps, then reports the arm; items not ready are listed', () => {
  const ex = shipRun(FOLD, { items: { bbbbbbbb: { role: 'work', start: 'review', missing: [] } } })
  const flat = shipFlow(ex, { event: 'ship' })
  assert.equal(stepDecides(flat).length, 1)
  assert.ok(armed(flat))
  assert.ok(reportsOf(flat).some((t) => t.includes('bbbbbbbb start reaches review')), reportsOf(flat).join('|'))
  assert.equal(ex.readState().postRun.ship.items.bbbbbbbb, undefined)
})

test('adb6cc21 RS-S4 (AC3): an accept step runs under the commit protocol and its commits are verified', () => {
  const committing = (trailer) => (a, ex) => {
    if (a.decideKind !== 'project-step') return undefined
    ex.stepSha = gitIn(ex.repo, ['commit', '--allow-empty', '-q', '-m', 'docs: fold [aaaaaaaa]', ...(trailer ? ['-m', trailer] : [])])
    return { step: 'fold', outcome: 'done' }
  }
  const good = shipRun(FOLD, {}, { onDecide: committing('Seat: fold') })
  const flat = shipFlow(good, SHIP)
  const inputs = stepDecides(flat)[0].inputs
  assert.equal(inputs.when, 'accept')
  assert.equal(inputs.trailer, 'Seat: fold')
  assert.deepEqual(inputs.worktrees.map((w) => ({ ...w, path: norm(w.path) })), [{ path: norm(good.bound.args.items[0].worktree), shorts: [SHIP_A] }])
  assert.equal(typeof inputs.commitRule, 'string')
  assert.ok(armed(flat))
  assert.equal(good.readState().postRun.ship.items.aaaaaaaa.status, 'merge-ready')

  const bad = shipRun(FOLD, {}, { onDecide: committing(null) })
  const flatBad = shipFlow(bad, SHIP)
  assert.equal(armed(flatBad), false)
  assert.ok(reportsOf(flatBad).some((t) => t.includes(bad.stepSha.slice(0, 7))), reportsOf(flatBad).join('|'))
  assert.equal(bad.readState().postRun.ship.items.aaaaaaaa.status, 'accepted')

  const failed = shipRun(FOLD, {}, { onDecide: (a) => (a.decideKind === 'project-step' ? { step: 'fold', outcome: 'failed', reason: 'it broke' } : undefined) })
  const flatFailed = shipFlow(failed, SHIP)
  assert.equal(armed(flatFailed), false)
  assert.ok(reportsOf(flatFailed).some((t) => t.includes('accept step fold: it broke')), reportsOf(flatFailed).join('|'))
})

test('adb6cc21 RS-S4 (AC3): with no served commit rule the accept step takes the bundled one', () => {
  const server = shipServer()
  const ex = runToDone({
    headRepo: true, baseFromRepo: true, mutatePlan: (b) => { b.meta.postRun = [{ step: 'fold', when: 'accept' }] },
    fault: (a, x) => (server.on && isTool(a, 'config') ? { ok: false, error: { code: 'partial_failure' }, data: { results: [{ ok: false, error: { code: 'not_found' } }] } } : server.fault(a, x)),
  })
  server.on = true
  const flat = shipFlow(ex, SHIP)
  assert.ok(norm(stepDecides(flat)[0].inputs.commitRule).endsWith('/bundled-rules/protocol.commit.md'), stepDecides(flat)[0].inputs.commitRule)
})

test('adb6cc21 RS-S5 (AC3): a second ship event for merge-ready items runs no accept step and reports the arm again', () => {
  const ex = shipRun(FOLD)
  shipFlow(ex, SHIP)
  const again = shipFlow(ex, SHIP)
  assert.equal(stepDecides(again).length, 0)
  assert.ok(armed(again))
})

test('adb6cc21 RS-S6 (AC4): a post-merge step that fails twice raises one decision and leaves the item unshipped; retry and skip answer it', () => {
  const notRun = (a) => (a.decideKind === 'project-step' && !a.saveAs.endsWith('-a1.json') ? { step: 'live', outcome: 'not-run', reason: 'no host' } : undefined)
  const record = { items: { aaaaaaaa: { ...READY, record: true, missing: ['ship'] } } }
  const held = (answer) => {
    let current = { status: 'open' }
    const ex = shipRun(LIVE, { ...record, decision: () => current }, { onDecide: notRun, parent: true })
    const first = shipFlow(ex, MERGED)
    assert.equal(stepDecides(first).length, 2, 'the step, then its one retry')
    assert.ok(stepDecides(first)[1].saveAs.endsWith('-live-retry.json'), stepDecides(first)[1].saveAs)
    assert.equal(raises(first).length, 1)
    const op = opOf(raises(first)[0], 'raise')
    assert.equal(op.class, 'deviation')
    assert.equal(op.block, false)
    assert.deepEqual(op.options.map((o) => o.key), ['retry', 'skip'])
    assert.equal(op.recommended, 'retry')
    assert.ok(String(op.itemId).startsWith(SHIP_A))
    assert.equal(upserts(first).length + advances(first).length, 0, 'no record and no advance')
    assert.equal(first.filter((a) => String(a.saveAs).includes('feature-')).length, 0, 'no feature closure')
    noToken(first)

    const open = shipFlow(ex, MERGED)
    assert.equal(stepDecides(open).length + raises(open).length + upserts(open).length + advances(open).length, 0, 'an open decision holds')
    current = { status: 'answered', answer: { option: answer } }
    const next = shipFlow(ex, MERGED)
    noToken(next)
    return next
  }
  const retried = held('retry')
  assert.equal(stepDecides(retried).length, 1, 'retry asks the step once more')
  assert.equal(upserts(retried).length, 1)
  assert.equal(advances(retried).length, 1)
  assert.match(opOf(upserts(retried)[0], 'upsert').body, /Post-merge: live done/)

  const skipped = held('skip')
  assert.equal(stepDecides(skipped).length, 0)
  assert.match(opOf(upserts(skipped)[0], 'upsert').body, /Post-merge: live skipped by decision dddddddd/)
  assert.equal(advances(skipped).length, 1)
})

test('adb6cc21 RS-S7 (AC5): a clean merge writes the declared ship record, then starts the item, then runs feature closure; no record, no upsert', () => {
  const ex = shipRun(LIVE, { items: { aaaaaaaa: { ...READY, record: true, missing: ['ship'] } } }, { parent: true })
  shipFlow(ex, SHIP)
  const flat = shipFlow(ex, MERGED)
  const write = flat.indexOf(upserts(flat)[0])
  const start = flat.indexOf(advances(flat)[0])
  const feature = flat.findIndex((a) => isTool(a, 'items_read') && String((a.args || {}).itemId) === PARENT)
  assert.ok(write >= 0 && write < start && start < feature, `upsert ${write}, advance ${start}, feature ${feature}`)
  const op = opOf(upserts(flat)[0], 'upsert')
  assert.equal(op.key, 'ship')
  assert.equal(op.role, 'work')
  assert.match(op.body, /^Shipped: merge cccccccccccc, run r-/)
  assert.deepEqual(transitionsOf(advances(flat)[0]).map((t) => t.trigger), ['start'])
  assert.equal(advances(flat).length, 1, 'never a second advance on a parent')
  noToken(flat)

  const plain = shipRun(LIVE)
  shipFlow(plain, SHIP)
  const flatPlain = shipFlow(plain, MERGED)
  assert.equal(upserts(flatPlain).length, 0)
  assert.equal(advances(flatPlain).length, 1)
})

test('adb6cc21 RS-S8 (AC6): a later merged event ships an item from server state when its declared record is missing, and only then', () => {
  const lacks = shipRun(LIVE, { items: { aaaaaaaa: { ...READY, record: true, missing: ['ship'] } } })
  const flat = shipFlow(lacks, MERGED)
  assert.equal(upserts(flat).length, 1)
  assert.equal(advances(flat).length, 1)

  for (const state of [{ ...READY, record: true }, { ...READY }]) {
    const ex = shipRun(LIVE, { items: { aaaaaaaa: state } })
    const none = shipFlow(ex, MERGED)
    assert.equal(upserts(none).length + advances(none).length, 0, JSON.stringify(state))
    assert.equal(stepDecides(none).length, 1, 'the post-merge step still runs')
  }
})

test('adb6cc21 RS-S8 (AC6): a refused advance stops the item and says why; a later merged event tries it again', () => {
  let refuse = true
  const server = shipServer()
  const ex = runToDone({
    headRepo: true, baseFromRepo: true, mutatePlan: (b) => { b.meta.postRun = [] },
    fault: (a, x) => (server.on && isTool(a, 'advance') && refuse ? { ok: false, error: { code: 'partial_failure' }, data: { results: [{ index: 0, ok: false, error: { code: 'gate_blocked' } }] } } : server.fault(a, x)),
  })
  server.on = true
  shipFlow(ex, SHIP)
  const first = shipFlow(ex, MERGED)
  assert.ok(reportsOf(first).some((t) => t.includes('aaaaaaaa advance gate_blocked')), reportsOf(first).join('|'))
  refuse = false
  const second = shipFlow(ex, MERGED)
  assert.equal(advances(second).length, 1)
  assert.equal(ex.readState().postRun.items.aaaaaaaa.status, 'shipped')
})

test('adb6cc21 RS-S10 (AC5): feature closure reads the parent and its children again on each entry, so a later merge reviews the feature', () => {
  let children = [{ id: 'k1', role: 'terminal' }, { id: 'k2', role: 'review' }]
  const server = shipServer()
  const ex = runToDone({
    headRepo: true, baseFromRepo: true, mutatePlan: (b) => { b.meta.postRun = []; b.meta.scopeId = PARENT },
    fault: (a, x) => {
      if (server.on && isTool(a, 'items_read') && (a.args || {}).select === 'list') return { ok: true, data: { items: children } }
      if (server.on && isTool(a, 'items_read') && String((a.args || {}).itemId) === PARENT) {
        const data = (a.args || {}).select === 'schema'
          ? { type: 'feature', notes: [{ key: 'review-checklist', role: 'review' }], seats: [{ name: 'reviewer', phase: 'review', model: 'opus', effort: 'high' }] }
          : { item: { id: PARENT, role: 'review' }, schema: [{ key: 'review-checklist', role: 'review' }] }
        return { ok: true, data }
      }
      return server.fault(a, x)
    },
  })
  server.on = true
  const reviewers = (flat) => flat.filter((a) => a.kind === 'dispatch' && String(a.agent.description).startsWith('reviewer:' + P8))
  assert.equal(reviewers(shipFlow(ex, MERGED)).length, 0, 'a child is still open')
  children = [{ id: 'k1', role: 'terminal' }, { id: 'k2', role: 'terminal' }]
  assert.equal(reviewers(shipFlow(ex, MERGED)).length, 1)
})

test('4362bcf9: feature closure reads every page of children, so an open child past the first page holds the review', () => {
  let last = { ok: true, data: { items: [{ id: 'k51', role: 'work' }] } }
  const server = shipServer()
  const ex = runToDone({
    headRepo: true, baseFromRepo: true, mutatePlan: (b) => { b.meta.postRun = []; b.meta.scopeId = PARENT },
    fault: (a, x) => {
      const args = a.args || {}
      if (server.on && isTool(a, 'items_read') && args.select === 'list' && args.parentId === PARENT) {
        return args.cursor === 'c2' ? last : { ok: true, data: { items: [{ id: 'k1', role: 'terminal' }], page: { next: 'c2' } } }
      }
      if (server.on && isTool(a, 'items_read') && String(args.itemId) === PARENT) {
        const data = args.select === 'schema'
          ? { type: 'feature', notes: [{ key: 'review-checklist', role: 'review' }], seats: [{ name: 'reviewer', phase: 'review', model: 'opus', effort: 'high' }] }
          : { item: { id: PARENT, role: 'review' }, schema: [{ key: 'review-checklist', role: 'review' }] }
        return { ok: true, data }
      }
      return server.fault(a, x)
    },
  })
  server.on = true
  const reviewers = () => shipFlow(ex, MERGED).filter((a) => a.kind === 'dispatch' && String(a.agent.description).startsWith('reviewer:' + P8)).length
  assert.equal(reviewers(), 0, 'the child on page 2 is open')
  last = { ok: false, error: { code: 'internal' } }
  assert.equal(reviewers(), 0, 'page 2 cannot be read')
  last = { ok: true, data: { items: [{ id: 'k51', role: 'terminal' }] } }
  assert.equal(reviewers(), 1)
})


// =============================================================================================
// Item 77a1348d: the post-merge inputs carry the merge and the shipped run's record, for the cleanup step.
// =============================================================================================

test('77a1348d: the post-merge decide inputs carry sha and shipped, with created true only for an add this run made', () => {
  const record = (b) => {
    b.meta.postRun = LIVE
    b.args.items[0].worktree = '/repo/trees/a'
    b.args.items[1].worktree = '/repo/trees/b'
    b.meta.worktreesToCreate = [{ path: '/repo/Trees/a/', branch: b.args.items[0].branch }, { path: '/repo/trees/b', branch: b.args.items[1].branch }]
  }
  const ex = shipRun(LIVE, { items: { bbbbbbbb: { ...READY } } }, { mutatePlan: record })
  mkdirSync(join(ex.runDir, 'step', 'plan'), { recursive: true })
  writeFileSync(join(ex.runDir, 'step', 'plan', 'worktree-0.json'), JSON.stringify({ status: 0, stdout: '' }))
  writeFileSync(join(ex.runDir, 'step', 'plan', 'worktree-1.json'), JSON.stringify({ status: 128, stdout: '' }))
  shipFlow(ex, { event: 'ship' })
  const inputs = stepDecides(shipFlow(ex, { event: 'merged', sha: MERGE_SHA }))[0].inputs
  const args = ex.bound.args
  assert.equal(inputs.sha, MERGE_SHA)
  const { worktrees, ...shipped } = inputs.shipped
  assert.deepEqual(shipped, { runId: args.runId, rootId: args.rootId, repoRoot: args.repoRoot, mode: args.worktreeMode, scopeId: ex.bound.meta.scopeId || null })
  assert.deepEqual(worktrees.map((w) => ({ path: w.path, branch: w.branch, created: w.created, unshipped: w.unshipped })), [
    { path: '/repo/trees/a', branch: args.items[0].branch, created: true, unshipped: [] },
    { path: '/repo/trees/b', branch: args.items[1].branch, created: false, unshipped: [] },
  ])
  assert.deepEqual(worktrees[0].items, [{ short: args.items[0].short, id: args.items[0].id, seats: [...new Set(args.items[0].stages.map((s) => s.seat))] }])
})

test('c5272162: a worktree add that succeeded on a retry counts as created by the run', () => {
  const ex = shipRun(LIVE, { items: { bbbbbbbb: { ...READY } } }, { mutatePlan: (b) => {
    b.meta.postRun = LIVE
    b.args.items[0].worktree = '/repo/trees/a'
    b.args.items[1].worktree = '/repo/trees/b'
    b.meta.worktreesToCreate = [{ path: '/repo/trees/a' }, { path: '/repo/trees/b' }]
  } })
  const save = (name, status) => writeFileSync(join(ex.runDir, 'step', 'plan', name), JSON.stringify({ status, stdout: '' }))
  mkdirSync(join(ex.runDir, 'step', 'plan'), { recursive: true })
  save('worktree-0.json', 128)
  save('worktree-0.r1.json', 128)
  save('worktree-0.r2.json', 0)
  save('worktree-1.json', 128)
  save('worktree-1.r1.json', 128)
  shipFlow(ex, { event: 'ship' })
  const { shipped } = stepDecides(shipFlow(ex, { event: 'merged', sha: MERGE_SHA }))[0].inputs
  assert.deepEqual(shipped.worktrees.map((w) => [w.path, w.created]), [['/repo/trees/a', true], ['/repo/trees/b', false]])
})

test('77a1348d: shipped lists only the shipping items, and names the others of a shared worktree as unshipped', () => {
  const ex = shipRun(LIVE, {}, { mutatePlan: (b) => { b.meta.postRun = LIVE; b.args.items.forEach((it) => { it.worktree = '/repo/trees/shared' }) } })
  shipFlow(ex, SHIP)
  const { worktrees } = stepDecides(shipFlow(ex, MERGED))[0].inputs.shipped
  assert.equal(worktrees.length, 1)
  assert.deepEqual(worktrees[0].items.map((i) => i.short), [SHIP_A])
  assert.deepEqual(worktrees[0].unshipped, ['bbbbbbbb'])
  assert.equal(worktrees[0].created, false)
})

test('77a1348d: a merged event sent after the worktrees are gone still selects an appliesTo step, from the repository root', () => {
  const repo = tmpDir('merged-repo-')
  gitIn(repo, ['init', '-q'])
  gitIn(repo, ['commit', '--allow-empty', '-q', '-m', 'base'])
  mkdirSync(join(repo, 'docs'))
  writeFileSync(join(repo, 'docs', 'a.md'), 'a\n')
  gitIn(repo, ['add', '-A'])
  const sha = gitIn(repo, ['commit', '-q', '-m', 'change'])
  const steps = [{ step: 'live', when: 'post-merge', appliesTo: ['docs/**'] }]
  const ex = shipRun(steps, {}, {
    headRepo: false, baseFromRepo: false,
    mutatePlan: (b) => { b.meta.postRun = steps; b.args.repoRoot = repo; b.args.items.forEach((it) => { it.worktree = join(repo, 'removed') }) },
  })
  assert.equal(stepDecides(shipFlow(ex, { event: 'merged', sha, items: [SHIP_A] })).length, 1)
})

test('77a1348d: a merged event whose items all finished before the merge still runs the step, and shipped covers their worktrees', () => {
  const ex = shipRun(LIVE, { items: { aaaaaaaa: { role: 'terminal' }, bbbbbbbb: { role: 'terminal' } } }, {
    mutatePlan: (b) => {
      b.meta.postRun = LIVE
      b.args.items.forEach((it) => { it.worktree = `/repo/trees/${it.short}` })
      b.meta.worktreesToCreate = b.args.items.map((it) => ({ path: it.worktree, branch: it.branch }))
    },
  })
  mkdirSync(join(ex.runDir, 'step', 'plan'), { recursive: true })
  for (const i of [0, 1]) writeFileSync(join(ex.runDir, 'step', 'plan', `worktree-${i}.json`), JSON.stringify({ status: 0, stdout: '' }))
  const flat = shipFlow(ex, { event: 'merged', sha: MERGE_SHA })
  const decides = stepDecides(flat)
  assert.equal(decides.length, 1)
  const { worktrees } = decides[0].inputs.shipped
  assert.deepEqual(worktrees.map((w) => [w.path, w.created, w.unshipped, w.items.map((i) => i.short)]),
    ex.bound.args.items.map((it) => [`/repo/trees/${it.short}`, true, [], [it.short]]))
  assert.equal(upserts(flat).length + advances(flat).length, 0, 'a finished item is not shipped again')
})

test('77a1348d: in a shared worktree a terminal target is finished, and a target neither shipping nor terminal is unshipped', () => {
  const shared = (b) => { b.meta.postRun = LIVE; b.args.items.forEach((it) => { it.worktree = '/repo/trees/shared' }) }
  const recordOf = (bbbbbbbb) => {
    const ex = shipRun(LIVE, bbbbbbbb ? { items: { bbbbbbbb } } : {}, { mutatePlan: shared })
    shipFlow(ex, SHIP)
    return stepDecides(shipFlow(ex, { event: 'merged', sha: MERGE_SHA }))[0].inputs.shipped.worktrees[0]
  }
  const done = recordOf()
  assert.deepEqual([done.items.map((i) => i.short).sort(), done.unshipped], [[SHIP_A, 'bbbbbbbb'], []])
  const open = recordOf({ role: 'work', start: 'review', missing: [] })
  assert.deepEqual([open.items.map((i) => i.short), open.unshipped], [[SHIP_A], ['bbbbbbbb']])
})

// =============================================================================================
// Item 8934e6dd: a decision report always means something waits. Orchestrator work goes to the orchestrator
// (a decide, then a notice), a ruling by a word becomes a decision on the board, notices get their own event,
// ownership-only verify findings are judged, and the closed report counts what the orchestrator settled.
// =============================================================================================

const noticesOf = (ex) => ex.reports.filter((r) => r.event === 'notice')
const decisionReportsOf = (ex) => ex.reports.filter((r) => r.event === 'decision')
const ONFAIL_STOP = (b) => { b.meta.review = { ...(b.meta.review || {}), onFail: 'stop' } }
const NO_PLANNER = (b) => b.args.items.forEach((it) => { it.stages = it.stages.filter((st) => st.seat !== 'planner') })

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

for (const kind of ['background-agent', 'repl']) {
  test(`8934e6dd D1 (${kind}): the live-owed step is the orchestrator's own decide at the wait name, with no decision report before it and a notice after it; resolved advances the item`, () => {
    const ex = runToDone({
      executor: { kind }, mutatePlan: HANDOFF_LIVE_OWED, reviewItems: ['bbbbbbbb'],
      bodies: { 'bbbbbbbb:specification': MATRIX }, fault: deferredOnReread, stepText: () => 'resolved',
    })
    const asks = decidesOf(ex, 'orchestrator-step')
    assert.equal(asks.length, 1)
    assert.match(norm(asks[0].saveAs), /\/live-owed-wait\.json$/)
    assert.equal(asks[0].inputs.step, 'live-owed')
    assert.deepEqual(asks[0].inputs.accept, ['hold', 'resolved'])
    assert.deepEqual(asks[0].inputs.items, ['bbbbbbbb'])
    assert.equal(asks[0].inputs.needs, 'live-owed bbbbbbbb: the orchestrator runs or defers the open entries, then answers resolved (or hold: stays in work)')
    assert.equal(waitsOf(ex, /live-owed-wait/).length, 0, 'no wait: the executor does the step itself')
    assert.ok(!decisionReportsOf(ex).some((r) => /live-owed/.test(r.text)), 'no decision report names the step')
    const notice = noticesOf(ex).find((r) => /live-owed bbbbbbbb/.test(r.text))
    assert.ok(notice, JSON.stringify(ex.reports.map((r) => r.text)))
    assert.match(notice.text, /notice: live-owed bbbbbbbb: resolved by the orchestrator\n/)
    assert.match(notice.text, /needs: nothing$/)
    assert.ok(ex.all.indexOf(asks[0]) < ex.all.indexOf(notice), 'the notice follows the answer')
    assert.match(norm(notice.saveAs), /\/notice-report-live-owed\.json$/)
    const lateAdvance = ex.all.findIndex((a) => isTool(a, 'advance') && transitionsOf(a).some((t) => t.itemId === B))
    assert.ok(lateAdvance > ex.all.indexOf(asks[0]), 'resolved: the held item is advanced into review after the answer')
    assert.equal(notice.to, 'main')
  })

  test(`8934e6dd D2 (${kind}): the routes step is a decide at routes-wait, and routed or stop is told in a notice`, () => {
    const run = (word) => runToDone({ executor: { kind }, reviewItems: ['aaaaaaaa'], sweepA: ROUTE_SWEEP, routeOwner: 'amendment:cccccccc', stepText: () => word })
    const routed = run('routed')
    const ask = decidesOf(routed, 'orchestrator-step')[0]
    assert.match(norm(ask.saveAs), /\/routes-wait\.json$/)
    assert.equal(ask.inputs.step, 'routes')
    assert.deepEqual(ask.inputs.accept, ['routed', 'stop'])
    assert.deepEqual(ask.inputs.routes, [{ file: 'docs/a.md', owner: 'amendment:cccccccc' }])
    assert.equal(ask.inputs.needs, 'the orchestrator applies the routes, then answers routed (or stop)')
    assert.equal(waitsOf(routed, /routes-wait/).length, 0)
    assert.ok(!decisionReportsOf(routed).some((r) => /routes:/.test(r.text)), 'no decision report lists the routes')
    assert.ok(noticesOf(routed).some((r) => /notice: routes aaaaaaaa: routed by the orchestrator/.test(r.text)))
    assert.ok(!/route-unowned stopped/.test(JSON.stringify(routed.readState().postRun.items.aaaaaaaa)))
    const stop = run('stop')
    assert.match(JSON.stringify(stop.readState().postRun.items.aaaaaaaa), /route-unowned stopped by ruling/)
    assert.ok(noticesOf(stop).some((r) => /notice: routes aaaaaaaa: stop by the orchestrator/.test(r.text)))
  })
}

test('8934e6dd D3: the amended step of a ruling-needed fail on a planner-less item is the orchestrator\'s own decide; amended runs the fix seat, stop ends the item', () => {
  const run = (word) => runToDone({
    executor: BG, reviewItems: ['aaaaaaaa'], headRepo: true, mutatePlan: NO_PLANNER, noPlannerSeat: true,
    reviewOutcomes: [{ ...FAIL_B1(), class: 'ruling-needed' }, PASS_O2()], dispositionLines: GOOD_LINES(), stepText: () => word,
  })
  const ex = run('amended')
  const ask = decidesOf(ex, 'orchestrator-step').find((a) => /\/aaaaaaaa\/amended-0\.json$/.test(norm(a.saveAs)))
  assert.ok(ask, 'the amended decide')
  assert.equal(ask.inputs.step, 'amended')
  assert.deepEqual(ask.inputs.accept, ['amended', 'stop'])
  assert.equal(ask.inputs.needs, 'the orchestrator rules fail A1 of aaaaaaaa (no planner seat): write amendment A1, then answer amended')
  assert.equal(waitsOf(ex, /amended-0/).length, 0)
  assert.equal(dispatches(ex, 'implementer-a1:aaaaaaaa').length, 1)
  assert.ok(noticesOf(ex).some((r) => /notice: amended aaaaaaaa: amended by the orchestrator/.test(r.text)))
  const stop = run('stop')
  assert.equal(dispatches(stop, 'implementer-a1').length, 0)
  assert.match(JSON.stringify(stop.readState().postRun.items.aaaaaaaa), /ruling-needed fix cycle stopped by ruling/)
})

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

// =============================================================================================
// Item a23dfba7: a diff git could not read is an error, never "no file changed", for every declared step with appliesTo.
// =============================================================================================

const DOCS_LIVE = [{ step: 'live', when: 'post-merge', appliesTo: ['docs/**'] }]
const NO_SUCH_SHA = 'e'.repeat(40)
const fetches = (flat) => flat.filter((a) => a.kind === 'git' && a.argv.includes('fetch'))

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
