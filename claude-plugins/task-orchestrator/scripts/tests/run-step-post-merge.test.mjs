// run-step-post-merge.test.mjs - part of the `step` tests; the shared harness is run-step-harness.mjs.

import '../../hooks/tests/hermetic-home.mjs'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { next } from '../run-exec-lib.mjs'
import {
  B, tmpDir, norm, isTool, opOf, transitionsOf, gitIn, Executor, runToDone, HANDOFF_LIVE_OWED, MATRIX, deferredOnReread, BG, FAIL_B1, PASS_O2, GOOD_LINES, dispatches, decidesOf, PARENT, P8, waitsOf, ROUTE_SWEEP, MERGE_SHA, SHIP_A, READY, shipServer, shipRun, shipFlow, SHIP, MERGED, FOLD, LIVE, stepDecides, reportsOf, armed, upserts, advances, raises, noticesOf, decisionReportsOf, NO_PLANNER,
} from './run-step-harness.mjs'

const noToken = (flat) => assert.deepEqual(flat.filter((a) => a.tokenFile).map((a) => a.saveAs), [], 'RS-S9: no Ship action carries a token file')

// =============================================================================================
// Item adb6cc21: Ship. Written by the item's implementer with the production source open; the scenario ids are
// the item's task-scope test strategy. The fake server answers the closed run's reads once `server.on` is set.
// =============================================================================================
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
