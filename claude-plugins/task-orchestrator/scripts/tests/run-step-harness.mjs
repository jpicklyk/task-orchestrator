// run-step-harness.mjs - what the run-step-*.test.mjs files share: the plan fixtures, the fake server and the
// executor simulator (`Executor`) that drives `run-planner.mjs step`. Not a test file.

import '../../hooks/tests/hermetic-home.mjs'
import { after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadWaveCore } from '../lib/wave-core.mjs'
import { initState, next, stageResult, resultFromState } from '../run-exec-lib.mjs'

export const HERE = dirname(fileURLToPath(import.meta.url))
export const PLUGIN_ROOT = join(HERE, '..', '..')
export const CLI = join(PLUGIN_ROOT, 'scripts', 'run-planner.mjs')
export const FIXTURES = join(HERE, 'fixtures', 'run-planner')
export const NOW = '2026-09-28T12:00:00Z'
export const SERVER_RUN = '8f14e45f-ceea-4672-8a3e-5e8f4a9b7c10'
export const A = 'aaaaaaaa-1111-4111-8111-111111111111'
export const B = 'bbbbbbbb-2222-4222-8222-222222222222'
export const SHA_B = 'b'.repeat(40)
export const BS = String.fromCharCode(92)

// Every temp dir a fixture makes is removed when the file's tests end (a81f3b63 AC10).
export const TMP_DIRS = []
export const tmpDir = (prefix) => { const d = mkdtempSync(join(tmpdir(), prefix)); TMP_DIRS.push(d); return d }
after(() => { for (const d of TMP_DIRS) rmSync(d, { recursive: true, force: true, maxRetries: 5 }) })

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------
export const norm = (p) => String(p).split(BS).join('/').toLowerCase()
export const isTool = (a, name) => a.kind === 'call' && new RegExp(name + '$').test(String(a.tool || ''))
export const opsOf = (a) => (Array.isArray(a.ops) ? a.ops : (a.args && Array.isArray(a.args.ops) ? a.args.ops : []))
export const hasOp = (a, tool, op) => isTool(a, tool) && opsOf(a).some((o) => o.op === op)
export const opOf = (a, op) => opsOf(a).find((o) => o.op === op)

export function collect(value, pred, out = []) {
  if (Array.isArray(value)) value.forEach((v) => collect(v, pred, out))
  else if (value && typeof value === 'object') {
    if (pred(value)) out.push(value)
    Object.values(value).forEach((v) => collect(v, pred, out))
  }
  return out
}
export const transitionsOf = (a) => collect(a, (o) => typeof o.trigger === 'string')
export const kindsOf = (batch) => batch.map((a) => a.kind)

export function planFor(dir, { method = 'B', mutate, fixture = 'independent-two.json' } = {}) {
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
export function envelope(output, extra = {}) {
  return {
    status: 'done', reason: 'ok', notes: [], commits: { pre: '', post: '' }, files: [],
    modelReported: 'fake', entry: { applied: true, newRole: 'work' }, output, ...extra,
  }
}

export function plannerOut({ sweep = [], redProofShape = 'none', short = 'x', mainFiles } = {}) {
  return {
    proceed: true, blockReason: 'none', diagnosisCorrections: 'none', defectClassSiblings: 'none',
    decisions: 'none', missingApiOrSeam: 'none', testPlanStatus: 'none',
    mainFiles: mainFiles || [`src/${short}.js`], docFiles: [], testFiles: [], existingTestEdits: [], redProofShape, sweep,
  }
}

export function implementerOut() {
  return {
    mainFilesChanged: [], docFilesChanged: [], verify: [], failingExistingTests: [],
    preExistingFailures: [], publicSurface: 'none', deviations: 'none',
  }
}

// A Method B run whose execution half is complete (every stage done), state phase `launched`.
export function completedMethodB(bound, { commitsB = false, sweepA = [], sweepB = [], shape = 'none', postB, mainFiles, declarations } = {}) {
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
export const ORCH_OWNS_TRACKING = (b) => b.args.items.forEach((it) => {
  it.orchestratorNotes = ['session-tracking']
  it.stages.find((st) => st.seat === 'implementer').notes = []
})

// Runs git in a throwaway repo and returns the repo's HEAD after the command.
export function gitIn(dir, args) {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' })
  assert.equal(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr)
  const h = spawnSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' })
  return h.status === 0 ? h.stdout.trim() : ''
}
export const EXECUTOR = { contract: 'run-wave/executor-v1', kind: 'user-session', workflow: false, reissue: true, reportTo: 'main', skills: [] }

// ---------------------------------------------------------------------------------------------
// The executor simulator
// ---------------------------------------------------------------------------------------------
export class Executor {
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

export function runToDone(opts) {
  const ex = new Executor(opts)
  const res = ex.run()
  assert.equal(res.code, 0, res.stderr + res.stdout)
  assert.ok(ex.doneAction, 'the run ends in a done action')
  return ex
}

// 6d985ea8: a review-handoff run whose item has a State matrix live-owed cell and no Live-owed line. Rule live-checks:
// the first fill of session-tracking writes the line from the matrix, and an open entry holds the item in work. The
// run stays open for a person to run or defer the entry; once it is deferred the item is advanced into review and
// reaches the handoff, and the closed report's needs names what is still owed.
export const HANDOFF_LIVE_OWED = (b) => {
  ORCH_OWNS_TRACKING(b)
  b.meta.review = { mode: 'handoff', skill: 'implement', step: 'wave.md Step 5', onFail: 'stop' }
}
export const MATRIX = '## State matrix\n| row | terminal | headless |\n| fresh session | live-owed: cd repo; claude -p probe after the cache refresh | n/a: none |'

export const deferredOnReread = (a) => {
  if (!isTool(a, 'notes_read') || (a.args || {}).key !== 'session-tracking' || !/session-tracking-live/.test(String(a.saveAs))) return null
  return { ok: true, data: { key: 'session-tracking', role: 'work', version: 2, body: 'Outcome: x\n**Live-owed**: cd repo, claude -p probe after the cache refresh deferred: cccccccc' } }
}
export const answerLiveOwed = (word) => (a) => (/live-owed-wait/.test(String(a.saveAs)) ? word : undefined)

// 8934e6dd: item bbbbbbbb's tagged commit writes b.js, which no planning note declares (an ownership-only verify finding)
export const UNOWNED_COMMIT_B = (repo) => {
  writeFileSync(join(repo, 'b.js'), 'x')
  gitIn(repo, ['add', 'b.js'])
  return gitIn(repo, ['commit', '-q', '-m', 'feat: b [bbbbbbbb]', '-m', 'Seat: implementer'])
}
export const BG = { kind: 'background-agent', reportTo: 'main' }

// Decide kinds (T9). Each has a good output, a bad one that is re-asked with a reason once, and a second bad one that ends it.
export const DECIDE_SETUPS = {
  'orchestrator-step': { opts: { executor: BG, bodies: { 'bbbbbbbb:session-tracking': 'Outcome: x\n**Live-owed**: desktop check of the pane' } }, bad: { text: 'perhaps' } },
  'unowned-writes': { opts: { headRepo: true, baseFromRepo: true, commitB: UNOWNED_COMMIT_B }, bad: { items: [{ short: 'bbbbbbbb', verdict: 'maybe', reason: 'x' }] } },
  'closure-lines': { opts: { mutatePlan: ORCH_OWNS_TRACKING }, bad: { items: [{ short: 'aaaaaaaa', deviations: 'none', friction: 'none' }] } },
  'red-proof': { opts: { shape: 'bug-fix revert' }, bad: { nope: [] } },
  'route-unowned': { opts: { sweepA: [{ kind: 'docs', grep: 'g', hits: 1, disposed: 1, unowned: ['docs/a.md'] }] }, bad: { routes: [] } },
  'review-outcome': { opts: { reviewItems: ['aaaaaaaa'] }, bad: { verdict: 'maybe', blocking: [], observations: [], fixObservations: [] } },
  dispositions: { opts: { reviewItems: ['aaaaaaaa'] }, bad: { lines: ['o1: accepted: noted'], count: '2 of 2 disposed' } },
  'observation-fix': { opts: { reviewItems: ['aaaaaaaa'], headRepo: true, reviewOutcomes: [{ verdict: 'pass-with-observations', blocking: [], observations: ['O1'], fixSeat: 'implementer', fixObservations: ['O1'] }], dispositionLines: ['O1: fixed abc1234'] }, bad: { beyondFinding: 'yes' } },
}

export function checkTurns(ex) {
  let expected = ex.initialTurns
  for (const t of ex.turnsSeen) {
    if (t.noResult || t.afterWait) expected += 1
    assert.equal(t.turns, expected, JSON.stringify(t))
  }
}
export const FAIL_B1 = () => ({ verdict: 'fail', blocking: ['B1'], observations: ['O1'], class: 'mechanical', reason: 'B1 pins its fix', fixSeat: 'implementer', fixObservations: [] })
export const PASS_O2 = () => ({ verdict: 'pass-with-observations', blocking: [], observations: ['O2'], fixObservations: [] })
export const GOOD_LINES = () => ['B1: fixed abc1234', 'O1: accepted: noted', 'O2: accepted: noted']

// A review Fail with blocking B1 (and observation O1), then a Pass with observation O2, on the reviewed item.
export const fixCycleOpts = (extra = {}) => ({ reviewItems: ['aaaaaaaa'], headRepo: true, reviewOutcomes: [FAIL_B1(), PASS_O2()], dispositionLines: GOOD_LINES(), ...extra })
export const dispatches = (ex, label) => ex.all.filter((a) => a.kind === 'dispatch' && String((a.agent || {}).description || '').startsWith(label))
export const decidesOf = (ex, kind) => ex.all.filter((a) => a.kind === 'decide' && ex.kindOf(a) === kind)
export const advanceIds = (ex) => ex.all.filter((a) => isTool(a, 'advance')).flatMap((a) => transitionsOf(a)).map((t) => t.itemId).sort()
export const errorAnswer = (code, extra = {}) => ({ ok: false, error: { code, kind: 'permanent', message: 'refused', fix: 'f', detail: {}, ...extra } })
export const forItem = (a, short) => String((a.args || {}).itemId || '').startsWith(short)
export const isSchemaRead = (a, short) => isTool(a, 'items_read') && (a.args || {}).select === 'schema' && forItem(a, short)

export function mergeFlow(ex, max = 14) {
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
export const PARENT = 'cccccccc-9999-4999-8999-999999999999'
export const P8 = 'cccccccc'
export const withParent = (b) => { b.meta.scopeId = PARENT }

export const partialFailure = (code, extra = {}) => ({
  ok: false,
  error: { code: 'partial_failure', kind: 'permanent', message: '1 of 1 elements failed.' },
  data: { results: [{ index: 0, ok: false, error: { code, fix: 'f', detail: { pauseReason: 'manual', pauseDecisionId: null }, ...extra } }], summary: { ok: 0, failed: 1 } },
})
export const closedText = (ex) => (ex.reports.find((r) => r.event === 'closed') || {}).text || ''
export const decisionTexts = (ex) => ex.reports.filter((r) => r.event === 'decision').map((r) => r.text)
export const waitsOf = (ex, re) => ex.all.filter((a) => a.kind === 'wait' && re.test(norm(a.saveAs)))

// Answers the reads of the wave parent (PARENT): its schema, its context and children, and its notes.
export function parentFault({ schemaNotes, bodies = {}, feature = false, dispatchBySeat, seats, fault } = {}) {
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

// Record 0025: each review Fail's class, reason, ruler and fix seats go in the item's dispatch provenance.
export const provenanceWrites = (ex, short) => ex.calls.filter((a) => hasOp(a, 'notes_write', 'upsert') && opsOf(a).some((o) => o.key === 'delegation-metadata' && String(o.itemId || '').startsWith(short)))

export const lastProvenanceBody = (ex, short) => {
  const w = provenanceWrites(ex, short)
  return w.length ? opsOf(w[w.length - 1]).find((o) => o.key === 'delegation-metadata').body : ''
}
export const ROUTE_SWEEP = [{ kind: 'docs', grep: 'g', hits: 1, disposed: 1, unowned: ['docs/a.md'] }]
export const isCarryRouteWrite = (a) => hasOp(a, 'notes_write', 'upsert') && opsOf(a).some((o) => String(o.key || '').startsWith('carry-in-route-'))
export const firstReviewerAssign = (ex) => ex.all.findIndex((a) => hasOp(a, 'runs_write', 'assign') && opsOf(a).some((o) => o.seat === 'reviewer'))
export const both = (...fs) => (b) => fs.forEach((f) => f(b))
export const OBS = (seat, ids = ['O1']) => ({ verdict: 'pass-with-observations', blocking: [], observations: ids, ...(seat ? { fixSeat: seat } : {}), fixObservations: ids })
export const PASS_NONE = () => ({ verdict: 'pass', blocking: [], observations: [], fixObservations: [] })
export const obsOpts = (extra = {}) => ({ reviewItems: ['aaaaaaaa'], headRepo: true, dispositionLines: ['O1: fixed abc1234'], ...extra })
export const promptLines = (a, needle) => a.agent.prompt.split(String.fromCharCode(10)).filter((l) => l.includes(needle))
export const stoppedText = (ex) => JSON.stringify([ex.reports, ex.doneAction])
export const routesLines = (ex) => decisionTexts(ex).flatMap((t) => t.split('\n')).filter((l) => l.startsWith('routes:'))
export const parentTransition = (a, trigger) => isTool(a, 'advance') && opsOf(a).some((o) => o.op === 'transition' && String(o.itemId) === PARENT && o.trigger === trigger)

export const featureFault = ({ role = 'review', refuse = {} } = {}) => {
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
export const DECISION = 'dddddddd-1111-4111-8111-111111111111'
export const MERGE_SHA = 'c'.repeat(40)
export const SHIP_A = 'aaaaaaaa'
export const READY = { role: 'review', start: 'terminal', missing: [], filled: true }

// items: per short {gated, record, role, start, missing, filled}; bbbbbbbb is already terminal unless a test says so.
export function shipServer({ items = {}, decision = () => ({ status: 'open' }) } = {}) {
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
export function shipRun(postRun, serverOpts = {}, extra = {}) {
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
export function shipFlow(ex, event, max = 20) {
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
export const SHIP = { event: 'ship', items: [SHIP_A] }
export const MERGED = { event: 'merged', sha: MERGE_SHA, items: [SHIP_A] }
export const FOLD = [{ step: 'fold', when: 'accept', rule: 'fold-rule' }]
export const LIVE = [{ step: 'live', when: 'post-merge' }]
export const stepDecides = (flat) => flat.filter((a) => a.kind === 'decide' && a.decideKind === 'project-step')
export const reportsOf = (flat) => flat.filter((a) => a.kind === 'report').map((a) => a.text)
export const armed = (flat) => reportsOf(flat).some((t) => t.includes('arm the merge'))
export const upserts = (flat) => flat.filter((a) => hasOp(a, 'notes_write', 'upsert'))
export const advances = (flat) => flat.filter((a) => isTool(a, 'advance'))
export const raises = (flat) => flat.filter((a) => hasOp(a, 'decisions_write', 'raise'))
export const noticesOf = (ex) => ex.reports.filter((r) => r.event === 'notice')
export const decisionReportsOf = (ex) => ex.reports.filter((r) => r.event === 'decision')
export const NO_PLANNER = (b) => b.args.items.forEach((it) => { it.stages = it.stages.filter((st) => st.seat !== 'planner') })
export const fetches = (flat) => flat.filter((a) => a.kind === 'git' && a.argv.includes('fetch'))
