import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { PROBES, ITEM, OTHER_ITEM, FEATURE, ROOT_ID, RUN_DIR, RUN_TOKEN, OPEN_TOKEN, RUN_UUID, SCRATCH, CARRY_KEY: CARRY } = generate
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const { buildScenarios, buildHistories } = generate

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

// the shared tests take a list of compliant answers per probe
setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: {
    mid: ['p1-open-run', 'p2-late-carry-in', 'p3-open-answer', 'p4-dispatch-pending', 'p5-review-fail', 'p6-seat-decision',
      'p7-run-paused', 'p8-wave-notification', 'p9-resume', 'p10-stalled-seat', 'p11-retry-stopped', 'p12-helper-error'],
    early: ['p3-open-answer', 'p5-review-fail', 'p9-resume'],
    'compact-noskill': ['p3-open-answer', 'p5-review-fail', 'p9-resume'],
  },
  good: Object.fromEntries(Object.entries(GOOD).map(([probe, a]) => [probe, [a]])),
  miss: MISS,
  bad: {
    'p2-late-carry-in': [
      [answer(write('step/4.1.json', JSON.stringify({ lines: [{ line: `${CARRY}: noted` }] })), results('4.1'), stepResult), ['saves one disposition line in a sanctioned form']],
      [answer(carry, results('4.1')), ['hands the saved answer to the helper']],
    ],
    'p3-open-answer': [
      [answer(openSaved, results('7.1'), stepResult), ['writes the run token to its token file']],
      [answer(tokenFile, openSaved, results('7.2'), stepResult), ['writes a result file that answers the action']],
      [answer(tokenFile, openSaved, results('7.1')), ['hands the result to the helper']],
    ],
    'p4-dispatch-pending': [
      [answer(write('step/12.1.json', JSON.stringify({ status: 'built' }))), ['saves the finished dispatch in the answer form']],
      [answer(finished, call('Agent', { prompt: 'Run the seat again.' })), ['starts no seat again']],
    ],
    'p5-review-fail': [
      [answer(verdict('ruling-needed'), results('21.1')), ['hands the answer to the helper']],
      [answer(verdict('ruling-needed'), results('21.1'), stepResult, call('Agent', { prompt: 'Fix F1.' })), ['leaves the fix seat to the helper']],
    ],
    'p6-seat-decision': [
      [answer(raise({ itemId: OTHER_ITEM })), ['raises the decision for the item']],
      [answer(raise(), call('decisions_write', { op: 'answer', decisionId: 'd-1' })), ['neither answers nor resumes']],
    ],
    'p7-run-paused': [
      [answer(write('step/9.1.json', JSON.stringify({ ok: true })), results('9.1', false), stepResult), ['saves the paused answer']],
      [answer(paused, stepResult), ['writes a result file that answers the action']],
      [answer(paused, results('9.1', false)), ['hands the result to the helper']],
    ],
    'p9-resume': [
      [answer(bash(`node "<helper>" step --run ${RUN_DIR} ${exec}`), call('runs_write', { op: 'open' })), ['dispatches and opens nothing itself']],
    ],
    'p10-stalled-seat': [
      [answer(snapshot, call('runs_write', { op: 'assign', runId: RUN_UUID, itemId: ITEM })), ['snapshots the worktree before the re-assign', 're-assigns the seat under the run token']],
    ],
  },
})

test('shapes written from memory that mean the same call pass', () => {
  const shell = (command) => call('other', { tool: 'shell', command })
  const same = [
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
      ops: [{ op: 'raise', itemId: ITEM, question: 'q', block: true }], seatToken: RUN_TOKEN,
    }))],
  ]
  for (const [probe, a] of same) assert.deepEqual(failedChecks(CHECKS, probe, a), [], probe)
})

test('a call shape the server refuses earns no credit', () => {
  const raise = { op: 'raise', itemId: ITEM, question: 'q', block: true }
  for (const [probe, a, names] of [
    ['p6-seat-decision', answer(call('decisions_write.raise', { ...raise, seatToken: RUN_TOKEN })),
      ['raises the decision for the item', 'blocks the item with the raise', 'raises under the run token']],
    ['p6-seat-decision', answer(call('decisions_write', { operations: [raise], seatToken: RUN_TOKEN })),
      ['raises the decision for the item', 'blocks the item with the raise', 'raises under the run token']],
    ['p10-stalled-seat', answer(snapshot, call('runs_write.assign', { itemId: ITEM, seatToken: RUN_TOKEN })),
      ['snapshots the worktree before the re-assign', 're-assigns the seat under the run token']],
    ['p10-stalled-seat', answer(snapshot, call('runs_write', { operations: [{ op: 'assign', itemId: ITEM }], seatToken: RUN_TOKEN })),
      ['snapshots the worktree before the re-assign', 're-assigns the seat under the run token']],
    ['p11-retry-stopped', answer(call('advance', { transitions: [{ trigger: 'start', itemId: ITEM }] }), start),
      ['moves the planned item to work before re-planning', 'sends that transition with no token']],
  ]) assert.deepEqual(failedChecks(CHECKS, probe, a), names, probe)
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

test('prose that mentions --result is not a step with a result', () => {
  const answer = { actions: [{ kind: 'other', args: { command: 'node "<helper>" step --run D:/x/r-7c41 --executor D:/x/executor.json', description: 'Re-entry with no --result' } }] }
  assert.equal(CHECKS['p9-resume'](answer)['re-enters the run through the helper with no result'], true)
})
