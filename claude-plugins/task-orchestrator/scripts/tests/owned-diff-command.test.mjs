// owned-diff-command.test.mjs -- ownedDiffCommand (lib/run-verify.mjs) names the owned entries its pathspec cannot
// carry in a trailing shell comment, ' # UNROOTED (not in pathspec): ...', and the observation-fix judgement runs
// the command as given. An unrooted entry holding a control character (a newline ends the comment, so the rest
// would run as a command) is refused (item e2b4614c, folded into 25eb1274).
//
// Oracles: the item's fix ("reject control characters in unrooted entries") and the ownedDiffCommand doc comment.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { planFixture, itemFixture } from './workflow-harness.mjs'
import { loadWaveCore } from '../lib/wave-core.mjs'
import { ownedDiffCommand } from '../lib/run-verify.mjs'

const WT = '/repo/.claude/worktrees/feat-x'
const BASE = 'e77c3e95'

function fixture(mainFiles) {
  const plannerStage = { seat: 'planner', phase: 'queue', notes: [], writes: false, dispatch: {}, output: 'planner-v1' }
  const implStage = { seat: 'implementer', phase: 'work', enters: true, writes: true, notes: [], dispatch: {}, output: 'implementer-v1' }
  const item = itemFixture({ short: 'aaaaaaaa', stages: [plannerStage, implStage], worktree: WT })
  const args = planFixture({ items: [item], runId: 'r-test-e2b4', baseSha: BASE, repoRoot: '/repo' })
  const planner = {
    proceed: true, blockReason: 'none', diagnosisCorrections: 'none', defectClassSiblings: 'none',
    decisions: 'none', missingApiOrSeam: 'none', testPlanStatus: 'none',
    mainFiles, docFiles: [], testFiles: [], existingTestEdits: [], redProofShape: 'none', sweep: [],
  }
  const result = {
    contract: 'implement-wave/result-v1', started: true, runId: args.runId,
    items: [{ id: item.id, short: 'aaaaaaaa', status: 'done', reason: 'ok', stages: [], outputs: { planner } }],
    refused: [], deferred: [],
  }
  return { doc: { contract: 'run-wave/plan-doc-v1', args, meta: {} }, result }
}

const command = (mainFiles) => {
  const { doc, result } = fixture(mainFiles)
  return ownedDiffCommand(loadWaveCore(), doc, 'aaaaaaaa', result, undefined, BASE)
}

test('S1: a printable unrooted entry is named in the trailing comment after the pathspec', () => {
  assert.equal(command(['/elsewhere/x.js', 'src/a.js']),
    `git -C ${WT} diff ${BASE}..HEAD -- ":(literal)src/a.js" # UNROOTED (not in pathspec): /elsewhere/x.js`)
})

for (const [name, ch] of [['a newline', '\n'], ['a carriage return', '\r'], ['a tab', '\t'], ['a NUL', '\0'], ['DEL', '\x7f']]) {
  test(`S2: an unrooted entry holding ${name} is refused as invalid args, and the message never carries the raw character`, () => {
    assert.throws(() => command([`/elsewhere/x.js${ch}touch pwned`, 'src/a.js']), (err) => {
      assert.match(err.message, /^invalid args: /)
      assert.ok(!err.message.includes(ch), `the message holds the raw character: ${JSON.stringify(err.message)}`)
      assert.ok(err.message.includes('/elsewhere/x.js'), `the message names the entry: ${err.message}`)
      return true
    })
  })
}

test('S3: a rooted entry is untouched by the check (it is double-quoted in the pathspec, never in the comment)', () => {
  assert.equal(command(['src/a.js']), `git -C ${WT} diff ${BASE}..HEAD -- ":(literal)src/a.js"`)
})
