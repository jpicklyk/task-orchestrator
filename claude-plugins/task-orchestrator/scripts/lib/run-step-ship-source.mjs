// run-step-ship-source.mjs - Ship without a run folder (`step --ship`). It owns which facts a rebuilt Ship folder
// holds, when none may be made and when it may take no `ship`: every fact comes from the server's records or from git,
// none is guessed. Nothing records which worktrees a run created, so a rebuilt folder claims none. Pure except through
// the step context.

import { servedRunSteps } from './run-snapshot.mjs'
import { worktreeKey } from './run-kernel.mjs'
import { PENDING, SHIP_DOC_CONTRACT, dataOf, elementsOf, firstError, isAbsolute, normDir } from './run-step-ctx.mjs'

export const SHIP_REQUEST_CONTRACT = 'run-wave/ship-request-v1'

const idKey = (v) => String(v).replace(/-/g, '').toLowerCase()
const id8 = (v) => idKey(v).slice(0, 8)
const isId = (v) => typeof v === 'string' && /^[0-9a-f-]{8,36}$/i.test(v) && /^[0-9a-f]{8,32}$/.test(idKey(v))
const isPath = (v) => typeof v === 'string' && isAbsolute(normDir(v))

/** validateShipRequest(request) -> null when it is a ship request, else the problem. */
export function validateShipRequest(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return 'not an object'
  if (r.contract !== SHIP_REQUEST_CONTRACT) return `contract must be ${SHIP_REQUEST_CONTRACT}`
  if (!isPath(r.scratchpad)) return 'scratchpad must be an absolute path'
  if (!Array.isArray(r.items) || r.items.length === 0 || !r.items.every(isId)) return 'items must be a non-empty array of item ids'
  if (r.run !== undefined && !isId(r.run)) return 'run must be a server run id'
  if (r.worktree !== undefined && !isPath(r.worktree)) return 'worktree must be an absolute path'
  if (typeof r.base !== 'string' || !/^[0-9a-f]{7,64}$/i.test(r.base)) return 'base must be a commit sha'
  return null
}

const runWaveDir = (request, name) => `${normDir(request.scratchpad)}/run-wave/${name}`

/** The folder a request rebuilds into. */
export const shipFolder = (request) => runWaveDir(request, `ship-${id8(request.items[0])}`)

/** Why an earlier ship.json does not answer this request, or null: the same items and the same run, or none. */
export function otherShip(doc, request) {
  const items = (doc && doc.items) || []
  const covered = items.length === request.items.length && request.items.every((ref) => items.some((it) => idKey(it.id).startsWith(idKey(ref))))
  if (!covered) return 'holds a ship.json for other items'
  const run = (doc.args || {}).serverRunId
  const same = request.run === undefined ? !run : !!run && idKey(run).startsWith(idKey(request.run))
  return same ? null : 'holds a ship.json for another run'
}

/** The paths git lists as worktrees of `dir`'s repository, the main one first; none when `dir` is not in one. */
function worktreesOf(ctx, dir) {
  const r = ctx.io.git(dir, ['worktree', 'list', '--porcelain'])
  if (!r || r.status !== 0) return []
  return r.stdout.split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9))
}

const lists = (paths, dir) => paths.some((path) => worktreeKey(path) === worktreeKey(dir))

/** The default branch origin/HEAD names, else the usual local names. */
function defaultBranches(ctx, dir) {
  const r = ctx.io.git(dir, ['symbolic-ref', '-q', 'refs/remotes/origin/HEAD'])
  return r.status === 0 ? [r.stdout.trim().replace('refs/remotes/origin/', '')] : ['main', 'master']
}

/** The branch checked out in `dir`, or null with a detached HEAD or no tree. */
function branchOf(ctx, dir) {
  const head = ctx.io.git(dir, ['symbolic-ref', '--short', '-q', 'HEAD'])
  return head.status === 0 ? head.stdout.trim() || null : null
}

/**
 * Why a rebuilt folder's tree takes no `ship`, or null. Accept steps commit into the pull request, so the tree must be
 * able to be its branch; it is read from git each time, because the checkout can change.
 */
export function shipRefusal(ctx, doc) {
  const { worktree } = doc.items[0]
  const listed = worktreesOf(ctx, worktree)
  if (!lists(listed, worktree)) return 'the worktree is gone'
  const branch = branchOf(ctx, worktree)
  if (!branch) return 'it has a detached HEAD'
  if (defaultBranches(ctx, worktree).includes(branch)) return `it has the default branch ${branch}`
  const unnamedMain = !!doc.args.serverRunId && worktreeKey(worktree) === worktreeKey(listed[0]) && worktreeKey(doc.meta.runWorktree || '') !== worktreeKey(worktree)
  return unnamedMain ? "it is the main checkout, not the run's worktree" : null
}

/** The frontier members of a run, as the short ids it serves. */
const membersOf = (frontier) => ['ready', 'inFlight', 'waiting'].flatMap((list) => frontier[list] || []).map((m) => idKey(m.id))

/** Why an open or paused run of the root keeps one of `rows` to itself, PENDING while a read is unanswered, else null. */
function heldByRun(ctx, rootId, rows) {
  const runs = []
  let waiting = false
  for (const status of ['open', 'paused']) {
    let cursor
    let page = 0
    do {
      const args = { select: 'list', rootId, status, ...(cursor ? { cursor } : {}) }
      const ans = ctx.call(`ship-source/runs-${status}-${(page += 1)}`, { tool: 'runs_read', args })
      if (ans === PENDING) {
        waiting = true
        break
      }
      if (firstError(ans)) return `read of ${status} runs failed: ${firstError(ans).code}`
      runs.push(...(dataOf(ans).items || []))
      cursor = (dataOf(ans).page || {}).next
    } while (cursor)
  }
  if (waiting) return PENDING
  const frontiers = runs.map((run) => [run, ctx.call(`ship-source/frontier-${id8(run.runId)}`, { tool: 'runs_read', args: { select: 'frontier', runId: run.runId } })])
  if (frontiers.some(([, ans]) => ans === PENDING)) return PENDING
  for (const [run, ans] of frontiers) {
    if (firstError(ans)) return `read of run ${id8(run.runId)} failed: ${firstError(ans).code}`
    const members = membersOf(dataOf(ans))
    const held = rows.find((row) => members.some((m) => idKey(row.id).startsWith(m)))
    if (held) return `run ${id8(run.runId)} is ${run.status} and holds ${id8(held.id)}: its orchestrator ships it`
  }
  return null
}

/**
 * rebuild(ctx, request) -> PENDING while a read is unanswered, {refused: reason}, {folder} when the run's own folder
 * exists, or {doc, closeReason}: the run-wave/ship-v1 document Ship runs over.
 */
export function rebuild(ctx, request) {
  const items = request.items.map((itemId, i) => ctx.call(`ship-source/item-${i}`, { tool: 'items_read', args: { select: 'get', itemId } }))
  const read = (name, args) => (request.run === undefined ? null : ctx.call(`ship-source/${name}`, { tool: 'runs_read', args }))
  const run = read('run', { select: 'get', runId: request.run })
  const seats = read('seats', { select: 'seats', runId: request.run, ended: true })
  if ([...items, run, seats].includes(PENDING)) return PENDING

  const failed = [...items.map((ans, i) => [`item ${id8(request.items[i])}`, ans]), ['run', run], ['seats', seats]]
    .find(([, ans]) => ans && firstError(ans))
  if (failed) return { refused: `read of ${failed[0]} failed: ${firstError(failed[1]).code}` }
  const rows = items.map(dataOf)
  const rootId = rows[0].rootId
  if (!rootId || rows.some((row) => row.rootId !== rootId)) return { refused: 'the items are not under one root' }

  const view = run && (dataOf(run).run || dataOf(run))
  if (view && view.status !== 'closed') return { refused: `run ${id8(view.runId)} is ${view.status}: its orchestrator ships it` }
  const hints = (view && view.hints) || {}
  // the label names a folder, so only a plain file name is looked for
  if (typeof hints.plan === 'string' && /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(hints.plan)) {
    const folder = runWaveDir(request, hints.plan)
    if (typeof ctx.io.readText(`${folder}/plan.json`) === 'string') return { folder }
  }

  const seatRows = view ? dataOf(seats).seats || [] : []
  const seatsOf = (row) => [...new Set(seatRows.filter((s) => s.itemId === row.id).map((s) => s.seat))]
  const outside = view && rows.find((row) => seatsOf(row).length === 0)
  if (outside) return { refused: `${id8(outside.id)} has no seat in run ${id8(view.runId)}: it is not a plan item` }

  const held = view ? null : heldByRun(ctx, rootId, rows)
  if (held === PENDING) return PENDING
  if (held) return { refused: held }

  const mode = hints.worktreeMode || 'shared'
  if (mode === 'per-item' && rows.length > 1) return { refused: 'per-item mode takes one item per request, with its worktree' }
  const shared = mode === 'shared' ? hints.worktree : undefined
  const named = request.worktree && normDir(request.worktree)
  const sharedListed = !!shared && lists(worktreesOf(ctx, shared), shared)
  if (named && sharedListed && worktreeKey(named) !== worktreeKey(shared)) return { refused: `worktree is not the run's shared one: ${shared}` }
  // removed since the run: the folder still takes `merged`, which reads at the repository root
  const gone = !named && !!shared && !sharedListed
  const worktree = named || hints.worktree
  if (!worktree) return { refused: 'no worktree recorded: name one in the request' }
  // with the recorded tree gone, the repository is the one the helper runs in, as when a run is planned
  const listed = worktreesOf(ctx, gone ? '.' : worktree)
  if (gone && listed.length === 0) return { refused: 'worktree is gone: run step --ship from its repository' }
  if (!gone && !lists(listed, worktree)) return { refused: `worktree not listed by git: ${worktree}` }
  const repo = gone ? listed[0] : worktree
  if (ctx.io.git(repo, ['cat-file', '-e', `${request.base}^{commit}`]).status !== 0) return { refused: `base ${request.base.slice(0, 12)} is not a commit` }
  const branch = gone ? hints.branch || null : branchOf(ctx, worktree)

  const config = ctx.call('ship-source/config', { tool: 'config', ops: [{ op: 'effective', rootId }] })
  if (config === PENDING) return PENDING
  const error = firstError(config)
  if (error) return { refused: `read of config failed: ${error.code}` }
  const served = servedRunSteps((elementsOf(config)[0] || {}).runSteps)
  if (served.errors.length > 0) return { refused: served.errors[0] }

  const doc = {
    contract: SHIP_DOC_CONTRACT,
    args: {
      runId: view ? hints.plan || view.runId : null, serverRunId: view ? view.runId : null,
      rootId, repoRoot: listed[0], worktreeMode: mode, baseSha: request.base,
    },
    meta: { postRun: served.steps, ...(view && hints.worktree ? { runWorktree: hints.worktree } : {}) },
    items: rows.map((row) => ({ id: row.id, short: id8(row.id), worktree, branch, stages: seatsOf(row).map((seat) => ({ seat })) })),
  }
  // recorded as built: a folder that takes no `ship` yet is rebuilt for a request that names a worktree
  const shipRefused = shipRefusal(ctx, doc)
  if (shipRefused) doc.meta.shipRefused = shipRefused
  return { doc, closeReason: view ? view.terminalReason || 'completed' : 'no run' }
}
