// provenance-meta-golden.test.mjs -- `run-planner dispatch-meta` then `run-planner provenance --meta`, over a
// fixed two-item fixture, prints byte for byte what it printed before run-exec-lib.mjs was split into
// run-exec.mjs, lib/run-verify.mjs and lib/session-meters.mjs (item 25eb1274, folding in 7f866613).
//
// The golden was captured by running this same fixture through the CLI at base commit 73fc97546, and again at
// a06265dc0 (identical). It covers what the --meta path reads from a dispatch-meta document: the seat's model
// and observed effort, the summed meters of a seat whose transcript label carries a display tag, and an
// effort the transcript reports differently from the dispatch.

import '../../hooks/tests/hermetic-home.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { planFixture, itemFixture } from './workflow-harness.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUN_PLANNER = join(HERE, '..', 'run-planner.mjs')
const RUN_ID = 'r-test-0202'

// Captured at base 73fc97546 for the fixture below.
const GOLDEN_STDOUT = '{"item-aaaaaaaa":"adapter=claude-workflow run=r-test-0202 seats=implementer:sonnet model=sonnet isolation=worktree:/repo/.claude/worktrees/x-aaaaaaaa agents=1 tokens=42 duration=unknown deferred=0 in-run-edges=0 orchestrator-turns=1 model-source=meta efforts=implementer:medium effort-source=transcript meters=11/22/330/9 seat-meters=implementer:11/22/330/9","item-bbbbbbbb":"adapter=claude-workflow run=r-test-0202 seats=implementer:sonnet model=sonnet isolation=worktree:/repo/.claude/worktrees/x-bbbbbbbb agents=1 tokens=10 duration=unknown deferred=0 in-run-edges=0 orchestrator-turns=1 model-source=meta efforts=implementer:high effort-source=transcript effort-substituted=implementer:medium meters=7/0/70/3 seat-meters=implementer:7/0/70/3"}\n'
const GOLDEN_STDERR = ''

function mkRun() {
  const dir = mkdtempSync(join(tmpdir(), 'provenance-meta-golden-'))
  const mk = (short) => itemFixture({
    short,
    stages: [{ seat: 'implementer', phase: 'work', enters: true, writes: true, notes: [], dispatch: { model: 'sonnet', effort: 'medium' }, output: 'implementer-v1' }],
    worktree: `/repo/.claude/worktrees/x-${short}`,
  })
  const a = mk('aaaaaaaa')
  const b = mk('bbbbbbbb')
  const doc = { contract: 'run-wave/plan-doc-v1', args: planFixture({ items: [a, b], runId: RUN_ID }), meta: { inRunEdges: [] } }
  const row = (it) => ({
    id: it.id, short: it.short, status: 'done', reason: 'ok', outputs: {},
    stages: [{ seat: 'implementer', status: 'done', reason: 'ok', modelReported: 'sonnet', notes: [], commits: { pre: '', post: '' }, files: [] }],
  })
  const result = { contract: 'implement-wave/result-v1', started: true, runId: RUN_ID, items: [row(a), row(b)], refused: [], deferred: [] }
  mkdirSync(join(dir, 'session', 'subagents'), { recursive: true })
  writeFileSync(join(dir, 'plan.json'), JSON.stringify(doc))
  writeFileSync(join(dir, 'result.json'), JSON.stringify(result))
  const usage = (i, w, r, o) => ({ input_tokens: i, cache_creation_input_tokens: w, cache_read_input_tokens: r, output_tokens: o })
  const line = (id, u, effort) => JSON.stringify({ type: 'assistant', effort, message: { id, role: 'assistant', model: 'claude-sonnet-5-5', usage: u } })
  const agent = (n, label, lines) => {
    writeFileSync(join(dir, 'session', 'subagents', `agent-${n}.meta.json`), JSON.stringify({ description: label, model: 'sonnet' }))
    writeFileSync(join(dir, 'session', 'subagents', `agent-${n}.jsonl`), lines.join('\n') + '\n')
  }
  agent(1, 'implementer:aaaaaaaa [sonnet/medium]', [line('m1', usage(10, 20, 300, 4), 'medium'), line('m2', usage(1, 2, 30, 5), 'medium')])
  agent(2, 'implementer:bbbbbbbb', [line('m3', usage(7, 0, 70, 3), 'high')])
  return dir
}

const run = (args) => spawnSync(process.execPath, [RUN_PLANNER, ...args], { encoding: 'utf8' })

test('S1: dispatch-meta then provenance --meta prints the golden captured before the split, byte for byte', () => {
  const dir = mkRun()
  const dm = run(['dispatch-meta', '--plan', join(dir, 'plan.json'), '--session-dir', join(dir, 'session')])
  assert.equal(dm.status, 0, dm.stderr)
  writeFileSync(join(dir, 'meta.json'), dm.stdout)
  const pv = run(['provenance', '--plan', join(dir, 'plan.json'), '--result', join(dir, 'result.json'),
    '--method', 'A', '--turns', '1', '--meta', join(dir, 'meta.json')])
  assert.equal(pv.status, 0)
  assert.equal(pv.stdout, GOLDEN_STDOUT)
  assert.equal(pv.stderr, GOLDEN_STDERR)
})
