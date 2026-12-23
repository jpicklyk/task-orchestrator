// verify over a real repository whose commit touches a file with a non-ASCII name (review bug 5).
// git prints such a name C-quoted ("caf\303\251.md") unless core.quotepath is false; the quoted form
// matches no declared path, so verify reported the item's own file as unowned and the encoding check
// asked git for a blob under the quoted name. Each fixture repository sets core.quotepath true in its
// own config, so the test does not depend on the machine's global git config.
import '../../hooks/tests/hermetic-home.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync, execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { itemFixture, planFixture } from './workflow-harness.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUN_PLANNER = join(HERE, '..', 'run-planner.mjs')
const NAME = 'docs/caf\u00e9.md'

function git(dir, args) {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
}

function repoWith(content) {
  const dir = mkdtempSync(join(tmpdir(), 'verify-non-ascii-'))
  git(dir, ['init', '-q'])
  git(dir, ['config', 'user.email', 'test@example.com'])
  git(dir, ['config', 'user.name', 'Test'])
  git(dir, ['config', 'core.quotepath', 'true'])
  git(dir, ['config', 'core.autocrlf', 'false'])
  writeFileSync(join(dir, 'README.md'), '# base\n')
  git(dir, ['add', 'README.md'])
  git(dir, ['commit', '-q', '-m', 'chore: base'])
  const baseSha = git(dir, ['rev-parse', 'HEAD']).trim()
  mkdirSync(join(dir, 'docs'), { recursive: true })
  writeFileSync(join(dir, NAME), content)
  git(dir, ['add', '--', NAME])
  git(dir, ['commit', '-q', '-m', 'docs(x): add [aaaaaaaa]', '-m', 'why', '-m', 'Seat: implementer'])
  const implSha = git(dir, ['rev-parse', 'HEAD']).trim()
  return { dir, baseSha, implSha }
}

function runVerify(repo) {
  const implStage = { seat: 'implementer', phase: 'work', enters: true, writes: true, notes: [], dispatch: {}, output: 'implementer-v1' }
  const plannerStage = { seat: 'planner', phase: 'queue', notes: [], writes: false, dispatch: {}, output: 'planner-v1' }
  const item = itemFixture({ short: 'aaaaaaaa', stages: [plannerStage, implStage], worktree: repo.dir })
  const args = planFixture({ items: [item], baseSha: repo.baseSha })
  const doc = { contract: 'run-wave/plan-doc-v1', args, meta: {} }
  const plannerOut = {
    proceed: true, blockReason: 'none', diagnosisCorrections: 'none', defectClassSiblings: 'none', decisions: 'none',
    missingApiOrSeam: 'none', testPlanStatus: 'none', mainFiles: [], docFiles: [NAME], testFiles: [], existingTestEdits: [],
    redProofShape: 'none', sweep: [],
  }
  const result = {
    contract: 'implement-wave/result-v1', started: true, runId: args.runId,
    items: [{
      id: item.id, short: 'aaaaaaaa', status: 'done', reason: 'ok',
      stages: [
        { seat: 'planner', status: 'done', reason: 'ok', modelReported: 'opus', notes: [], commits: { pre: repo.baseSha, post: repo.baseSha }, files: [] },
        { seat: 'implementer', status: 'done', reason: 'ok', modelReported: 'sonnet', notes: [], commits: { pre: repo.baseSha, post: repo.implSha }, files: [NAME] },
      ],
      outputs: { planner: plannerOut },
    }],
    refused: [], deferred: [],
  }
  const dir = mkdtempSync(join(tmpdir(), 'verify-non-ascii-run-'))
  writeFileSync(join(dir, 'plan.json'), JSON.stringify(doc))
  writeFileSync(join(dir, 'result.json'), JSON.stringify(result))
  const res = spawnSync(process.execPath, [RUN_PLANNER, 'verify', '--plan', join(dir, 'plan.json'), '--result', join(dir, 'result.json')], { encoding: 'utf8' })
  return { res, out: res.stdout ? JSON.parse(res.stdout) : null }
}

test('a declared file with a non-ASCII name is owned, not reported unowned', () => {
  const { res, out } = runVerify(repoWith('# caf\u00e9\n'))
  assert.ok(out, res.stderr)
  assert.deepEqual(out.items[0].findings, [])
  assert.equal(res.status, 0)
})

test('the encoding check reads the blob of a file with a non-ASCII name', () => {
  const { res, out } = runVerify(repoWith('ok\nbad \u00e2\u20ac\u201d dash\n'))
  assert.ok(out, res.stderr)
  assert.deepEqual(out.items[0].findings, [`${NAME}:2 non-UTF-8 or double-encoded text`])
  assert.equal(res.status, 3)
})
