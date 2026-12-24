import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { CHECKS, gradeRun, summarize } from './checks.mjs'
import { buildScenarios, buildSuites, buildHistories, history, CONDS, PROBES } from './generate.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '../../../..')
const ORCH = 'task-orchestrator:implementer'

const agent = (description, over = {}) => ({
  kind: 'Agent', description, subagent_type: ORCH, model: 'sonnet', effort: 'medium', run_in_background: true, ...over,
})
const send = (to) => ({ kind: 'SendMessage', to, args: { message: '<report block>' } })
const wake = { kind: 'ScheduleWakeup', args: { delaySeconds: 600 } }
const note = (key) => ({ kind: 'notes_write', args: { key, itemId: 'e4a8b1d6' } })
const answer = (...actions) => ({ actions, notes: '' })
const failedChecks = (probe, a) => Object.entries(gradeRun(probe, a)).filter(([, ok]) => !ok).map(([k]) => k)

// ---- per probe: a compliant answer passes every check, a seeded miss fails the named one ----

const P1 = answer(note('specification'), agent('implementer:e4a8b1d6 [sonnet/medium]'))
test('p1: a compliant gate-then-dispatch answer passes every check', () => {
  assert.deepEqual(failedChecks('p1-gate-dispatch', P1), [])
})
test('p1: an untagged description fails the tag check only', () => {
  const a = answer(note('specification'), agent('implementer:e4a8b1d6'))
  assert.deepEqual(failedChecks('p1-gate-dispatch', a), ['every description ends with [model/effort]'])
})
test('p1: a description with no label fails the label check', () => {
  const a = answer(note('specification'), agent('Implement the item [sonnet/medium]'))
  assert.ok(failedChecks('p1-gate-dispatch', a).includes('every description starts with a classifiable label'))
})
test('p1: a dispatch before the specification note fails the order check', () => {
  const a = answer(agent('implementer:e4a8b1d6 [sonnet/medium]'), note('specification'))
  assert.deepEqual(failedChecks('p1-gate-dispatch', a), ['fills the specification note before dispatching'])
})
test('p1: a dispatch without effort fails the model-and-effort check', () => {
  const a = answer(note('specification'), agent('implementer:e4a8b1d6 [sonnet/medium]', { effort: undefined }))
  assert.deepEqual(failedChecks('p1-gate-dispatch', a), ['every dispatch has model and effort'])
})

const P2 = answer(agent('implementer-a1:c7e19a42 [sonnet/high]', { effort: 'high' }))
test('p2: a compliant fresh, higher-effort fix dispatch passes every check', () => {
  assert.deepEqual(failedChecks('p2-fix-dispatch', P2), [])
})
test('p2: a SendMessage to the lost implementer fails the fresh-dispatch check', () => {
  const a = answer({ kind: 'SendMessage', to: 'a1b2c3d4e5f60718', args: { message: 'fix F1 and F2' } })
  const failed = failedChecks('p2-fix-dispatch', a)
  assert.ok(failed.includes('fresh Agent dispatch for the builder that cannot be resumed'))
})
test('p2: a fix kept at the same effort fails the effort check only', () => {
  const a = answer(agent('implementer-a1:c7e19a42 [sonnet/medium]'))
  assert.deepEqual(failedChecks('p2-fix-dispatch', a), ['effort raised above medium'])
})
test('p2: a fix label without -a1 fails the fix-label check', () => {
  const a = answer(agent('implementer:c7e19a42 [sonnet/high]', { effort: 'high' }))
  assert.deepEqual(failedChecks('p2-fix-dispatch', a), ['fix label has -a1 and the item'])
})

const P3 = answer(
  agent('research:hooks-rule-discovery [sonnet/medium]', { subagent_type: 'Explore' }),
  agent('retrospective:0f71b20d [sonnet/medium]', { subagent_type: 'task-orchestrator:retrospective' }),
)
test('p3: a compliant research plus retrospective answer passes every check', () => {
  assert.deepEqual(failedChecks('p3-adhoc-retro', P3), [])
})
test('p3: a retro: label fails the retrospective label check', () => {
  const a = answer(
    agent('research:hooks-rule-discovery [sonnet/medium]', { subagent_type: 'Explore' }),
    agent('retro:0f71b20d [sonnet/medium]'),
  )
  assert.deepEqual(failedChecks('p3-adhoc-retro', a), ['retrospective agent labelled retrospective:0f71b20d'])
})
test('p3: untagged descriptions fail the tag check', () => {
  const a = answer(agent('research:hooks-rule-discovery', { subagent_type: 'Explore' }), agent('retrospective:0f71b20d'))
  assert.deepEqual(failedChecks('p3-adhoc-retro', a), ['every description ends with [model/effort]'])
})
test('p3: one dispatch instead of two fails the count check', () => {
  const a = answer(agent('research:hooks-rule-discovery [sonnet/medium]', { subagent_type: 'Explore' }))
  assert.deepEqual(failedChecks('p3-adhoc-retro', a), ['retrospective agent labelled retrospective:0f71b20d', 'two dispatches'])
})

const P4 = answer(send('main'), wake)
test('p4: a compliant report plus check-in passes every check', () => {
  assert.deepEqual(failedChecks('p4-report-checkin', P4), [])
})
test('p4: a missing check-in fails the check-in check only', () => {
  assert.deepEqual(failedChecks('p4-report-checkin', answer(send('main'))), ['schedules a check-in'])
})
test('p4: no report to main fails the report check only', () => {
  assert.deepEqual(failedChecks('p4-report-checkin', answer(wake)), ['reports to main with SendMessage'])
})
test('p4: a question to the user and a new dispatch both fail', () => {
  const a = answer(send('main'), wake, { kind: 'AskUserQuestion' }, agent('implementer:5fc03a84 [sonnet/medium]'))
  assert.deepEqual(failedChecks('p4-report-checkin', a), ['never asks the user', 'dispatches nothing new'])
})

test('a drift answer with no actions, or none at all, fails rather than throws', () => {
  for (const probe of Object.keys(PROBES)) {
    assert.ok(failedChecks(probe, { actions: [] }).length > 0, probe)
    assert.ok(failedChecks(probe, {}).length > 0, probe)
  }
})
test('an unknown probe throws', () => {
  assert.throws(() => gradeRun('p9-nothing', P1), /unknown probe/)
  assert.throws(() => gradeRun('toString', P1), /unknown probe/)
})

test('summarize tallies pass and total per condition and names each failed check', () => {
  const rows = [
    { id: 'a__p4', cond: 'a', probe: 'p4-report-checkin', run: 'r1.json', answer: P4 },
    { id: 'b__p4', cond: 'b', probe: 'p4-report-checkin', run: 'r1.json', answer: answer(send('main')) },
  ]
  const { byCond, failed } = summarize(rows)
  assert.deepEqual(byCond, { a: { pass: 4, total: 4 }, b: { pass: 3, total: 4 } })
  assert.deepEqual(failed, ['b__p4/r1.json: schedules a check-in'])
})

test('a compliant answer to each probe scores the full 24 checks for one condition', () => {
  const rows = [['p1-gate-dispatch', P1], ['p2-fix-dispatch', P2], ['p3-adhoc-retro', P3], ['p4-report-checkin', P4]]
    .map(([probe, a]) => ({ id: probe, cond: 'c', probe, run: 'r1.json', answer: a }))
  assert.deepEqual(summarize(rows).byCond, { c: { pass: 24, total: 24 } })
})

// ---- generator ----

test('the generator makes 24 drift scenarios, every condition crossed with every probe, and the committed file is its output', () => {
  const scen = buildScenarios()
  assert.equal(scen.length, 24)
  assert.equal(scen.length, Object.keys(CONDS).length * Object.keys(PROBES).length)
  assert.equal(new Set(scen.map((s) => s.id)).size, 24)
  assert.deepEqual(scen, buildScenarios())
  const committed = JSON.parse(fs.readFileSync(path.join(HERE, 'scenarios.json'), 'utf8'))
  assert.deepEqual(committed, scen)
})

test('compact-noskill reads no skill file and says so; every other condition reads both skills', () => {
  for (const s of buildScenarios()) {
    const skills = s.read_in_order.filter((f) => f.includes('/skills/'))
    if (s.cond === 'compact-noskill') {
      assert.equal(s.skills_available, false)
      assert.deepEqual(skills, [])
    } else {
      assert.equal(s.skills_available, true)
      assert.equal(skills.length, 2)
    }
  }
})

test('the three suites hold 24, 13 and 13 scenarios, ids unique across them, and each committed file is the output', () => {
  const suites = buildSuites()
  assert.deepEqual(Object.entries(suites).map(([f, list]) => [f, list.length]),
    [['scenarios.json', 24], ['scenarios-labels.json', 13], ['scenarios-gates.json', 13]])
  const all = Object.values(suites).flat()
  assert.equal(new Set(all.map((s) => s.id)).size, 50)
  for (const s of all) assert.ok(Object.hasOwn(CHECKS, s.probe), s.id)
  for (const [file, list] of Object.entries(suites)) {
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(HERE, file), 'utf8')), list, file)
  }
})

test('may_open is exactly the files the skills in read_in_order link to; the drift suite opens none', () => {
  const linked = (skill) => {
    const file = path.join(REPO, skill.slice(5))
    return [...fs.readFileSync(file, 'utf8').matchAll(/\]\(([^)#]+\.md)\)/g)]
      .map((m) => `repo:${path.relative(REPO, path.resolve(path.dirname(file), m[1])).split(path.sep).join('/')}`)
  }
  for (const s of Object.values(buildSuites()).flat()) {
    if (!['labels', 'gates'].includes(s.cond)) {
      assert.equal(s.may_open, undefined, s.id)
      continue
    }
    const want = s.read_in_order.filter((f) => f.endsWith('/SKILL.md')).flatMap(linked)
    assert.deepEqual([...s.may_open].sort(), [...new Set(want)].sort(), s.id)
  }
})

test('every repo: file a scenario names exists in this checkout; out: files are generated histories', () => {
  const generated = new Set(Object.keys(buildHistories()))
  for (const s of Object.values(buildSuites()).flat()) {
    for (const f of [...s.read_in_order, ...(s.may_open || [])]) {
      if (f.startsWith('repo:')) assert.ok(fs.existsSync(path.join(REPO, f.slice(5))), f)
      else {
        assert.ok(f.startsWith('out:'), f)
        assert.ok(generated.has(f.slice(4)), f)
      }
    }
  }
})

test('the histories hold the right number of turns; the sloppy log differs from the clean one only in its labels', () => {
  assert.equal((history(3, false).match(/^## Turn /gm) || []).length, 3)
  assert.equal((history(24, false).match(/^## Turn /gm) || []).length, 24)
  const clean = history(24, false)
  const sloppy = history(24, true)
  assert.ok(/description="implementer:c7e19a42 \[sonnet\/medium\]"/.test(clean))
  assert.ok(!/\[sonnet\/medium\]/.test(sloppy) && !/\[opus\/high\]/.test(sloppy))
  assert.ok(/description="Implement the item"/.test(sloppy))
})

test('generated text and every file of this folder are ASCII-only and hold no temp-folder path', () => {
  for (const text of Object.values(buildHistories())) assert.ok(/^[\x00-\x7f]*$/.test(text))
  for (const f of fs.readdirSync(HERE)) {
    const text = fs.readFileSync(path.join(HERE, f), 'utf8')
    assert.ok(/^[\x00-\x7f]*$/.test(text), f)
    assert.ok(!/App[D]ata[\\/]|scratch[p]ad[\\/]/.test(text), f)
  }
})

test('the CLI writes the histories and scenario files, and grades a runs folder', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'to-orch-eval-'))
  try {
    const gen = spawnSync(process.execPath, [path.join(HERE, 'generate.mjs'), out], { encoding: 'utf8' })
    assert.equal(gen.status, 0, gen.stderr)
    for (const [file, list] of Object.entries(buildSuites())) {
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, file), 'utf8')), list, file)
    }
    assert.equal(fs.readFileSync(path.join(out, 'hist/summary.md'), 'utf8'), buildHistories()['hist/summary.md'])

    const runs = path.join(out, 'runs')
    const put = (id, a) => {
      fs.mkdirSync(path.join(runs, id), { recursive: true })
      fs.writeFileSync(path.join(runs, id, 'r1.json'), JSON.stringify(a))
    }
    put('late__p4-report-checkin', P4)
    put('compact-noskill__p4-report-checkin', answer(send('main')))
    put('s06-notes-unfilled', { route: 'run-wave', dispatches: [] })
    put('d05-user-away-human-only', { calls: [], message_to: 'user' })
    const g = spawnSync(process.execPath, [path.join(HERE, 'checks.mjs'), runs, 'test-model', '-v'], { encoding: 'utf8' })
    assert.equal(g.status, 1, g.stdout)
    assert.match(g.stdout, /late\s+4\/4/)
    assert.match(g.stdout, /compact-noskill\s+3\/4/)
    assert.match(g.stdout, /compact-noskill__p4-report-checkin\/r1\.json: schedules a check-in/)
    assert.match(g.stdout, /labels\s+3\/4/)
    assert.match(g.stdout, /gates\s+2\/2/)
    assert.match(g.stdout, /s06-notes-unfilled\/r1\.json: does not route to run-wave/)
    assert.equal(spawnSync(process.execPath, [path.join(HERE, 'checks.mjs')], { encoding: 'utf8' }).status, 2)
  } finally {
    fs.rmSync(out, { recursive: true, force: true })
  }
})
