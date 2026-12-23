// post-merge-cleanup.test.mjs - the cleanup script a post-merge run step runs. It deletes things, so every case
// works on temp repositories with a local bare remote and an empty git config; nothing here reaches outside tmpdir.
import '../../hooks/tests/hermetic-home.mjs'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanup } from '../lib/post-merge-cleanup.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLI = join(HERE, '..', 'post-merge-cleanup.mjs')

const TMP_DIRS = []
after(() => { for (const d of TMP_DIRS) rmSync(d, { recursive: true, force: true, maxRetries: 5 }) })
const tmpDir = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'cleanup-')))
  TMP_DIRS.push(d)
  return d
}

const CONFIG_DIR = tmpDir()
writeFileSync(join(CONFIG_DIR, 'gitconfig'), '[user]\n\tname = t\n\temail = t@example.com\n[core]\n\tautocrlf = false\n')
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: join(CONFIG_DIR, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' }

function git(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: ENV })
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}
const has = (dir, ref) => spawnSync('git', ['-C', dir, 'rev-parse', '--verify', '-q', ref], { encoding: 'utf8', env: ENV }).status === 0

function commit(dir, file, text, message = `edit ${file}`) {
  mkdirSync(dirname(join(dir, file)), { recursive: true })
  writeFileSync(join(dir, file), text)
  git(dir, 'add', '-A', '--', file)
  git(dir, 'commit', '-q', '-m', message)
  return git(dir, 'rev-parse', 'HEAD')
}

const SHORT = 'aaaaaaaa'
const ITEM = 'aaaaaaaa-1111-4111-8111-111111111111'

/** A bare remote, a main checkout, and one pushed feature worktree nested inside the checkout. */
function fixture({ upstream = true, file = 'feature.txt' } = {}) {
  const root = tmpDir()
  const origin = join(root, 'origin.git')
  const main = join(root, 'main')
  mkdirSync(origin)
  mkdirSync(main)
  git(origin, 'init', '-q', '--bare', '-b', 'main')
  git(main, 'init', '-q', '-b', 'main')
  git(main, 'remote', 'add', 'origin', origin)
  commit(main, 'shared.txt', 'one\ntwo\nthree\n', 'base')
  git(main, 'push', '-q', '-u', 'origin', 'main')
  const wt = join(main, 'trees', 'feat-x')
  git(main, 'worktree', 'add', '-q', wt, '-b', 'feat/x')
  const tip = commit(wt, file, 'work\n')
  git(wt, 'push', '-q', ...(upstream ? ['-u'] : []), 'origin', 'feat/x')
  return { root, origin, main, wt, tip, branch: 'feat/x' }
}

const merged = (f, how = 'merge') => {
  if (how === 'merge') git(f.main, 'merge', '-q', '--no-ff', '-m', 'merge feat/x', f.branch)
  else {
    commit(f.main, 'unrelated.txt', 'moved on\n')
    if (how === 'squash') {
      git(f.main, 'merge', '-q', '--squash', f.branch)
      git(f.main, 'commit', '-q', '-m', 'squash feat/x')
    } else git(f.main, 'cherry-pick', `main..${f.branch}`)
  }
  git(f.main, 'push', '-q', 'origin', 'main')
  return git(f.main, 'rev-parse', 'HEAD')
}

const entry = (f, extra = {}) => ({
  path: f.wt.split(String.fromCharCode(92)).join('/'), branch: f.branch, created: true, unshipped: [],
  items: [{ short: SHORT, id: ITEM, seats: ['implementer'] }], ...extra,
})

function run(f, sha, { worktree = {}, shipped = {}, runs = { runs: [] }, cwd = f.main, argv } = {}) {
  const inputs = join(f.root, 'inputs.json')
  const runsFile = join(f.root, 'runs.json')
  writeFileSync(inputs, JSON.stringify({
    step: 'cleanup', when: 'post-merge', sha,
    shipped: { runId: 'r-1', rootId: 'cccccccc', repoRoot: f.main, mode: 'per-item', scopeId: null, worktrees: [entry(f, worktree)], ...shipped },
  }))
  writeFileSync(runsFile, typeof runs === 'string' ? runs : JSON.stringify(runs))
  const r = spawnSync(process.execPath, [CLI, ...(argv || ['--inputs', inputs, '--runs', runsFile])], { encoding: 'utf8', env: ENV, cwd })
  let out = null
  try { out = JSON.parse(r.stdout) } catch { /* not JSON */ }
  return { code: r.status, out, stderr: r.stderr, stdout: r.stdout }
}

const ok = (r) => {
  assert.equal(r.code, 0, r.stderr + r.stdout)
  return r.out
}
const reasons = (out) => out.left.map((l) => `${l.thing}: ${l.reason}`).join(' | ')
const kept = (f) => ({ worktree: existsSync(f.wt), local: has(f.main, `refs/heads/${f.branch}`), remote: has(f.origin, `refs/heads/${f.branch}`) })
const ALL_KEPT = { worktree: true, local: true, remote: true }
const ALL_GONE = { worktree: false, local: false, remote: false }

for (const how of ['merge', 'squash', 'rebase']) {
  test(`a ${how} merge: the worktree, both branches and the wip refs go; nothing else does`, () => {
    const f = fixture()
    git(f.main, 'update-ref', `refs/wip/${SHORT}`, f.tip)
    git(f.main, 'update-ref', `refs/wip/${SHORT}-implementer`, f.tip)
    // things the run did not record
    git(f.main, 'update-ref', 'refs/wip/bbbbbbbb', f.tip)
    git(f.main, 'update-ref', `refs/wip/${SHORT}-other`, f.tip)
    git(f.main, 'branch', 'feat/x-other', f.tip)
    const sha = merged(f, how)
    const out = ok(run(f, sha))
    assert.deepEqual(out.left, [], reasons(out))
    assert.deepEqual(kept(f), ALL_GONE, JSON.stringify(out))
    assert.equal(has(f.main, `refs/wip/${SHORT}`), false)
    assert.equal(has(f.main, `refs/wip/${SHORT}-implementer`), false)
    assert.ok(has(f.main, 'refs/wip/bbbbbbbb') && has(f.main, `refs/wip/${SHORT}-other`) && has(f.main, 'refs/heads/feat/x-other'))
    assert.ok(has(f.origin, 'refs/heads/main'))
    assert.equal(out.removed.length, 5, JSON.stringify(out.removed))
  })
}

test('a squash over a base that changed the same file leaves everything, with the reason', () => {
  const f = fixture({ file: 'shared.txt' })
  commit(f.main, 'shared.txt', 'zero\none\ntwo\nthree\n')
  git(f.main, 'merge', '-q', '-X', 'theirs', '--squash', f.branch)
  writeFileSync(join(f.main, 'shared.txt'), 'something else\n')
  git(f.main, 'commit', '-q', '-am', 'squash with a resolution')
  const out = ok(run(f, git(f.main, 'rev-parse', 'HEAD')))
  assert.deepEqual(kept(f), ALL_KEPT)
  assert.match(reasons(out), /not in the merged result/)
})

test('a file name git would quote is still compared: unmerged work in it is kept', () => {
  const f = fixture({ file: 'caf\u00E9 [1].txt' })
  const sha = commit(f.main, 'unrelated.txt', 'the branch was never merged\n')
  const out = ok(run(f, sha))
  assert.deepEqual(kept(f), ALL_KEPT, JSON.stringify(out))
})

for (const [name, spoil, reason] of [
  ['a modified file', (f) => writeFileSync(join(f.wt, 'feature.txt'), 'edited\n'), /uncommitted/],
  ['an untracked file', (f) => writeFileSync(join(f.wt, 'new.txt'), 'new\n'), /uncommitted/],
  ['an unpushed commit', (f) => commit(f.wt, 'later.txt', 'later\n'), /not in the merged result/],
  ['a lock', (f) => git(f.main, 'worktree', 'lock', f.wt), /locked/],
  ['another branch checked out', (f) => git(f.wt, 'switch', '-q', '-c', 'feat/y'), /does not check out/],
]) {
  test(`${name} keeps the worktree and both branches`, () => {
    const f = fixture()
    const sha = merged(f)
    spoil(f)
    const out = ok(run(f, sha))
    assert.deepEqual(kept(f), ALL_KEPT, JSON.stringify(out))
    assert.match(reasons(out), reason)
    assert.deepEqual(out.removed, [])
  })
}

const flag = (f, bit, file = 'feature.txt') => git(f.wt, 'update-index', bit, file)

for (const [name, spoil] of [
  ['an assume-unchanged edit', (f) => { flag(f, '--assume-unchanged'); writeFileSync(join(f.wt, 'feature.txt'), 'edited\n') }],
  ['a skip-worktree edit', (f) => { flag(f, '--skip-worktree'); writeFileSync(join(f.wt, 'feature.txt'), 'edited\n') }],
  ['an assume-unchanged deletion', (f) => { flag(f, '--assume-unchanged'); rmSync(join(f.wt, 'feature.txt')) }],
]) {
  test(`${name}, which status does not show, keeps the worktree and both branches`, () => {
    const f = fixture()
    const sha = merged(f)
    spoil(f)
    assert.equal(git(f.wt, 'status', '--porcelain'), '')
    const out = ok(run(f, sha))
    assert.deepEqual(kept(f), ALL_KEPT, JSON.stringify(out))
    assert.match(reasons(out), /hidden from status.*feature\.txt/)
    assert.deepEqual(out.removed, [])
  })
}

for (const [name, spoil] of [
  ['an unedited assume-unchanged file', (f) => flag(f, '--assume-unchanged')],
  ['an unedited skip-worktree file', (f) => flag(f, '--skip-worktree')],
  ['an absent skip-worktree file (a sparse checkout)', (f) => { flag(f, '--skip-worktree'); rmSync(join(f.wt, 'feature.txt')) }],
]) {
  test(`${name} does not keep the worktree`, () => {
    const f = fixture()
    const sha = merged(f)
    spoil(f)
    const out = ok(run(f, sha))
    assert.deepEqual(kept(f), ALL_GONE, JSON.stringify(out))
  })
}

/** Ignore rules in the common git directory, so every worktree of the fixture reads them. */
const ignore = (f, ...patterns) => {
  mkdirSync(join(f.main, '.git', 'info'), { recursive: true })
  writeFileSync(join(f.main, '.git', 'info', 'exclude'), `${patterns.join('\n')}\n`)
}
const put = (f, file) => {
  mkdirSync(dirname(join(f.wt, file)), { recursive: true })
  writeFileSync(join(f.wt, file), 'local\n')
}

test('ignored files go with the worktree and are listed, a directory once', () => {
  const f = fixture()
  const sha = merged(f)
  ignore(f, '*.env', 'build/')
  for (const file of ['local.env', 'build/a.o', 'build/deep/b.o']) put(f, file)
  const out = ok(run(f, sha))
  assert.deepEqual(kept(f), ALL_GONE, JSON.stringify(out))
  const path = entry(f).path
  assert.deepEqual([...(out.deletedIgnored || [])].sort(), [`${path}/build/`, `${path}/local.env`])
})

test('the ignored list is bounded and says how many more there were', () => {
  const f = fixture()
  const sha = merged(f)
  ignore(f, '*.log')
  for (let i = 0; i < 60; i += 1) put(f, `x${i}.log`)
  const out = ok(run(f, sha))
  assert.equal(out.deletedIgnored?.length, 51, JSON.stringify(out))
  assert.equal(out.deletedIgnored[50], `${entry(f).path}: 10 more`)
})

test('a worktree that is left lists no ignored file as deleted', () => {
  const f = fixture()
  const sha = merged(f)
  ignore(f, '*.env')
  put(f, 'local.env')
  put(f, 'new.txt')
  const out = ok(run(f, sha))
  assert.deepEqual(out.deletedIgnored, [])
  assert.ok(existsSync(join(f.wt, 'local.env')))
})

for (const [state, nested] of [
  ['clean', () => {}],
  ['holding uncommitted work', (path) => writeFileSync(join(path, 'work.txt'), 'uncommitted\n')],
  ['registered with its directory gone', (path) => rmSync(path, { recursive: true })],
]) {
  test(`another worktree inside it, ${state}, keeps the worktree and both branches`, () => {
    const f = fixture()
    const sha = merged(f)
    ignore(f, 'nest/')
    const inner = join(f.wt, 'nest', 'inner')
    git(f.main, 'worktree', 'add', '-q', inner, '-b', 'inner')
    nested(inner)
    const before = existsSync(inner)
    const out = ok(run(f, sha))
    assert.deepEqual(kept(f), ALL_KEPT, JSON.stringify(out))
    assert.match(reasons(out), /holds another worktree.*nest\/inner/)
    assert.equal(existsSync(inner), before)
    assert.deepEqual(out.removed, [])
    assert.deepEqual(out.deletedIgnored, [])
  })
}

for (const at of ['vendor', 'build/deps/lib']) {
  test(`a repository of its own at ${at}, among the ignored files, keeps the worktree`, () => {
    const f = fixture()
    const sha = merged(f)
    ignore(f, 'vendor/', 'build/')
    put(f, 'build/a.o')
    put(f, `${at}/code.txt`)
    git(join(f.wt, at), 'init', '-q')
    const out = ok(run(f, sha))
    assert.deepEqual(kept(f), ALL_KEPT, JSON.stringify(out))
    assert.match(reasons(out), new RegExp(`holds an ignored repository: ${at}/`))
    assert.ok(existsSync(join(f.wt, at, '.git')))
  })
}

/** A link at `at` in the worktree: by default a junction on Windows, a symlink elsewhere. */
const link = (f, at, target, type = 'junction') => {
  mkdirSync(dirname(join(f.wt, at)), { recursive: true })
  symlinkSync(target, join(f.wt, at), type)
}
// a file symlink needs Developer Mode or an elevated shell on Windows
const noFileLinks = (() => {
  const dir = tmpDir()
  try {
    symlinkSync(join(dir, 'target'), join(dir, 'link'), 'file')
    return false
  } catch (e) {
    return `cannot create a file symlink here (${e.code})`
  }
})()
const outsideDir = (f) => {
  const dir = join(f.root, 'outside')
  mkdirSync(dir)
  writeFileSync(join(dir, 'keep.txt'), 'keep\n')
  return dir
}

for (const at of ['linked', 'build/deps/linked']) {
  test(`a link at ${at} that leads outside keeps the worktree, and the files outside survive`, () => {
    const f = fixture()
    const sha = merged(f)
    ignore(f, 'linked', 'build/')
    const outside = outsideDir(f)
    link(f, at, outside)
    const out = ok(run(f, sha))
    assert.ok(existsSync(join(outside, 'keep.txt')), JSON.stringify(out))
    assert.deepEqual(kept(f), ALL_KEPT, JSON.stringify(out))
    assert.match(reasons(out), /link that leads outside.*linked/)
    assert.deepEqual(out.removed, [])
  })
}

test('a link to a file outside does not keep the worktree, and the file survives', { skip: noFileLinks }, () => {
  const f = fixture()
  const sha = merged(f)
  ignore(f, '.venv/')
  const outside = join(outsideDir(f), 'keep.txt')
  link(f, '.venv/bin/python', outside, 'file')
  const out = ok(run(f, sha))
  assert.deepEqual(kept(f), ALL_GONE, JSON.stringify(out))
  assert.ok(existsSync(outside))
})

for (const [name, target] of [
  ['to nothing', (f) => join(f.root, 'nowhere')],
  ['through a file', (f) => join(outsideDir(f), 'keep.txt', 'child')],
]) {
  test(`a dangling link ${name} is no reason to keep the worktree`, () => {
    const f = fixture()
    const sha = merged(f)
    ignore(f, 'linked')
    link(f, 'linked', target(f))
    const out = ok(run(f, sha))
    assert.doesNotMatch(reasons(out), /holds a link|cannot check its links/)
    // git for Windows cannot remove a dangling junction, so only the verdict is asserted there
    if (process.platform !== 'win32') assert.deepEqual(kept(f), ALL_GONE, JSON.stringify(out))
  })
}

test('a link whose target cannot be told keeps the worktree', () => {
  const f = fixture()
  const sha = merged(f)
  ignore(f, 'linked', 'linked-back')
  link(f, 'linked', join(f.wt, 'linked-back'))
  link(f, 'linked-back', join(f.wt, 'linked'))
  const out = ok(run(f, sha))
  assert.deepEqual(kept(f), ALL_KEPT, JSON.stringify(out))
  assert.match(reasons(out), /link that cannot be resolved.*linked/)
})

test('a link that stays inside the worktree does not keep it', () => {
  const f = fixture()
  const sha = merged(f)
  ignore(f, 'build/')
  put(f, 'build/real/a.o')
  link(f, 'build/linked', join(f.wt, 'build', 'real'))
  const out = ok(run(f, sha))
  assert.deepEqual(kept(f), ALL_GONE, JSON.stringify(out))
})

// Windows has no mode that makes a directory unlistable, and root ignores it
const unlistable = process.platform !== 'win32' && process.getuid() !== 0
test('a directory the link walk cannot read keeps the worktree', { skip: !unlistable }, () => {
  const f = fixture()
  const sha = merged(f)
  ignore(f, 'build/')
  put(f, 'build/shut/a.o')
  chmodSync(join(f.wt, 'build', 'shut'), 0)
  try {
    const out = ok(run(f, sha))
    assert.deepEqual(kept(f), ALL_KEPT, JSON.stringify(out))
    assert.match(reasons(out), /cannot check its links/)
  } finally {
    chmodSync(join(f.wt, 'build', 'shut'), 0o755)
  }
})

/** cleanup() with a git that runs `before(args)` ahead of each real command, to act between the reads and a deletion. */
function runWith(f, sha, before) {
  const spy = (cwd, args) => {
    before(args)
    const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: ENV })
    return { status: r.status, stdout: r.stdout, stderr: r.stderr }
  }
  const shipped = { rootId: 'cccccccc', repoRoot: f.main, mode: 'per-item', scopeId: null, worktrees: [entry(f)] }
  return cleanup({ inputs: { sha, shipped }, runs: { runs: [] }, cwd: f.main, git: spy })
}

test('a push that lands after the remote was read is not deleted', () => {
  const f = fixture()
  const sha = merged(f)
  const other = join(f.root, 'other')
  git(f.root, 'clone', '-q', '-b', f.branch, f.origin, other)
  const moved = commit(other, 'theirs.txt', 'theirs\n')
  const out = runWith(f, sha, (args) => { if (args[0] === 'push') git(other, 'push', '-q', 'origin', f.branch) })
  assert.ok(has(f.origin, `refs/heads/${f.branch}`), JSON.stringify(out))
  assert.equal(git(f.origin, 'rev-parse', `refs/heads/${f.branch}`), moved)
  assert.match(reasons(out), /remote branch origin\/feat\/x: .*(stale|reject|fail)/i)
})

test('a worktree removal that fails keeps the local and remote branch', () => {
  const f = fixture()
  const sha = merged(f)
  // written after the judgement, so git itself refuses the removal
  const out = runWith(f, sha, (args) => { if (args[0] === 'worktree' && args[1] === 'remove') put(f, 'late.txt') })
  assert.deepEqual(kept(f), ALL_KEPT, JSON.stringify(out))
  assert.deepEqual(out.removed, [])
  assert.deepEqual(out.left.map((l) => l.thing), [`worktree ${entry(f).path}`, 'branch feat/x', 'remote branch origin/feat/x'])
})

test('a cwd equal to or inside the worktree keeps it; the main checkout around it does not', () => {
  const f = fixture()
  const sha = merged(f)
  mkdirSync(join(f.wt, 'sub'))
  for (const cwd of [f.wt, join(f.wt, 'sub')]) {
    const out = ok(run(f, sha, { cwd }))
    assert.deepEqual(kept(f), ALL_KEPT, cwd)
    assert.match(reasons(out), /current directory/)
  }
  rmSync(join(f.wt, 'sub'), { recursive: true })
  ok(run(f, sha, { cwd: f.main }))
  assert.deepEqual(kept(f), ALL_GONE)
})

for (const [by, other] of [
  ['its worktree hint', (f) => ({ worktree: f.wt, branch: null, members: [] })],
  ['its branch hint', () => ({ worktree: null, branch: 'feat/x', members: [] })],
  ['a member', () => ({ worktree: null, branch: null, members: [SHORT] })],
]) {
  test(`another open run naming it by ${by} keeps the worktree, both branches and the item's wip ref`, () => {
    const f = fixture()
    git(f.main, 'update-ref', `refs/wip/${SHORT}`, f.tip)
    const sha = merged(f)
    const out = ok(run(f, sha, { runs: { runs: [{ runId: 'dddddddd', ...other(f) }] } }))
    assert.deepEqual(kept(f), ALL_KEPT, JSON.stringify(out))
    assert.match(reasons(out), /run dddddddd/)
    if (by === 'a member') assert.ok(has(f.main, `refs/wip/${SHORT}`))
  })
}

test('a worktree the run did not create is left with its branches, and reported', () => {
  const f = fixture()
  const out = ok(run(f, merged(f), { worktree: { created: false } }))
  assert.deepEqual(kept(f), ALL_KEPT)
  assert.match(reasons(out), /not created by this run/)
})

test('shared mode: an unshipped item or an unfinished scope item keeps it; a terminal scope lets it go', () => {
  const f = fixture()
  const sha = merged(f)
  const shared = { mode: 'shared', scopeId: 'eeeeeeee' }
  const done = { runs: [], scopeRole: 'terminal' }
  assert.match(reasons(ok(run(f, sha, { shipped: shared, worktree: { unshipped: ['bbbbbbbb'] }, runs: done }))), /bbbbbbbb/)
  assert.match(reasons(ok(run(f, sha, { shipped: shared, runs: { runs: [], scopeRole: 'review' } }))), /scope item/)
  assert.match(reasons(ok(run(f, sha, { shipped: shared }))), /scope item/)
  assert.deepEqual(kept(f), ALL_KEPT)
  ok(run(f, sha, { shipped: shared, runs: done }))
  assert.deepEqual(kept(f), ALL_GONE)
})

test('a branch with no upstream keeps its remote branch; the worktree and local branch go', () => {
  const f = fixture({ upstream: false })
  const out = ok(run(f, merged(f)))
  assert.deepEqual(kept(f), { worktree: false, local: false, remote: true })
  assert.match(reasons(out), /no upstream/)
})

test('an upstream with another name is never deleted', () => {
  const f = fixture()
  const sha = merged(f)
  git(f.main, 'config', `branch.${f.branch}.merge`, 'refs/heads/main')
  const out = ok(run(f, sha))
  assert.ok(has(f.origin, 'refs/heads/main') && has(f.origin, `refs/heads/${f.branch}`))
  assert.match(reasons(out), /no upstream|another name/)
})

test('a local upstream (remote ".") is never pushed to', () => {
  const f = fixture()
  const sha = merged(f)
  git(f.main, 'config', `branch.${f.branch}.remote`, '.')
  const out = ok(run(f, sha))
  assert.ok(has(f.origin, `refs/heads/${f.branch}`))
  assert.match(reasons(out), /no upstream/)
})

test('a remote branch that moved is kept', () => {
  const f = fixture()
  const sha = merged(f)
  const other = join(f.root, 'other')
  git(f.root, 'clone', '-q', '-b', f.branch, f.origin, other)
  const moved = commit(other, 'theirs.txt', 'theirs\n')
  git(other, 'push', '-q', 'origin', f.branch)
  const out = ok(run(f, sha))
  assert.equal(git(f.origin, 'rev-parse', `refs/heads/${f.branch}`), moved)
  assert.match(reasons(out), /moved/)
})

test('a deletion the remote refuses is reported with git\'s message', () => {
  const f = fixture()
  const sha = merged(f)
  git(f.origin, 'config', 'receive.denyDeletes', 'true')
  const out = ok(run(f, sha))
  assert.ok(has(f.origin, `refs/heads/${f.branch}`))
  assert.match(reasons(out), /remote branch .*(deni|reject|prohibit|fail)/i)
})

test('a wip ref whose work is not in the merged result is kept', () => {
  const f = fixture()
  const sha = merged(f)
  const side = commit(f.main, 'never-merged.txt', 'snapshot\n')
  git(f.main, 'update-ref', `refs/wip/${SHORT}`, side)
  git(f.main, 'reset', '-q', '--hard', sha)
  const out = ok(run(f, sha))
  assert.ok(has(f.main, `refs/wip/${SHORT}`))
  assert.match(reasons(out), new RegExp(`refs/wip/${SHORT}: .*not in the merged result`))
})

test('a second invocation removes nothing and reports the things absent', () => {
  const f = fixture()
  const sha = merged(f)
  ok(run(f, sha))
  const out = ok(run(f, sha))
  assert.deepEqual(out.removed, [])
  assert.deepEqual(out.left, [], reasons(out))
  assert.ok(out.absent.some((a) => a.startsWith('worktree ')) && out.absent.includes('branch feat/x'), JSON.stringify(out.absent))
})

test('a merge commit that is only on the remote is fetched, then judged', () => {
  const f = fixture()
  const other = join(f.root, 'other')
  git(f.root, 'clone', '-q', f.origin, other)
  git(other, 'merge', '-q', '--no-ff', '-m', 'merged elsewhere', 'origin/feat/x')
  git(other, 'push', '-q', 'origin', 'main')
  const sha = git(other, 'rev-parse', 'HEAD')
  assert.equal(has(f.main, `${sha}^{commit}`), false)
  ok(run(f, sha))
  assert.deepEqual(kept(f), ALL_GONE)
})

test('a merge commit that is nowhere exits 1 and removes nothing', () => {
  const f = fixture()
  merged(f)
  const r = run(f, 'c'.repeat(40))
  assert.equal(r.code, 1, r.stdout)
  assert.match(r.stderr, /not a local commit/)
  assert.deepEqual(kept(f), ALL_KEPT)
})

test('no repository root exits 1; bad arguments and a runs file with no runs exit 2', () => {
  const f = fixture()
  const sha = merged(f)
  assert.equal(run(f, sha, { shipped: { repoRoot: null } }).code, 1)
  assert.equal(run(f, sha, { shipped: { repoRoot: join(f.root, 'nowhere') } }).code, 1)
  assert.equal(run(f, sha, { argv: ['--inputs', join(f.root, 'inputs.json')] }).code, 2)
  assert.equal(run(f, sha, { argv: ['--inputs', join(f.root, 'absent.json'), '--runs', join(f.root, 'runs.json')] }).code, 2)
  assert.equal(run(f, sha, { runs: {} }).code, 2)
  assert.equal(run(f, sha, { runs: 'not json' }).code, 2)
  assert.equal(run(f, undefined).code, 2)
  assert.equal(run(f, sha, { shipped: { worktrees: 'x' } }).code, 2)
  assert.deepEqual(kept(f), ALL_KEPT)
})
