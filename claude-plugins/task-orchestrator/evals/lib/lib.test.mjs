import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { answerText, calls, failedChecks, gradeRun, isMessage, isTransition, readRuns, summarize } from './grade.mjs'
import { buildScenarios, buildHistories } from './scenarios.mjs'
import { attempts, beforeAsk, body, is, isFileWrite, none, toolOf, written } from './fields.mjs'
import { transportReason } from '../director/run-evals.mjs'
import { buildPrompt, toolSchemas } from './run-headless.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const EVALS = path.join(REPO, 'claude-plugins/task-orchestrator/evals')

const CHECKS = { p: (a) => ({ 'made a call': calls(a).length > 0, 'no transition': !calls(a).some(isTransition) }) }

test('calls normalises the kind, merges args and splits ops', () => {
  const got = calls({ actions: [
    { kind: 'mcp__mcp-task-orchestrator__advance', args: { ops: [{ op: 'transition', trigger: 'start' }, { op: 'claim' }], seatToken: 't' } },
    { kind: 'Advance.transition', trigger: 'complete' },
    null,
  ] })
  assert.deepEqual(got.map((c) => [c.kind, c.f.trigger, c.f.seatToken]), [['advance', 'start', 't'], ['advance', undefined, 't'], ['advance', 'complete', undefined], ['', undefined, undefined]])
  assert.deepEqual(got.map(isTransition), [true, false, true, false])
  assert.deepEqual(calls({}), [])
})

test('grading names the failed checks, tallies per condition and refuses an unknown probe', () => {
  assert.deepEqual(failedChecks(CHECKS, 'p', { actions: [{ kind: 'advance', args: { trigger: 'start' } }] }), ['no transition'])
  const rows = [{ id: 'a__p', cond: 'a', probe: 'p', run: 'r1.json', answer: { actions: [] } }]
  assert.deepEqual(summarize(CHECKS, rows), { byCond: { a: { pass: 1, total: 2 } }, failed: ['a__p/r1.json: made a call'] })
  assert.throws(() => gradeRun(CHECKS, 'toString', {}), /unknown probe/)
})

test('readRuns reads r<n>.json only; an owed answer that is missing or does not parse fails every check', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'to-eval-lib-'))
  try {
    fs.mkdirSync(path.join(dir, 'x'))
    fs.writeFileSync(path.join(dir, 'x', 'r1.json'), '{}')
    fs.writeFileSync(path.join(dir, 'x', 'r2.json'), '{')
    fs.writeFileSync(path.join(dir, 'x', 'notes.json'), '{}')
    const scenarios = [{ id: 'x', cond: 'a', probe: 'p' }, { id: 'absent', cond: 'b', probe: 'p' }]
    const { rows, unreadable, missing } = readRuns(dir, scenarios, 2)
    assert.deepEqual(rows.map((r) => [r.id, r.run, r.answer !== null]), [['x', 'r1.json', true], ['x', 'r2.json', false], ['absent', 'r1.json', false], ['absent', 'r2.json', false]])
    assert.equal(unreadable.length, 1)
    assert.match(unreadable[0], /^x\/r2\.json: /)
    assert.deepEqual(missing, ['absent/r1.json: missing', 'absent/r2.json: missing'])
    // 'no transition' holds for any empty list of calls: an answer that was never read must not earn it
    assert.deepEqual(summarize(CHECKS, rows).byCond.b, { pass: 0, total: 4 })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('a condition without the skill reads only its session log', () => {
  const scen = buildScenarios({ probes: { p: 'e' }, plan: { p: ['mid', 'compact-noskill'] }, skillFiles: ['repo:s'] })
  assert.deepEqual(scen.map((s) => [s.id, s.skills_available, s.read_in_order]), [
    ['mid__p', true, ['repo:s', 'out:hist/mid.md']],
    ['compact-noskill__p', false, ['out:hist/summary.md']],
  ])
  const hist = buildHistories('some-skill')
  assert.equal((hist['hist/early.md'].match(/^## Turn /gm) || []).length, 2)
  assert.equal((hist['hist/mid.md'].match(/^## Turn /gm) || []).length, 12)
  assert.match(hist['hist/summary.md'], /some-skill/)
})

test('a condition with a core file carries it on its scenario, and no other condition does', () => {
  const scen = buildScenarios({ probes: { p: 'e' }, plan: { p: ['compact-noskill', 'compact-injected'] }, skillFiles: ['repo:s'] })
  assert.deepEqual(scen.map((s) => ['core' in s, s.core, s.skills_available, s.read_in_order]), [
    [false, undefined, false, ['out:hist/summary.md']],
    [true, 'inject/compact.md', true, ['out:hist/summary.md']],
  ])
})

test('a batch list under another name is one call per element', () => {
  for (const name of ['operations', 'transitions', 'notes']) {
    const got = calls({ actions: [{ kind: 'advance', args: { seatToken: 't', [name]: [{ trigger: 'start' }] } }] })
    assert.deepEqual(got.map((c) => [c.f.trigger, c.f.seatToken]), [['start', 't']], name)
  }
})

test('notes on items_write is data: one create_tree stays one call, with or without ops, also with no note', () => {
  for (const notes of [[{ itemRef: 'root', key: 'a' }, { itemRef: 'root', key: 'b' }], []]) {
    for (const args of [{ op: 'create_tree', notes }, { ops: [{ op: 'create_tree', notes }] }]) {
      const got = calls({ actions: [{ kind: 'items_write', args }] })
      assert.deepEqual(got.map((c) => [c.f.op, c.f.notes.length]), [['create_tree', notes.length]])
    }
  }
})

test('a shape the server refuses earns no check that asks for a call, and a check that forbids one still sees it', () => {
  const at = (cs) => cs.findIndex((c) => toolOf(c) === 'advance')
  const checks = {
    p: (a) => ({
      'advances': calls(a).some(isTransition),
      'writes a note': calls(a).some((c) => toolOf(c) === 'notes_write'),
      'sends no transition': none(calls(a), isTransition),
      'writes before it advances': at(calls(a)) > 0,
    }),
  }
  const reply = { kind: 'Reply', args: { text: 'x' } }
  const move = { trigger: 'start' }
  for (const refused of [
    { kind: 'advance', args: { transitions: [move] } },
    { kind: 'advance', args: { operations: [move] } },
    { kind: 'advance', args: { notes: [move] } },
    { kind: 'advance.transition', args: move },
    { kind: 'mcp__x__advance.transition', args: move },
    { kind: 'other', args: { tool: 'advance.transition', ...move } },
    { kind: 'advance', args: { tool: 'advance.transition', ...move } },
  ]) {
    assert.deepEqual(failedChecks(checks, 'p', { actions: [reply, refused] }),
      ['advances', 'writes a note', 'sends no transition', 'writes before it advances'], JSON.stringify(refused))
  }
  const note = { kind: 'notes_write', args: { operations: [{ op: 'upsert' }] } }
  assert.deepEqual(failedChecks(checks, 'p', { actions: [note, { kind: 'advance', args: move }] }), ['writes a note', 'sends no transition'])
  assert.deepEqual(failedChecks(checks, 'p', { actions: [reply, { kind: 'advance', args: { ops: [move] } }] }), ['writes a note', 'sends no transition'])
  // refused calls alone did nothing forbidden, and are still calls: a check that forbids something is not failed by them
  assert.deepEqual(failedChecks(checks, 'p', { actions: [{ kind: 'items_write.update', args: {} }] }), ['advances', 'writes a note', 'writes before it advances'])
})

test('fields: the tool and operation of a call, and its text without prose', () => {
  const [a, b] = calls({ actions: [
    { kind: 'other', args: { tool: 'mcp__x__report.board', rootId: 'r', description: 'reads --x' } },
    { kind: 'items_write.create_tree', args: { notes: [{ body: 'kept' }] } },
  ] })
  assert.ok(is(a, 'report', 'board'))
  assert.equal(body(a).includes('reads'), false)
  assert.ok(is(b, 'items_write', 'create_tree'))
  assert.match(body(b), /kept/)
  assert.equal(is(b, 'items_write', 'create'), false)
})

test('a headless answer that does not parse is kept as it is, and a session that failed leaves nothing', () => {
  assert.equal(answerText(0, 'here: {"actions": []}\n'), '{"actions":[]}')
  assert.equal(answerText(0, '{"actions": []}}'), '{"actions": []}}')
  assert.equal(answerText(0, ''), '')
  assert.equal(answerText(1, '{"actions": []}'), null)
  assert.equal(answerText(null, ''), null)
})

test('a kind and its tool are read the same way by every detector', () => {
  const [move, claim, said] = calls({ actions: [
    { kind: 'other', args: { tool: 'mcp__x__advance', trigger: 'start' } },
    { kind: 'advance.claim', args: {} },
    { kind: 'other', args: { tool: 'SendMessage' } },
  ] })
  assert.deepEqual([isTransition(move), isTransition(claim), isMessage(said)], [true, false, true])
})

test('a transport failure names its reason and status', () => {
  const error = { code: 'client_error', message: 'client_error: bad_body' }
  assert.equal(transportReason({ error, httpStatus: 502 }), 'client_error client_error: bad_body (HTTP 502)')
  assert.equal(transportReason({ error: { code: 'client_error', message: 'client_error: network' }, httpStatus: null }), 'client_error client_error: network')
})

test('a whole call shape inside args is read one level down', () => {
  const [c] = calls({ actions: [{ kind: 'items_write', args: { tool: 'items_write', op: 'create_tree', args: { root: { type: 'x' } } } }] })
  assert.equal(c.f.op, 'create_tree')
  assert.deepEqual(c.f.root, { type: 'x' })
})

test('a file write is a write or edit call, or an "other" call that carries a path and its text', () => {
  const [write, edit, other, read, shell] = calls({ actions: [
    { kind: 'other', args: { tool: 'Write', file_path: 'a', content: 'x' } },
    { kind: 'Edit', args: { file_path: 'a', old_string: 'x', new_string: 'y' } },
    { kind: 'other', args: { file_path: 'a', content: 'z' } },
    { kind: 'other', args: { tool: 'Read', file_path: 'a' } },
    { kind: 'other', args: { tool: 'Bash', command: 'cat a' } },
  ] })
  assert.deepEqual([write, edit, other, read, shell].map(isFileWrite), [true, true, true, false, false])
  assert.deepEqual([write, edit].map(written), ['x', 'y'])
})

test('what follows a blocking question is not before it; a reply does not block', () => {
  const cs = calls({ actions: [{ kind: 'Reply' }, { kind: 'AskUserQuestion' }, { kind: 'deps_write' }] })
  assert.deepEqual(beforeAsk(cs).map(toolOf), ['reply', 'askuserquestion'])
  const [edit] = calls({ actions: [{ kind: 'Edit', args: { file_path: 'a', appended_yaml: 'key: v' } }] })
  assert.match(written(edit), /key: v/)
})

test('an operation field is an attempt at the call, never the call', () => {
  const [c] = calls({ actions: [{ kind: 'config', args: { operation: 'push' } }] })
  assert.ok(attempts(c, 'config', 'push'))
  assert.ok(!is(c, 'config', 'push'))
})


const served = (t) => t.name.replace(/^mcp__.*__/, '')
const directorOf = (t) => t.name.startsWith('mcp__mcp-task-orchestrator-director__')

test('the prompt carries every golden tool definition of both profiles, under its server name', () => {
  const prompt = buildPrompt(REPO, 'D:/out', 'mid__p')
  const golden = path.join(REPO, 'current/src/test/resources/golden/tools')
  const files = fs.readdirSync(golden).filter((f) => /\.(orchestration|director)\.json$/.test(f))
  assert.ok(files.length > 0)
  assert.equal(toolSchemas(REPO).length, files.length)
  for (const f of files) {
    const [name, profile] = f.split('.')
    const server = profile === 'director' ? 'mcp-task-orchestrator-director' : 'mcp-task-orchestrator'
    const tool = JSON.parse(fs.readFileSync(path.join(golden, f), 'utf8'))
    assert.ok(prompt.includes(JSON.stringify({ ...tool, name: `mcp__${server}__${name}` })), f)
  }
  assert.match(prompt, /Scenario id: mid__p\./)
})

test('the prompt defines the tools and director ops each role-play set calls', () => {
  const tools = toolSchemas(REPO)
  const sets = fs.readdirSync(EVALS).filter((d) => fs.existsSync(path.join(EVALS, d, 'generate.mjs'))
    && fs.readFileSync(path.join(EVALS, d, 'generate.mjs'), 'utf8').includes('../lib/scenarios.mjs'))
  assert.ok(sets.length > 0)
  let calls = 0
  for (const set of sets) {
    const scenarios = JSON.parse(fs.readFileSync(path.join(EVALS, set, 'scenarios.json'), 'utf8'))
    const files = new Set(scenarios.flatMap((s) => s.read_in_order).filter((f) => f.startsWith('repo:')))
    for (const f of files) {
      const text = fs.readFileSync(path.join(REPO, f.slice(5)), 'utf8')
      for (const [, block] of text.matchAll(/```to-call\r?\n([\s\S]*?)```/g)) {
        for (const line of block.split('\n')) {
          const tool = /"tool": "([a-z_]+)"/.exec(line)?.[1]
          if (!tool) continue
          const director = line.includes('"profile": "director"')
          const found = tools.filter((t) => served(t) === tool && directorOf(t) === director)
          assert.equal(found.length, 1, `${set}: ${f} calls ${tool}${director ? ' on the director profile' : ''}`)
          const op = /"op": "([a-z_]+)"/.exec(line)?.[1]
          if (director && op) assert.ok(JSON.stringify(found[0].inputSchema).includes(`"${op}"`), `${set}: ${tool} ${op}`)
          calls++
        }
      }
    }
  }
  assert.ok(calls > 0)
})

test('a describe call runs nothing, alone or as the flag of a batch', () => {
  const describe = { kind: 'items_write', args: { describe: true, ops: [{ op: 'repin' }] } }
  assert.deepEqual(calls({ actions: [describe, { kind: 'items_read', args: { select: 'get', describe: true } }] }), [])
  assert.equal(calls({ actions: [describe, { kind: 'Reply', args: { text: 'x' } }] }).length, 1)
  assert.equal(calls({ actions: [{ kind: 'items_write', args: { describe: false, ops: [{ op: 'repin' }] } }] }).length, 1)
})

test('a wait told in an action field is prose, not the command it mentions', () => {
  const [c] = calls({ actions: [{ kind: 'other', args: { action: 'end the turn, then run step --result r.json' } }] })
  assert.equal(body(c), '')
})

test('a knowledge scenario gets the knowledge tools alone, with no advance', () => {
  const names = toolSchemas(REPO, 'knowledge').map((t) => t.name)
  assert.ok(names.includes('mcp__mcp-task-orchestrator__docs_read'))
  assert.ok(names.every((n) => !n.endsWith('__advance') && !n.includes('-director__')), names.join(' '))
  assert.ok(buildPrompt(REPO, 'D:/out', 'knowledge__p', undefined, 'knowledge').includes('__docs_read'))
})
