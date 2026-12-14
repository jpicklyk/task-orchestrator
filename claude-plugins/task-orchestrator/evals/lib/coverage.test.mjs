// Every plugin skill has an eval set in one of the places claude-plugins/CLAUDE.md ("Changing text an eval measures")
// names, so its before-and-after rule reaches the skill.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const EVALS = dirname(dirname(fileURLToPath(import.meta.url)))
const PLUGINS = dirname(dirname(EVALS))

/** The skills of the plugins under `plugins` that no eval set under `evals` covers. */
function uncovered(plugins, evals) {
  const scenarios = join(evals, 'engineering', 'scenarios')
  const engineering = new Set((existsSync(scenarios) ? readdirSync(scenarios) : [])
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(join(scenarios, f), 'utf8')).skill))
  const skills = readdirSync(plugins)
    .map((plugin) => ({ plugin, dir: join(plugins, plugin, 'skills') }))
    .filter(({ dir }) => existsSync(dir))
    .flatMap(({ plugin, dir }) => readdirSync(dir).filter((name) => existsSync(join(dir, name, 'SKILL.md')))
      .map((name) => ({ plugin, name })))
  const set = (dir) => ['README.md', 'results.md'].every((f) => existsSync(join(dir, f)))
  const own = (name) => set(join(evals, name))
  // A plugin may keep a skill's set in its own folder.
  const inPlugin = (plugin, name) => set(join(plugins, plugin, 'evals', name))
  const retrospective = (name) => name === 'session-retrospective' && existsSync(join(evals, 'retrospective', 'run-evals.mjs'))
  return skills
    .filter(({ plugin, name }) => !own(name) && !inPlugin(plugin, name) && !engineering.has(name) && !retrospective(name))
    .map(({ name }) => name)
}

test('every plugin skill has an eval set the before-and-after rule reaches', () => {
  assert.deepEqual(uncovered(PLUGINS, EVALS), [])
  const rule = readFileSync(join(PLUGINS, 'CLAUDE.md'), 'utf8')
  for (const place of ['task-orchestrator/evals/<skill>/', 'evals/engineering/', 'evals/retrospective/', 'claude-plugins/<plugin>/evals/<skill>/']) assert.ok(rule.includes(place), place)
})

test('a skill with no set is reported', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eval-coverage-'))
  try {
    for (const skill of ['lonely', 'covered', 'local']) {
      mkdirSync(join(dir, 'plugins', 'p', 'skills', skill), { recursive: true })
      writeFileSync(join(dir, 'plugins', 'p', 'skills', skill, 'SKILL.md'), '')
    }
    mkdirSync(join(dir, 'evals', 'covered'), { recursive: true })
    mkdirSync(join(dir, 'plugins', 'p', 'evals', 'local'), { recursive: true })
    for (const set of [join('evals', 'covered'), join('plugins', 'p', 'evals', 'local')]) {
      for (const f of ['README.md', 'results.md']) writeFileSync(join(dir, set, f), '')
    }
    assert.deepEqual(uncovered(join(dir, 'plugins'), join(dir, 'evals')), ['lonely'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
