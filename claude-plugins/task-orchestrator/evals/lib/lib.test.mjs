import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { answerText, calls, failedChecks, gradeRun, isMessage, isTransition, readRuns, summarize } from './grade.mjs'
import { buildScenarios, buildHistories } from './scenarios.mjs'
import { body, is } from './fields.mjs'
import { transportReason } from '../director/run-evals.mjs'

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
