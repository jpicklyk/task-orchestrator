// post-merge-cleanup.mjs - removes what a shipped run created: its worktrees, their local and remote branches
// and its recovery refs, each only when its work is in the merged result. It owns that judgement. Every fact is
// read before the first deletion (the one earlier write is a fetch of a merge commit that is not local yet),
// nothing is forced, and whatever stays is named with the reason. Git is reached through the injected `git`.

import { existsSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { worktreeKey } from '../run-planner-lib.mjs'

export class CleanupError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

const NOT_MERGED = 'work not in the merged result'
// Keeps one diff command under the Windows command line limit.
const PATHS_PER_CALL = 4000

const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const id8 = (x) => String(x).replace(/-/g, '').slice(0, 8).toLowerCase()
const message = (r) => String((r && r.stderr) || '').replace(/\s+/g, ' ').trim().slice(0, 300) || `git exited ${r && r.status}`

function canonical(path) {
  let real
  try {
    real = realpathSync.native(path)
  } catch {
    real = resolve(path) // a path that does not exist is compared as written
  }
  return worktreeKey(real)
}

/** checkArgs(inputs, runs): the shape both files must have; a wrong shape is exit 2 and nothing is read. */
export function checkArgs(inputs, runs) {
  const bad = (what) => new CleanupError(2, what)
  if (!isPlain(inputs) || !/^[0-9a-f]{7,64}$/i.test(String(inputs.sha || ''))) throw bad('--inputs holds no merge sha')
  const shipped = inputs.shipped
  if (!isPlain(shipped) || !Array.isArray(shipped.worktrees)) throw bad('--inputs holds no shipped.worktrees')
  for (const w of shipped.worktrees) {
    const items = isPlain(w) && Array.isArray(w.items) && w.items.every((it) => isPlain(it) && it.short && it.id && Array.isArray(it.seats))
    if (!items || typeof w.path !== 'string' || !w.path || !Array.isArray(w.unshipped)) throw bad('a shipped.worktrees entry is incomplete')
  }
  if (!isPlain(runs) || !Array.isArray(runs.runs) || !runs.runs.every(isPlain)) throw bad('--runs holds no runs array')
}

/** The worktrees git lists; the first is the main one. */
function listWorktrees(git, root) {
  const r = git(root, ['worktree', 'list', '--porcelain'])
  if (r.status !== 0) throw new CleanupError(1, `cannot list worktrees: ${message(r)}`)
  const out = []
  for (const line of r.stdout.split('\n').map((l) => l.replace(/\r$/, ''))) {
    if (line.startsWith('worktree ')) out.push({ path: line.slice(9), head: '', branch: null, locked: false })
    else if (out.length === 0) continue
    else if (line.startsWith('HEAD ')) out[out.length - 1].head = line.slice(5)
    else if (line.startsWith('branch refs/heads/')) out[out.length - 1].branch = line.slice('branch refs/heads/'.length)
    else if (line === 'locked' || line.startsWith('locked ')) out[out.length - 1].locked = true
  }
  return out
}

const valueOf = (r) => (r.status === 0 ? r.stdout.trim() : '')

function upstreamOf(git, root, branch) {
  return {
    remote: valueOf(git(root, ['config', '--get', `branch.${branch}.remote`])),
    merge: valueOf(git(root, ['config', '--get', `branch.${branch}.merge`])),
  }
}

/** The merge commit must be here to judge against: fetched once from a shipped branch's remote when it is not. */
function ensureCommit(git, root, sha, worktrees) {
  const here = () => git(root, ['cat-file', '-e', `${sha}^{commit}`]).status === 0
  if (here()) return
  const remote = worktrees.map((w) => (w.branch ? upstreamOf(git, root, w.branch).remote : '')).find((r) => r && r !== '.')
  const fetched = remote ? git(root, ['fetch', '--', remote]) : null
  if (here()) return
  const why = fetched && fetched.status !== 0 ? `: ${message(fetched)}` : ''
  throw new CleanupError(1, `merge ${sha} is not a local commit${why}`)
}

/**
 * Is the work of `commit` in `sha`: an ancestor of it (a merge commit), or every file the commit changed since
 * the two diverged has the same content in both (a squash or rebase merge). Anything unreadable is "no".
 */
function inMerged(git, root, sha, commit) {
  if (git(root, ['merge-base', '--is-ancestor', commit, sha]).status === 0) return true
  const base = valueOf(git(root, ['merge-base', commit, sha]))
  if (!base) return false
  // -z: a quoted file name would match no pathspec, and the comparison below would pass over it
  const changed = git(root, ['diff', '--name-only', '--no-renames', '--ignore-submodules=none', '-z', base, commit])
  if (changed.status !== 0) return false
  const paths = changed.stdout.split('\0').filter(Boolean)
  // a name that is not UTF-8 cannot be handed back to git intact
  if (paths.some((p) => p.includes('\uFFFD'))) return false
  for (let i = 0; i < paths.length;) {
    const chunk = []
    for (let size = 0; i < paths.length && size < PATHS_PER_CALL; i += 1) {
      chunk.push(paths[i])
      size += paths[i].length + 1
    }
    const same = git(root, ['--literal-pathspecs', 'diff', '--quiet', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', commit, sha, '--', ...chunk])
    if (same.status !== 0) return false
  }
  return true
}

/** The open or paused run that names this worktree, this branch or one of its items, or null. */
function otherRun(runs, entry) {
  const shorts = entry.items.map((it) => id8(it.id))
  const run = runs.find((r) =>
    (r.worktree && canonical(r.worktree) === canonical(entry.path))
    || (r.branch && entry.branch && String(r.branch).toLowerCase() === entry.branch.toLowerCase())
    || (r.members || []).some((m) => shorts.includes(id8(m))))
  return run ? `open run ${id8(run.runId)} uses it` : null
}

function worktreeReason({ git, root, sha, cwd, found, isMain, entry }) {
  if (isMain) return 'the main worktree'
  if (found.locked) return 'locked'
  if (!existsSync(found.path)) return 'listed by git, but its directory is missing'
  if (found.branch !== entry.branch) return `does not check out ${entry.branch}`
  const status = git(found.path, ['status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none'])
  if (status.status !== 0) return `cannot read its status: ${message(status)}`
  if (status.stdout.trim()) return 'uncommitted or untracked changes'
  if (!inMerged(git, root, sha, found.head)) return NOT_MERGED
  const here = canonical(cwd)
  const there = canonical(found.path)
  if (here === there || here.startsWith(`${there}/`)) return 'holds the current directory'
  return null
}

/** The facts and verdict of one recorded worktree and its branches. Adds the deletions it allows to `acts`. */
function judgeWorktree({ git, root, sha, cwd, listed, runs, scopeRole, shipped, entry, out, acts }) {
  const at = listed.findIndex((l) => canonical(l.path) === canonical(entry.path))
  const found = at === -1 ? null : listed[at]
  const tree = `worktree ${entry.path}`
  const branch = entry.branch
  if (entry.created !== true) {
    if (found) out.left.push({ thing: tree, reason: 'not created by this run' })
    else out.absent.push(tree)
    return
  }
  const tip = branch ? valueOf(git(root, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`])) : ''
  const upstream = branch ? upstreamOf(git, root, branch) : { remote: '', merge: '' }
  const remoteThing = `remote branch ${upstream.remote && upstream.remote !== '.' ? `${upstream.remote}/` : ''}${branch}`

  let hold = otherRun(runs, entry)
  if (!hold && shipped.mode === 'shared') {
    if (entry.unshipped.length > 0) hold = `items not shipped: ${entry.unshipped.join(', ')}`
    // the feature's closing work still runs from a shared worktree after the merge
    else if (shipped.scopeId && scopeRole !== 'terminal') hold = `scope item ${id8(shipped.scopeId)} is not terminal`
  }
  if (!hold && found) hold = worktreeReason({ git, root, sha, cwd, found, isMain: at === 0, entry })
  const elsewhere = branch ? listed.find((l, i) => i !== at && l.branch === branch) : null
  if (!hold && elsewhere) hold = `${branch} is checked out in ${elsewhere.path}`
  if (!hold && tip && !inMerged(git, root, sha, tip)) hold = NOT_MERGED
  if (hold) {
    if (found) out.left.push({ thing: tree, reason: hold })
    const reason = found ? 'its worktree is left' : hold
    if (tip) out.left.push({ thing: `branch ${branch}`, reason })
    if (tip && upstream.remote) out.left.push({ thing: remoteThing, reason })
    if (!found && !tip) out.absent.push(tree)
    return
  }

  if (found) {
    acts.worktrees.push(() => {
      const r = git(root, ['worktree', 'remove', found.path])
      if (r.status === 0) out.removed.push(tree)
      else out.left.push({ thing: tree, reason: message(r) })
    })
  } else out.absent.push(tree)
  if (!branch) return
  if (!tip) {
    out.absent.push(`branch ${branch}`)
    if (upstream.remote) out.left.push({ thing: remoteThing, reason: 'no local branch to verify it against' })
    return
  }
  acts.branches.push(() => {
    const thing = `branch ${branch}`
    const user = listWorktrees(git, root).find((l) => l.branch === branch)
    if (user) {
      out.left.push({ thing, reason: `checked out in ${user.path}` })
      return
    }
    // compare-and-delete: refused when the tip is no longer the one judged
    const r = git(root, ['update-ref', '--no-deref', '-d', `refs/heads/${branch}`, tip])
    if (r.status !== 0) {
      out.left.push({ thing, reason: message(r) })
      return
    }
    git(root, ['config', '--remove-section', `branch.${branch}`]) // no section is fine
    out.removed.push(thing)
  })
  judgeRemote({ git, root, branch, tip, upstream, thing: remoteThing, out, acts })
}

/** The remote branch is the local branch's own upstream, at the tip just verified; any other ref is never touched. */
function judgeRemote({ git, root, branch, tip, upstream, thing, out, acts }) {
  const leave = (reason) => out.left.push({ thing, reason })
  const ref = `refs/heads/${branch}`
  if (!upstream.remote || upstream.remote === '.' || !upstream.merge) return leave('no upstream')
  if (upstream.merge !== ref) return leave(`its upstream has another name (${upstream.merge})`)
  const ls = git(root, ['ls-remote', '--', upstream.remote, ref])
  if (ls.status !== 0) return leave(`cannot read the remote: ${message(ls)}`)
  const row = ls.stdout.split('\n').map((l) => l.trim().split('\t')).find((l) => l[1] === ref)
  if (!row) return out.absent.push(thing)
  if (row[0] !== tip) return leave('moved since the local tip')
  acts.remotes.push(() => {
    const r = git(root, ['push', '--delete', '--', upstream.remote, ref])
    if (r.status === 0) out.removed.push(thing)
    else leave(message(r))
  })
}

/** The recovery refs of one shipped item, by exact name. */
function judgeRefs({ git, root, sha, runs, item, out, acts }) {
  for (const name of [item.short, ...item.seats.map((seat) => `${item.short}-${seat}`)]) {
    const ref = `refs/wip/${name}`
    const value = valueOf(git(root, ['rev-parse', '--verify', '-q', ref]))
    if (!value) continue
    const thing = `ref ${ref}`
    const run = runs.find((r) => (r.members || []).some((m) => id8(m) === id8(item.id)))
    if (run) out.left.push({ thing, reason: `open run ${id8(run.runId)} uses it` })
    else if (!inMerged(git, root, sha, value)) out.left.push({ thing, reason: NOT_MERGED })
    else {
      acts.refs.push(() => {
        const r = git(root, ['update-ref', '--no-deref', '-d', ref, value])
        if (r.status === 0) out.removed.push(thing)
        else out.left.push({ thing, reason: message(r) })
      })
    }
  }
}

/**
 * cleanup({inputs, runs, cwd, git}) -> {removed:[], left:[{thing, reason}], absent:[]}.
 * inputs: the post-merge step inputs ({sha, shipped}); runs: {runs:[{runId, worktree, branch, members}], scopeRole?},
 * every other open or paused run of the root; git(cwd, args) -> {status, stdout, stderr}.
 * Throws CleanupError (1: nothing can be judged; 2: wrong argument shape).
 */
export function cleanup({ inputs, runs, cwd, git }) {
  checkArgs(inputs, runs)
  const { sha, shipped } = inputs
  const root = shipped.repoRoot
  if (!root || git(root, ['rev-parse', '--git-dir']).status !== 0) throw new CleanupError(1, `no repository at ${root || '(no repoRoot)'}`)
  ensureCommit(git, root, sha, shipped.worktrees)
  const listed = listWorktrees(git, root)
  const out = { removed: [], left: [], absent: [] }
  const acts = { remotes: [], worktrees: [], branches: [], refs: [] }
  for (const entry of shipped.worktrees) {
    judgeWorktree({ git, root, sha, cwd, listed, runs: runs.runs, scopeRole: runs.scopeRole, shipped, entry, out, acts })
    for (const item of entry.items) judgeRefs({ git, root, sha, runs: runs.runs, item, out, acts })
  }
  for (const act of [...acts.remotes, ...acts.worktrees, ...acts.branches, ...acts.refs]) act()
  return out
}
