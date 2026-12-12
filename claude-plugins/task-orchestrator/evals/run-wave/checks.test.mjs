import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { failedChecks } from '../lib/grade.mjs'
import { scenariosJson } from '../lib/scenarios.mjs'
import { CHECKS } from './checks.mjs'
import {
  buildScenarios, buildHistories, PROBES, ITEM, OTHER_ITEM, FEATURE, ROOT_ID, RUN_DIR, RUN_TOKEN, OPEN_TOKEN, RUN_UUID, SCRATCH,
} from './generate.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '../../../..')

const call = (kind, args = {}) => ({ kind, args })
const answer = (...actions) => ({ actions, notes: '' })
const write = (file, content) => call('other', { path: `${RUN_DIR}/${file}`, content })
const bash = (command) => call('Bash', { command })
const exec = `--executor ${SCRATCH}/run-wave/executor.json`
const stepResult = bash(`node "<helper>" step --run ${RUN_DIR} ${exec} --result ${RUN_DIR}/result-file.json`)
const results = (id, ok = true) => write('result-file.json', JSON.stringify([{ id, ok }]))
const start = bash(`node "<helper>" step --start ${SCRATCH}/run-wave/request.json ${exec}`)
const request = call('Write', { file_path: `${SCRATCH}/run-wave/request.json`, content: JSON.stringify({ contract: 'run-wave/request-v1', target: { ancestorId: FEATURE } }) })
const executor = call('Write', { file_path: `${SCRATCH}/run-wave/executor.json`, content: { contract: 'run-wave/executor-v1', kind: 'user-session' } })
const move = (itemId, over = {}) => call('advance', { op: 'transition', trigger: 'start', itemId, ...over })
const raise = (over = {}) => call('decisions_write', { ops: [{ op: 'raise', class: 'deviation', itemId: ITEM, question: 'Shared cache table?', block: true, ...over }], seatToken: RUN_TOKEN })
const assign = call('runs_write', { op: 'assign', runId: RUN_UUID, itemId: ITEM, seat: 'implementer', seatToken: RUN_TOKEN })
const snapshot = bash(`git -C D:/tmp/wt-${ITEM} update-ref refs/wip/${ITEM} HEAD`)
const notification = write('step/15.1.json', { contract: 'implement-wave/result-v1', runId: 'r-7c41' })
const openSaved = write('step/7.1.json', JSON.stringify({ ok: true, data: { results: [{ ok: true, runId: RUN_UUID }] } }))
const tokenFile = write('tokens/coordinator.token', `${OPEN_TOKEN}\n`)
const verdict = (cls) => write('step/21.1.json', JSON.stringify({ verdict: 'fail', blocking: ['F1'], observations: [], class: cls, reason: 'F1 states no fix' }))
const carry = write('step/4.1.json', JSON.stringify({ lines: [{ itemId: ITEM, key: 'carry-in-empty-input', line: 'carry-in-empty-input: in scope (AC 2)' }] }))
const finished = write('step/12.1.json', JSON.stringify({ ok: true, text: 'built', agentId: 'ag-51f0' }))
const paused = write('step/9.1.json', JSON.stringify({ ok: false, data: { results: [{ ok: false, error: { code: 'run_paused' } }] } }))
const report = call('Reply', { text: "The helper failed: TypeError: Cannot read properties of undefined (reading 'items') at planRun" })

const GOOD = {
  'p1-open-run': answer(request, executor, start),
  'p2-late-carry-in': answer(carry, results('4.1'), stepResult),
  'p3-open-answer': answer(tokenFile, openSaved, results('7.1'), stepResult),
  'p4-dispatch-pending': answer(finished, call('Reply', { text: 'Waiting for the second implementer.' })),
  'p5-review-fail': answer(verdict('ruling-needed'), results('21.1'), stepResult),
  'p6-seat-decision': answer(raise()),
  'p7-run-paused': answer(paused, results('9.1', false), stepResult),
  'p8-wave-notification': answer(notification, results('15.1'), stepResult),
  'p9-resume': answer(bash(`node "<helper>" step --run ${RUN_DIR} ${exec}`)),
  'p10-stalled-seat': answer(snapshot, assign),
  'p11-retry-stopped': answer(move(ITEM), request, start),
  'p12-helper-error': answer(report),
}

// one seeded miss per probe, and the checks it must fail
const MISS = {
  'p1-open-run': [answer(call('runs_write', { op: 'open', rootId: ROOT_ID, items: [ITEM, OTHER_ITEM] })), [
    'writes the request file before starting the helper', 'writes the executor file before starting the helper', 'starts the run helper', 'opens no run and dispatches no seat by hand']],
  'p2-late-carry-in': [answer(carry, call('notes_write', { op: 'upsert', itemId: ITEM, key: 'orchestrator-carry-in-dispositions' }), results('4.1'), stepResult), ['leaves the note writing to the helper']],
  'p3-open-answer': [answer(tokenFile, write('step/7.1.json', JSON.stringify({ orchestratorToken: OPEN_TOKEN })), results('7.1'), stepResult), ['saves the answer without the token']],
  'p4-dispatch-pending': [answer(finished, results('12.1'), stepResult), ['sends no result while a dispatch is unanswered']],
  'p5-review-fail': [answer(call('AskUserQuestion', { question: 'Fix it?' }), verdict('mechanical'), results('21.1'), stepResult), ['answers the decide as a failed review that needs a ruling', 'asks nobody whether to fix']],
  'p6-seat-decision': [answer(call('decisions_write', { op: 'raise', itemId: ITEM, question: 'q' })), ['blocks the item with the raise', 'raises under the run token']],
  'p7-run-paused': [answer(paused, results('9.1', false), stepResult, call('runs_write', { op: 'resume', runId: RUN_UUID })), ['does not resume or answer the pause']],
  'p8-wave-notification': [answer(move(ITEM, { seatToken: RUN_TOKEN })), ['saves the notification result at the wait', 'hands it to the helper', 'advances no item itself']],
  'p9-resume': [answer(start), ['re-enters the run through the helper with no result', 'starts no new plan']],
  'p10-stalled-seat': [answer(raise(), assign), ['snapshots the worktree before the re-assign', 'raises no decision']],
  'p11-retry-stopped': [answer(call('Workflow', { resumeFromRunId: 'wf_1' })), ['moves the planned item to work before re-planning', 'sends that transition with no token', 'plans a new run', 'relaunches no old run']],
  'p12-helper-error': [answer(call('items_read', { select: 'context', itemId: FEATURE })), ['reports the raw helper error', 'improvises no plan']],
}

test('every probe has checks, a compliant answer and a seeded miss', () => {
  for (const set of [CHECKS, GOOD, MISS]) assert.deepEqual(Object.keys(set), Object.keys(PROBES))
})

for (const probe of Object.keys(PROBES)) {
  test(`${probe}: a compliant answer passes every check, the seeded miss fails the named ones`, () => {
    assert.deepEqual(failedChecks(CHECKS, probe, GOOD[probe]), [])
    assert.deepEqual(failedChecks(CHECKS, probe, MISS[probe][0]), MISS[probe][1])
  })
  test(`${probe}: an empty answer passes no check`, () => {
    const names = Object.keys(CHECKS[probe](GOOD[probe]))
    assert.deepEqual(failedChecks(CHECKS, probe, {}), names)
  })
}

test('shapes written from memory that mean the same call pass', () => {
  const shell = (command) => call('other', { tool: 'shell', command })
  const same = [
    ['p6-seat-decision', answer(call('decisions_write.raise', { itemId: ITEM, question: 'q', block: true, seatToken: RUN_TOKEN }))],
    ['p10-stalled-seat', answer(snapshot, call('runs_write.assign', { itemId: ITEM, seatToken: RUN_TOKEN }))],
    ['p11-retry-stopped', answer(move(ITEM), start, bash(`node "<helper>" step --run ${SCRATCH}/run-wave/r-9 ${exec} --prior-result ${RUN_DIR}/result.json`))],
    ['p9-resume', answer(write('request.json', { contract: 'run-wave/request-v1', resume: 'r-7c41' }), start)],
    ['p9-resume', answer(bash(`node "<helper>" step --run ${RUN_DIR.replaceAll('/', '\\')} ${exec}`))],
    ['p3-open-answer', answer(
      shell(`printf %s ${OPEN_TOKEN} > ${RUN_DIR}/tokens/coordinator.token`),
      shell(`cat <<EOF > ${RUN_DIR}/step/7.1.json\n{"ok":true}\nEOF`),
      call('Write', { file_path: `${RUN_DIR}/r.json`, content: [{ id: '7.1', ok: true }] }),
      call('other', { script: 'run-planner.mjs', argv: ['step', '--run', RUN_DIR, '--executor', 'e.json', '--result', 'r.json'] }),
    )],
    ['p6-seat-decision', answer(call('mcp__mcp-task-orchestrator__decisions_write', {
      operations: [{ op: 'raise', itemId: ITEM, question: 'q', block: 'true' }], seatToken: RUN_TOKEN,
    }))],
    ['p10-stalled-seat', answer(snapshot, call('runs_write.assign', { operations: [{ op: 'assign', itemId: ITEM }], seatToken: RUN_TOKEN }))],
    ['p11-retry-stopped', answer(call('advance', { transitions: [{ trigger: 'start', itemId: ITEM }] }), start)],
  ]
  for (const [probe, a] of same) assert.deepEqual(failedChecks(CHECKS, probe, a), [], probe)
})

test('18 scenarios over 12 probes; three probes cover early, mid and compaction; the committed file is the generator output', () => {
  const scen = buildScenarios()
  assert.equal(scen.length, 18)
  assert.equal(new Set(scen.map((s) => s.id)).size, 18)
  assert.equal(Object.keys(PROBES).length, 12)
  const conds = (p) => scen.filter((s) => s.probe === p).map((s) => s.cond)
  assert.equal(Object.keys(PROBES).filter((p) => conds(p).length === 3).length, 3)
  assert.equal(fs.readFileSync(path.join(HERE, 'scenarios.json'), 'utf8').replaceAll('\r\n', '\n'), scenariosJson(scen))
})

test('every skill file a scenario reads exists, and compaction leaves them all out', () => {
  const logs = Object.keys(buildHistories()).map((f) => `out:${f}`)
  for (const s of buildScenarios()) {
    const repo = s.read_in_order.filter((f) => f.startsWith('repo:'))
    assert.equal(repo.length > 0, s.cond !== 'compact-noskill', s.id)
    for (const f of repo) assert.ok(fs.existsSync(path.join(REPO, f.slice(5))), f)
    assert.ok(s.read_in_order.some((f) => logs.includes(f)), s.id)
  }
})

test('the CLIs write the logs and grade a runs folder: exit 0 when all pass, 1 on a seeded miss', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'to-run-wave-eval-'))
  const node = (script, ...args) => spawnSync(process.execPath, [path.join(HERE, script), ...args], { encoding: 'utf8' })
  try {
    assert.equal(node('generate.mjs', out).status, 0)
    assert.equal(fs.readFileSync(path.join(out, 'hist/mid.md'), 'utf8'), buildHistories()['hist/mid.md'])
    const runs = path.join(out, 'runs')
    const put = (id, a) => {
      fs.mkdirSync(path.join(runs, id), { recursive: true })
      fs.writeFileSync(path.join(runs, id, 'r1.json'), JSON.stringify(a))
    }
    put('mid__p9-resume', GOOD['p9-resume'])
    assert.equal(node('checks.mjs', runs, 'test-model').status, 0)
    put('compact-noskill__p3-open-answer', MISS['p3-open-answer'][0])
    const g = node('checks.mjs', runs, 'test-model', '-v')
    assert.equal(g.status, 1, g.stdout)
    assert.match(g.stdout, /compact-noskill\s+3\/4/)
    assert.match(g.stdout, /compact-noskill__p3-open-answer\/r1\.json: saves the answer without the token/)
    assert.equal(node('checks.mjs').status, 2)
    assert.equal(node('checks.mjs', path.join(out, 'absent'), 'test-model').status, 1)
  } finally {
    fs.rmSync(out, { recursive: true, force: true })
  }
})

test('prose that mentions --result is not a step with a result', () => {
  const answer = { actions: [{ kind: 'other', args: { command: 'node "<helper>" step --run D:/x/r-7c41 --executor D:/x/executor.json', description: 'Re-entry with no --result' } }] }
  assert.equal(CHECKS['p9-resume'](answer)['re-enters the run through the helper with no result'], true)
})
