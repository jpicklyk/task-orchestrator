// Item b8a9b6e0: Ship without a run folder (`step --ship`, lib/run-step-ship-source.mjs). Written by the item's
// implementer; the S ids are the item's task-scope test list. Every repository is a temp one with an empty git config.
import '../../hooks/tests/hermetic-home.mjs'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanup } from '../lib/post-merge-cleanup.mjs'

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'run-planner.mjs')
const A = 'aaaaaaaa-1111-4111-8111-111111111111'
const B = 'bbbbbbbb-2222-4222-8222-222222222222'
const ROOT = 'cccccccc-3333-4333-8333-333333333333'
const SERVER_RUN = '8f14e45f-ceea-4672-8a3e-5e8f4a9b7c10'
const PLAN_ID = 'r-20261201-000000'
const DECISION = 'dddddddd-1111-4111-8111-111111111111'
const EXECUTOR = { contract: 'run-wave/executor-v1', kind: 'user-session', workflow: false, reissue: true, reportTo: 'main', skills: [] }

const TMP_DIRS = []
after(() => { for (const d of TMP_DIRS) rmSync(d, { recursive: true, force: true, maxRetries: 5 }) })
const tmpDir = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'ship-source-')))
  TMP_DIRS.push(d)
  return d
}
const slash = (p) => String(p).split(String.fromCharCode(92)).join('/')
const same = (a, b) => assert.equal(slash(a).toLowerCase(), slash(b).toLowerCase())

const CONFIG_DIR = tmpDir()
writeFileSync(join(CONFIG_DIR, 'gitconfig'), '[user]\n\tname = t\n\temail = t@example.com\n[core]\n\tautocrlf = false\n')
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: join(CONFIG_DIR, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' }
const gitRaw = (dir, args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: ENV })
function git(dir, ...args) {
  const r = gitRaw(dir, args)
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}

/** A main checkout, one linked worktree on feat/x with one commit, and a scratchpad. */
function repo() {
  const dir = tmpDir()
  const main = join(dir, 'main')
  mkdirSync(main)
  git(main, 'init', '-q', '-b', 'main')
  git(main, 'commit', '-q', '--allow-empty', '-m', 'base')
  const base = git(main, 'rev-parse', 'HEAD')
  const wt = join(dir, 'feat-x')
  git(main, 'worktree', 'add', '-q', wt, '-b', 'feat/x')
  writeFileSync(join(wt, 'feature.txt'), 'work\n')
  git(wt, 'add', '-A')
  git(wt, 'commit', '-q', '-m', 'work')
  const executor = join(dir, 'executor.json')
  writeFileSync(executor, JSON.stringify(EXECUTOR))
  const scratch = slash(join(dir, 'scratch'))
  return { dir, main, wt: slash(wt), base, executor, scratch, folder: `${scratch}/run-wave/ship-aaaaaaaa`, n: 0 }
}

const READY = { role: 'review', start: 'terminal', missing: [] }
const ok = (data) => ({ ok: true, data })

/** The server's answers. Every member may be changed by a test between calls. */
function fakeServer(f, over = {}) {
  const s = {
    roots: { [A]: ROOT, [B]: ROOT },
    run: { runId: SERVER_RUN, rootId: ROOT, status: 'closed', terminalReason: 'completed', hints: { plan: PLAN_ID, method: 'A', worktreeMode: 'shared', worktree: f.wt, branch: 'feat/x' } },
    seats: [{ seat: 'orchestrator' }, { itemId: A, seat: 'implementer' }, { itemId: A, seat: 'reviewer' }, { itemId: A, seat: 'implementer' }, { itemId: B, seat: 'implementer' }],
    runSteps: undefined,
    items: { [A]: { ...READY }, [B]: { ...READY } },
    decision: { status: 'open' },
    failRead: null,
    // the other runs of the root: pages by status, and each run's frontier
    runPages: {},
    frontiers: {},
    ...over,
  }
  s.answer = (a) => {
    const args = a.args || {}
    const op = (a.ops || [])[0] || {}
    if (a.tool === 'items_read' && args.select === 'get') {
      if (s.failRead === args.itemId) return { ok: false, error: { code: 'not_found', message: 'gone' } }
      return ok({ id: args.itemId, rootId: s.roots[args.itemId], role: s.items[args.itemId].role })
    }
    if (a.tool === 'items_read') {
      const item = s.items[args.itemId]
      const notes = [{ key: 'session-tracking', role: 'work' }]
      if (item.record) notes.push({ key: 'ship', role: 'work', purpose: 'ship-record' })
      if (args.select === 'schema') return ok({ type: 'feature-task', notes })
      return ok({
        item: { id: args.itemId, role: item.role },
        schema: notes.map((n) => ({ key: n.key, role: n.role, filled: true })),
        gateStatus: { canAdvance: (item.missing || []).length === 0, missing: item.missing || [] },
        transitions: item.start ? { start: item.start } : {},
      })
    }
    if (a.tool === 'runs_read' && args.select === 'get') return ok(s.run)
    if (a.tool === 'runs_read' && args.select === 'list') {
      const pages = s.runPages[args.status] || [[]]
      if (pages === 'fail') return { ok: false, error: { code: 'internal', message: 'no' } }
      const n = args.cursor ? Number(args.cursor) : 0
      const more = n + 1 < pages.length
      return ok({ items: pages[n].map((runId) => ({ runId, status: args.status, hints: {} })), page: more ? { truncated: true, next: String(n + 1) } : { truncated: false } })
    }
    if (a.tool === 'runs_read' && args.select === 'frontier') return ok({ runId: args.runId, ready: [], inFlight: [], waiting: [], ...s.frontiers[args.runId] })
    if (a.tool === 'runs_read') return ok({ runId: SERVER_RUN, seats: args.ended === true ? s.seats : [] })
    if (a.tool === 'config' && op.op === 'effective') return ok({ results: [{ ok: true, rootId: op.rootId, ...(s.runSteps ? { runSteps: s.runSteps } : {}) }] })
    if (a.tool === 'config') return ok({ results: [{ ok: true, key: op.key, body: 'a rule' }] })
    if (a.tool === 'decisions_write') return ok({ results: [{ ok: true, id: DECISION, status: 'open' }] })
    if (a.tool === 'decisions_read') return ok({ items: [{ id: DECISION, ...s.decision }] })
    return ok({ results: [{ ok: true, index: 0 }] })
  }
  return s
}

function cli(f, args, payload) {
  const extra = []
  if (payload !== undefined) {
    const file = join(f.dir, `result-${(f.n += 1)}.json`)
    writeFileSync(file, JSON.stringify(payload))
    extra.push('--result', file)
  }
  const r = spawnSync(process.execPath, [CLI, 'step', ...args, '--executor', f.executor, ...extra], { encoding: 'utf8', env: ENV, cwd: f.cwd || f.main })
  let out = null
  try { out = JSON.parse(r.stdout) } catch { /* not JSON */ }
  return { code: r.status, out, stdout: r.stdout, stderr: r.stderr }
}

function request(f, over = {}) {
  const doc = { contract: 'run-wave/ship-request-v1', scratchpad: f.scratch, items: [A], run: SERVER_RUN, base: f.base, ...over }
  const file = join(f.dir, `request-${(f.n += 1)}.json`)
  writeFileSync(file, JSON.stringify(doc))
  return file
}

/** Carries every batch to its done. -> {actions, run, done} */
function drive(f, first, server, decide = (a) => ({ step: a.inputs.step, outcome: 'done' })) {
  let res = first
  const actions = []
  for (let i = 0; i < 20; i += 1) {
    assert.equal(res.code, 0, res.stdout + res.stderr)
    actions.push(...res.out.actions)
    const done = res.out.actions.find((a) => a.kind === 'done')
    if (done) return { actions, run: res.out.run, done: done.report }
    const results = res.out.actions.map((a) => {
      const answer = a.kind === 'call' ? server.answer(a) : a.kind === 'decide' ? decide(a) : { ok: true }
      mkdirSync(dirname(a.saveAs), { recursive: true })
      writeFileSync(a.saveAs, JSON.stringify(answer))
      return { id: a.id, ok: true }
    })
    res = cli(f, ['--run', res.out.run], results)
  }
  throw new Error('no done')
}

const build = (f, server, over) => drive(f, cli(f, ['--ship', request(f, over)]), server)
const send = (f, server, event, decide) => drive(f, cli(f, ['--run', f.folder], [event]), server, decide)

const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const shipDoc = (f) => json(`${f.folder}/ship.json`)
const state = (f) => json(`${f.folder}/state.json`)
const calls = (flat, tool) => flat.filter((a) => a.kind === 'call' && a.tool === tool)
const stepDecides = (flat) => flat.filter((a) => a.kind === 'decide' && a.decideKind === 'project-step')
const reports = (flat) => flat.filter((a) => a.kind === 'report').map((a) => a.text)
const upserts = (flat) => calls(flat, 'notes_write')
const advances = (flat) => calls(flat, 'advance')
const LIVE = [{ step: 'live', when: 'post-merge', skill: 'live-check' }]
const FOLD = [{ step: 'fold', when: 'accept', rule: 'fold-rule' }]
const SHA = 'c'.repeat(40)
const SHIP = { event: 'ship' }
const MERGED = { event: 'merged', sha: SHA }

test('b8a9b6e0 S1 (AC1, AC3): a closed shared run rebuilds into ship.json from server state and git, token-less', () => {
  const f = repo()
  const server = fakeServer(f, { runSteps: [{ step: 'live', when: 'post-merge', skill: 's', appliesTo: ['docs/**'] }] })
  const r = build(f, server)
  same(r.run, f.folder)
  const doc = shipDoc(f)
  assert.equal(doc.contract, 'run-wave/ship-v1')
  const { repoRoot, ...args } = doc.args
  same(repoRoot, f.main)
  assert.deepEqual(args, { runId: PLAN_ID, serverRunId: SERVER_RUN, rootId: ROOT, worktreeMode: 'shared', baseSha: f.base })
  assert.deepEqual(doc.meta, { postRun: server.runSteps, runWorktree: f.wt })
  assert.deepEqual(doc.items, [{ id: A, short: 'aaaaaaaa', worktree: f.wt, branch: 'feat/x', stages: [{ seat: 'implementer' }, { seat: 'reviewer' }] }])
  assert.deepEqual(json(`${f.folder}/result.json`), { items: [] })
  assert.equal(state(f).phase, 'closed')
  assert.ok(r.done.includes(f.folder), r.done)
  assert.deepEqual(r.actions.filter((a) => a.tokenFile), [])
  assert.equal(calls(r.actions, 'runs_read').find((a) => a.args.select === 'seats').args.ended, true)
})

test('b8a9b6e0 S1: with no served run_steps the rebuilt steps are empty, and a detached worktree has no branch', () => {
  const f = repo()
  git(f.wt, 'checkout', '-q', '--detach')
  build(f, fakeServer(f))
  assert.deepEqual(shipDoc(f).meta.postRun, [])
  assert.equal(shipDoc(f).items[0].branch, null)
  assert.match(shipDoc(f).meta.shipRefused, /detached HEAD/)
})

test('b8a9b6e0 S2 (AC1, AC3): each unusable source is a done with a notice report and no ship.json; a later request starts over', () => {
  const perItem = (f) => ({ plan: PLAN_ID, worktreeMode: 'per-item' })
  const cases = [
    ['open run', (s) => { s.run.status = 'open' }, {}, /open/],
    ['item not in the run', (s) => { s.seats = [{ itemId: B, seat: 'implementer' }] }, {}, /aaaaaaaa/],
    ['bad worktree', (s) => { delete s.run.hints.worktree }, { worktree: '/no/such/tree' }, /worktree/],
    ['another shared worktree', () => {}, { worktree: 'MAIN' }, /worktree/],
    ['bad base', () => {}, { base: 'f'.repeat(40) }, /base/],
    ['two roots', (s) => { s.roots[B] = 'eeeeeeee-5555-4555-8555-555555555555' }, { items: [A, B] }, /root/],
    ['failed read', (s) => { s.failRead = A }, {}, /not_found/],
    ['per-item with no worktree', (s) => { s.run.hints = perItem() }, {}, /worktree/],
    ['per-item with several items', (s) => { s.run.hints = perItem() }, { items: [A, B], worktree: 'WT' }, /one item/],
    ['a served command', (s) => { s.runSteps = [{ step: 'live', when: 'post-merge', skill: 's', command: 'rm -rf .' }] }, {}, /command/],
  ]
  for (const [name, change, over, reason] of cases) {
    const f = repo()
    const server = fakeServer(f)
    const hints = { ...server.run.hints }
    change(server)
    const asked = { ...over }
    if (asked.worktree === 'MAIN') asked.worktree = slash(f.main)
    if (asked.worktree === 'WT') asked.worktree = f.wt
    const r = build(f, server, asked)
    const text = reports(r.actions).join('|')
    assert.ok(/ notice/.test(r.done) && reason.test(r.done), `${name}: ${r.done}`)
    assert.ok(reason.test(text), `${name}: ${text}`)
    assert.equal(existsSync(`${f.folder}/ship.json`), false, name)
    // the cause cleared: the saved answers of the refused attempt are not read again
    Object.assign(server, { failRead: null, runSteps: undefined, roots: { [A]: ROOT, [B]: ROOT } })
    server.run = { ...server.run, status: 'closed', hints }
    server.seats = [{ itemId: A, seat: 'implementer' }]
    build(f, server)
    assert.ok(existsSync(`${f.folder}/ship.json`), `${name}: not rebuilt after the cause cleared`)
  }
})

test('b8a9b6e0 S2: a malformed request exits 2 and writes nothing', () => {
  const f = repo()
  for (const over of [{ contract: 'x' }, { scratchpad: 'relative' }, { items: [] }, { items: ['nope'] }, { base: 'HEAD' }, { worktree: 'relative' }, { run: 7 }]) {
    const r = cli(f, ['--ship', request(f, over)])
    assert.equal(r.code, 2, JSON.stringify(over) + r.stdout + r.stderr)
  }
  assert.equal(cli(f, ['--ship', request(f)], []).code, 2, '--ship takes no --result')
  assert.equal(existsSync(`${f.scratch}/run-wave`), false)
})

test('b8a9b6e0 S3 (AC4): a run folder that exists is named and used; nothing is written to it and no ship.json is made', () => {
  const f = repo()
  const kept = `${f.scratch}/run-wave/${PLAN_ID}`
  mkdirSync(kept, { recursive: true })
  writeFileSync(`${kept}/plan.json`, '{"kept":true}')
  const r = build(f, fakeServer(f))
  same(r.run, kept)
  assert.ok(r.done.includes(kept), r.done)
  assert.equal(readFileSync(`${kept}/plan.json`, 'utf8'), '{"kept":true}')
  for (const name of ['state.json', 'result.json', 'ship.json']) assert.equal(existsSync(`${kept}/${name}`), false, name)
  assert.equal(existsSync(`${f.folder}/ship.json`), false)
})

test('b8a9b6e0 S3 (AC1): asking again for a rebuilt folder keeps its Ship state; other items under its name are refused', () => {
  const f = repo()
  const server = fakeServer(f)
  build(f, server)
  send(f, server, SHIP)
  const before = readFileSync(`${f.folder}/state.json`, 'utf8')
  const again = build(f, server)
  same(again.run, f.folder)
  assert.deepEqual(calls(again.actions, 'items_read'), [])
  assert.equal(readFileSync(`${f.folder}/state.json`, 'utf8'), before)
  for (const over of [{ items: [A, B] }, { run: undefined }, { run: 'eeeeeeee-5555-4555-8555-555555555555' }]) {
    const r = cli(f, ['--ship', request(f, over)])
    assert.equal(r.code, 3, JSON.stringify(over) + r.stdout + r.stderr)
  }
  assert.equal(readFileSync(`${f.folder}/state.json`, 'utf8'), before)
})

test('b8a9b6e0 S4 (AC2): with no run the same entry ships; the record says no run and the decision key says none', () => {
  const f = repo()
  const server = fakeServer(f, { runSteps: LIVE, items: { [A]: { ...READY, record: true, missing: ['ship'] } } })
  const r = build(f, server, { run: undefined, worktree: f.wt })
  assert.deepEqual(calls(r.actions, 'runs_read').map((a) => `${a.args.select} ${a.args.status}`), ['list open', 'list paused'])
  const doc = shipDoc(f)
  assert.equal(doc.args.runId, null)
  assert.equal(doc.args.serverRunId, null)
  assert.equal(doc.args.worktreeMode, 'shared')
  assert.deepEqual(doc.items[0].stages, [])

  const failing = (a) => ({ step: a.inputs.step, outcome: 'failed', reason: 'no host' })
  const shipped = send(f, server, SHIP)
  const held = send(f, server, MERGED, failing)
  const op = calls(held.actions, 'decisions_write')[0].ops[0]
  assert.equal(op.dedupeKey, `ship-none-${SHA.slice(0, 12)}-live-1`)
  assert.ok(!op.context.includes('null'), op.context)
  server.decision = { status: 'answered', answer: { option: 'skip' } }
  const done = send(f, server, MERGED, failing)
  assert.equal(upserts(done.actions)[0].ops[0].body, `Shipped: merge ${SHA.slice(0, 12)}, no run\nPost-merge: live skipped by decision dddddddd`)
  assert.equal(advances(done.actions).length, 1)
  for (const text of [...reports(shipped.actions), shipped.done, ...reports(done.actions), done.done]) assert.ok(!/\bnull\b|failed;/.test(text), text)
})

test('b8a9b6e0 S5 (AC1): ship then merged on a rebuilt folder: accept step, post-merge retry, decision, record, start', () => {
  const f = repo()
  const server = fakeServer(f, { runSteps: [...FOLD, ...LIVE], items: { [A]: { ...READY, record: true, missing: ['ship'] } } })
  build(f, server)
  const shipped = send(f, server, SHIP)
  assert.deepEqual(stepDecides(shipped.actions).map((a) => a.inputs.step), ['fold'])
  assert.ok(reports(shipped.actions).some((t) => t.includes('arm the merge')), reports(shipped.actions).join('|'))
  assert.equal(state(f).postRun.ship.items.aaaaaaaa.status, 'merge-ready')
  assert.ok(shipped.done.includes(' closed') && !/failed/.test(shipped.done), shipped.done)

  const failing = (a) => ({ step: a.inputs.step, outcome: 'failed', reason: 'no host' })
  const held = send(f, server, MERGED, failing)
  assert.equal(stepDecides(held.actions).length, 2)
  assert.equal(calls(held.actions, 'decisions_write')[0].ops[0].dedupeKey, `ship-${PLAN_ID}-${SHA.slice(0, 12)}-live-1`)
  assert.equal(upserts(held.actions).length + advances(held.actions).length, 0)
  server.decision = { status: 'answered', answer: { option: 'retry' } }
  const done = send(f, server, MERGED)
  assert.match(upserts(done.actions)[0].ops[0].body, new RegExp(`^Shipped: merge cccccccccccc, run ${PLAN_ID}\\nPost-merge: live done$`))
  assert.deepEqual(advances(done.actions)[0].ops.map((o) => [o.itemId, o.trigger]), [[A, 'start']])
  assert.equal(state(f).postRun.items.aaaaaaaa.status, 'shipped')
  assert.deepEqual([...shipped.actions, ...held.actions, ...done.actions].filter((a) => a.tokenFile), [])
})

test('b8a9b6e0 (AC1): with no ship record and no merge-ready mark, merged reports the item and does not complete it', () => {
  const f = repo()
  const server = fakeServer(f, { items: { [A]: { ...READY }, [B]: { role: 'terminal' } } })
  build(f, server, { items: [A, B] })
  const r = send(f, server, MERGED)
  const text = reports(r.actions).join('|')
  assert.ok(text.includes('aaaaaaaa accept steps not done'), text)
  assert.ok(!text.includes('bbbbbbbb'), text)
  assert.equal(upserts(r.actions).length + advances(r.actions).length, 0)
})

test('b8a9b6e0 S6 (AC3): every rebuilt tree is not created, so cleanup removes no worktree and no branch and says so', () => {
  const f = repo()
  const server = fakeServer(f, { runSteps: LIVE })
  git(f.main, 'merge', '-q', '--no-ff', '-m', 'merge feat/x', 'feat/x')
  const sha = git(f.main, 'rev-parse', 'HEAD')
  build(f, server)
  send(f, server, SHIP)
  const r = send(f, server, { event: 'merged', sha })
  const inputs = stepDecides(r.actions)[0].inputs
  assert.equal(inputs.shipped.scopeId, null)
  assert.deepEqual(inputs.shipped.worktrees.map((w) => [w.path, w.branch, w.created]), [[f.wt, 'feat/x', false]])
  const out = cleanup({
    inputs, runs: { runs: [] }, cwd: f.main,
    git: (cwd, args) => { const x = gitRaw(cwd, args); return { status: x.status, stdout: x.stdout || '', stderr: x.stderr || '' } },
  })
  assert.deepEqual(out.removed, [])
  assert.deepEqual(out.left, [{ thing: `worktree ${f.wt}`, reason: 'not created by this run' }])
  assert.ok(existsSync(join(f.wt, 'feature.txt')))
  git(f.main, 'rev-parse', '--verify', 'refs/heads/feat/x')
})

test('b8a9b6e0 S8: --run with no --result on a folder still reading its sources sends the unanswered reads again', () => {
  const f = repo()
  const server = fakeServer(f)
  const first = cli(f, ['--ship', request(f)])
  assert.equal(first.code, 0, first.stdout + first.stderr)
  assert.equal(state(f).phase, 'ship-source')
  const again = cli(f, ['--run', f.folder])
  assert.equal(again.code, 0, again.stdout + again.stderr)
  assert.deepEqual(again.out.actions, first.out.actions)
  drive(f, again, server)
  assert.equal(state(f).phase, 'closed')
})

test('b8a9b6e0 (AC1, AC3): a shared worktree that is gone still rebuilds; ship asks for a worktree and merged runs', () => {
  for (const [how, remove] of [['removed', (f) => git(f.main, 'worktree', 'remove', f.wt)], ['deleted, not pruned', (f) => rmSync(f.wt, { recursive: true, force: true })]]) {
    const f = repo()
    const server = fakeServer(f, { runSteps: [...FOLD, ...LIVE], items: { [A]: { ...READY, record: true, missing: ['ship'] } } })
    git(f.main, 'merge', '-q', '--no-ff', '-m', 'merge feat/x', 'feat/x')
    const sha = git(f.main, 'rev-parse', 'HEAD')
    remove(f)
    build(f, server)
    const doc = shipDoc(f)
    assert.match(doc.meta.shipRefused, /worktree is gone/, how)
    assert.deepEqual([doc.items[0].worktree, doc.items[0].branch], [f.wt, 'feat/x'], how)
    same(doc.args.repoRoot, f.main)

    const refusedShip = send(f, server, SHIP)
    assert.equal(stepDecides(refusedShip.actions).length, 0, how)
    assert.match(reports(refusedShip.actions).join('|'), /--ship again with `worktree` on the PR branch, then ship: the worktree is gone/, how)

    const done = send(f, server, { event: 'merged', sha })
    const inputs = stepDecides(done.actions)[0].inputs
    assert.equal(advances(done.actions).length, 1, how)
    assert.equal(inputs.shipped.worktrees[0].created, false, how)
    const out = cleanup({
      inputs, runs: { runs: [] }, cwd: f.main,
      git: (cwd, args) => { const x = gitRaw(cwd, args); return { status: x.status, stdout: x.stdout || '', stderr: x.stderr || '' } },
    })
    assert.deepEqual(out.removed, [], how)
    if (how === 'removed') assert.deepEqual(out.absent, [`worktree ${f.wt}`])
    git(f.main, 'rev-parse', '--verify', 'refs/heads/feat/x')
  }
})

test('b8a9b6e0: with the shared worktree gone, a named worktree must be listed and the main checkout takes no ship; a listed one rebuilds', () => {
  const f = repo()
  const server = fakeServer(f, { runSteps: FOLD })
  git(f.main, 'worktree', 'remove', f.wt)
  build(f, server)
  assert.match(build(f, server, { worktree: '/no/such/tree' }).done, /not listed/)
  // on a branch of its own the main checkout is still not the tree the run names
  git(f.main, 'checkout', '-q', '-b', 'other')
  build(f, server, { worktree: slash(f.main) })
  assert.match(shipDoc(f).meta.shipRefused, /main checkout/)
  assert.equal(stepDecides(send(f, server, SHIP).actions).length, 0)
  const again = slash(join(f.dir, 'again'))
  git(f.main, 'worktree', 'add', '-q', again, 'feat/x')
  build(f, server, { worktree: again })
  assert.equal(shipDoc(f).meta.shipRefused, undefined)
  assert.equal(shipDoc(f).items[0].worktree, again)
  assert.deepEqual(stepDecides(send(f, server, SHIP).actions).map((a) => a.inputs.worktrees[0].path), [again])
})

test('b8a9b6e0: a gone worktree is rebuilt only from inside the repository that holds the base', () => {
  const f = repo()
  git(f.main, 'worktree', 'remove', f.wt)
  const other = tmpDir()
  git(other, 'init', '-q')
  git(other, 'commit', '-q', '--allow-empty', '-m', 'unrelated')
  for (const cwd of [f.dir, other]) {
    f.cwd = cwd
    const r = build(f, fakeServer(f))
    assert.ok(/ notice/.test(r.done) && /repository|base/.test(r.done), r.done)
    assert.equal(existsSync(`${f.folder}/ship.json`), false)
  }
})

const refusal = (f, server) => {
  const r = send(f, server, SHIP)
  assert.equal(stepDecides(r.actions).length, 0, 'an accept step was asked')
  return reports(r.actions).join('|')
}
const asked = (f, server) => stepDecides(send(f, server, SHIP).actions).map((a) => a.inputs.worktrees[0].path)

test('b8a9b6e0: ship is refused on a tree that cannot be the pull request branch; merged still runs', () => {
  const perItem = (s) => { s.run.hints = { plan: PLAN_ID, worktreeMode: 'per-item' } }
  const cases = [
    ['no run, the main checkout on main', () => {}, (f) => slash(f.main), { run: undefined }, /default branch main/],
    ['no run, a tree on master', (f) => git(f.wt, 'checkout', '-q', '-b', 'master'), (f) => f.wt, { run: undefined }, /default branch master/],
    ['no run, a detached tree', (f) => git(f.wt, 'checkout', '-q', '--detach'), (f) => f.wt, { run: undefined }, /detached HEAD/],
    ['per-item run, the main checkout on a branch', (f) => git(f.main, 'checkout', '-q', '-b', 'other'), (f) => slash(f.main), {}, /main checkout/],
  ]
  for (const [name, arrange, tree, over, reason] of cases) {
    const f = repo()
    const server = fakeServer(f, { runSteps: [...FOLD, ...LIVE], items: { [A]: { ...READY, record: true, missing: ['ship'] } } })
    if (!('run' in over)) perItem(server)
    arrange(f)
    build(f, server, { ...over, worktree: tree(f) })
    assert.match(shipDoc(f).meta.shipRefused, reason, name)
    const text = refusal(f, server)
    assert.match(text, reason, name)
    // what to pass is not clipped off the needs line
    assert.match(text, /needs: send step --ship again with `worktree` on the PR branch, then ship: /, name)
    assert.equal(advances(send(f, server, MERGED).actions).length, 1, name)
  }
})

test('b8a9b6e0: the default branch is the one origin/HEAD names', () => {
  const f = repo()
  const server = fakeServer(f, { runSteps: FOLD })
  git(f.wt, 'checkout', '-q', '-b', 'trunk')
  git(f.main, 'update-ref', 'refs/remotes/origin/trunk', 'HEAD')
  git(f.main, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk')
  build(f, server, { run: undefined, worktree: f.wt })
  assert.match(refusal(f, server), /default branch trunk/)
  // the same request again, from the main checkout: origin/HEAD makes `main` an ordinary branch
  rmSync(f.folder, { recursive: true, force: true })
  build(f, server, { run: undefined, worktree: slash(f.main) })
  assert.deepEqual(asked(f, server), [slash(f.main)])
})

test('b8a9b6e0: the main checkout takes ship with no run on a branch, and with a run that names it', () => {
  for (const [name, over] of [['no run', { run: undefined }], ['a run that names it', {}]]) {
    const f = repo()
    const server = fakeServer(f, { runSteps: FOLD })
    server.run.hints.worktree = slash(f.main)
    git(f.main, 'checkout', '-q', '-b', 'other')
    build(f, server, { ...over, worktree: slash(f.main) })
    assert.deepEqual(asked(f, server), [slash(f.main)], name)
  }
})

test('b8a9b6e0: with no run, an item an open or paused run holds is not rebuilt; every page of runs is read', () => {
  const OTHER = '11111111-1111-4111-8111-111111111111'
  const HOLDER = '22222222-2222-4222-8222-222222222222'
  const cases = [
    ['open, second page, in flight', { runPages: { open: [[OTHER], [HOLDER]] }, frontiers: { [HOLDER]: { inFlight: [{ id: 'aaaaaaaa' }] } } }, /run 22222222 is open and holds aaaaaaaa/],
    ['paused, waiting', { runPages: { paused: [[HOLDER]] }, frontiers: { [HOLDER]: { waiting: [{ id: 'aaaaaaaa' }] } } }, /run 22222222 is paused and holds aaaaaaaa/],
    ['open, ready', { runPages: { open: [[HOLDER]] }, frontiers: { [HOLDER]: { ready: [{ id: 'aaaaaaaa' }] } } }, /holds aaaaaaaa/],
    ['runs unreadable', { runPages: { open: 'fail' } }, /open runs failed: internal/],
  ]
  for (const [name, over, reason] of cases) {
    const f = repo()
    const r = build(f, fakeServer(f, over), { run: undefined, worktree: f.wt })
    assert.match(r.done, reason, name)
    assert.equal(existsSync(`${f.folder}/ship.json`), false, name)
  }
  const f = repo()
  build(f, fakeServer(f, { runPages: { open: [[OTHER]] }, frontiers: { [OTHER]: { ready: [{ id: 'bbbbbbbb' }] } } }), { run: undefined, worktree: f.wt })
  assert.ok(existsSync(`${f.folder}/ship.json`), 'a run holding another item does not refuse')
})

test('b8a9b6e0: a refused request over a rebuilt folder leaves its document and Ship state as they were', () => {
  const f = repo()
  const server = fakeServer(f, { runSteps: [...FOLD, ...LIVE], items: { [A]: { ...READY, record: true, missing: ['ship'] } } })
  git(f.main, 'worktree', 'remove', f.wt)
  build(f, server)
  const failing = (a) => ({ step: a.inputs.step, outcome: 'failed', reason: 'no host' })
  send(f, server, MERGED, failing)
  const before = [readFileSync(`${f.folder}/ship.json`, 'utf8'), state(f)]
  assert.match(build(f, server, { worktree: '/no/such/tree' }).done, /not listed/)
  assert.deepEqual([readFileSync(`${f.folder}/ship.json`, 'utf8'), state(f)], before)
  server.decision = { status: 'answered', answer: { option: 'skip' } }
  assert.equal(advances(send(f, server, MERGED, failing).actions).length, 1)
})

test('b8a9b6e0: a rebuilt folder reads its tree at each ship, not only when it was built', () => {
  const changes = [
    ['detached', (f) => git(f.wt, 'checkout', '-q', '--detach'), /detached HEAD/],
    ['default branch', (f) => git(f.wt, 'checkout', '-q', '-b', 'master'), /default branch master/],
    ['removed', (f) => git(f.main, 'worktree', 'remove', f.wt), /worktree is gone/],
    ['deleted, not pruned', (f) => rmSync(f.wt, { recursive: true, force: true }), /worktree is gone/],
  ]
  for (const [name, change, reason] of changes) {
    const f = repo()
    const server = fakeServer(f, { runSteps: FOLD })
    build(f, server)
    change(f)
    assert.match(refusal(f, server), reason, name)
  }
  // and the other way: a tree refused when built takes ship once the branch is checked out
  const f = repo()
  const server = fakeServer(f, { runSteps: FOLD })
  git(f.wt, 'checkout', '-q', '--detach')
  build(f, server)
  assert.match(refusal(f, server), /detached HEAD/)
  git(f.wt, 'checkout', '-q', 'feat/x')
  assert.deepEqual(asked(f, server), [f.wt])
})

test('b8a9b6e0: the main-checkout condition is read at ship too', () => {
  for (const [name, over, reason] of [['no run', { run: undefined }, null], ['a per-item run', {}, /main checkout/]]) {
    const f = repo()
    const server = fakeServer(f, { runSteps: FOLD })
    server.run.hints = { plan: PLAN_ID, worktreeMode: 'per-item' }
    build(f, server, { ...over, worktree: slash(f.main) })
    git(f.main, 'checkout', '-q', '-b', 'other')
    if (reason) assert.match(refusal(f, server), reason, name)
    else assert.deepEqual(asked(f, server), [slash(f.main)], name)
  }
})

test('b8a9b6e0: reusing a folder whose tree no longer takes ship keeps it for the same tree and rebuilds it for another', () => {
  const f = repo()
  const server = fakeServer(f, { runSteps: FOLD })
  const over = { run: undefined, worktree: f.wt }
  build(f, server, over)
  send(f, server, SHIP)
  const before = readFileSync(`${f.folder}/state.json`, 'utf8')
  git(f.wt, 'checkout', '-q', '--detach')
  assert.deepEqual(calls(build(f, server, over).actions, 'items_read'), [])
  assert.equal(readFileSync(`${f.folder}/state.json`, 'utf8'), before)
  assert.match(refusal(f, server), /detached HEAD/)
  const again = slash(join(f.dir, 'again'))
  git(f.main, 'worktree', 'add', '-q', again, 'feat/x')
  build(f, server, { run: undefined, worktree: again })
  assert.equal(shipDoc(f).items[0].worktree, again)
  assert.deepEqual(asked(f, server), [again])
})
