// Coordinator tier selection and launch profiles (item dbb45373, scenarios S1-S4 of the item's test-plan).
// BLIND author: written from the frozen task-scope (AC1) and test-plan notes and the supplied
// declarations, never from scripts/coordinator-tiers.mjs. Oracles: task-scope AC1 and the director-layer
// tier table; every expected value is a literal derived from them.
import '../../hooks/tests/hermetic-home.mjs'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'

import { TIERS, selectTier, launchProfile } from '../coordinator-tiers.mjs'
import { forClass } from '../lib/dispatch-policy.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const MODULE = join(HERE, '..', 'coordinator-tiers.mjs')

const scratch = mkdtempSync(join(tmpdir(), 'to-tiers-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

// ---- TIERS ----

test('TIERS: a frozen array of tiers 1, 2, 2b, 3 and 4 in order with the declared needs and coordinators', () => {
  assert.ok(Object.isFrozen(TIERS))
  assert.deepEqual(TIERS.map((t) => t.tier), [1, 2, '2b', 3, 4])
  for (const t of TIERS) assert.ok(Object.isFrozen(t), `tier ${t.tier} entry frozen`)
  assert.deepEqual([...TIERS[0].needs], ['start_session', 'SendMessage|send_message'])
  assert.deepEqual([...TIERS[1].needs], ['Workflow'])
  assert.deepEqual([...TIERS[2].needs], ['REPL', 'Agent'])
  assert.deepEqual([...TIERS[3].needs], ['claude CLI'])
  assert.deepEqual([...TIERS[4].needs], [])
  assert.equal(TIERS[0].coordinator, 'desktop session')
  assert.equal(TIERS[4].coordinator, 'background orchestrator agent running Method B')
})

// ---- S1 selectTier ----

test('S1: start_session plus SendMessage selects tier 1 even when Workflow is present, with no warning', () => {
  const r = selectTier({ tools: ['mcp__ccd_session__start_session', 'SendMessage', 'Workflow'] })
  assert.equal(r.tier, 1)
  assert.equal(r.warning, null)
})

test('S1: Workflow alone selects tier 2 with no warning', () => {
  const r = selectTier({ tools: ['Workflow'] })
  assert.equal(r.tier, 2)
  assert.equal(r.warning, null)
})

test('S1: no tools but a claude CLI selects tier 3 with no warning', () => {
  const r = selectTier({ tools: [], claudeCli: true })
  assert.equal(r.tier, 3)
  assert.equal(r.warning, null)
})

test('S1: nothing available selects tier 4 and the note names the background orchestrator agent, not inline execution', () => {
  for (const arg of [{}, undefined, { tools: [] }, { tools: [], claudeCli: false }]) {
    const r = selectTier(arg)
    assert.equal(r.tier, 4, JSON.stringify(arg))
    assert.equal(typeof r.warning, 'string', JSON.stringify(arg))
    assert.match(r.warning, /background orchestrator agent/)
    assert.doesNotMatch(r.warning, /inline/i)
  }
})

test('S1 probe: empty tools and absent tools agree; Workflow plus CLI prefers tier 2; CLI flag must be exactly true', () => {
  assert.equal(selectTier({ tools: [] }).tier, selectTier({}).tier)
  assert.equal(selectTier({ tools: ['Workflow'], claudeCli: true }).tier, 2)
  assert.equal(selectTier({ tools: [], claudeCli: 'true' }).tier, 4)
  assert.equal(selectTier({ tools: [], claudeCli: 1 }).tier, 4)
})

test('S1 probe: tool order and duplicates do not change the tier', () => {
  const a = selectTier({ tools: ['SendMessage', 'Workflow', 'mcp__x__start_session'] })
  const b = selectTier({ tools: ['Workflow', 'Workflow', 'mcp__x__start_session', 'SendMessage', 'SendMessage'] })
  assert.equal(a.tier, 1)
  assert.equal(b.tier, 1)
})

// ---- S2 name matching ----

test('S2: a bare __start_session-suffixed tool alone is not tier 1; both halves are required', () => {
  assert.notEqual(selectTier({ tools: ['x__start_session'] }).tier, 1)
  assert.notEqual(selectTier({ tools: ['SendMessage'] }).tier, 1)
  assert.notEqual(selectTier({ tools: ['send_message'] }).tier, 1)
})

test('S2: near-miss names do not match: start_session_v2, xstart_session, single underscore prefix', () => {
  assert.notEqual(selectTier({ tools: ['start_session_v2', 'send_message'] }).tier, 1)
  assert.notEqual(selectTier({ tools: ['xstart_session', 'SendMessage'] }).tier, 1)
  assert.notEqual(selectTier({ tools: ['a_start_session', 'SendMessage'] }).tier, 1)
  assert.notEqual(selectTier({ tools: ['start_session_x__', 'SendMessage'] }).tier, 1)
})

test('S2: a prefixed start_session with the lowercase send_message alternative is tier 1', () => {
  assert.equal(selectTier({ tools: ['a__start_session', 'send_message'] }).tier, 1)
  assert.equal(selectTier({ tools: ['start_session', 'SendMessage'] }).tier, 1)
  assert.equal(selectTier({ tools: ['a__start_session', 'b__send_message'] }).tier, 1)
})

test('S2: matching is case-sensitive and the send alternative is also suffix-matched', () => {
  assert.notEqual(selectTier({ tools: ['a__Start_Session', 'SendMessage'] }).tier, 1)
  assert.notEqual(selectTier({ tools: ['a__start_session', 'sendmessage'] }).tier, 1)
  assert.equal(selectTier({ tools: ['a__start_session', 'q__SendMessage'] }).tier, 1)
  assert.equal(selectTier({ tools: ['mcp__plugin__Workflow'] }).tier, 2)
  assert.notEqual(selectTier({ tools: ['workflow'] }).tier, 2)
  assert.notEqual(selectTier({ tools: ['MyWorkflow'] }).tier, 2)
})

// ---- S3 tier 3 argv ----

test('S3: tier 3 argv is the headless non-bare Workflow-only command with the budget cap', () => {
  const p = launchProfile(3, { prompt: 'p', budgetUsd: 5 })
  assert.equal(p.tier, 3)
  const c = forClass('orchestrator')
  assert.deepEqual(p.argv, ['claude', '-p', 'p', '--allowedTools', 'Workflow', '--max-budget-usd', '5', '--model', c.model, '--effort', c.effort])
  assert.ok(!p.argv.includes('--bare'))
})

test('S3: a model option appends --model <model> and the command stays non-bare', () => {
  const p = launchProfile(3, { prompt: 'p', budgetUsd: 2.5, model: 'sonnet' })
  assert.deepEqual(p.argv, ['claude', '-p', 'p', '--allowedTools', 'Workflow', '--max-budget-usd', '2.5', '--model', 'sonnet', '--effort', forClass('orchestrator').effort])
  assert.ok(!p.argv.includes('--bare'))
})

test('S3 probe: budgetUsd absent, 0, negative, NaN, Infinity or a string throws an Error naming budgetUsd', () => {
  const valid = launchProfile(3, { prompt: 'p', budgetUsd: 5 })
  assert.equal(valid.tier, 3, 'control: the same call with a valid budget succeeds, so the throws below come from the budget')
  const bads = [undefined, 0, -1, NaN, Infinity, -Infinity, '5', null, true]
  for (const bad of bads) {
    assert.throws(
      () => launchProfile(3, { prompt: 'p', budgetUsd: bad }),
      (e) => e instanceof Error && /budgetUsd/.test(e.message),
      `budgetUsd=${String(bad)}`,
    )
  }
  assert.throws(() => launchProfile(3, { prompt: 'p' }), (e) => e instanceof Error && /budgetUsd/.test(e.message))
  assert.throws(() => launchProfile(3), (e) => e instanceof Error && /budgetUsd/.test(e.message))
})

test('S3 probe: a tiny positive budget is accepted and rendered with String()', () => {
  const a = launchProfile(3, { prompt: 'p', budgetUsd: 0.01 }).argv
  assert.equal(a[a.indexOf('--max-budget-usd') + 1], '0.01')
})

// ---- S4 other tiers ----

test('S4: tier 1 profile carries the desktop start_session shape and accepts cross-session input', () => {
  const p = launchProfile(1, { model: 'opus', effort: 'high', permissionMode: 'acceptEdits' })
  assert.equal(p.tier, 1)
  assert.equal(p.crossSessionInbound, 'accept')
  assert.equal(p.messaging, 'SendMessage')
  assert.deepEqual(p.startSession, {
    initiation: 'user_asked', context: 'fresh', model: 'opus', effort: 'high', permission_mode: 'acceptEdits',
  })
  assert.equal(p.outputStyle, null)
  assert.equal(launchProfile(1, { outputStyle: 'workflow-analyst' }).outputStyle, 'workflow-analyst')
})

// Item 2f3c0002 (scenarios S1-S4 of its test-plan). Oracles: task-scope AC2, AC3, D-a, D-g; the coordinator
// class of dispatch-policy for model and effort. BLIND author: no implementation source was opened.
const T2_PROMPT = 'Orchestrate d5592535-aa --altitude-safe --method A at tier 2 as coordinator:d5592535.'

test('S1: tier 2 profile is the orchestrator agent call (background, one-line prompt) beside the implement-wave workflow and altitudeSafe true', () => {
  const c = forClass('orchestrator')
  assert.deepEqual(launchProfile(2, { scope: 'd5592535-aa' }), {
    tier: 2,
    agent: {
      description: 'coordinator:d5592535',
      subagent_type: 'task-orchestrator:orchestrator',
      model: c.model,
      effort: c.effort,
      run_in_background: true,
      prompt: T2_PROMPT,
    },
    workflow: 'task-orchestrator:implement-wave',
    args: { altitudeSafe: true },
    method: 'A',
    reportTo: 'main',
    messaging: 'SendMessage',
  })
})

test('S1 probe: the tier 2 prompt is one line with no backtick, and its scope is the text between "Orchestrate " and the first " --"', () => {
  for (const scope of ['d5592535-aa', 'abcdef12-3456 more words', 'x,y']) {
    const prompt = launchProfile(2, { scope }).agent.prompt
    assert.equal(prompt.includes(String.fromCharCode(10)), false, scope)
    assert.equal(prompt.includes(String.fromCharCode(96)), false, scope)
    assert.ok(prompt.startsWith('Orchestrate '), scope)
    assert.equal(prompt.slice('Orchestrate '.length, prompt.indexOf(' --')), scope)
  }
})

test('S2: tier 2 with scope absent, empty, blank or not a string throws naming scope', () => {
  const control = launchProfile(2, { scope: 's' })
  assert.equal(control.tier, 2, 'control: a valid scope succeeds, so the throws below come from the scope guard')
  for (const o of [undefined, {}, { scope: '' }, { scope: '  ' }, { scope: 5 }, { scope: null }, { target: 'x' }]) {
    assert.throws(() => launchProfile(2, o), /scope/, JSON.stringify(o))
  }
})

test('S4: tier 2 target derivation (hyphens dropped and cut to 8, comma cut) and overrides for target, model and effort', () => {
  assert.equal(launchProfile(2, { scope: 'a-b-c' }).agent.description, 'coordinator:abc')
  assert.equal(launchProfile(2, { scope: 'x,y' }).agent.description, 'coordinator:x')
  assert.equal(launchProfile(2, { scope: 'abcdef12-3456 more words' }).agent.description, 'coordinator:abcdef12')
  const t = launchProfile(2, { scope: 'abcdef12', target: 'mine', model: 'sonnet', effort: 'low' })
  assert.equal(t.agent.description, 'coordinator:mine')
  assert.equal(t.agent.model, 'sonnet')
  assert.equal(t.agent.effort, 'low')
  assert.equal(t.agent.prompt, 'Orchestrate abcdef12 --altitude-safe --method A at tier 2 as coordinator:mine.')
})

test('S4: tier 4 profile is the orchestrator agent call (Method B, one-line prompt, no run_in_background) with the placement note', () => {
  const c = forClass('orchestrator')
  const p = launchProfile(4, { scope: 'd5592535-aa' })
  assert.deepEqual(p, {
    tier: 4,
    agent: {
      description: 'coordinator:d5592535',
      subagent_type: 'task-orchestrator:orchestrator',
      model: c.model,
      effort: c.effort,
      prompt: 'Orchestrate d5592535-aa --method B at tier 4 as coordinator:d5592535.',
    },
    method: 'B',
    reportTo: 'main',
    messaging: 'SendMessage',
    warning: selectTier({}).warning,
  })
  assert.equal('inline' in p, false)
  assert.equal('run_in_background' in p.agent, false)
})

test('S4: tier 4 with scope absent, empty, blank or not a string throws naming scope', () => {
  for (const o of [undefined, {}, { scope: '' }, { scope: '  ' }, { scope: 5 }, { scope: null }, { target: 'x' }]) {
    assert.throws(() => launchProfile(4, o), /scope/, JSON.stringify(o))
  }
})

test('S4: an unknown tier throws', () => {
  for (const bad of [0, 5, 9, -1, '1', undefined, null, NaN]) {
    assert.throws(() => launchProfile(bad), Error, String(bad))
  }
})

// ---- CLI ----

test('A1 O6: launchProfile(3) throws an Error naming prompt unless prompt is a non-empty string; the budget check stays first', () => {
  assert.throws(() => launchProfile(3, { budgetUsd: 5 }), (e) => e instanceof Error && /prompt/.test(e.message))
  assert.throws(() => launchProfile(3, { prompt: '', budgetUsd: 5 }), (e) => e instanceof Error && /prompt/.test(e.message))
  assert.throws(() => launchProfile(3, { prompt: 'p' }), (e) => e instanceof Error && /budgetUsd/.test(e.message))
  assert.throws(() => launchProfile(3), (e) => e instanceof Error && /budgetUsd/.test(e.message))
  assert.ok(Array.isArray(launchProfile(3, { prompt: 'p', budgetUsd: 5 }).argv))
})

function cli(args) {
  return spawnSync(process.execPath, [MODULE, ...args], { encoding: 'utf8' })
}

test('S1 CLI: profile --tier 2 --scope prints the tier 2 profile as JSON; --target, --model and --effort are honoured', () => {
  const r = cli(['profile', '--tier', '2', '--scope', 'd5592535-aa'])
  assert.equal(r.status, 0, r.stderr)
  const j = JSON.parse(r.stdout)
  assert.deepEqual(j, launchProfile(2, { scope: 'd5592535-aa' }))
  assert.equal(j.agent.prompt, T2_PROMPT)
  const t = cli(['profile', '--tier', '2', '--scope', 'd5592535-aa', '--target', 'abc', '--model', 'sonnet', '--effort', 'low'])
  assert.equal(t.status, 0, t.stderr)
  const o = JSON.parse(t.stdout)
  assert.equal(o.agent.description, 'coordinator:abc')
  assert.equal(o.agent.model, 'sonnet')
  assert.equal(o.agent.effort, 'low')
})

test('S2 CLI: profile --tier 2 without --scope exits non-zero with empty stdout', () => {
  const r = cli(['profile', '--tier', '2'])
  assert.notEqual(r.status, 0)
  assert.equal(r.stdout, '')
})

test('CLI: profile --tier 3 reads the prompt from --prompt-file and honours --budget-usd and --model', () => {
  const promptFile = join(scratch, 'prompt.txt')
  writeFileSync(promptFile, 'run the wave please')
  const r = cli(['profile', '--tier', '3', '--budget-usd', '7', '--model', 'sonnet', '--prompt-file', promptFile])
  assert.equal(r.status, 0, r.stderr)
  const p = JSON.parse(r.stdout)
  assert.equal(p.tier, 3)
  assert.equal(p.argv[0], 'claude')
  assert.equal(p.argv[1], '-p')
  assert.equal(p.argv[2], 'run the wave please')
  assert.equal(p.argv[p.argv.indexOf('--max-budget-usd') + 1], '7')
  assert.equal(p.argv[p.argv.indexOf('--model') + 1], 'sonnet')
  assert.equal(p.argv[p.argv.indexOf('--allowedTools') + 1], 'Workflow')
  assert.ok(!p.argv.includes('--bare'))
})

test('CLI: tier 3 without a budget fails with a non-zero exit instead of printing a profile', () => {
  const promptFile = join(scratch, 'prompt2.txt')
  writeFileSync(promptFile, 'x')
  const r = cli(['profile', '--tier', '3', '--prompt-file', promptFile])
  assert.notEqual(r.status, 0)
  assert.equal(r.stdout.trim(), '')
})

test('purity: importing the module prints nothing and runs no subcommand', () => {
  const r = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(MODULE).href)})`],
    { encoding: 'utf8' },
  )
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, '')
})

test('A1 O6: CLI profile --tier 3 --budget-usd 5 with no --prompt-file exits non-zero', () => {
  const r = cli(['profile', '--tier', '3', '--budget-usd', '5'])
  assert.notEqual(r.status, 0)
})

test('policy: tier 1 and tier 3 default model and effort to the coordinator class', () => {
  const c = forClass('orchestrator')
  const p1 = launchProfile(1, {})
  assert.equal(p1.startSession.model, c.model)
  assert.equal(p1.startSession.effort, c.effort)
  const a = launchProfile(3, { prompt: 'p', budgetUsd: 1, effort: 'low' }).argv
  assert.equal(a[a.indexOf('--model') + 1], c.model)
  assert.equal(a[a.indexOf('--effort') + 1], 'low')
})

// ---- Code Mode: the visible REPL/Poll pair is not the real tool list (item edcc4405) ----

test('Code Mode: a script tool list with Workflow selects tier 2 with no warning', () => {
  const r = selectTier({ tools: ['Workflow', 'Agent', 'SendMessage', 'REPL', 'Poll'] })
  assert.equal(r.tier, 2)
  assert.equal(r.warning, null)
})

test('Code Mode: a bare REPL/Poll list asks for a reprobe, never a silent tier 4', () => {
  for (const claudeCli of [false, true]) {
    for (const tools of [['REPL', 'Poll'], ['REPL'], ['Poll', 'REPL'], ['mcp__x__REPL', 'Poll']]) {
      const r = selectTier({ tools, claudeCli })
      assert.equal(r.tier, null, JSON.stringify(tools))
      assert.equal(r.reprobe, true)
      assert.equal(typeof r.warning, 'string')
      assert.ok(r.warning.length > 0)
    }
  }
})

test('Code Mode: near misses keep the old rule', () => {
  assert.equal(selectTier({ tools: ['Poll'] }).tier, 4)
  assert.equal(selectTier({ tools: ['Agent'] }).tier, 4)
  assert.equal(selectTier({ tools: ['Agent'], claudeCli: true }).tier, 3)
  assert.equal(selectTier({ tools: ['repl', 'Poll'] }).tier, 4)
})

test('Code Mode: a non-reprobe result has no reprobe key', () => {
  for (const r of [
    selectTier({ tools: ['REPL', 'Agent'] }),
    selectTier({ tools: ['Workflow'] }),
    selectTier({ tools: ['start_session', 'SendMessage'] }),
    selectTier({ claudeCli: true }),
    selectTier({}),
  ]) {
    assert.equal(Object.hasOwn(r, 'reprobe'), false)
  }
})

// ---- Tier 2b: Code Mode coordinator subagent running Method B (item 0a68c15f) ----

const BRIEF_DOC = join(HERE, '..', '..', 'skills', '_shared', 'coordinator-tiers.md')
const DIRECTOR_SKILL = join(HERE, '..', '..', 'skills', 'director', 'SKILL.md')
const NL = String.fromCharCode(10)
const T2B_PROMPT_S1_T1 = 'Orchestrate S1 --method B at tier 2b as coordinator:T1.'

test('2b selectTier: REPL and Agent selects 2b, also with a claude CLI; Workflow and tier 1 still win', () => {
  assert.deepEqual(selectTier({ tools: ['REPL', 'Agent'] }), { tier: '2b', warning: null })
  assert.equal(selectTier({ tools: ['REPL', 'Agent'], claudeCli: true }).tier, '2b')
  assert.equal(selectTier({ tools: ['REPL', 'Agent', 'Workflow'] }).tier, 2)
  assert.equal(selectTier({ tools: ['REPL', 'Agent', 'start_session', 'SendMessage'] }).tier, 1)
  assert.equal(selectTier({ tools: ['mcp__x__REPL', 'mcp__y__Agent'] }).tier, '2b')
})

test('2b selectTier: Agent alone, REPL alone, lowercase repl and REPL+Poll are not 2b', () => {
  for (const tools of [['Agent'], ['REPL'], ['repl', 'Agent'], ['REPL', 'Poll'], ['REPL', 'agent']]) {
    assert.notEqual(selectTier({ tools }).tier, '2b', JSON.stringify(tools))
  }
  assert.equal(selectTier({ tools: ['Agent'], claudeCli: true }).tier, 3)
})

test('S3: 2b launchProfile shape is the frozen Agent call to the orchestrator agent type and has no background key', () => {
  const c = forClass('orchestrator')
  const p = launchProfile('2b', { scope: 'd5592535-d78a-4881-adec-3923ba455b95' })
  assert.deepEqual(Object.keys(p), ['tier', 'agent', 'method', 'reportTo', 'messaging'])
  assert.equal(p.tier, '2b')
  assert.equal(p.method, 'B')
  assert.equal(p.reportTo, 'main')
  assert.equal(p.messaging, 'SendMessage')
  assert.deepEqual(Object.keys(p.agent), ['description', 'subagent_type', 'model', 'effort', 'prompt'])
  assert.equal(p.agent.description, 'coordinator:d5592535')
  assert.equal(p.agent.subagent_type, 'task-orchestrator:orchestrator')
  assert.equal(p.agent.model, c.model)
  assert.equal(p.agent.effort, c.effort)
  assert.equal(JSON.stringify(p).includes('run_in_background'), false)
  assert.equal(JSON.stringify(p).includes('isolation'), false)
})

test('S3: the 2b prompt is the one tier-2b line: no newline, no backtick, no altitude flag, no rule text', () => {
  const prompt = launchProfile('2b', { scope: 'S1', target: 'T1' }).agent.prompt
  assert.equal(prompt, T2B_PROMPT_S1_T1)
  assert.equal(prompt.split(NL).length, 1)
  assert.equal(prompt.includes(String.fromCharCode(96)), false)
  assert.equal(prompt.includes('--altitude-safe'), false)
  for (const gone of ['protocol.orchestrator', 'ORCHESTRATOR RULES', 'REPL script limit', 'COORDINATOR_LABEL']) {
    assert.equal(prompt.includes(gone), false, gone)
  }
})

test('S4: tier 2b derives the target as tier 2 does ("a-b-c" gives abc, "x,y" gives x) and the label reaches the prompt', () => {
  assert.equal(launchProfile('2b', { scope: 'a-b-c' }).agent.prompt, 'Orchestrate a-b-c --method B at tier 2b as coordinator:abc.')
  assert.equal(launchProfile('2b', { scope: 'x,y' }).agent.prompt, 'Orchestrate x,y --method B at tier 2b as coordinator:x.')
  assert.equal(launchProfile('2b', { scope: 'abcdef12', target: 'mine' }).agent.prompt, 'Orchestrate abcdef12 --method B at tier 2b as coordinator:mine.')
})

test('2b launchProfile: scope missing or empty throws naming scope; target derivation; overrides', () => {
  for (const o of [undefined, {}, { scope: '' }, { scope: '  ' }, { scope: 5 }, { target: 'x' }]) {
    assert.throws(() => launchProfile('2b', o), /scope/)
  }
  assert.equal(launchProfile('2b', { scope: 'abcdef12-3456 more words' }).agent.description, 'coordinator:abcdef12')
  assert.equal(launchProfile('2b', { scope: 'a-b-c' }).agent.description, 'coordinator:abc')
  assert.equal(launchProfile('2b', { scope: 'x,y' }).agent.description, 'coordinator:x')
  assert.equal(launchProfile('2b', { scope: 'abcdef12', target: 'mine' }).agent.description, 'coordinator:mine')
  const o = launchProfile('2b', { scope: 's', model: 'sonnet', effort: 'low' }).agent
  assert.equal(o.model, 'sonnet')
  assert.equal(o.effort, 'low')
})

test('2b launchProfile: 2B, b, 2.5, "3" and undefined throw with the new expected list', () => {
  for (const t of ['2B', 'b', 2.5, '3', undefined]) {
    assert.throws(() => launchProfile(t, { scope: 's' }), /expected 1, 2, 2b, 3 or 4/, String(t))
  }
})

test('2b CLI: profile --tier 2b --scope prints the launchProfile JSON; --target is honoured', () => {
  const scope = 'd5592535-d78a-4881-adec-3923ba455b95'
  const r = cli(['profile', '--tier', '2b', '--scope', scope])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(JSON.parse(r.stdout), launchProfile('2b', { scope }))
  const t = cli(['profile', '--tier', '2b', '--scope', scope, '--target', 'abc', '--model', 'sonnet'])
  assert.equal(t.status, 0, t.stderr)
  const j = JSON.parse(t.stdout)
  assert.equal(j.agent.description, 'coordinator:abc')
  assert.equal(j.agent.model, 'sonnet')
})

test('2b CLI: without --scope exits non-zero with empty stdout; a tier of 2B fails', () => {
  const r = cli(['profile', '--tier', '2b'])
  assert.notEqual(r.status, 0)
  assert.equal(r.stdout, '')
  const b = cli(['profile', '--tier', '2B', '--scope', 's'])
  assert.notEqual(b.status, 0)
  assert.equal(b.stdout, '')
})

test('S9: coordinator-tiers.md quotes both tier lines, names the agent type, keeps the launch gate and drops the 2b brief and the reporting bullet', () => {
  const doc = readFileSync(BRIEF_DOC, 'utf8')
  const t2 = launchProfile(2, { scope: '<scope>', target: '<target-short>' }).agent.prompt
  const t2b = launchProfile('2b', { scope: '<scope>', target: '<target-short>' }).agent.prompt
  assert.equal(t2, 'Orchestrate <scope> --altitude-safe --method A at tier 2 as coordinator:<target-short>.')
  assert.equal(t2b, 'Orchestrate <scope> --method B at tier 2b as coordinator:<target-short>.')
  assert.ok(doc.includes(t2), 'the tier 2 line is quoted verbatim')
  assert.ok(doc.includes(t2b), 'the tier 2b line is quoted verbatim')
  assert.match(doc, /^\| 2b \|/m)
  assert.match(readFileSync(DIRECTOR_SKILL, 'utf8'), /^\| 2b \|/m)
  for (const present of ['task-orchestrator:orchestrator', '**Launch gate.**', '`approved` or `stop`']) {
    assert.ok(doc.includes(present), `present: ${present}`)
  }
  for (const gone of ['### Tier 2b brief', 'read this brief first', 'The orchestrator saves that message', 'tokens/coordinator.token']) {
    assert.equal(doc.includes(gone), false, `gone: ${gone}`)
  }
  // Arbitration (test-manifest, ambiguity A1): the test-plan lists '**To whom.**' as gone, but task-scope AC5 says
  // that bullet is REPLACED BY A POINTER to protocol.orchestrator's claude section, so the label may stay. The
  // oracle used is AC5: the reporting contract is a pointer, not restated.
  const bullet = doc.split('\n').find((l) => l.startsWith('- **To whom.**'))
  assert.ok(bullet !== undefined, 'the To whom bullet exists')
  assert.ok(bullet.includes('protocol.orchestrator'), 'the To whom bullet is a pointer to protocol.orchestrator')
})

test('launchProfile tiers 2, 2b and 4 put the trimmed, whitespace-collapsed scope in a one-line prompt', () => {
  const scope = '  alpha\tbeta\ngamma  '
  const flags = { 2: '--altitude-safe --method A', '2b': '--method B', 4: '--method B' }
  for (const tier of [2, '2b', 4]) {
    const p = launchProfile(tier, { scope, target: 'tgt' })
    assert.equal(p.agent.prompt, `Orchestrate alpha beta gamma ${flags[tier]} at tier ${tier} as coordinator:tgt.`)
    assert.equal(p.agent.description, 'coordinator:tgt')
  }
})

test('launchProfile derives the target from a messy scope when no target is given, and the prompt is the collapsed one', () => {
  const p = launchProfile(2, { scope: '  alpha\tbeta\n gamma ' })
  assert.equal(p.agent.prompt, 'Orchestrate alpha beta gamma --altitude-safe --method A at tier 2 as coordinator:alpha.')
  assert.equal(p.agent.description, 'coordinator:alpha')
})

test('S9 (AC5): the doc tells the director about a stale plugin cache and that tiers 2 and 2b need --scope', () => {
  const doc = readFileSync(BRIEF_DOC, 'utf8')
  assert.match(doc, /unknown agent type/i, 'D-h names the failure')
  assert.match(doc, /refresh/i, 'D-h tells the director to ask for a refresh')
  assert.match(doc, /--scope/, 'the CLI line names --scope')
})

test('2b launch gate: the director skill and run-wave SKILL.md state the tier-2b line and the approved or stop answers', () => {
  const line1 = 'Orchestrate <scope> --method B at tier 2b as coordinator:<target-short>.'
  const director = readFileSync(DIRECTOR_SKILL, 'utf8')
  assert.ok(director.includes(line1), 'director skill row 2b names the one-line Agent prompt')
  assert.ok(/Tier 2b: the `planned` report you woke on\s+is answered with `approved` or `stop`/.test(director), 'Waking up names approved and stop')
  const runWave = readFileSync(join(dirname(DIRECTOR_SKILL), '..', 'run-wave', 'SKILL.md'), 'utf8')
  assert.ok(!runWave.includes('never the tier-2 `planned` wait'), 'the old no-wait sentence is gone')
  assert.ok(runWave.includes(line1) && runWave.includes('`approved` or `stop`'))
  assert.equal(runWave.includes('Tier 2b brief'), false, 'S10: run-wave no longer sends the orchestrator to a Tier 2b brief')
  const doc = readFileSync(BRIEF_DOC, 'utf8')
  assert.ok(doc.includes('**Launch gate.**') && doc.includes('`approved` or `stop`'))
})

test('batch carrying: post-run.md holds Carrying out a batch (tokenOut, the --result entry shape), SKILL.md and the orchestrator agent name it', () => {
  const runWaveDir = join(dirname(DIRECTOR_SKILL), '..', 'run-wave')
  const postRun = readFileSync(join(runWaveDir, 'references', 'post-run.md'), 'utf8')
  const at = postRun.indexOf('**Carrying out a batch.**')
  assert.ok(at !== -1, 'post-run.md has the bold paragraph')
  const para = postRun.slice(at, postRun.indexOf('---', at))
  assert.ok(para.includes('tokenOut'), 'the paragraph says how to apply tokenOut')
  assert.ok(para.includes('{id, ok, error?}'), 'the paragraph says the --result entry shape')
  assert.ok(postRun.indexOf('## Step 0') > at, 'the paragraph sits before the first step heading')
  assert.ok(readFileSync(join(runWaveDir, 'SKILL.md'), 'utf8').includes('**Carrying out a batch**'))
  assert.ok(readFileSync(join(HERE, '..', '..', 'agents', 'orchestrator.md'), 'utf8').includes('**Carrying out a batch**'))
})
