// post-merge-cleanup.mjs - removes what a shipped run created: its worktrees, their local and remote branches
// and its recovery refs, each only when its work is in the merged result. It owns that judgement. Every fact is
// read before the first deletion (the one earlier write is a fetch of a merge commit that is not local yet),
// nothing is forced (each ref goes by compare-and-delete), and whatever stays is named with the reason. Ignored
// files go with their worktree and are listed. Git is reached through the injected `git`.

import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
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
const IGNORED_LISTED = 50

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

function* chunks(paths) {
  for (let i = 0; i < paths.length;) {
    const chunk = []
    for (let size = 0; i < paths.length && size < PATHS_PER_CALL; i += 1) {
      chunk.push(paths[i])
      size += paths[i].length + 1
    }
    yield chunk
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
  for (const chunk of chunks(paths)) {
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

/**
 * `git worktree remove` can follow a link to a directory (a junction) and delete what it holds. Walks the tree
 * without following links and returns why the worktree stays: such a link leads out of it, a link fails to resolve
 * for a reason other than a missing target, or the walk failed. A link to a file or to nothing holds nothing to lose.
 */
function linkOut(tree) {
  try {
    const top = realpathSync.native(tree)
    const pending = [top]
    while (pending.length > 0) {
      const dir = pending.pop()
      for (const found of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, found.name)
        // on Windows every reparse point is listed as a link, junctions included
        if (!found.isSymbolicLink()) {
          if (found.isDirectory()) pending.push(path)
          continue
        }
        let target
        try {
          if (!statSync(path).isDirectory()) continue
          target = realpathSync.native(path)
        } catch (e) {
          if (e.code === 'ENOENT' || e.code === 'ENOTDIR') continue
          return `holds a link that cannot be resolved: ${path}`
        }
        const within = relative(top, target)
        if (within === '..' || within.startsWith(`..${sep}`) || isAbsolute(within)) return `holds a link that leads outside it: ${path}`
        // a reparse point that is no link (a cloud file placeholder) resolves to itself, and is walked
        if (relative(path, target) === '' && lstatSync(path).isDirectory()) pending.push(path)
      }
    }
  } catch (e) {
    return `cannot check its links: ${e.message}`
  }
  return null
}

/**
 * `status` does not look at a file marked assume-unchanged or skip-worktree, so each one is compared here. Returns
 * why the worktree stays, or null. What cannot be compared stays; an absent skip-worktree file (a sparse checkout)
 * holds nothing to lose.
 */
function hiddenChange(git, tree) {
  const listing = git(tree, ['ls-files', '-v', '--stage', '-z'])
  if (listing.status !== 0) return `cannot read its index: ${message(listing)}`
  const held = (file) => `a change hidden from status (assume-unchanged or skip-worktree): ${file}`
  const present = new Map()
  for (const row of listing.stdout.split('\0').filter(Boolean)) {
    // "<tag> <mode> <oid> <stage>\t<path>": a lower-case tag is assume-unchanged, S or s is skip-worktree
    const [tag, mode, oid] = row.split(' ', 3)
    const skip = tag.toUpperCase() === 'S'
    if (!skip && tag === tag.toUpperCase()) continue
    const file = row.slice(row.indexOf('\t') + 1)
    if (file.includes('\uFFFD')) return held(file)
    let stat = null
    try {
      stat = lstatSync(join(tree, file))
    } catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') return held(file)
    }
    if (!stat && skip) continue
    if (!stat || !stat.isFile() || !mode.startsWith('100')) return held(file)
    present.set(file, oid)
  }
  for (const chunk of chunks([...present.keys()])) {
    const hashed = git(tree, ['hash-object', '--', ...chunk])
    if (hashed.status !== 0) return `cannot compare a file hidden from status: ${message(hashed)}`
    const oids = hashed.stdout.split('\n')
    const changed = chunk.find((file, i) => String(oids[i]).trim() !== present.get(file))
    if (changed) return held(changed)
  }
  return null
}

/** What `git worktree remove` deletes without a word: the ignored paths, a wholly ignored directory once. */
function ignoredIn(git, tree) {
  const r = git(tree, ['status', '--porcelain', '-z', '--ignored', '--untracked-files=normal', '--ignore-submodules=none'])
  if (r.status !== 0) return { reason: `cannot list its ignored files: ${message(r)}` }
  // git does not walk into another repository, so a directory in this file list is one, at any depth
  const files = git(tree, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard'])
  if (files.status !== 0) return { reason: `cannot list its ignored files: ${message(files)}` }
  const repository = files.stdout.split('\0').find((file) => file.endsWith('/'))
  if (repository) return { reason: `holds an ignored repository: ${repository}` }
  return { paths: r.stdout.split('\0').filter((row) => row.startsWith('!! ')).map((row) => row.slice(3)) }
}

function worktreeReason({ git, root, sha, cwd, listed, found, isMain, entry }) {
  if (isMain) return 'the main worktree'
  if (found.locked) return 'locked'
  if (!existsSync(found.path)) return 'listed by git, but its directory is missing'
  if (found.branch !== entry.branch) return `does not check out ${entry.branch}`
  const there = canonical(found.path)
  // its removal would delete another worktree along with it, wherever it is ignored
  const nested = listed.find((other) => canonical(other.path).startsWith(`${there}/`))
  if (nested) return `holds another worktree: ${nested.path}`
  const link = linkOut(found.path)
  if (link) return link
  const status = git(found.path, ['status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none'])
  if (status.status !== 0) return `cannot read its status: ${message(status)}`
  if (status.stdout.trim()) return 'uncommitted or untracked changes'
  const hidden = hiddenChange(git, found.path)
  if (hidden) return hidden
  if (!inMerged(git, root, sha, found.head)) return NOT_MERGED
  const here = canonical(cwd)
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
  if (!hold && found) hold = worktreeReason({ git, root, sha, cwd, listed, found, isMain: at === 0, entry })
  const elsewhere = branch ? listed.find((l, i) => i !== at && l.branch === branch) : null
  if (!hold && elsewhere) hold = `${branch} is checked out in ${elsewhere.path}`
  if (!hold && tip && !inMerged(git, root, sha, tip)) hold = NOT_MERGED
  const ignored = !hold && found ? ignoredIn(git, found.path) : { paths: [] }
  if (ignored.reason) hold = ignored.reason
  if (hold) {
    if (found) out.left.push({ thing: tree, reason: hold })
    const reason = found ? 'its worktree is left' : hold
    if (tip) out.left.push({ thing: `branch ${branch}`, reason })
    if (tip && upstream.remote) out.left.push({ thing: remoteThing, reason })
    if (!found && !tip) out.absent.push(tree)
    return
  }

  if (!found) out.absent.push(tree)
  const removeTree = () => {
    if (!found) return true
    const r = git(root, ['worktree', 'remove', found.path])
    // a removal that failed part-way has deleted some of them too
    const gone = ignored.paths.filter((p) => !existsSync(join(found.path, p)))
    out.deletedIgnored.push(...gone.slice(0, IGNORED_LISTED).map((p) => `${entry.path}/${p}`))
    if (gone.length > IGNORED_LISTED) out.deletedIgnored.push(`${entry.path}: ${gone.length - IGNORED_LISTED} more`)
    if (r.status === 0) out.removed.push(tree)
    else out.left.push({ thing: tree, reason: message(r) })
    return r.status === 0
  }
  if (!branch) return void acts.push(removeTree)
  if (!tip) {
    out.absent.push(`branch ${branch}`)
    if (upstream.remote) out.left.push({ thing: remoteThing, reason: 'no local branch to verify it against' })
    return void acts.push(removeTree)
  }
  const removeBranch = () => {
    const thing = `branch ${branch}`
    const leave = (reason) => {
      out.left.push({ thing, reason })
      return false
    }
    const user = listWorktrees(git, root).find((l) => l.branch === branch)
    if (user) return leave(`checked out in ${user.path}`)
    // compare-and-delete: refused when the tip is no longer the one judged
    const r = git(root, ['update-ref', '--no-deref', '-d', `refs/heads/${branch}`, tip])
    if (r.status !== 0) return leave(message(r))
    git(root, ['config', '--remove-section', `branch.${branch}`]) // no section is fine
    out.removed.push(thing)
    return true
  }
  const removeRemote = judgeRemote({ git, root, branch, tip, upstream, thing: remoteThing, out })
  const keepRemote = (reason) => {
    if (removeRemote) out.left.push({ thing: remoteThing, reason })
  }
  // the worktree, then the local branch, then the remote one: a step that fails keeps what comes after it
  acts.push(() => {
    if (!removeTree()) {
      out.left.push({ thing: `branch ${branch}`, reason: 'its worktree is left' })
      keepRemote('its worktree is left')
    } else if (!removeBranch()) keepRemote('its local branch is left')
    else if (removeRemote) removeRemote()
  })
}

/**
 * The remote branch is the local branch's own upstream, at the tip just verified; any other ref is never touched.
 * Returns its deletion, or nothing when it is absent or stays.
 */
function judgeRemote({ git, root, branch, tip, upstream, thing, out }) {
  const leave = (reason) => void out.left.push({ thing, reason })
  const ref = `refs/heads/${branch}`
  if (!upstream.remote || upstream.remote === '.' || !upstream.merge) return leave('no upstream')
  if (upstream.merge !== ref) return leave(`its upstream has another name (${upstream.merge})`)
  const ls = git(root, ['ls-remote', '--', upstream.remote, ref])
  if (ls.status !== 0) return leave(`cannot read the remote: ${message(ls)}`)
  const row = ls.stdout.split('\n').map((l) => l.trim().split('\t')).find((l) => l[1] === ref)
  if (!row) return void out.absent.push(thing)
  if (row[0] !== tip) return leave('moved since the local tip')
  return () => {
    // compare-and-delete: the lease refuses the deletion when the branch is no longer at the tip judged
    const r = git(root, ['push', `--force-with-lease=${ref}:${tip}`, '--', upstream.remote, `:${ref}`])
    if (r.status === 0) out.removed.push(thing)
    else leave(message(r))
  }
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
      acts.push(() => {
        const r = git(root, ['update-ref', '--no-deref', '-d', ref, value])
        if (r.status === 0) out.removed.push(thing)
        else out.left.push({ thing, reason: message(r) })
      })
    }
  }
}

/**
 * cleanup({inputs, runs, cwd, git}) -> {removed:[], left:[{thing, reason}], absent:[], deletedIgnored:[]}.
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
  const out = { removed: [], left: [], absent: [], deletedIgnored: [] }
  const acts = []
  for (const entry of shipped.worktrees) {
    judgeWorktree({ git, root, sha, cwd, listed, runs: runs.runs, scopeRole: runs.scopeRole, shipped, entry, out, acts })
    for (const item of entry.items) judgeRefs({ git, root, sha, runs: runs.runs, item, out, acts })
  }
  for (const act of acts) act()
  return out
}
