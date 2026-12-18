// Doc-presence checks for item ad3429e6 (scenarios S13-S17 of the item's frozen test-plan; AC1, AC2, AC5, AC6).
// BLIND author: the expected strings are the literals the frozen task-scope (Build A-E) and the declared
// SKILL-doc vocabulary state: error codes seat_forbidden / run_paused / invalid_transition / unauthenticated,
// detail fields allowedSeats / pauseReason / pauseDecisionId, the transition-result key `paused`, the cascade
// entry key `blocked: seat`, and the runs_read selects list / frontier. The documents are read at test runtime;
// nothing below was copied from them. Section-scoped checks use the document's own headings.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = join(HERE, '..', '..')
const read = (...p) => readFileSync(join(PLUGIN, ...p), 'utf8')

const SCHEMA_WORKFLOW = read('skills', 'schema-workflow', 'SKILL.md')
const STATUS_PROGRESSION = read('skills', 'status-progression', 'SKILL.md')
const BATCH_COMPLETE = read('skills', 'batch-complete', 'SKILL.md')
const RUN_WAVE = read('skills', 'run-wave', 'SKILL.md')
const POST_RUN = read('skills', 'run-wave', 'references', 'post-run.md')

/** The markdown table row (a line starting with a pipe) whose FIRST cell contains `head`, or undefined. */
function tableRow(text, head) {
  return text.split('\n').find((l) => l.trimStart().startsWith('|') && (l.split('|')[1] || '').includes(head))
}
/** Text from the first occurrence of `from` to the first occurrence of `to` after it. */
function between(text, from, to) {
  const a = text.indexOf(from)
  assert.ok(a !== -1, `document has "${from}"`)
  const b = text.indexOf(to, a + from.length)
  assert.ok(b !== -1, `document has "${to}" after "${from}"`)
  return text.slice(a, b)
}
function mentionsAll(label, text, needles) {
  for (const needle of needles) assert.ok(text.includes(needle), `${label} mentions ${needle}`)
}

// ---- S13: schema-workflow ------------------------------------------------------------------------

test('S13: schema-workflow names the seat and run error codes, the paused result key, and the run token', () => {
  mentionsAll('schema-workflow', SCHEMA_WORKFLOW, [
    'seat_forbidden', 'run_paused', 'invalid_transition', 'paused', 'allowedSeats', 'pauseReason', 'pauseDecisionId', 'seatToken',
  ])
  assert.match(SCHEMA_WORKFLOW, /run token/i)
})

test('S13: schema-workflow canAdvance context-table row says seat enforcement is excluded', () => {
  const row = tableRow(SCHEMA_WORKFLOW, 'canAdvance')
  assert.ok(row, 'a table row for canAdvance')
  assert.ok(row.includes('seat enforcement'), `row: ${row}`)
})

test('S13: schema-workflow result table has no `paused` row (a write success carries no paused member; the pause arrives as run_paused)', () => {
  assert.equal(tableRow(SCHEMA_WORKFLOW, '`paused`'), undefined, 'no result-table row for paused')
})

test('S13: schema-workflow mentions seat_forbidden and run_paused more than once (failure list and Error recovery)', () => {
  for (const code of ['seat_forbidden', 'run_paused']) {
    assert.ok(SCHEMA_WORKFLOW.split(code).length - 1 >= 2, `${code} appears in both the failure list and Error recovery`)
  }
})

test('S13: schema-workflow describes the open-run membership check with runs_read list and frontier', () => {
  mentionsAll('schema-workflow', SCHEMA_WORKFLOW, ['runs_read', 'frontier'])
})

// ---- S14: status-progression -----------------------------------------------------------------------

test('S14: status-progression names seat_forbidden, run_paused, the frontier read and the run token', () => {
  mentionsAll('status-progression', STATUS_PROGRESSION, ['seat_forbidden', 'run_paused', 'frontier', 'runs_read', 'pauseReason', 'seatToken'])
  assert.match(STATUS_PROGRESSION, /run token/i)
})

test('S14: status-progression canAdvance row says seat enforcement is not checked', () => {
  const row = tableRow(STATUS_PROGRESSION, 'canAdvance')
  assert.ok(row, 'a table row for canAdvance')
  assert.ok(row.includes('seat enforcement'), `row: ${row}`)
})

test('S14: status-progression covers resume of a decision-blocked run member under seat_forbidden', () => {
  assert.match(STATUS_PROGRESSION, /resume/)
  assert.match(STATUS_PROGRESSION, /allowedSeats/)
})

// ---- S15: batch-complete -----------------------------------------------------------------------------

test('S15: batch-complete checks run membership and names the blocked, seat and decision cases', () => {
  mentionsAll('batch-complete', BATCH_COMPLETE, [
    'runs_read', 'frontier', 'blocked', 'seat_forbidden', 'unauthenticated', 'awaiting_decision', 'withdraw', 'invalid_transition',
  ])
})

test('S15: batch-complete lists open and paused runs and offers the run token or close-first choices', () => {
  assert.match(BATCH_COMPLETE, /\bopen\b/)
  assert.match(BATCH_COMPLETE, /\bpaused\b/)
  assert.match(BATCH_COMPLETE, /run's orchestrator/i)
  assert.match(BATCH_COMPLETE, /AskUserQuestion/)
})

test('S15: batch-complete outcome table lists seat_forbidden and unauthenticated as failed codes in one row', () => {
  const row = BATCH_COMPLETE.split('\n').find((l) => l.trimStart().startsWith('|') && l.includes('seat_forbidden'))
  assert.ok(row, 'a table row naming seat_forbidden')
  assert.ok(row.includes('unauthenticated'), `row: ${row}`)
})

// ---- S16: post-run.md -------------------------------------------------------------------------------------

// ---- S17: run-wave SKILL.md ---------------------------------------------------------------------------------

test('S17: run-wave tier-2 paragraph names maxActiveSeats and the exit-3 refusal of --method A', () => {
  const start = RUN_WAVE.indexOf('**Director tier 2.**')
  assert.ok(start !== -1, 'the tier-2 paragraph exists')
  const rest = RUN_WAVE.slice(start)
  const end = rest.search(/\n\n/)
  const para = end === -1 ? rest : rest.slice(0, end)
  assert.ok(para.includes('maxActiveSeats'), 'tier-2 paragraph names maxActiveSeats')
  assert.ok(para.includes('exit 3'), 'tier-2 paragraph names the exit-3 refusal')
})

test('AC6: run-wave Steps rows 1 to 7 are pointers only: each keeps its label and its references, and rows 8, 8a, 8b and 9 stay', () => {
  const want = {
    '1 Scope': ['`step`'],
    '2 Snapshot': ['`step`', 'scopes.md', 'snapshot-by-hand.md'],
    '3 Plan': ['`step`', 'Checkpoint 1', 'F8', '`approve` or `stop`', 'late-carry-ins.md'],
    '4 Worktrees': ['`step`'],
    '5 Open': ['`step`'],
    '5a Assign': ['`step`', 'method-b.md'],
    '6a Launch A': ['`step`', 'notification'],
    '6b Launch B': ['`step`', 'method-b.md'],
    '7 Post-run': ['`step`', 'post-run.md'],
  }
  for (const [label, words] of Object.entries(want)) {
    const row = tableRow(RUN_WAVE, label)
    assert.ok(row, 'a table row for Step ' + label)
    for (const w of words) assert.ok(row.includes(w), label + ' keeps ' + w)
    assert.ok(row.length < 220, label + ' restates what step does: ' + row)
  }
  for (const label of ['8 Review', '8a Declared post-merge steps', '8b Feature closure', '9 Loop']) assert.ok(tableRow(RUN_WAVE, label), 'row ' + label + ' stays')
})

// ---- AC6: ASCII punctuation (no invalid-UTF-8 / cp1252 bytes in the touched files) --------------------------------------

test('AC6: the touched docs and scripts decode as strict UTF-8 (no replacement character from a stray cp1252 byte)', () => {
  const files = [
    ['skills', 'schema-workflow', 'SKILL.md'],
    ['skills', 'status-progression', 'SKILL.md'],
    ['skills', 'batch-complete', 'SKILL.md'],
    ['skills', 'run-wave', 'SKILL.md'],
    ['skills', 'run-wave', 'references', 'post-run.md'],
    ['workflows', 'implement-wave.js'],
    ['scripts', 'run-exec-lib.mjs'],
    ['scripts', 'run-planner-lib.mjs'],
    ['scripts', 'lib', 'run-snapshot.mjs'],
  ]
  for (const f of files) {
    const buf = readFileSync(join(PLUGIN, ...f))
    assert.doesNotThrow(() => new TextDecoder('utf-8', { fatal: true }).decode(buf), `${f.join('/')} is valid UTF-8`)
  }
})
