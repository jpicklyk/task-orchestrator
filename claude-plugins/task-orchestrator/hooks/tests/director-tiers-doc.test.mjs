// Doc-presence checks for item dbb45373 (scenario S5 of the item's test-plan; AC1, AC3, AC6, AC8). BLIND
// author: the expected strings are the literals the frozen task-scope states for each document. The
// documents are read at test runtime; nothing below was copied from them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = join(HERE, '..', '..')
const read = (...p) => readFileSync(join(PLUGIN, ...p), 'utf8')

const TIERS_DOC = ['skills', 'director', 'references', 'coordinator-tiers.md']

test('S5: coordinator-tiers.md exists and has one table row per tier 1-4', () => {
  assert.ok(existsSync(join(PLUGIN, ...TIERS_DOC)), 'skills/director/references/coordinator-tiers.md')
  const t = read(...TIERS_DOC)
  for (const n of [1, 2, 3, 4]) assert.match(t, new RegExp(`^\\| ${n} \\|`, 'm'), `table row for tier ${n}`)
})

test('S5: coordinator-tiers.md carries the launch-profile facts: crossSessionInbound, budget cap, no --bare, altitudeSafe', () => {
  const t = read(...TIERS_DOC)
  for (const needle of [
    'crossSessionInbound', 'get_settings', 'set_session_output_style', '--max-budget-usd', '--bare',
    'altitudeSafe', '--altitude-safe', 'run_in_background', 'SendMessage', 'TASK_ORCHESTRATOR_MODE', 'start_session',
  ]) {
    assert.ok(t.includes(needle), `coordinator-tiers.md mentions ${needle}`)
  }
  assert.match(t, /## Tier 4: a background orchestrator agent/, 'the tier-4 section')
})

test('S5: the director SKILL.md links coordinator-tiers.md and keeps its own tier table', () => {
  const s = read('skills', 'director', 'SKILL.md')
  assert.ok(s.includes('coordinator-tiers.md'), 'SKILL.md links the tiers reference')
  assert.match(s, /runs_read/, 'SKILL.md names runs_read for the wake-up read')
  assert.match(s, /wake/i, 'SKILL.md describes the wake-up read')
})

test('S5: the run-wave SKILL.md carries the tier-2 hand-off paragraph with --altitude-safe', () => {
  const s = read('skills', 'run-wave', 'SKILL.md')
  assert.ok(s.includes('--altitude-safe'), 'run-wave SKILL.md mentions --altitude-safe')
  assert.match(s, /coordinator/i)
})

test('S5: the implementer agent documents the deviation raise protocol', () => {
  const t = read('agents', 'implementer.md')
  for (const needle of ['runs_write', 'raise', 'deviation', 'block: true', 'dedupeKey', 'awaiting_decision', '## Deviations requested']) {
    assert.ok(t.includes(needle), `implementer.md mentions ${needle}`)
  }
})

test('S5: the CHANGELOG records director-watch under a ### Plugin heading', () => {
  const t = readFileSync(join(PLUGIN, '..', '..', 'CHANGELOG.md'), 'utf8')
  const at = t.indexOf('director-watch')
  assert.ok(at >= 0, 'CHANGELOG.md mentions director-watch')
  const before = t.slice(0, at).split('\n').filter((l) => l.startsWith('### '))
  assert.equal(before[before.length - 1], '### Plugin')
})

test('S5: the hooks README has a director-watch row and the director-guard row names the new file tools', () => {
  const lines = read('hooks', 'README.md').split('\n')
  const watch = lines.filter((l) => l.startsWith('|') && l.includes('director-watch'))
  assert.ok(watch.length >= 1, 'a table row for director-watch')
  assert.ok(watch.some((l) => l.includes('runs_read')), 'the director-watch row names runs_read')
  const guard = lines.filter((l) => l.startsWith('|') && l.includes('director-guard'))
  assert.ok(guard.some((l) => l.includes('Grep') && l.includes('Glob') && l.includes('NotebookEdit')), 'the director-guard row names Grep, Glob and NotebookEdit')
})

test('A1: guard-coverage.md, hooks/README.md and CHANGELOG.md state the "flag allow-list"; SKILL.md, guard-coverage.md, hooks/README.md and CHANGELOG.md drop the old deny-list wording', () => {
  const docs = {
    'skills/director/SKILL.md': read('skills', 'director', 'SKILL.md'),
    'skills/director/references/guard-coverage.md': read('skills', 'director', 'references', 'guard-coverage.md'),
    'hooks/README.md': read('hooks', 'README.md'),
    'CHANGELOG.md': readFileSync(join(PLUGIN, '..', '..', 'CHANGELOG.md'), 'utf8'),
  }
  for (const name of ['skills/director/references/guard-coverage.md', 'hooks/README.md', 'CHANGELOG.md']) {
    assert.ok(docs[name].includes('flag allow-list'), `${name} contains "flag allow-list"`)
  }
  for (const [name, t] of Object.entries(docs)) {
    assert.ok(!t.includes('prints patches'), `${name} has no "prints patches"`)
    assert.ok(!t.includes('may not print patches'), `${name} has no "may not print patches"`)
  }
})

test('A1: coordinator-tiers.md states the only configured hard stop', () => {
  assert.ok(read(...TIERS_DOC).includes('only configured hard stop'))
})

test('A1: post-run.md covers reseat from a safe result: --declarations and red-proof-shape', () => {
  const t = read('skills', 'run-wave', 'references', 'post-run.md')
  assert.ok(t.includes('--declarations'))
  assert.ok(t.includes('red-proof-shape'))
})

test('REPORT S14: the reporting contract is written once in coordinator-tiers.md and the skills conform', () => {
  const tiers = read(...TIERS_DOC)
  for (const needle of ['planned', 'decision', 'paused', 'closed', 'ralph-loop', 'TO report:', 'COORD STALLED', 'coord idle (Method A)', 'launched']) {
    assert.ok(tiers.includes(needle), `coordinator-tiers.md mentions ${needle}`)
  }
  assert.match(tiers, /^\| 3 \|.*ralph-loop/m, 'the tier-3 row names ralph-loop')
  const runWave = read('skills', 'run-wave', 'SKILL.md')
  assert.ok(!runWave.includes("Pushing decisions to a director is not this skill's"), 'the old disclaimer is gone')
  assert.ok(runWave.includes('Reporting') && runWave.includes('report --plan'), 'run-wave names the report helper')
  assert.ok(runWave.includes('tokens/coordinator.token'), 'run-wave persists the coordinator token')
  const director = read('skills', 'director', 'SKILL.md')
  assert.ok(director.includes('TO report'), 'the director skill names the TO report wake-up')
  assert.ok(director.includes('coord idle (Method A)'), 'the board has the run orchestrator cell')
  assert.ok(read('skills', 'ralph', 'SKILL.md').includes('Under a director'), 'ralph SKILL.md has the Under a director paragraph')
  assert.ok(read('skills', 'run-wave', 'references', 'post-run.md').includes('review-args'), 'post-run launches review-wave from review-args')
})
