// Coverage for item ec1143e7 (run-planner `step`: the planning half, the resume matrix, run-wave/request-v1).
// Scenario ids S1-S17 and the probes match the item's frozen `test-plan` note.
//
// BLIND test author: no production source (scripts/run-planner.mjs, scripts/lib/run-step*.mjs,
// scripts/run-exec-lib.mjs, scripts/run-planner-lib.mjs) was opened by any tool. Oracles are the task-scope
// items (TS), design/orchestrator-design.md (removed; in git history) "The `step` contract", run-wave SKILL.md at 7b46f1124 (SKILL@),
// method-b.md at 7b46f1124, post-run.md "Carrying out a batch" (the public executor protocol) and the existing
// fixtures. Every expected value is a literal derived from those, never from running the code under test.
// The action shapes (kind names, saveAs, tokenOut, accept lists, redactTokenFiles, sendTo) are read from the
// executor protocol text; the CLI was driven only as a black box to learn the batch order of the planning half.
//
// The tests drive the real CLI (`run-planner.mjs step --start <request> | --run <folder> --executor <file>
// [--result <file>]`) by spawnSync, through an executor simulator (`Plan` below) that carries out each action
// the way the executor protocol says: saves every answer at its saveAs, applies tokenOut (writes the value to
// its file, deletes the field), and answers with one {id, ok} per action in batch order.

import '../../hooks/tests/hermetic-home.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { DECIDE_KINDS, DECIDE_SCHEMAS } from '../lib/run-step.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = join(HERE, '..', '..')
const CLI = join(PLUGIN_ROOT, 'scripts', 'run-planner.mjs')
const FIXTURES = join(HERE, 'fixtures', 'run-planner')
const BS = String.fromCharCode(92)
const NOW = '2026-09-28T12:00:00Z'
const ROOT = '00000000-0000-4000-8000-000000000000'
const ANC = 'cccccccc-3333-4333-8333-333333333333'
const SERVER_RUN = '8f14e45f-ceea-4672-8a3e-5e8f4a9b7c10'
const A = 'aaaaaaaa-1111-4111-8111-111111111111'
const B = 'bbbbbbbb-2222-4222-8222-222222222222'
const RUN_SECRET = 'RUN-TOKEN-SECRET-9f3a'
const SEAT_SECRET = 'SEAT-TOKEN-SECRET-4c1d'

const norm = (p) => String(p).split(BS).join('/')
const isTool = (a, name) => a.kind === 'call' && new RegExp(name + '$').test(String(a.tool || ''))
const opsOf = (a) => (Array.isArray(a.ops) ? a.ops : (a.args && Array.isArray(a.args.ops) ? a.args.ops : []))
const hasOp = (a, tool, op) => isTool(a, tool) && opsOf(a).some((o) => o.op === op)
const text = (a) => JSON.stringify(a)

function snapshotFrom(fixture, mutate) {
  const s = JSON.parse(readFileSync(join(FIXTURES, fixture), 'utf8'))
  s.rulesServed = ['protocol.entry-seat', 'protocol.in-phase-seat', 'protocol.read-only-agent', 'commit-discipline', 'protocol.commit'].map((key) => ({ key, rulesVersion: '1' }))
  // 0024: seat skills come only from a seat's declared list, so the seats declare the lists a setup template writes.
  const LISTS = { planner: ['task-orchestrator-engineering:planning-standards', 'task-orchestrator-engineering:designing-modules'], implementer: ['task-orchestrator-engineering:test-authoring'] }
  for (const schema of Object.values(s.schemas || {})) {
    for (const seat of schema.seats || []) if (LISTS[seat.name] && seat.skills === undefined) seat.skills = LISTS[seat.name]
  }
  if (Array.isArray(s.features) && !s.features.includes('seatSkills')) s.features.push('seatSkills')
  if (mutate) mutate(s)
  return s
}

const BASE_EXECUTOR = { contract: 'run-wave/executor-v1', kind: 'user-session', workflow: false, reissue: true, reportTo: 'user', skills: ['x'] }

// ---------------------------------------------------------------------------------------------
// The executor simulator
// ---------------------------------------------------------------------------------------------

class Plan {
  constructor(o = {}) {
    this.o = o
    this.dir = o.dir || mkdtempSync(join(tmpdir(), 'run-step-plan-'))
    this.sp = norm(join(this.dir, 'sp'))
    mkdirSync(this.sp, { recursive: true })
    this.request = o.request || {
      contract: 'run-wave/request-v1', scratchpad: this.sp, target: o.target === undefined ? { ancestorId: ANC } : o.target,
      rootId: ROOT, flags: o.flags || { method: 'B' }, checkpoint: o.checkpoint || 'autonomous',
    }
    this.requestPath = join(this.dir, 'request.json')
    this.executorPath = join(this.dir, 'executor.json')
    this.executor = { ...BASE_EXECUTOR, skills: o.skills || ['x'], ...(o.executor || {}) }
    writeFileSync(this.requestPath, JSON.stringify(this.request))
    writeFileSync(this.executorPath, JSON.stringify(this.executor))
    this.batches = []
    this.all = []
    this.outs = []
    this.stdouts = []
    this.helperCalls = []
    this.counts = {}
    this.res = null
  }

  setExecutor(patch) {
    this.executor = { ...this.executor, ...patch }
    writeFileSync(this.executorPath, JSON.stringify(this.executor))
  }

  cli(args) {
    const env = { ...process.env, TASK_ORCHESTRATOR_API_URL: 'http://127.0.0.1:9' }
    const r = spawnSync(process.execPath, [CLI, 'step', ...args, '--executor', this.executorPath, '--now', NOW], { encoding: 'utf8', env })
    let out = null
    try { out = JSON.parse(r.stdout) } catch { /* not JSON */ }
    this.stdouts.push(r.stdout)
    if (out) this.outs.push(out)
    return { code: r.status, out, stdout: r.stdout, stderr: r.stderr }
  }

  record(r) {
    if (r.code === 0 && r.out && Array.isArray(r.out.actions)) {
      this.batches.push(r.out.actions)
      this.all.push(...r.out.actions)
      this.run = r.out.run
    }
    this.res = r
    return r
  }

  start() { return this.record(this.cli(['--start', this.requestPath])) }
  resume(folder) { return this.record(this.cli(['--run', folder || this.run])) }
  send(results) {
    const rp = join(this.dir, 'result-' + Math.random().toString(16).slice(2) + '.json')
    writeFileSync(rp, typeof results === 'string' ? results : JSON.stringify(results))
    return this.record(this.cli(['--run', this.run, '--result', rp]))
  }

  save(a, answer) {
    mkdirSync(dirname(a.saveAs), { recursive: true })
    writeFileSync(a.saveAs, JSON.stringify(answer))
  }

  snapshot() {
    let s = snapshotFrom(this.o.fixture || 'independent-two.json', this.o.snap)
    if (this.counts.scopesRun && this.o.afterScopes) s = this.o.afterScopes(s)
    return s
  }

  perform(a) {
    if (a.kind === 'done') return null
    let answer = this.o.answer ? this.o.answer(a, this) : undefined
    if (answer === undefined) answer = this.defaultAnswer(a)
    if (answer !== null) {
      for (const t of a.tokenOut || []) {
        const parts = t.field.split('.')
        let cur = answer
        for (let k = 0; k < parts.length - 1 && cur; k += 1) cur = cur[parts[k]]
        const last = parts[parts.length - 1]
        if (cur && last in cur) {
          mkdirSync(dirname(t.path), { recursive: true })
          writeFileSync(t.path, String(cur[last]) + '\n')
          delete cur[last]
        }
      }
      if (a.saveAs) this.save(a, answer)
    }
    return { id: a.id, ok: true }
  }

  defaultAnswer(a) {
    if (a.kind === 'call') {
      const ops = opsOf(a)
      let data = { results: ops.map(() => ({ ok: true })) }
      if (isTool(a, 'runs_read')) {
        const args = a.args || {}
        const own = this.o.ownRun
        const row = own ? { id: SERVER_RUN, runId: SERVER_RUN, label: own.planId, status: 'open', scopeId: ANC, hints: { plan: own.planId, phase: own.phase, method: own.method || 'A', worktreeMode: 'per-item' } } : null
        if (args.select === 'list') { const rows = row && args.status === 'open' ? [row] : (((this.o.runs || {})[args.status]) || []); data = { items: rows, page: {} } }
        else if (args.select === 'get') data = row ? { ...row } : {}
        else if (args.select === 'frontier') data = { runId: SERVER_RUN, inFlight: [], ready: [], waiting: [] }
        else if (args.select === 'seats') data = { runId: SERVER_RUN, seats: [] }
        else data = { items: [], page: {} }
      } else if (isTool(a, 'items_read')) data = { items: [], page: {} }
      if (hasOp(a, 'runs_write', 'open')) data = { results: [{ ok: true, runId: SERVER_RUN, orchestratorToken: RUN_SECRET }] }
      if (hasOp(a, 'runs_write', 'assign')) data = { results: ops.map(() => ({ ok: true, seatToken: SEAT_SECRET })) }
      return { ok: true, data }
    }
    if (a.kind === 'helper') {
      this.helperCalls.push(a)
      const argv = (a.argv || []).map(String)
      const hx = this.o.helperExit
      if (hx && hx.exit !== 0) return { exit: hx.exit, stdout: hx.stdout || '', stderr: hx.stderr || '' }
      const i = argv.indexOf('--out')
      if (argv.includes('snapshot') && i >= 0) {
        if (argv.includes('--scopes')) this.counts.scopesRun = (this.counts.scopesRun || 0) + 1
        else if (this.o.needsScopes && !this.counts.scopesAsked) {
          this.counts.scopesAsked = 1
          return { exit: 0, stdout: JSON.stringify({ needs: { scopes: this.o.needsScopes } }), stderr: '' }
        }
        mkdirSync(dirname(argv[i + 1]), { recursive: true })
        writeFileSync(argv[i + 1], JSON.stringify(this.snapshot()))
      }
      return { exit: 0, stdout: '', stderr: '' }
    }
    if (a.kind === 'git') return this.o.git ? this.o.git(a, this) : { status: 0, stdout: '' }
    if (a.kind === 'workflow') return { ok: true, taskId: 't1', runId: 'w1', scriptPath: '/p' }
    if (a.kind === 'dispatch') return { ok: true, text: 'seat final text' }
    if (a.kind === 'wait') return { ok: true, text: this.o.waitText ? this.o.waitText(a, this) : (a.accept || ['go'])[0] }
    if (a.kind === 'decide') return this.o.decide ? this.o.decide(a, this) : {}
    return { ok: true }
  }

  carry(batch) {
    const results = []
    for (const a of batch) { const r = this.perform(a); if (r) results.push(r) }
    return results
  }

  // Carries out batches until `until(batch)` is true (that batch is NOT carried out), a done action, or a non-zero exit.
  drive({ until, max = 80 } = {}) {
    let r = this.res || this.start()
    for (let i = 0; i < max; i += 1) {
      if (r.code !== 0) return r
      const batch = r.out.actions
      if (until && until(batch, this)) return r
      if (batch.some((a) => a.kind === 'done')) return r
      r = this.send(this.carry(batch))
    }
    throw new Error('did not finish within ' + max + ' batches')
  }

  statePath(folder) { return join(folder || this.run, 'state.json') }
  readState(folder) { return JSON.parse(readFileSync(this.statePath(folder), 'utf8')) }
  hasOpen() { return this.all.some((a) => hasOp(a, 'runs_write', 'open')) }
  last() { const b = this.batches[this.batches.length - 1] || []; return b[b.length - 1] }
  doneText() { const d = this.all.find((a) => a.kind === 'done'); return d ? text(d) : '' }
}

// The `Seat skills:` names of explain's output for the independent-two fixture, read from the checkpoint report
// the planning half shows (the explain table), so the F8 oracle is "the names on that line", not a typed list.
let SEATS = null
function seatSkills() {
  if (SEATS) return SEATS
  const p = new Plan({ skills: ['x'] })
  const r = p.drive({ until: (b) => b.some((a) => a.kind === 'report' && a.event === 'checkpoint') })
  assert.equal(r.code, 0, r.stderr)
  const rep = r.out.actions.find((a) => a.kind === 'report' && a.event === 'checkpoint')
  const m = /Seat skills: ([^\n]+)/.exec(rep.text)
  assert.ok(m, 'the checkpoint report carries explain\'s Seat skills line')
  SEATS = m[1].split(',').map((s) => s.trim()).filter(Boolean)
  assert.ok(SEATS.length > 0)
  return SEATS
}

const GOOD = () => ({ skills: seatSkills() })
const isCheckpoint = (b) => b.some((a) => a.kind === 'report' && a.event === 'checkpoint')

// =============================================================================================
// Happy
// =============================================================================================

test('S1 (AC1): --start, user-session, workflow true, autonomous: ends in a workflow action for implement-wave, every output carries run, only step writes state.json', () => {
  const p = new Plan({ ...GOOD(), flags: {}, executor: { workflow: true } })
  const first = p.start()
  assert.equal(first.code, 0, first.stderr)
  assert.equal(typeof first.out.run, 'string')
  const pre = first.out.run
  assert.match(norm(pre), /\/run-wave\/pre-cccccccc$/, 'the pre folder is pre-<first 8 hex of the ancestor id>')
  assert.equal(p.readState(pre).phase, 'planning', 'step wrote state {phase: planning} itself')
  const r = p.drive({ until: (b) => b.some((a) => a.kind === 'workflow') })
  assert.equal(r.code, 0, r.stderr + r.stdout)
  const wf = r.out.actions.find((a) => a.kind === 'workflow')
  assert.equal(wf.name, 'task-orchestrator:implement-wave')
  assert.ok(wf.args && typeof wf.args === 'object' && !Array.isArray(wf.args), 'args is a real object')
  for (const o of p.outs) assert.equal(typeof o.run, 'string', 'every output carries run')
  assert.match(norm(r.out.run), /\/run-wave\/r-[0-9]{12}-[0-9a-f]{8}$/, 'after the plan, run is the run folder')
  assert.equal(p.readState(r.out.run).method, 'A')
})

test('S2 (AC1): workflow false and no flags.method: Method B, the first dispatch batch has <seat>:<short> [<model>/<effort>] descriptions and redactTokenFiles', () => {
  const p = new Plan({ ...GOOD(), flags: {} })
  const r = p.drive({ until: (b) => b.some((a) => a.kind === 'dispatch') })
  assert.equal(r.code, 0, r.stderr + r.stdout)
  const d = r.out.actions.filter((a) => a.kind === 'dispatch')
  assert.deepEqual(d.map((a) => a.agent.description.split(' ')[0]).sort(), ['planner:aaaaaaaa', 'planner:bbbbbbbb'])
  for (const a of d) {
    assert.match(a.agent.description, /^planner:[0-9a-f]{8} \[[^\]/]+\/[^\]/]+\]$/)
    assert.ok(Array.isArray(a.redactTokenFiles) && a.redactTokenFiles.length >= 1, 'redactTokenFiles lists the batch token files')
    for (const f of a.redactTokenFiles) assert.match(norm(f), /\/tokens\/[^/]+\.token$/)
  }
  const plan = JSON.parse(readFileSync(join(r.out.run, 'plan.json'), 'utf8'))
  assert.equal(plan.meta.method, 'B')
})

test('S3 (AC2): snapshot, plan and state exist in <runId>/ before the open is emitted; --run on the pre folder answers {run, actions: []}', () => {
  const p = new Plan({ ...GOOD() })
  const first = p.start()
  const pre = first.out.run
  const r = p.drive({ until: (b) => b.some((a) => hasOp(a, 'runs_write', 'open')) })
  assert.equal(r.code, 0, r.stderr + r.stdout)
  const folder = r.out.run
  for (const f of ['snapshot.json', 'plan.json', 'state.json']) assert.ok(existsSync(join(folder, f)), f + ' exists before the open call is carried out')
  assert.equal(JSON.parse(readFileSync(join(folder, 'plan.json'), 'utf8')).contract, 'run-wave/plan-doc-v1')
  assert.equal(JSON.parse(readFileSync(join(folder, 'snapshot.json'), 'utf8')).contract, 'run-wave/snapshot-v1')
  const again = p.cli(['--run', pre])
  assert.equal(again.code, 0, again.stderr)
  assert.equal(again.out.run, folder)
  assert.deepEqual(again.out.actions, [])
})

test('S4 (AC3): collaborative ends the checkpoint batch in wait [approve, stop]; stop is done and nothing is opened; approve goes on to the open', () => {
  const stop = new Plan({ ...GOOD(), checkpoint: 'collaborative', waitText: () => 'stop' })
  const r = stop.drive()
  assert.equal(r.code, 0, r.stderr)
  const w = stop.all.find((a) => a.kind === 'wait')
  assert.ok(w, 'a wait is emitted')
  assert.deepEqual(w.accept, ['approve', 'stop'])
  assert.equal(w.for, 'message')
  assert.ok(stop.all.some((a) => a.kind === 'report' && a.event === 'checkpoint'), 'the explain table is reported first')
  assert.ok(r.out.actions.some((a) => a.kind === 'done'))
  assert.equal(stop.hasOpen(), false, 'stop opens nothing')
  assert.ok(!stop.all.some((a) => a.kind === 'git' && /worktree/.test(text(a.argv))), 'stop creates no worktree')
  const go = new Plan({ ...GOOD(), checkpoint: 'collaborative' })
  go.drive({ until: () => go.hasOpen() })
  const r2 = go.drive({ until: (b) => b.some((a) => hasOp(a, 'runs_write', 'open')) })
  assert.equal(r2.code, 0, r2.stderr)
  assert.ok(r2.out.actions.some((a) => hasOp(a, 'runs_write', 'open')), 'approve reaches the open')
})

test('S5 (AC3): autonomous waits when the plan excluded something; with both excluded and degradations empty it does not (M1)', () => {
  const excl = new Plan({ ...GOOD(), fixture: 'container-in-ready.json', checkpoint: 'autonomous' })
  const r = excl.drive({ until: (b) => b.some((a) => a.kind === 'wait') || b.some((a) => hasOp(a, 'runs_write', 'open')) })
  assert.equal(r.code, 0, r.stderr)
  assert.match(excl.all.find((a) => a.kind === 'report' && a.event === 'checkpoint').text, /Refusals\/excluded: cccccccc/, 'the fixture excludes its container')
  const w = r.out.actions.find((a) => a.kind === 'wait')
  assert.ok(w, 'a non-empty excluded list requires a human look: a wait')
  assert.deepEqual(w.accept, ['approve', 'stop'])
  assert.equal(excl.hasOpen(), false)
  const clean = new Plan({ ...GOOD(), checkpoint: 'autonomous' })
  const r2 = clean.drive({ until: (b) => b.some((a) => hasOp(a, 'runs_write', 'open')) })
  assert.equal(r2.code, 0, r2.stderr)
  assert.match(clean.all.find((a) => a.kind === 'report' && a.event === 'checkpoint').text, /Refusals\/excluded: none/)
  assert.match(clean.all.find((a) => a.kind === 'report' && a.event === 'checkpoint').text, /Degradations: none/)
  assert.ok(!clean.all.some((a) => a.kind === 'wait'), 'both empty: no wait before the open')
})

test('S5 (post-plan): the post-plan checkpoint proceeds like autonomous when both lists are empty', () => {
  const p = new Plan({ ...GOOD(), checkpoint: 'post-plan' })
  const r = p.drive({ until: (b) => b.some((a) => hasOp(a, 'runs_write', 'open')) })
  assert.equal(r.code, 0, r.stderr)
  assert.ok(!p.all.some((a) => a.kind === 'wait'))
})

test('S6 (AC3, existing surface): --run at phase planned (Method B) exits 0 and emits an update recording phase launched', () => {
  const p = new Plan({ ...GOOD() })
  const r = p.drive({ until: (b) => b.some((a) => hasOp(a, 'runs_write', 'update') && text(a).includes('"phase":"planned"')) })
  assert.equal(r.code, 0, r.stderr + r.stdout)
  // carry out the planned update batch, then look at what is on disk: phase planned
  const sent = p.send(p.carry(r.out.actions))
  assert.equal(sent.code, 0, sent.stderr)
  const folder = r.out.run
  assert.equal(p.readState(folder).phase, 'planned', 'the launched update has not been carried out yet, so the state still says planned')
  // a fresh entry: the state is forced to planned (a session that died right after the planned update)
  const st = p.readState(folder)
  writeFileSync(p.statePath(folder), JSON.stringify({ ...st, phase: 'planned' }))
  const again = p.cli(['--run', folder])
  assert.equal(again.code, 0, again.stderr + again.stdout)
  const upd = again.out.actions.find((a) => hasOp(a, 'runs_write', 'update'))
  assert.ok(upd, 'an update action is emitted')
  assert.ok(text(upd).includes('"phase":"launched"'), 'the update records phase launched')
})

// =============================================================================================
// Failure
// =============================================================================================

test('S7 (AC4): a missing or differently-cased Seat skills name waits [recheck, stop] for a user session; recheck re-reads the executor (M2)', () => {
  const names = seatSkills()
  for (const skills of [['x'], names.slice(1), names.map((n) => n.toUpperCase())]) {
    const p = new Plan({ skills })
    const r = p.drive({ until: (b) => b.some((a) => a.kind === 'wait') })
    assert.equal(r.code, 0, r.stderr)
    const w = r.out.actions.find((a) => a.kind === 'wait')
    assert.ok(w, 'skills ' + JSON.stringify(skills) + ' must wait')
    assert.deepEqual(w.accept, ['recheck', 'stop'])
    assert.equal(p.hasOpen(), false, 'no open before Step 4')
    assert.ok(!p.all.some((a) => a.kind === 'git' && /worktree/.test(text(a.argv))), 'no worktree before the check passes')
  }
  const p = new Plan({ skills: ['x'], waitText: () => 'recheck' })
  p.drive({ until: (b) => b.some((a) => a.kind === 'wait') })
  p.setExecutor({ skills: names })
  const r = p.drive({ until: (b) => b.some((a) => hasOp(a, 'runs_write', 'open')) })
  assert.equal(r.code, 0, r.stderr + r.stdout)
  assert.ok(r.out.actions.some((a) => hasOp(a, 'runs_write', 'open')), 'after the executor lists the names, recheck proceeds to the open')
})

test('S7 (background-agent): a Seat skills miss ends done with no open and no wait', () => {
  const p = new Plan({ skills: ['x'], executor: { kind: 'background-agent', reportTo: 'main' } })
  const r = p.drive()
  assert.equal(r.code, 0, r.stderr)
  assert.ok(r.out.actions.some((a) => a.kind === 'done'))
  assert.equal(p.hasOpen(), false)
  assert.ok(!p.all.some((a) => a.kind === 'wait'))
  assert.match(p.doneText(), /task-orchestrator-engineering:/, 'the done report names the missing skills')
})

// Item c5272162: a failed `git worktree add` stops the run before it opens (owner ruling 2026-12-22).
const isAdd = (a) => a.kind === 'git' && (a.argv || []).includes('add') && a.argv.includes('worktree')
const addOf = (short) => (a) => isAdd(a) && a.argv.some((x) => norm(x).includes(short))
const TAKEN = "fatal: a branch named 'x' already exists"
const failFor = (short) => (a) => (addOf(short)(a) ? { status: 128, stdout: '', stderr: TAKEN } : { status: 0, stdout: '' })

test('c5272162: a failed worktree add opens nothing and waits [recheck, stop], naming the path, the git text and what was created', () => {
  const p = new Plan({ ...GOOD(), git: failFor('aaaaaaaa') })
  const r = p.drive({ until: (b, q) => b.some((a) => a.kind === 'wait') || q.hasOpen() })
  assert.equal(r.code, 0, r.stderr)
  assert.equal(p.hasOpen(), false, 'the run is not opened')
  assert.deepEqual(r.out.actions.find((a) => a.kind === 'wait').accept, ['recheck', 'stop'])
  const path = (short) => p.all.find(addOf(short)).argv[4]
  const report = r.out.actions.find((a) => a.kind === 'report').text
  for (const part of [path('aaaaaaaa'), TAKEN, path('bbbbbbbb')]) assert.ok(report.includes(part), `the report names ${part}: ${report}`)
  p.o.waitText = () => 'stop'
  p.drive()
  assert.match(p.doneText(), /nothing was opened/)
  assert.equal(p.hasOpen(), false)
})

// With a real repository the created worktree shows in git's list, and the root may be written with `..`.
for (const root of ['trees', '../elsewhere/trees']) {
  test(`c5272162: a real repository names the created worktree, and a retried add is saved as the run's own (root ${root})`, () => {
    const dir = norm(mkdtempSync(join(tmpdir(), 'run-step-wt-')))
    const repo = `${dir}/repo`
    const git = (...argv) => spawnSync('git', argv, { encoding: 'utf8' })
    const base = gitFixed(repo, ['commit', '--allow-empty', '-q', '-m', 'base'])
    let broken = true
    const run = (a) => {
      if (!isAdd(a)) return { status: 0, stdout: '' }
      const r = git(...a.argv)
      return { status: r.status, stdout: r.stdout, stderr: r.stderr }
    }
    const snap = (s) => { Object.assign(s.git, { repoRoot: repo, originMain: base }); s.profile = { ...(s.profile || {}), worktreeRoot: root } }
    const p = new Plan({ ...GOOD(), git: run, snap, waitText: () => 'recheck' })
    // the first try fails with nothing saved, as an executor whose shell call was refused answers it
    const perform = p.perform.bind(p)
    p.perform = (a) => (isAdd(a) && addOf('aaaaaaaa')(a) && broken ? { id: a.id, ok: false, error: { code: 'refused' } } : perform(a))
    const r = p.drive({ until: (b, q) => b.some((a) => a.kind === 'wait') || q.hasOpen() })
    assert.equal(r.code, 0, r.stderr)
    const add = (short) => p.all.find(addOf(short))
    assert.ok(add('bbbbbbbb').argv[4].includes(root), 'fixture: the worktree root is the one asked for')
    const report = r.out.actions.find((a) => a.kind === 'report').text
    assert.ok(report.includes(`created and left in place: ${add('bbbbbbbb').argv[4]}`), report)
    broken = false
    const saveAs = add('aaaaaaaa').saveAs
    p.drive({ until: (b, q) => q.hasOpen() })
    assert.equal(p.hasOpen(), true)
    assert.equal(p.all.filter(addOf('bbbbbbbb')).length, 1)
    assert.equal(JSON.parse(readFileSync(saveAs, 'utf8')).status, 0, 'Ship reads this name to tell which worktrees the run made')
    rmSync(dir, { recursive: true, force: true })
  })
}

test('c5272162: a worktree that exists under a root written with .. is not added again', () => {
  const dir = norm(mkdtempSync(join(tmpdir(), 'run-step-wt-')))
  const repo = `${dir}/repo`
  const base = gitFixed(repo, ['commit', '--allow-empty', '-q', '-m', 'base'])
  gitFixed(repo, ['worktree', 'add', '-q', `${dir}/elsewhere/trees/scratch-a-bbbbbbbb`, '-b', 'fix/bbbbbbbb'])
  const snap = (s) => { Object.assign(s.git, { repoRoot: repo, originMain: base }); s.profile = { ...(s.profile || {}), worktreeRoot: '../elsewhere/trees' } }
  const p = new Plan({ ...GOOD(), git: () => ({ status: 0, stdout: '' }), snap })
  const r = p.drive({ until: (b, q) => q.hasOpen() })
  assert.equal(r.code, 0, r.stderr)
  assert.equal(p.hasOpen(), true)
  assert.equal(p.all.filter(addOf('aaaaaaaa')).length, 1, 'fixture: the missing worktree is added')
  assert.equal(p.all.filter(addOf('bbbbbbbb')).length, 0)
  rmSync(dir, { recursive: true, force: true })
})

test('c5272162: recheck retries only the failed add, as often as asked, and then opens', () => {
  let left = 2
  const p = new Plan({ ...GOOD(), waitText: () => 'recheck', git: (a) => (addOf('aaaaaaaa')(a) && left-- > 0 ? { status: 128, stdout: TAKEN } : { status: 0, stdout: '' }) })
  const r = p.drive({ until: (b, q) => q.hasOpen() })
  assert.equal(r.code, 0, r.stderr)
  assert.equal(p.all.filter((a) => a.kind === 'wait').length, 2, 'each failure waits once')
  assert.equal(p.all.filter(addOf('aaaaaaaa')).length, 3)
  assert.equal(p.all.filter(addOf('bbbbbbbb')).length, 1, 'the add that succeeded is not repeated')
})

test('c5272162: an add that was refused, with no git status, counts as failed', () => {
  const p = new Plan({ ...GOOD(), git: (a) => (addOf('aaaaaaaa')(a) ? { ok: false, error: { code: 'refused', fix: 'denied by a rule' } } : { status: 0, stdout: '' }) })
  const r = p.drive({ until: (b, q) => b.some((a) => a.kind === 'wait') || q.hasOpen() })
  assert.equal(r.code, 0, r.stderr)
  assert.equal(p.hasOpen(), false)
  assert.match(r.out.actions.find((a) => a.kind === 'report').text, /denied by a rule/)
})

for (const method of ['A', 'B']) {
  test(`c5272162: a background orchestrator ends done; re-entry on the run folder retries and runs through the launch (method ${method})`, () => {
    const bg = { kind: 'background-agent', reportTo: 'main', workflow: method === 'A' }
    const o = { ...GOOD(), flags: { method }, executor: bg, git: failFor('aaaaaaaa') }
    const p = new Plan(o)
    p.drive()
    assert.equal(p.hasOpen(), false)
    assert.ok(!p.all.some((a) => a.kind === 'wait'), 'no wait')
    assert.match(p.doneText(), /nothing was opened/)
    p.o.git = () => ({ status: 0, stdout: '' })
    assert.equal(p.resume().code, 0, p.res.stderr)
    const kind = method === 'A' ? 'workflow' : 'dispatch'
    const r = p.drive({ until: (b) => b.some((a) => a.kind === kind) })
    assert.equal(r.code, 0, r.stderr)
    assert.ok(p.hasOpen(), 'the retry reaches the open')
    // the batch after the launch is what an uninterrupted run gets
    const plain = new Plan({ ...o, git: undefined })
    plain.drive({ until: (b) => b.some((a) => a.kind === kind) })
    const after = (q) => { const x = q.send(q.carry(q.res.out.actions)); assert.equal(x.code, 0, x.stderr); return x.out.actions.map((a) => a.kind) }
    assert.deepEqual(after(p), after(plain))
    const kept = (q) => { const st = q.readState(); return [st.phase, st.taskId, st.wfRunId, Object.keys(st.stages || {}).sort()] }
    assert.deepEqual(kept(p), kept(plain), 'the launch is recorded as in an uninterrupted run')
  })
}

test('S8 (AC5): the open names tokenOut to tokens/coordinator.token; a saved answer holding a token key (depth or in an array) exits 3; no token value reaches an output or state', () => {
  const p = new Plan({ ...GOOD() })
  const r = p.drive({ until: (b) => b.some((a) => hasOp(a, 'runs_write', 'open')) })
  const open = r.out.actions.find((a) => hasOp(a, 'runs_write', 'open'))
  assert.ok(Array.isArray(open.tokenOut) && open.tokenOut.length >= 1)
  const tok = open.tokenOut.find((t) => /\/tokens\/coordinator\.token$/.test(norm(t.path)))
  assert.ok(tok, 'tokenOut writes the run token to tokens/coordinator.token')
  assert.match(tok.field, /orchestratorToken$/)
  // carry on honestly: the token file lands, the field is removed from the saved answer
  const sent = p.send(p.carry(r.out.actions))
  assert.equal(sent.code, 0, sent.stderr)
  assert.equal(readFileSync(tok.path, 'utf8').trim(), RUN_SECRET)
  p.drive({ until: (b) => b.some((a) => hasOp(a, 'runs_write', 'assign')) })
  for (const s of p.stdouts) assert.ok(!s.includes(RUN_SECRET) && !s.includes(SEAT_SECRET), 'no token value in any output')
  assert.ok(!readFileSync(p.statePath(), 'utf8').includes(RUN_SECRET))
  // now a careless executor saves the open answer with the token still in it
  const q = new Plan({ ...GOOD(), answer: (a) => (hasOp(a, 'runs_write', 'open') ? { ok: true, data: { results: [{ ok: true, runId: SERVER_RUN, orchestratorToken: RUN_SECRET }] } } : undefined) })
  const rq = q.drive({ until: (b) => b.some((a) => hasOp(a, 'runs_write', 'open')) })
  const o2 = rq.out.actions.find((a) => hasOp(a, 'runs_write', 'open'))
  q.save(o2, { ok: true, data: { results: [{ ok: true, runId: SERVER_RUN, orchestratorToken: RUN_SECRET }] } })
  const bad = q.send(q.carry(rq.out.actions.filter((a) => a !== o2)).concat([{ id: o2.id, ok: true }]))
  assert.equal(bad.code, 3, 'a token key at depth is refused: exit 3 (M3)')
  // probe: the key inside an array element at depth
  const z = new Plan({ ...GOOD() })
  const rz = z.drive({ until: (b) => b.some((a) => hasOp(a, 'runs_write', 'open')) })
  const o3 = rz.out.actions.find((a) => hasOp(a, 'runs_write', 'open'))
  z.save(o3, { ok: true, data: { results: [{ ok: true }, { nested: [{ ok: true, seatToken: SEAT_SECRET }] }] } })
  const bad2 = z.send(rz.out.actions.map((a) => ({ id: a.id, ok: true })))
  assert.equal(bad2.code, 3, 'a token key inside an array is refused')
})

test('S9 (AC6): tier 2 (background-agent, no workflow, Method A) hands off to the director and waits [launched, stop]; the launched line is recorded; tier 2b waits [approved, stop], stop closes cancelled', () => {
  const t2 = new Plan({ ...GOOD(), flags: { method: 'A' }, executor: { kind: 'background-agent', reportTo: 'main', workflow: false } })
  const r = t2.drive({ until: (b) => b.some((a) => a.kind === 'workflow') })
  assert.equal(r.code, 0, r.stderr + r.stdout)
  const wf = r.out.actions.find((a) => a.kind === 'workflow')
  assert.equal(wf.handoff, 'director')
  assert.deepEqual(wf.args.items.map((it) => it.short).sort(), ['aaaaaaaa', 'bbbbbbbb'], 'the hand-off carries the plan args: both items')
  assert.equal(wf.args.runId, norm(r.out.run).split('/').pop(), 'the hand-off args carry the plan id of this run')
  assert.ok(t2.all.some((a) => hasOp(a, 'runs_write', 'update') && text(a).includes('"phase":"planned"')), 'the run is recorded planned, not launched')
  assert.ok(!t2.all.some((a) => hasOp(a, 'runs_write', 'update') && text(a).includes('"phase":"launched"')), 'no launched update before the director answers')
  const planned = t2.all.find((a) => a.kind === 'report' && a.event === 'planned')
  assert.ok(planned, 'a planned report is sent')
  assert.match(planned.text, /launched taskId=<id> runId=<id> scriptPath=<path>/, 'the needs line names the reply form')
  const w = r.out.actions[r.out.actions.length - 1]
  assert.equal(w.kind, 'wait')
  assert.deepEqual(w.accept, ['launched', 'stop'])
  // the director answers the wait with the launched line: kept in state, and only then is the run recorded launched
  const line = 'launched taskId=t9 runId=w9 scriptPath=/p9'
  const t3 = new Plan({ ...GOOD(), flags: { method: 'A' }, executor: { kind: 'background-agent', reportTo: 'main', workflow: false }, waitText: () => line })
  const rr = t3.drive({ until: (b) => b.some((a) => hasOp(a, 'runs_write', 'update') && text(a).includes('"phase":"launched"')) })
  assert.equal(rr.code, 0, rr.stderr + rr.stdout)
  const launchedAt = t3.all.findIndex((a) => hasOp(a, 'runs_write', 'update') && text(a).includes('"phase":"launched"'))
  const waitAt = t3.all.findIndex((a) => a.kind === 'wait')
  const plannedAt = t3.all.findIndex((a) => hasOp(a, 'runs_write', 'update') && text(a).includes('"phase":"planned"'))
  assert.ok(plannedAt >= 0 && plannedAt < waitAt && waitAt < launchedAt, 'order: update planned, then the wait, then update launched')
  const st = t3.readState(rr.out.run)
  assert.equal(st.taskId, 't9')
  assert.equal(st.wfRunId, 'w9')
  assert.equal(st.wfScriptPath, '/p9')

  // tier 2b: Method B, background-agent, a needs line that is not `nothing` (an allow rule missing)
  const gate = (word) => new Plan({
    ...GOOD(), flags: { method: 'B' }, executor: { kind: 'background-agent', reportTo: 'main', workflow: false }, waitText: () => word,
    snap: (s) => { s.probe.allow = { workflow: true, mcp: false, bashGit: true, bashNode: true } },
  })
  const g = gate('stop')
  const rg = g.drive()
  assert.equal(rg.code, 0, rg.stderr)
  const gw = g.all.find((a) => a.kind === 'wait' && Array.isArray(a.accept) && a.accept.includes('approved'))
  assert.ok(gw, 'a needs line that is not nothing waits for the director')
  assert.deepEqual(gw.accept, ['approved', 'stop'])
  const close = g.all.find((a) => hasOp(a, 'runs_write', 'close'))
  assert.ok(close && opsOf(close).find((o) => o.op === 'close').reason === 'cancelled', 'stop closes the run cancelled')
  assert.ok(g.all.some((a) => a.kind === 'report' && a.event === 'closed'))
  assert.ok(!g.all.some((a) => a.kind === 'dispatch'), 'no dispatch after stop')
})

const envelopeFor = (a, self) => {
  const [seat, short] = a.agent.description.split(' ')[0].split(':')
  const plan = JSON.parse(readFileSync(join(self.run, 'plan.json'), 'utf8'))
  const stage = plan.args.items.find((it) => it.short === short).stages.find((st) => st.seat === seat)
  const output = { proceed: true, blockReason: 'none', diagnosisCorrections: 'none', defectClassSiblings: 'none', decisions: 'none', missingApiOrSeam: 'none', testPlanStatus: 'none', mainFiles: ['src/x.js'], docFiles: [], testFiles: [], existingTestEdits: [], redProofShape: 'none', sweep: [] }
  return { ok: true, text: JSON.stringify({ status: 'done', reason: 'ok', notes: stage.notes.map((key) => ({ key })), commits: { pre: '', post: '' }, files: [], modelReported: 'fake', entry: { applied: true, newRole: 'work' }, output }) }
}

test('S10 (AC7): bad envelope + agentId re-asks by sendTo once; a second bad one, or no agentId, ends stopped `invalid envelope`; unknown_agent_type falls back to general-purpose', () => {
  const bad = (agentId) => (a) => (a.kind === 'dispatch' ? { ok: true, text: 'this is not an envelope', ...(agentId === undefined ? {} : { agentId }) } : undefined)
  const once = new Plan({ ...GOOD(), answer: bad('ag-1') })
  once.drive({ until: (b) => b.some((a) => a.kind === 'dispatch' && a.sendTo) })
  const re = once.all.find((a) => a.kind === 'dispatch' && a.sendTo)
  assert.ok(re, 'a dispatch with sendTo is emitted')
  assert.equal(re.sendTo, 'ag-1')
  assert.equal(typeof re.message, 'string')
  assert.ok(re.message.length > 0)
  // every dispatch answers with its own agent id and never a valid envelope, so each agent is asked again exactly once
  const perAgent = (a) => {
    if (a.kind !== 'dispatch') return undefined
    const agentId = a.sendTo || 'ag-' + a.agent.description.split(' ')[0].replace(':', '-')
    return { ok: true, text: 'this is not an envelope', agentId }
  }
  const twice = new Plan({ ...GOOD(), answer: perAgent })
  const r2 = twice.drive()
  assert.equal(r2.code, 0, r2.stderr + r2.stdout)
  const asked = twice.all.filter((a) => a.kind === 'dispatch' && a.sendTo).map((a) => a.sendTo)
  assert.ok(asked.length >= 1, 'the first bad one is re-asked')
  assert.deepEqual(asked, [...new Set(asked)], 'no agent is sent to twice: the second bad one is stopped, not asked a third time')
  for (const id of asked) assert.match(id, /^ag-planner-(aaaaaaaa|bbbbbbbb)$/)
  assert.match(twice.doneText(), /invalid envelope/, 'the second bad one is stopped')
  for (const id of [undefined, '']) {
    const none = new Plan({ ...GOOD(), answer: bad(id) })
    const r = none.drive()
    assert.equal(r.code, 0, r.stderr + r.stdout)
    assert.ok(!none.all.some((a) => a.kind === 'dispatch' && a.sendTo), 'agentId ' + JSON.stringify(id) + ': nothing to send to')
    assert.match(none.doneText(), /invalid envelope/)
  }
  // unknown_agent_type: the redispatch of the same seat is general-purpose and the fallback is recorded
  const unk = new Plan({ ...GOOD(), answer: (a, self) => {
    if (a.kind === 'dispatch' && a.agent.subagent_type !== 'general-purpose' && !self.counts.unk) { self.counts.unk = 1; return { ok: false, error: { code: 'unknown_agent_type' } } }
    if (a.kind === 'dispatch' && a.agent.subagent_type === 'general-purpose') return envelopeFor(a, self)
    return undefined
  } })
  unk.drive({ until: (b) => b.some((a) => a.kind === 'dispatch' && /implementer/.test(a.agent.description)) })
  const gp = unk.all.find((a) => a.kind === 'dispatch' && a.agent.subagent_type === 'general-purpose')
  assert.ok(gp, 'a general-purpose dispatch follows')
  assert.match(gp.agent.description, /^planner:[0-9a-f]{8}/)
  assert.ok(readFileSync(unk.statePath(), 'utf8').includes('agentTypeFallback'), 'the fallback is recorded in state once the stage result is saved')
})

// A Method A run launched and waiting on its notification, then a second session that finds it through F7.
function launchedA(extra = {}) {
  const p = new Plan({ ...GOOD(), flags: {}, executor: { workflow: true }, ...extra })
  // the run's worktrees are real git repos under a directory of this test, all on one fixed-date base commit,
  // so the status and log the resume reads on them are real
  const base = gitFixed(join(p.dir, 'base-repo'), ['commit', '--allow-empty', '-q', '-m', 'base'])
  p.o.snap = (s) => { s.git.repoRoot = norm(join(p.dir, 'repo')); s.git.originMain = base }
  const w = p.drive({ until: (b) => b.some((a) => a.kind === 'wait' && a.for === 'notification') })
  assert.equal(w.code, 0, w.stderr + w.stdout)
  const planned = JSON.parse(readFileSync(join(w.out.run, 'plan.json'), 'utf8'))
  const trees = {}
  for (const it of planned.args.items) {
    assert.equal(gitFixed(it.worktree, ['commit', '--allow-empty', '-q', '-m', 'base']), base, 'every worktree starts on the same base commit')
    trees[it.short] = it.worktree
  }
  return { p, folder: w.out.run, planId: norm(w.out.run).split('/').pop(), trees, base }
}
function reenter(prev, ownRun, extra = {}) {
  return new Plan({ dir: prev.p.dir, ...GOOD(), flags: {}, executor: { workflow: true }, ownRun, ...extra })
}
const upToDecide = (q, kind) => {
  const r = q.drive({ until: (b) => b.some((a) => a.kind === 'decide' && a.decideKind === kind) })
  assert.equal(r.code, 0, r.stderr + r.stdout)
  return r.out.actions.find((a) => a.kind === 'decide' && a.decideKind === kind)
}
// one real repo at dir (created if needed); commits use fixed dates so the same commit has the same sha everywhere
function gitFixed(dir, args) {
  mkdirSync(dir, { recursive: true })
  const env = { ...process.env, GIT_AUTHOR_DATE: '2026-09-28T12:00:00Z', GIT_COMMITTER_DATE: '2026-09-28T12:00:00Z' }
  const run = (a) => spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', env })
  if (!existsSync(join(dir, '.git'))) assert.equal(run(['init', '-q']).status, 0)
  const r = run(args)
  assert.equal(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr)
  const h = run(['rev-parse', 'HEAD'])
  return h.status === 0 ? h.stdout.trim() : ''
}
const gitSha = (a) => (/write-tree|commit-tree|rev-parse/.test(text(a.argv)) ? { status: 0, stdout: 'c'.repeat(40) + '\n' } : { status: 0, stdout: '' })

test('S11 (AC8): resume rows: launched A running waits for the notification; gone with wf keys relaunches by resume + stopTask; gone without them closes abandoned', () => {
  const prev = launchedA()
  assert.equal(prev.p.readState(prev.folder).phase, 'launched')
  assert.equal(prev.p.readState(prev.folder).wfRunId, 'w1')
  assert.equal(prev.p.readState(prev.folder).wfScriptPath, '/p')
  const own = { planId: prev.planId, phase: 'launched', method: 'A' }
  // running
  const q = reenter(prev, own, { answer: (a) => (a.kind === 'decide' ? { status: 'running' } : undefined) })
  const dec = upToDecide(q, 'workflow-status')
  assert.equal(dec.inputs.taskId, 't1', 'the status question names the task recorded at launch')
  assert.equal(dec.inputs.wfRunId, 'w1', 'and the Workflow runtime run identifier recorded at launch')
  const rr = q.drive({ until: (b) => b.some((a) => a.kind === 'wait') })
  assert.equal(rr.code, 0, rr.stderr + rr.stdout)
  const last = rr.out.actions[rr.out.actions.length - 1]
  assert.equal(last.kind, 'wait')
  assert.equal(last.for, 'notification')
  assert.ok(!q.all.some((a) => a.kind === 'workflow'), 'a running workflow is not relaunched')
  // gone, with the Workflow identifiers kept at launch
  const g = reenter(prev, own, { answer: (a) => (a.kind === 'decide' ? { status: 'gone' } : undefined), git: gitSha })
  const rg = g.drive({ until: (b) => b.some((a) => a.kind === 'workflow') })
  assert.equal(rg.code, 0, rg.stderr + rg.stdout)
  const relaunch = rg.out.actions.find((a) => a.kind === 'workflow')
  assert.ok(relaunch.resume, 'a workflow action with resume')
  assert.equal(relaunch.resume.scriptPath, '/p')
  assert.equal(relaunch.resume.resumeFromRunId, 'w1')
  assert.ok(relaunch.stopTask, 'the old task is stopped first')
  // gone, with no Workflow identifiers: close abandoned, nothing relaunched
  const st = prev.p.readState(prev.folder)
  delete st.wfRunId
  delete st.wfScriptPath
  writeFileSync(prev.p.statePath(prev.folder), JSON.stringify(st))
  const n = reenter(prev, own, { answer: (a) => (a.kind === 'decide' ? { status: 'gone' } : undefined) })
  const rn = n.drive({ until: (b) => b.some((a) => a.kind === 'workflow') })
  assert.equal(rn.code, 0, rn.stderr + rn.stdout)
  assert.ok(!n.all.some((a) => a.kind === 'workflow'), 'no relaunch without the Workflow identifiers')
  const close = n.all.find((a) => hasOp(a, 'runs_write', 'close'))
  assert.ok(close, 'the run is closed')
  assert.equal(opsOf(close).find((o) => o.op === 'close').reason, 'abandoned')
  // planned (Method B): validate the plan, then 5a records launched; nothing is opened again
  const b = new Plan({ ...GOOD() })
  const rb = b.drive({ until: (x) => x.some((a) => hasOp(a, 'runs_write', 'update') && text(a).includes('"phase":"planned"')) })
  b.send(b.carry(rb.out.actions))
  const pst = b.readState(rb.out.run)
  writeFileSync(b.statePath(rb.out.run), JSON.stringify({ ...pst, phase: 'planned' }))
  const pq = new Plan({ dir: b.dir, ...GOOD(), ownRun: { planId: norm(rb.out.run).split('/').pop(), phase: 'planned', method: 'B' } })
  const rp = pq.drive({ until: (x) => x.some((a) => hasOp(a, 'runs_write', 'update') && text(a).includes('"phase":"launched"')) })
  assert.equal(rp.code, 0, rp.stderr + rp.stdout)
  assert.equal(pq.hasOpen(), false, 'a planned run is not opened a second time')
  // resume of a run whose folder holds no plan.json is refused (exit 3)
  const missing = new Plan({ ...GOOD(), ownRun: { planId: 'r-202609281200-deadbeef', phase: 'launched', method: 'A' } })
  missing.request = { ...missing.request, resume: 'r-202609281200-deadbeef' }
  writeFileSync(missing.requestPath, JSON.stringify(missing.request))
  const m = missing.drive()
  assert.equal(m.code, 3, m.stderr + m.stdout)
})

test('S12 (AC8): wip git actions only for a dirty worktree with no [<short>] Seat commit (M5)', () => {
  const prev = launchedA()
  const own = { planId: prev.planId, phase: 'launched', method: 'A' }
  const wipRun = () => {
    const q = reenter(prev, own, { answer: (a) => (a.kind === 'decide' ? { status: 'gone' } : undefined), git: gitSha })
    const r = q.drive({ until: (b) => b.some((a) => a.kind === 'workflow') })
    assert.equal(r.code, 0, r.stderr + r.stdout)
    assert.ok(r.out.actions.some((a) => a.kind === 'workflow' && a.resume), 'the run reaches the relaunch')
    return q.all.filter((a) => a.kind === 'git' && /refs[/]wip/.test(text(a.argv)))
  }
  const argvText = (a) => norm((a.argv || []).join(' ')) + ' ' + norm(text(a.env || {}))
  assert.equal(wipRun().length, 0, 'clean worktrees: no wip action')
  for (const short of Object.keys(prev.trees)) writeFileSync(join(prev.trees[short], 'dirty.txt'), 'edit in flight')
  const dirtyAll = wipRun()
  assert.ok(dirtyAll.some((a) => /aaaaaaaa/.test(argvText(a))), 'aaaaaaaa: dirty, no seat commit: a wip snapshot')
  assert.ok(dirtyAll.some((a) => /bbbbbbbb/.test(argvText(a))), 'bbbbbbbb: dirty, no seat commit: a wip snapshot')
  // aaaaaaaa now has its Seat commit (still dirty after it); bbbbbbbb still has none
  gitFixed(prev.trees.aaaaaaaa, ['add', '-A'])
  gitFixed(prev.trees.aaaaaaaa, ['commit', '-q', '-m', 'feat(x): thing [aaaaaaaa]', '-m', 'Seat: implementer'])
  writeFileSync(join(prev.trees.aaaaaaaa, 'dirty2.txt'), 'more edits')
  const mixed = wipRun()
  assert.ok(!mixed.some((a) => /aaaaaaaa/.test(argvText(a))), 'an item with its [aaaaaaaa] Seat commit gets no wip snapshot')
  assert.ok(mixed.some((a) => /bbbbbbbb/.test(argvText(a))), 'the dirty item with no seat commit still does')
})

// =============================================================================================
// Decide kinds (AC9)
// =============================================================================================

function reasked(kindName, mk) {
  const { plan, atDecide, good, bad, expectAfterGood } = mk()
  const r = plan.drive({ until: (b) => b.some((a) => a.kind === 'decide' && a.decideKind === kindName) })
  assert.equal(r.code, 0, r.stderr + r.stdout)
  const dec = r.out.actions.find((a) => a.kind === 'decide' && a.decideKind === kindName)
  assert.ok(dec, 'the decide ' + kindName + ' is asked')
  atDecide && atDecide(dec)
  return { dec, plan, good, bad, expectAfterGood }
}

const decideAnswer = (p, dec, value) => {
  p.save(dec, value)
  return p.send([{ id: dec.id, ok: true }])
}

test('S13 (AC9): snapshot-by-hand: a good answer proceeds, a bad one is re-asked once with a reason (M4), a second bad one ends done', () => {
  const mk = () => ({ plan: new Plan({ ...GOOD(), target: {} }) })
  // good: the executor wrote a valid snapshot at inputs.out
  const g = reasked('snapshot-by-hand', mk)
  writeFileSync(g.dec.inputs.out, JSON.stringify(snapshotFrom('independent-two.json')))
  const next = decideAnswer(g.plan, g.dec, { out: g.dec.inputs.out })
  assert.equal(next.code, 0, next.stderr + next.stdout)
  assert.ok(!next.out.actions.some((a) => a.kind === 'decide' && a.decideKind === 'snapshot-by-hand'), 'a good answer is not re-asked')
  assert.ok(!next.out.actions.some((a) => a.kind === 'done' && /snapshot/.test(text(a)) && /fail/.test(text(a))))
  // bad then bad
  const b = reasked('snapshot-by-hand', mk)
  const r1 = decideAnswer(b.plan, b.dec, {})
  assert.equal(r1.code, 0, r1.stderr)
  const again = r1.out.actions.find((a) => a.kind === 'decide' && a.decideKind === 'snapshot-by-hand')
  assert.ok(again, 'the first bad answer is asked again')
  assert.equal(typeof again.reason, 'string')
  assert.ok(again.reason.length > 0)
  assert.notEqual(again.saveAs, b.dec.saveAs, 'the re-ask saves to its own file')
  const r2 = decideAnswer(b.plan, again, {})
  assert.equal(r2.code, 0, r2.stderr)
  assert.ok(r2.out.actions.some((a) => a.kind === 'done'), 'the second bad answer ends the run')
  assert.ok(!b.plan.hasOpen())
  // a snapshot file that fails validateSnapshot is also a bad answer
  const c = reasked('snapshot-by-hand', mk)
  writeFileSync(c.dec.inputs.out, JSON.stringify({ contract: 'run-wave/snapshot-v1' }))
  const rc = decideAnswer(c.plan, c.dec, { out: c.dec.inputs.out })
  assert.ok(rc.out.actions.some((a) => a.kind === 'decide' && a.reason), 'an invalid snapshot file is re-asked with a reason')
})

test('S13 (AC9): scopes: each needed id once; good re-runs the helper with --scopes and --out snapshot.r1.json, bad is re-asked, second bad ends done', () => {
  const mk = () => ({ plan: new Plan({ ...GOOD(), needsScopes: [A, B] }) })
  const g = reasked('scopes', mk)
  assert.ok(JSON.stringify(g.dec.inputs).includes(A) && JSON.stringify(g.dec.inputs).includes(B), 'the ids that need scopes are in the inputs')
  const sent = decideAnswer(g.plan, g.dec, { scopes: { [A]: { files: ['a.txt'] }, [B]: { files: ['b.txt'], dependsOn: [A] } } })
  assert.equal(sent.code, 0, sent.stderr + sent.stdout)
  const h = sent.out.actions.find((a) => a.kind === 'helper')
  assert.ok(h, 'the snapshot helper runs again')
  assert.ok(h.argv.includes('--scopes'))
  const outPath = norm(h.argv[h.argv.indexOf('--out') + 1])
  assert.match(outPath, /\/snapshot\.r1\.json$/)
  assert.ok(existsSync(h.argv[h.argv.indexOf('--scopes') + 1]), 'scopes.json holds the answer')
  assert.deepEqual(JSON.parse(readFileSync(h.argv[h.argv.indexOf('--scopes') + 1], 'utf8')), { [A]: { files: ['a.txt'] }, [B]: { files: ['b.txt'], dependsOn: [A] } })
  const b = reasked('scopes', mk)
  const miss = decideAnswer(b.plan, b.dec, { scopes: { [A]: { files: ['a.txt'] } } })
  const again = miss.out.actions.find((a) => a.kind === 'decide' && a.decideKind === 'scopes')
  assert.ok(again && again.reason, 'a missing needed id is a bad answer, re-asked with a reason')
  const dup = decideAnswer(b.plan, again, { scopes: { [A]: { files: ['a.txt'] } } })
  assert.ok(dup.out.actions.some((a) => a.kind === 'done'), 'the second bad answer ends the run')
})

test('S13 (AC9): late-carry-ins: good lines proceed to token-less upserts of orchestrator-carry-in-dispositions; a bad line is re-asked once; second bad ends done', () => {
  const snap = (s) => {
    const c = s.candidates.find((x) => x.id === A)
    c.role = 'work'
    s.noteOwners = { [A]: [] }
    s.carryIns = { [A]: { keys: ['carry-in-x'], dispositions: null } }
  }
  const mk = () => ({ plan: new Plan({ ...GOOD(), snap }) })
  const g = reasked('late-carry-ins', mk)
  assert.ok(JSON.stringify(g.dec.inputs).includes('carry-in-x'), 'the late key is in the inputs')
  const sent = decideAnswer(g.plan, g.dec, { lines: [{ itemId: A, key: 'carry-in-x', line: 'carry-in-x: in scope (AC 2)' }] })
  assert.equal(sent.code, 0, sent.stderr + sent.stdout)
  const up = sent.out.actions.find((a) => isTool(a, 'notes_write'))
  assert.ok(up, 'a notes_write follows')
  assert.ok(!up.tokenFile, 'token-less')
  const op = opsOf(up).find((o) => o.op === 'upsert')
  assert.equal(op.key, 'orchestrator-carry-in-dispositions')
  assert.equal(op.itemId, A)
  assert.ok(op.body.includes('carry-in-x: in scope (AC 2)'))
  const b = reasked('late-carry-ins', mk)
  const badLine = { lines: [{ itemId: A, key: 'carry-in-x', line: 'carry-in-x: maybe later' }] }
  const re = decideAnswer(b.plan, b.dec, badLine)
  const again = re.out.actions.find((a) => a.kind === 'decide' && a.decideKind === 'late-carry-ins')
  assert.ok(again && again.reason, 'a line outside the three forms is re-asked with a reason')
  const end = decideAnswer(b.plan, again, badLine)
  assert.ok(end.out.actions.some((a) => a.kind === 'done'))
  assert.ok(!b.plan.hasOpen())
})

test('S13 (AC9): workflow-status: running proceeds to a notification wait, an answer outside running|gone is re-asked once, a second ends done', () => {
  const prev = launchedA()
  const own = { planId: prev.planId, phase: 'launched', method: 'A' }
  const q = reenter(prev, own)
  const dec = upToDecide(q, 'workflow-status')
  const re = decideAnswer(q, dec, { status: 'sleeping' })
  assert.equal(re.code, 0, re.stderr)
  const again = re.out.actions.find((a) => a.kind === 'decide' && a.decideKind === 'workflow-status')
  assert.ok(again && again.reason, 'a status outside the enum is re-asked with a reason')
  const end = decideAnswer(q, again, { status: 'sleeping' })
  assert.equal(end.code, 0, end.stderr)
  assert.ok(end.out.actions.some((a) => a.kind === 'done'), 'the second bad answer ends done')
  const ok = reenter(prev, own)
  const d2 = upToDecide(ok, 'workflow-status')
  const good = decideAnswer(ok, d2, { status: 'running' })
  assert.ok(!good.out.actions.some((a) => a.kind === 'decide' && a.decideKind === 'workflow-status'), 'a good answer is not re-asked')
  assert.equal(good.out.actions[good.out.actions.length - 1].kind, 'wait')
})

test('S13 (declared schemas): the four new kinds are listed with the declared output shapes', () => {
  for (const k of ['scopes', 'late-carry-ins', 'snapshot-by-hand', 'workflow-status']) assert.ok(DECIDE_KINDS.includes(k), k)
  assert.deepEqual(DECIDE_SCHEMAS['snapshot-by-hand'].required, ['out'])
  assert.deepEqual(DECIDE_SCHEMAS['workflow-status'].properties.status.enum, ['running', 'gone'])
  assert.deepEqual(DECIDE_SCHEMAS.scopes.required, ['scopes'])
  assert.deepEqual(DECIDE_SCHEMAS['late-carry-ins'].required, ['lines'])
})

// =============================================================================================
// Edge
// =============================================================================================

test('S14: a request with no scratchpad or a relative one, or an executor with skills [], exits 2 and writes nothing', () => {
  const mkReq = (patch) => ({ contract: 'run-wave/request-v1', scratchpad: null, target: { ancestorId: ANC }, rootId: ROOT, flags: { method: 'B' }, checkpoint: 'autonomous', ...patch })
  const cases = [
    ['no scratchpad', (p) => { const r = mkReq({ scratchpad: p.sp }); delete r.scratchpad; return { request: r } }],
    ['relative scratchpad', () => ({ request: mkReq({ scratchpad: 'relative/dir' }) })],
    ['empty skills', (p) => ({ request: mkReq({ scratchpad: p.sp }), skills: [] })],
    ['bad contract', (p) => ({ request: mkReq({ scratchpad: p.sp, contract: 'run-wave/request-v0' }) })],
  ]
  for (const [name, build] of cases) {
    const probe = new Plan()
    const o = build(probe)
    const p = new Plan({ ...o, skills: o.skills || ['x'] })
    p.request = o.request
    writeFileSync(p.requestPath, JSON.stringify(o.request))
    if (o.skills) { p.executor = { ...p.executor, skills: o.skills }; writeFileSync(p.executorPath, JSON.stringify(p.executor)) }
    const r = p.start()
    assert.equal(r.code, 2, name + ': ' + r.stderr + r.stdout)
    assert.deepEqual(readdirSync(p.sp), [], name + ': nothing written under the scratchpad')
  }
})

test('S15: the snapshot helper exiting 2 asks snapshot-by-hand; any other non-zero ends done carrying stderr', () => {
  const two = new Plan({ ...GOOD(), helperExit: { exit: 2, stderr: 'no REST API URL' } })
  const r = two.drive({ until: (b) => b.some((a) => a.kind === 'decide') })
  assert.equal(r.code, 0, r.stderr + r.stdout)
  assert.equal(r.out.actions.find((a) => a.kind === 'decide').decideKind, 'snapshot-by-hand')
  const one = new Plan({ ...GOOD(), helperExit: { exit: 1, stderr: 'snapshot exploded: boom-7' } })
  const r1 = one.drive()
  assert.equal(r1.code, 0, r1.stderr + r1.stdout)
  assert.ok(r1.out.actions.some((a) => a.kind === 'done'))
  assert.match(one.doneText(), /boom-7/)
  assert.ok(!one.all.some((a) => a.kind === 'decide'), 'exit 1 is not a by-hand case')
  assert.equal(one.hasOpen(), false)
})

test('S16: a non-null probe.serverCompat ends done with no open; two own runs and no target end done naming --resume', () => {
  const p = new Plan({ ...GOOD(), snap: (s) => { s.probe.serverCompat = 'server 3.9 lacks seats: upgrade the server' } })
  const r = p.drive()
  assert.equal(r.code, 0, r.stderr + r.stdout)
  assert.match(p.doneText(), /server 3\.9 lacks seats/)
  assert.equal(p.hasOpen(), false)
  const row = (id, label) => ({ id, runId: id, label, status: 'open', hints: { plan: label }, scopeId: null })
  const runs = { open: [row('11111111-1111-4111-8111-111111111111', 'r-202609270000-aaaaaaaa'), row('22222222-2222-4222-8222-222222222222', 'r-202609270001-bbbbbbbb')], paused: [] }
  const q = new Plan({ ...GOOD(), target: {}, runs })
  const rq = q.drive()
  assert.equal(rq.code, 0, rq.stderr + rq.stdout)
  assert.match(q.doneText(), /--resume/)
  assert.equal(q.hasOpen(), false)
})

// =============================================================================================
// Fix cycle A1 (ruling A1: B1 plus O1-O5): the resume tiers, the Workflow-less executor and the pre-entered start
// =============================================================================================
// Oracles: SKILL.md at 7b46f1124 (Director tier 2 and 2b, Step 5a, the Resume matrix rows `planned` and
// `launched (Method A)`, Step 3 late carry-ins, Step 5a pre-entered and token files) and the A1 fix-cycle ruling
// as stated in the seat dispatch. Each test is a regression test of one behaviour of the ruling.

const T2 = { kind: 'background-agent', reportTo: 'main', workflow: false }
const isUpdate = (a, phase) => hasOp(a, 'runs_write', 'update') && text(a).includes('"phase":"' + phase + '"')
const isLaunchWait = (a) => a.kind === 'wait' && Array.isArray(a.accept) && a.accept.includes('launched')
const shortOfId = (id) => String(id).slice(0, 8)
const assignedSeats = (q) => q.all.filter((a) => hasOp(a, 'runs_write', 'assign')).flatMap((a) => opsOf(a).filter((o) => o.op === 'assign').map((o) => shortOfId(o.itemId) + '.' + o.seat)).sort()
const tokenNames = (folder) => readdirSync(join(folder, 'tokens')).filter((f) => f !== 'coordinator.token').map((f) => f.replace(/\.token$/, '')).sort()

// A run whose planning half got as far as the planned update, left on disk as phase planned (the session died there).
function plannedRun(o) {
  const p = new Plan({ ...GOOD(), ...o })
  const r = p.drive({ until: (b) => b.some((a) => isUpdate(a, 'planned')) })
  assert.equal(r.code, 0, r.stderr + r.stdout)
  const folder = r.out.run
  const sent = p.send(p.carry(r.out.actions))
  assert.equal(sent.code, 0, sent.stderr)
  const st = p.readState(folder)
  writeFileSync(p.statePath(folder), JSON.stringify({ ...st, phase: 'planned' }))
  return { p, folder, planId: norm(folder).split('/').pop() }
}
const resumePlanned = (prev, method, o) => new Plan({ dir: prev.p.dir, ...GOOD(), flags: prev.p.request.flags, ownRun: { planId: prev.planId, phase: 'planned', method }, ...o })

test('A1 (1): a planned Method A tier-2 resume redoes update planned, the planned report and the director hand-off, then waits [launched, stop] with no launched update before it', () => {
  const prev = plannedRun({ flags: { method: 'A' }, executor: T2 })
  const q = resumePlanned(prev, 'A', { executor: T2 })
  const r = q.drive({ until: (b) => b.some(isLaunchWait) })
  assert.equal(r.code, 0, r.stderr + r.stdout)
  const last = r.out.actions[r.out.actions.length - 1]
  assert.equal(last.kind, 'wait')
  assert.deepEqual(last.accept, ['launched', 'stop'])
  const updAt = q.all.findIndex((a) => isUpdate(a, 'planned'))
  const repAt = q.all.findIndex((a) => a.kind === 'report' && a.event === 'planned')
  const wfAt = q.all.findIndex((a) => a.kind === 'workflow')
  const waitAt = q.all.findIndex(isLaunchWait)
  assert.ok(updAt >= 0, 'update planned is emitted again')
  assert.ok(repAt >= 0, 'the planned report is emitted again')
  assert.ok(wfAt >= 0, 'the workflow action is emitted')
  assert.equal(q.all[wfAt].handoff, 'director')
  assert.deepEqual(q.all[wfAt].args.items.map((it) => it.short).sort(), ['aaaaaaaa', 'bbbbbbbb'])
  assert.ok(updAt < wfAt && updAt < waitAt && repAt < waitAt && wfAt < waitAt, 'order: the update and the report, the hand-off, then the wait last')
  assert.ok(!q.all.some((a) => isUpdate(a, 'launched')), 'no update to launched before (or without) the director\'s answer')
  assert.equal(q.hasOpen(), false, 'a planned run is not opened a second time')
  assert.equal(q.readState(prev.folder).phase, 'planned', 'the state still says planned while the wait is open')
  // the director's launched line then records launched, after the wait
  const line = 'launched taskId=t7 runId=w7 scriptPath=/p7'
  const q2 = resumePlanned(prev, 'A', { executor: T2, waitText: () => line })
  const r2 = q2.drive({ until: (b) => b.some((a) => isUpdate(a, 'launched')) })
  assert.equal(r2.code, 0, r2.stderr + r2.stdout)
  assert.ok(q2.all.findIndex(isLaunchWait) < q2.all.findIndex((a) => isUpdate(a, 'launched')), 'update launched comes after the wait')
  assert.equal(q2.readState(prev.folder).wfRunId, 'w7')
})

test('A1 (2): a planned Method A resume from a user session without Workflow ends done (or in a decision) naming the Workflow tool: no workflow action, no close', () => {
  const prev = plannedRun({ flags: { method: 'A' }, executor: T2 })
  const q = resumePlanned(prev, 'A', { executor: { workflow: false } })
  const r = q.drive({ until: (b) => b.some((a) => a.kind === 'done' || a.kind === 'decide') })
  assert.equal(r.code, 0, r.stderr + r.stdout)
  const end = r.out.actions.find((a) => a.kind === 'done' || a.kind === 'decide')
  assert.ok(end, 'the batch ends the turn with a stop')
  assert.match(text(end), /Workflow/, 'the stop names the missing Workflow tool')
  assert.ok(q.all.some((a) => a.kind === 'report' && a.event === 'notice' && /Workflow/.test(a.text)), 'the stop is a notice: no answer is awaited')
  assert.ok(!q.all.some((a) => a.kind === 'report' && a.event === 'decision'), 'no decision report')
  assert.ok(!q.all.some((a) => a.kind === 'workflow'), 'no workflow action')
  assert.ok(!q.all.some((a) => hasOp(a, 'runs_write', 'close')), 'the run is not closed')
  assert.ok(!q.all.some((a) => isUpdate(a, 'launched')), 'nothing is recorded launched when nothing can launch')
  // contrast: the same run resumed by a session with Workflow does launch
  const ok = resumePlanned(prev, 'A', { executor: { workflow: true } })
  const rok = ok.drive({ until: (b) => b.some((a) => a.kind === 'workflow') })
  assert.equal(rok.code, 0, rok.stderr + rok.stdout)
  assert.ok(rok.out.actions.some((a) => a.kind === 'workflow'), 'with Workflow the planned run reaches the launch')
})

test('9c801da1 A1 (2b): a resume whose run token is gone and whose reissue fails stops with a decision report that names the reissue by hand', () => {
  const prev = plannedRun({ flags: { method: 'A' }, executor: T2 })
  rmSync(join(prev.folder, 'tokens', 'coordinator.token'))
  const failing = (a) => (hasOp(a, 'runs_write', 'reissue') ? { ok: false, error: { code: 'forbidden' } } : undefined)
  const q = resumePlanned(prev, 'A', { executor: { workflow: true, reissue: true }, answer: failing })
  const r = q.drive({ max: 20 })
  assert.equal(r.code, 0, r.stderr + r.stdout)
  assert.ok(q.all.some((a) => hasOp(a, 'runs_write', 'reissue')), 'the reissue was tried')
  const rep = q.all.find((a) => a.kind === 'report' && a.event === 'decision')
  assert.ok(rep, JSON.stringify(q.all.filter((a) => a.kind === 'report').map((a) => [a.event, a.text])))
  assert.match(rep.text, /needs: reissue run token [0-9a-f]{8} by hand: the reissue failed forbidden, then re-enter/)
  assert.ok(!q.all.some((a) => a.kind === 'report' && a.event === 'notice'), 'not a notice')
})

test('A1 (3): a launched Method A run whose Workflow-status is gone, resumed by an executor without Workflow, emits no workflow, wip git or assign action and is not closed', () => {
  const prev = launchedA()
  const own = { planId: prev.planId, phase: 'launched', method: 'A' }
  const state = prev.p.readState(prev.folder)
  assert.equal(state.wfRunId, 'w1')
  assert.equal(state.wfScriptPath, '/p')
  // conditions that would make each absent action appear for an executor that has Workflow: dirty trees without a Seat commit, and a missing token file
  for (const short of Object.keys(prev.trees)) writeFileSync(join(prev.trees[short], 'dirty.txt'), 'edit in flight')
  rmSync(join(prev.folder, 'tokens', 'aaaaaaaa.implementer.token'))
  const gone = (a) => (a.kind === 'decide' ? { status: 'gone' } : undefined)
  const q = reenter(prev, own, { executor: { workflow: false }, answer: gone, git: gitSha })
  const r = q.drive({ max: 20 })
  assert.equal(r.code, 0, r.stderr + r.stdout)
  assert.ok(q.all.some((a) => a.kind === 'decide' && a.decideKind === 'workflow-status'), 'the status was asked')
  assert.ok(r.out.actions.some((a) => a.kind === 'done'), 'the turn ends in done')
  assert.ok(!q.all.some((a) => a.kind === 'workflow'), 'no workflow action')
  assert.ok(!q.all.some((a) => a.kind === 'git' && /refs[/]wip/.test(text(a.argv))), 'no wip snapshot')
  assert.ok(!q.all.some((a) => hasOp(a, 'runs_write', 'assign')), 'no assign')
  assert.ok(!q.all.some((a) => hasOp(a, 'runs_write', 'close')), 'the run is not closed')
  // control: an executor that has Workflow, on the same dirty trees and missing token, does all three
  const c = reenter(prev, own, { executor: { workflow: true }, answer: gone, git: gitSha })
  const rc = c.drive({ until: (b) => b.some((a) => a.kind === 'workflow') })
  assert.equal(rc.code, 0, rc.stderr + rc.stdout)
  assert.ok(c.all.some((a) => a.kind === 'git' && /refs[/]wip/.test(text(a.argv))), 'control: the wip snapshot is taken')
  assert.deepEqual(assignedSeats(c), ['aaaaaaaa.implementer'], 'control: the missing token is re-assigned')
})

test('A1 (4): a planned resume of a plan with meta.lateCarryIns asks no late-carry-ins decision and writes no orchestrator-carry-in-dispositions', () => {
  const snap = (s) => {
    const c = s.candidates.find((x) => x.id === A)
    c.role = 'work'
    s.noteOwners = { [A]: [] }
    s.carryIns = { [A]: { keys: ['carry-in-x'], dispositions: null } }
  }
  const lines = { lines: [{ itemId: A, key: 'carry-in-x', line: 'carry-in-x: in scope (AC 2)' }] }
  const prev = plannedRun({ flags: { method: 'B' }, snap, decide: (a) => (a.decideKind === 'late-carry-ins' ? lines : {}) })
  const writes = (q) => q.all.filter((a) => isTool(a, 'notes_write') && opsOf(a).some((o) => o.key === 'orchestrator-carry-in-dispositions'))
  // the fixture: the first pass did ask and write, and the plan holds a late carry-in
  assert.ok(prev.p.all.some((a) => a.kind === 'decide' && a.decideKind === 'late-carry-ins'), 'the planning pass asked')
  assert.equal(writes(prev.p).length, 1, 'the planning pass wrote the disposition once')
  assert.ok(JSON.parse(readFileSync(join(prev.folder, 'plan.json'), 'utf8')).meta.lateCarryIns.length >= 1, 'the plan holds a late carry-in')
  const q = resumePlanned(prev, 'B', { decide: () => ({}) })
  const r = q.drive({ until: (b) => b.some((a) => isUpdate(a, 'launched') || a.kind === 'decide') })
  assert.equal(r.code, 0, r.stderr + r.stdout)
  assert.deepEqual(q.all.filter((a) => a.kind === 'decide').map((a) => a.decideKind), [], 'no decision is asked')
  assert.deepEqual(writes(q), [], 'no disposition write')
  assert.ok(r.out.actions.some((a) => isUpdate(a, 'launched')), 'the resume went on to Step 5a')
})

test('A1 (5): a planned resume under entryMode pre-entered reads each item\'s role and starts only the items whose live role is queue', () => {
  const roles = {}
  const answer = (a) => (isTool(a, 'items_read') && a.args && a.args.select === 'get' ? { ok: true, data: { id: a.args.itemId, role: roles[a.args.itemId] || 'queue' } } : undefined)
  for (const [name, live, expected] of [
    ['one item already in work', { [A]: 'work' }, ['bbbbbbbb']],
    ['the other item already in work', { [B]: 'work' }, ['aaaaaaaa']],
    ['both already in work', { [A]: 'work', [B]: 'work' }, []],
    ['both still in queue', {}, ['aaaaaaaa', 'bbbbbbbb']],
  ]) {
    for (const k of Object.keys(roles)) delete roles[k]
    const prev = plannedRun({ flags: { method: 'B', entry: 'pre-entered' }, answer })
    Object.assign(roles, live)
    const q = resumePlanned(prev, 'B', { answer })
    const r = q.drive({ until: (b) => b.some((a) => isUpdate(a, 'launched')) })
    assert.equal(r.code, 0, name + ': ' + r.stderr + r.stdout)
    const read = q.all.filter((a) => isTool(a, 'items_read') && a.args && a.args.select === 'get').map((a) => shortOfId(a.args.itemId)).sort()
    assert.deepEqual(read, ['aaaaaaaa', 'bbbbbbbb'], name + ': each item\'s live role is read')
    const started = q.all.filter((a) => isTool(a, 'advance')).flatMap((a) => opsOf(a)).filter((o) => o.op === 'transition' && o.trigger === 'start').map((o) => shortOfId(o.itemId)).sort()
    assert.deepEqual(started, expected, name + ': only queue-role items are started')
  }
})

test('A1 (6): Method A pre-entered: an item whose start fails is left out of args.items and deferred as did-not-enter-work, gets no assign, plan.json is rewritten; all failing stops before launch', () => {
  const failing = (codes) => (a) => {
    if (!isTool(a, 'advance')) return undefined
    const results = opsOf(a).map((o, index) => (codes[shortOfId(o.itemId)] ? { index, ok: false, error: { code: codes[shortOfId(o.itemId)], fix: 'f', detail: null } } : { index, ok: true }))
    const failed = results.filter((x) => !x.ok).length
    return { ok: false, error: { code: 'partial_failure', kind: 'permanent', message: failed + ' of ' + results.length + ' elements failed.' }, data: { results, summary: { ok: results.length - failed, failed } } }
  }
  const p = new Plan({ ...GOOD(), flags: { method: 'A', entry: 'pre-entered' }, executor: { workflow: true }, answer: failing({ bbbbbbbb: 'dependency_unmet' }) })
  const r = p.drive({ until: (b) => b.some((a) => a.kind === 'workflow') })
  assert.equal(r.code, 0, r.stderr + r.stdout)
  const wf = r.out.actions.find((a) => a.kind === 'workflow')
  assert.ok(wf, 'the item that entered is launched; the last batch was: ' + r.out.actions.map((a) => a.kind).join(','))
  assert.deepEqual(wf.args.items.map((it) => it.short), ['aaaaaaaa'], 'the failed item is left out of the launch')
  assert.deepEqual(wf.args.deferred, [{ id: B, reason: 'did not enter work (dependency_unmet)' }])
  assert.deepEqual(assignedSeats(p), ['aaaaaaaa.implementer', 'aaaaaaaa.planner'], 'only the item that entered is assigned')
  const doc = JSON.parse(readFileSync(join(r.out.run, 'plan.json'), 'utf8'))
  assert.deepEqual(doc.args.items.map((it) => it.short), ['aaaaaaaa'], 'plan.json is rewritten without the failed item')
  assert.deepEqual(doc.args.deferred, wf.args.deferred, 'and with its deferral')
  assert.deepEqual(tokenNames(r.out.run), ['aaaaaaaa.implementer', 'aaaaaaaa.planner'], 'no token file for the left-out item')
  // every item failing: the run stops before the launch
  const all = new Plan({ ...GOOD(), flags: { method: 'A', entry: 'pre-entered' }, executor: { workflow: true }, answer: failing({ aaaaaaaa: 'gate_blocked', bbbbbbbb: 'dependency_unmet' }) })
  const ra = all.drive({ max: 20 })
  assert.equal(ra.code, 0, ra.stderr + ra.stdout)
  assert.ok(ra.out.actions.some((a) => a.kind === 'done'), 'the run ends')
  assert.ok(!all.all.some((a) => a.kind === 'workflow'), 'no launch')
  assert.deepEqual(assignedSeats(all), [], 'no seat assigned')
})

test('A1 (7): a planned Method A resume assigns only the seats whose token file is missing (none when all exist); a fresh launch assigns every seat', () => {
  const U = { workflow: true }
  const has = plannedRun({ flags: { method: 'A' }, executor: T2 })
  assert.deepEqual(tokenNames(has.folder), ['aaaaaaaa.implementer', 'aaaaaaaa.planner', 'bbbbbbbb.implementer', 'bbbbbbbb.planner'], 'the planning pass wrote every seat\'s token file')
  const all = resumePlanned(has, 'A', { executor: U })
  const ra = all.drive({ until: (b) => b.some((a) => a.kind === 'workflow') })
  assert.equal(ra.code, 0, ra.stderr + ra.stdout)
  assert.deepEqual(assignedSeats(all), [], 'every token file exists: no assign')
  const miss = plannedRun({ flags: { method: 'A' }, executor: T2 })
  for (const f of ['aaaaaaaa.implementer.token', 'bbbbbbbb.planner.token']) rmSync(join(miss.folder, 'tokens', f))
  const q = resumePlanned(miss, 'A', { executor: U })
  const rq = q.drive({ until: (b) => b.some((a) => a.kind === 'workflow') })
  assert.equal(rq.code, 0, rq.stderr + rq.stdout)
  assert.deepEqual(assignedSeats(q), ['aaaaaaaa.implementer', 'bbbbbbbb.planner'], 'exactly the seats with no token file are assigned')
  assert.deepEqual(tokenNames(miss.folder), ['aaaaaaaa.implementer', 'aaaaaaaa.planner', 'bbbbbbbb.implementer', 'bbbbbbbb.planner'], 'and their token files are written again')
  // a fresh launch has no token files yet: every schema seat is assigned
  const fresh = new Plan({ ...GOOD(), flags: { method: 'A' }, executor: U })
  const rf = fresh.drive({ until: (b) => b.some((a) => a.kind === 'workflow') })
  assert.equal(rf.code, 0, rf.stderr + rf.stdout)
  assert.deepEqual(assignedSeats(fresh), ['aaaaaaaa.implementer', 'aaaaaaaa.planner', 'bbbbbbbb.implementer', 'bbbbbbbb.planner'])
})

// =============================================================================================
// Docs pins (S17, AC10)
// =============================================================================================

test('S17 (AC10): SKILL.md has no retry table or Resume rows, the four method files exist, the kept pins remain', () => {
  const skillPath = join(PLUGIN_ROOT, 'skills', 'run-wave', 'SKILL.md')
  const skill = readFileSync(skillPath, 'utf8')
  assert.ok(!skill.includes('| Answer | What to do |'), 'no retry table')
  assert.ok(!skill.includes('| phase | Resume action |'), 'no Resume rows')
  for (const f of ['scopes', 'late-carry-ins', 'snapshot-by-hand', 'workflow-status']) {
    assert.ok(existsSync(join(PLUGIN_ROOT, 'skills', 'run-wave', 'references', 'methods', f + '.md')), f + '.md exists')
  }
  for (const pin of ['probe.serverCompat', 'Seat skills:', '/reload-skills', 'Step 4', 'F8', 'maxActiveSeats', 'exit 3', '**Carrying out a batch**']) {
    assert.ok(skill.includes(pin), 'pin kept: ' + pin)
  }
  const postRun = readFileSync(join(PLUGIN_ROOT, 'skills', 'run-wave', 'references', 'post-run.md'), 'utf8')
  const at = postRun.indexOf('**Carrying out a batch.**')
  assert.ok(at !== -1 && at < postRun.indexOf('## Step 0'), 'Carrying out a batch stays before Step 0')
  const para = postRun.slice(at, postRun.indexOf('---', at))
  for (const word of ['--start', 'run', 'helper', 'redactTokenFiles', 'agentId', 'sendTo', 'handoff', 'stopTask', 'tokenOut', '{id, ok, error?}']) assert.ok(para.includes(word), 'the paragraph names ' + word)
})

