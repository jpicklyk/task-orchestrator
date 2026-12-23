// Coverage for item cac1bffa (P17): the run-ops / bind-run / follow-ups CLI subcommands and the pure
// helpers closeReason / advanceFollowUps. Scenario ids S1-S3, S7-S10, S17 and the probes match the
// item's frozen `test-plan` note; the acceptance walk is task-scope AC12.
//
// BLIND test author: no production source under workflows/, scripts/*.mjs or scripts/lib/ was opened
// by any tool. Oracles are task-scope D1-D7 and AC3/AC8/AC12 plus current/docs/api-reference.md
// (runs_write open/assign/end_seat/close, advance claim/heartbeat/release, the transition result and
// cascade vocabulary). Every expected value is a literal derived from those, never from running the
// code under test. Row shapes the declarations do not give (the runs_read seats rows, the advance
// answer wrapper) are taken from api-reference.md and recorded in the test-manifest.

import '../../hooks/tests/hermetic-home.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadWaveCore } from '../lib/wave-core.mjs'
import { formatCoordinatorReport } from '../lib/coordinator-report.mjs'
import {
  CLOSE_REASONS, closeReason, advanceFollowUps, initState, next, stageResult, resultFromState, reportFields,
} from '../run-exec-lib.mjs'
import { provenance } from '../lib/run-verify.mjs'
import { SNAPSHOT_CONTRACT } from '../run-planner-lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = join(HERE, '..', '..')
const CLI = join(PLUGIN_ROOT, 'scripts', 'run-planner.mjs')
const FIXTURES = join(HERE, 'fixtures', 'run-planner')
const BASELINE = join(PLUGIN_ROOT, 'scripts', 'lib', 'contract-names-baseline.json')
const NOW = '2026-09-28T12:00:00Z'

const SERVER_RUN = '8f14e45f-ceea-4672-8a3e-5e8f4a9b7c10'
const ROOT = '00000000-0000-4000-8000-000000000000'
const ANCESTOR = 'cccccccc-3333-4333-8333-333333333333'
const A = 'aaaaaaaa-1111-4111-8111-111111111111'
const B = 'bbbbbbbb-2222-4222-8222-222222222222'

// ---- helpers ----

function runCli(args, { input } = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    input: input === undefined ? undefined : typeof input === 'string' ? input : JSON.stringify(input),
  })
}
function loadFixture(name) {
  return JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'))
}
function writeJson(dir, name, value) {
  const p = join(dir, name)
  writeFileSync(p, typeof value === 'string' ? value : JSON.stringify(value))
  return p
}
function hasKeyDeep(value, key) {
  if (Array.isArray(value)) return value.some((v) => hasKeyDeep(v, key))
  if (value && typeof value === 'object') {
    return Object.keys(value).includes(key) || Object.values(value).some((v) => hasKeyDeep(v, key))
  }
  return false
}
function canonPath(p) {
  return String(p).split(String.fromCharCode(92)).join('/').toLowerCase()
}

// A planned (unbound) doc over independent-two with an ancestor and, optionally, a profile runBudget.
function planDoc({ withAncestor = true, runBudget } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'run-ops-'))
  const snap = loadFixture('independent-two.json')
  assert.equal(snap.contract, SNAPSHOT_CONTRACT)
  if (withAncestor) snap.ancestorId = ANCESTOR
  if (runBudget) snap.profile.runBudget = runBudget
  const res = runCli(['plan', '--now', NOW, '--scratchpad', join(dir, 'scratchpad')], { input: snap })
  assert.equal(res.status, 0, res.stderr)
  const doc = JSON.parse(res.stdout)
  const planPath = writeJson(dir, 'plan.json', doc)
  return { dir, doc, planPath }
}
function bind(dir, planPath, serverRun = SERVER_RUN) {
  return runCli(['bind-run', '--in', planPath, '--server-run', serverRun])
}
function boundDoc(opts) {
  const p = planDoc(opts)
  const res = bind(p.dir, p.planPath)
  assert.equal(res.status, 0, res.stderr)
  const bound = JSON.parse(res.stdout)
  const boundPath = writeJson(p.dir, 'bound.json', bound)
  return { ...p, bound, boundPath }
}
function ops(planPath, phase, extra = []) {
  const res = runCli(['run-ops', '--plan', planPath, '--phase', phase, ...extra])
  assert.equal(res.status, 0, res.stderr)
  return JSON.parse(res.stdout)
}
function stageStatus(seat, status) {
  return { seat, status, reason: status, modelReported: 'x', notes: [], commits: { pre: '', post: '' }, files: [] }
}
function resultDoc(overrides = {}) {
  return {
    contract: 'implement-wave/result-v1', started: true, runId: 'r-202609281200-bbbbbbbb', serverRunId: SERVER_RUN,
    items: [
      { id: A, short: 'aaaaaaaa', status: 'done', reason: 'ok', stages: [stageStatus('planner', 'done'), stageStatus('implementer', 'stopped')], outputs: {} },
      { id: B, short: 'bbbbbbbb', status: 'deferred', reason: 'x', stages: [stageStatus('planner', 'deferred')], outputs: {} },
    ],
    refused: [], deferred: [],
    ...overrides,
  }
}
function seatRow(itemId, seat, status) {
  return {
    assignmentId: `asg-${seat}-${itemId || 'orchestrator'}`, ...(itemId ? { itemId } : {}), seat, attempt: 1, status,
    assignedAt: '2026-10-16T10:00:00Z', usage: { tokens: 0, costUsd: 0 },
  }
}

// ============================================================================================
// S1 - run-ops open [D1, D4]
// ============================================================================================

test('S1: run-ops open renders one open op - rootId, both item ids, scopeId = ancestorId, label = runId, hints.plan = runId - and no seatToken key', () => {
  const { doc, planPath } = planDoc()
  const out = ops(planPath, 'open')
  assert.equal(out.tool, 'runs_write')
  assert.equal(out.ops.length, 1)
  const op = out.ops[0]
  assert.equal(op.op, 'open')
  assert.equal(op.rootId, ROOT)
  assert.deepEqual([...op.items].sort(), [A, B])
  assert.equal(op.scopeId, ANCESTOR)
  assert.equal(op.label, doc.args.runId)
  assert.equal(op.hints.plan, doc.args.runId)
  assert.equal(hasKeyDeep(out, 'seatToken'), false, 'D1: the output never carries a seatToken key')
})

test('S1 (shape): label <= 64 and title <= 200 chars, hints is a string-to-string map, members are unique (api-reference runs_write open)', () => {
  const { planPath } = planDoc()
  const op = ops(planPath, 'open').ops[0]
  assert.ok(op.label.length <= 64)
  assert.ok(op.title.length <= 200)
  for (const [k, v] of Object.entries(op.hints)) assert.equal(typeof v, 'string', `hints.${k} must be a string`)
  assert.equal(new Set(op.items).size, op.items.length)
})

test('S1 (D4): budget appears only when the profile opts in with runBudget, and carries that budget; a plan without it has no budget key', () => {
  const without = ops(planDoc().planPath, 'open').ops[0]
  assert.equal(Object.hasOwn(without, 'budget'), false, 'fixture condition: the same snapshot without runBudget has no budget')
  const budget = { attemptsPerSeat: 3, maxActiveSeats: 2 }
  const withBudget = ops(planDoc({ runBudget: budget }).planPath, 'open').ops[0]
  assert.deepEqual(withBudget.budget, budget)
})

test('S1 (no ancestor): a snapshot with ancestorId null renders no scopeId', () => {
  const op = ops(planDoc({ withAncestor: false }).planPath, 'open').ops[0]
  assert.equal(Object.hasOwn(op, 'scopeId'), false)
})

test('PROBE: a plan with zero items exits 2 on run-ops open', () => {
  const { dir, doc } = planDoc()
  const empty = JSON.parse(JSON.stringify(doc))
  empty.args.items = []
  const res = runCli(['run-ops', '--plan', writeJson(dir, 'empty.json', empty), '--phase', 'open'])
  assert.equal(res.status, 2, res.stdout + res.stderr)
})

test('PROBE: run-ops with a missing or unknown --phase exits 2 naming the problem on stderr', () => {
  const { planPath } = planDoc()
  for (const extra of [[], ['--phase', 'nope']]) {
    const res = runCli(['run-ops', '--plan', planPath, ...extra])
    assert.equal(res.status, 2)
    assert.equal(JSON.parse(res.stderr).error, 'invalid args')
  }
})

// ============================================================================================
// S2 - bind-run [D4]
// ============================================================================================

test('S2: bind-run sets args.serverRunId, drops planDocSlug, changes nothing else, and the bound doc validates', () => {
  const { dir, doc, planPath } = planDoc()
  const res = bind(dir, planPath)
  assert.equal(res.status, 0, res.stderr)
  const bound = JSON.parse(res.stdout)
  assert.equal(bound.args.serverRunId, SERVER_RUN)
  assert.equal(Object.hasOwn(bound.args, 'planDocSlug'), false)
  const rest = JSON.parse(JSON.stringify(bound.args))
  delete rest.serverRunId
  assert.deepEqual(rest, doc.args, 'only serverRunId is added')
  assert.deepEqual(bound.meta, doc.meta)
  const v = runCli(['validate'], { input: bound })
  assert.equal(v.status, 0, v.stdout + v.stderr)
})

test('04edbc01: validate refuses a --snapshot it cannot read or parse, instead of checking the plan without it', () => {
  const { dir, planPath } = planDoc()
  const cases = [['--snapshot', join(dir, 'absent.json')], ['--snapshot', writeJson(dir, 'broken.json', '{')], ['--snapshot']]
  for (const args of cases) {
    const v = runCli(['validate', '--in', planPath, ...args])
    assert.equal(v.status, 2, v.stdout + v.stderr)
    assert.equal(JSON.parse(v.stderr).error, 'snapshot unreadable')
  }
})

test('04edbc01: validate fails when the arguments schema is missing, instead of skipping the check', () => {
  const { dir, planPath } = planDoc()
  const copy = join(dir, 'plugin')
  try {
    cpSync(PLUGIN_ROOT, copy, { recursive: true, filter: (p) => !/[\\/](evals|tests)$/.test(p) })
    const v = spawnSync(process.execPath, [join(copy, 'scripts', 'run-planner.mjs'), 'validate', '--in', planPath], { encoding: 'utf8' })
    assert.equal(v.status, 1, v.stdout + v.stderr)
    assert.equal(JSON.parse(v.stderr).error, 'args schema unreadable')
  } finally {
    rmSync(copy, { recursive: true, force: true })
  }
})

test('S2 (probe): bind-run rejects a non-UUID --server-run with exit 2 - 8-hex prefix, braces, extra char, empty', () => {
  const { dir, planPath } = planDoc()
  for (const bad of ['8f14e45f', `{${SERVER_RUN}}`, `${SERVER_RUN}0`, 'not-a-uuid', '']) {
    const res = bind(dir, planPath, bad)
    assert.equal(res.status, 2, `${JSON.stringify(bad)} -> exit ${res.status}`)
    assert.equal(JSON.parse(res.stderr).error, 'invalid args')
  }
})

test('S2 (probe): an upper-case UUID is a UUID and binds', () => {
  const { dir, planPath } = planDoc()
  const res = bind(dir, planPath, SERVER_RUN.toUpperCase())
  assert.equal(res.status, 0, res.stderr)
  assert.equal(JSON.parse(res.stdout).args.serverRunId.toLowerCase(), SERVER_RUN)
})

test('S2 (probe): run-ops assign and close on an unbound plan exit 2 (no run to address)', () => {
  const { dir, planPath } = planDoc()
  for (const extra of [['--phase', 'assign'], ['--phase', 'close', '--reason', 'cancelled']]) {
    const res = runCli(['run-ops', '--plan', planPath, ...extra])
    assert.equal(res.status, 2, `${extra.join(' ')} -> ${res.status} ${res.stdout}`)
  }
})

// ============================================================================================
// S3 - run-ops assign [D2]
// ============================================================================================

test('S3: run-ops assign (Method A, all items) renders exactly four assign ops - 2 items x {planner, implementer} - each carrying the server run id', () => {
  const { bound, boundPath } = boundDoc()
  const out = ops(boundPath, 'assign')
  assert.equal(out.tool, 'runs_write')
  assert.equal(out.ops.length, 4)
  for (const op of out.ops) {
    assert.equal(op.op, 'assign')
    assert.equal(op.runId, SERVER_RUN)
    assert.equal(hasKeyDeep(op, 'seatToken'), false)
  }
  const pairs = out.ops.map((o) => `${o.itemId}:${o.seat}`).sort()
  assert.deepEqual(pairs, [`${A}:implementer`, `${A}:planner`, `${B}:implementer`, `${B}:planner`])
  // token files: one per op, in op order, under <scratchDir>/tokens/<short>.<seat>.token
  assert.equal(out.tokenFiles.length, out.ops.length)
  const scratch = canonPath(bound.args.project.scratchDir)
  out.ops.forEach((op, i) => {
    const short = op.itemId.slice(0, 8)
    assert.equal(canonPath(out.tokenFiles[i]), `${scratch}/tokens/${short}.${op.seat}.token`)
  })
})

test('S3 (B): --item and --seat render exactly one assign op for that stage, with its own token file', () => {
  const { bound, boundPath } = boundDoc()
  const out = ops(boundPath, 'assign', ['--item', 'aaaaaaaa', '--seat', 'implementer'])
  assert.equal(out.ops.length, 1)
  assert.deepEqual(out.ops[0], { op: 'assign', runId: SERVER_RUN, itemId: A, seat: 'implementer' })
  assert.equal(out.tokenFiles.length, 1)
  assert.equal(canonPath(out.tokenFiles[0]), `${canonPath(bound.args.project.scratchDir)}/tokens/aaaaaaaa.implementer.token`)
})

function withExtractorDoc() {
  const { dir, bound } = boundDoc()
  const doc = JSON.parse(JSON.stringify(bound))
  doc.args.items[0].stages.push({
    seat: 'declarations-extractor', phase: 'work', inserted: true, writes: false, notes: [], dispatch: {}, output: 'declarations-v1',
  })
  return { doc, path: writeJson(dir, 'with-extractor.json', doc) }
}

test('S3 (inserted): an inserted declarations-extractor stage is not a schema seat - the bulk assign renders no op for it', () => {
  const { path } = withExtractorDoc()
  const out = ops(path, 'assign')
  assert.equal(out.ops.length, 4)
  assert.equal(out.ops.some((o) => o.seat === 'declarations-extractor'), false)
  assert.equal(out.tokenFiles.some((t) => t.includes('declarations-extractor')), false)
})

test('S3 (probe): asking to assign the inserted extractor seat singly renders no assign op for it (refusal exit 2 or empty ops - the oracle names no exit code)', () => {
  const { doc, path } = withExtractorDoc()
  const res = runCli(['run-ops', '--plan', path, '--phase', 'assign', '--item', doc.args.items[0].short, '--seat', 'declarations-extractor'])
  // JUSTIFIED DISJUNCTION (declared in test-manifest): D2 says an assign for an inserted stage would be
  // not_found kind seat, so the helper must not emit it; the item states no exit code for the refusal.
  if (res.status === 0) {
    assert.deepEqual(JSON.parse(res.stdout).ops, [])
  } else {
    assert.equal(res.status, 2)
  }
})

test('S3 (probe): --item without --seat (and --seat without --item) exits 2', () => {
  const { boundPath } = boundDoc()
  for (const extra of [['--item', 'aaaaaaaa'], ['--seat', 'planner']]) {
    const res = runCli(['run-ops', '--plan', boundPath, '--phase', 'assign', ...extra])
    assert.equal(res.status, 2, extra.join(' '))
  }
})

test('S3 (probe): an unknown item short exits 2', () => {
  const { boundPath } = boundDoc()
  const res = runCli(['run-ops', '--plan', boundPath, '--phase', 'assign', '--item', 'zzzzzzzz', '--seat', 'planner'])
  assert.equal(res.status, 2)
})

// ============================================================================================
// S8 - run-ops end-seats [D3]
// ============================================================================================

test('S8: end-seats renders one end_seat per still-active member seat - done for a done stage, failed for a stopped stage - and skips the orchestrator row and an ended row', () => {
  const { dir, bound, boundPath } = boundDoc()
  const seats = {
    runId: SERVER_RUN,
    seats: [
      seatRow(null, 'orchestrator', 'active'),
      seatRow(A, 'planner', 'active'),
      seatRow(A, 'implementer', 'active'),
      seatRow(B, 'implementer', 'ended'),
    ],
  }
  const result = resultDoc({
    items: [
      { id: A, short: 'aaaaaaaa', status: 'done', reason: 'ok', stages: [stageStatus('planner', 'done'), stageStatus('implementer', 'stopped')], outputs: {} },
      { id: B, short: 'bbbbbbbb', status: 'done', reason: 'ok', stages: [stageStatus('planner', 'done'), stageStatus('implementer', 'done')], outputs: {} },
    ],
  })
  const out = ops(boundPath, 'end-seats', ['--seats', writeJson(dir, 'seats.json', seats), '--result', writeJson(dir, 'result.json', result)])
  assert.equal(out.tool, 'runs_write')
  assert.deepEqual(out.ops.map((o) => o.op), ['end_seat', 'end_seat'])
  assert.deepEqual(out.ops.map((o) => o.outcome), ['done', 'failed'])
  for (const op of out.ops) {
    assert.ok(op.summary === undefined || op.summary.length <= 500, 'summary is at most 500 characters')
    assert.equal(hasKeyDeep(op, 'seatToken'), false)
  }
  const scratch = canonPath(bound.args.project.scratchDir)
  assert.deepEqual(out.tokenFiles.map(canonPath), [`${scratch}/tokens/aaaaaaaa.planner.token`, `${scratch}/tokens/aaaaaaaa.implementer.token`])
})

test('S8 (abandoned): an active seat whose stage is neither done nor stopped (deferred) ends abandoned', () => {
  const { dir, boundPath } = boundDoc()
  const seats = { runId: SERVER_RUN, seats: [seatRow(B, 'planner', 'active')] }
  const out = ops(boundPath, 'end-seats', ['--seats', writeJson(dir, 'seats.json', seats), '--result', writeJson(dir, 'result.json', resultDoc())])
  assert.deepEqual(out.ops.map((o) => o.outcome), ['abandoned'])
})

test('S8 (probe): only an orchestrator row renders zero ops (the run can close completed)', () => {
  const { dir, boundPath } = boundDoc()
  const seats = { runId: SERVER_RUN, seats: [seatRow(null, 'orchestrator', 'active')] }
  const out = ops(boundPath, 'end-seats', ['--seats', writeJson(dir, 'seats.json', seats), '--result', writeJson(dir, 'result.json', resultDoc())])
  assert.deepEqual(out.ops, [])
})

// ============================================================================================
// S9 - closeReason [D7]
// ============================================================================================

test('S9: CLOSE_REASONS is the api-reference close reason set (budget_exhausted is server-only)', () => {
  assert.deepEqual([...CLOSE_REASONS].sort(), ['abandoned', 'cancelled', 'completed', 'failed'])
})

test('S9: closeReason - started:true completes, started:false fails', () => {
  assert.equal(closeReason({ started: true }), 'completed')
  assert.equal(closeReason({ started: false }), 'failed')
})

test('S9: closeReason - cancelled and abandoned overrides pass through, even over a started:false result', () => {
  assert.equal(closeReason({ started: true }, 'cancelled'), 'cancelled')
  assert.equal(closeReason({ started: true }, 'abandoned'), 'abandoned')
  assert.equal(closeReason({ started: false }, 'cancelled'), 'cancelled')
})

test('S9 (probe): closeReason rejects any other override - failed, completed, budget_exhausted, an unknown word', () => {
  for (const bad of ['failed', 'completed', 'budget_exhausted', 'bogus']) {
    assert.throws(() => closeReason({ started: true }, bad), undefined, `override ${JSON.stringify(bad)}`)
  }
})

test('S9 (CLI): run-ops close renders {op: close, runId, reason} per D7 - completed from a started result, failed from started:false, override cancelled', () => {
  const { dir, boundPath } = boundDoc()
  const started = writeJson(dir, 'started.json', resultDoc({ started: true }))
  const notStarted = writeJson(dir, 'not-started.json', resultDoc({ started: false }))
  assert.deepEqual(ops(boundPath, 'close', ['--result', started]).ops, [{ op: 'close', runId: SERVER_RUN, reason: 'completed' }])
  assert.deepEqual(ops(boundPath, 'close', ['--result', notStarted]).ops, [{ op: 'close', runId: SERVER_RUN, reason: 'failed' }])
  assert.deepEqual(ops(boundPath, 'close', ['--reason', 'cancelled']).ops, [{ op: 'close', runId: SERVER_RUN, reason: 'cancelled' }])
})

test('S9 (CLI probe): run-ops close --reason with anything but cancelled or abandoned exits 2', () => {
  const { boundPath } = boundDoc()
  for (const bad of ['completed', 'failed', 'bogus']) {
    const res = runCli(['run-ops', '--plan', boundPath, '--phase', 'close', '--reason', bad])
    assert.equal(res.status, 2, bad)
  }
})

// ============================================================================================
// S10 - advanceFollowUps [AC8]
// ============================================================================================

// The advance answer: one flat element per ops[] entry, each in the `transition` result shape
// (api-reference: {itemId, previousRole, newRole, trigger, cascades?, unblocked?}; cascade entries
// {itemId, previousRole, targetRole, applied, blocked?, reason?, missing?}; unblocked [{itemId, title}]).
function element(extra = {}) {
  return { ok: true, itemId: 'c1', previousRole: 'work', newRole: 'terminal', trigger: 'complete', ...extra }
}
const CASCADES = [
  { itemId: 'P', previousRole: 'work', targetRole: 'terminal', applied: false, blocked: 'seat' },
  { itemId: 'Q', previousRole: 'work', targetRole: 'terminal', applied: false, blocked: 'gate', missing: [{ key: 'k', role: 'review' }] },
  { itemId: 'R', previousRole: 'review', targetRole: 'terminal', applied: false, blocked: 'gate', reason: 'review-pending' },
  { itemId: 'S', previousRole: 'queue', targetRole: 'work', applied: true },
]

test('S10: advanceFollowUps classifies blocked: seat, blocked: gate, review-pending and unblocked, and an applied cascade is none of them', () => {
  const out = advanceFollowUps({ results: [element({ cascades: CASCADES, unblocked: [{ itemId: 'U', title: 't' }] })] })
  assert.deepEqual(out.seatBlocked, ['P'])
  assert.deepEqual(out.gateBlocked, ['Q'])
  assert.deepEqual(out.reviewPending, ['R'])
  assert.deepEqual(out.unblocked, ['U'])
})

test('S10: the answer may arrive wrapped in data (the tool envelope) - same classification', () => {
  const plain = advanceFollowUps({ results: [element({ cascades: CASCADES, unblocked: [{ itemId: 'U', title: 't' }] })] })
  const wrapped = advanceFollowUps({ ok: true, data: { results: [element({ cascades: CASCADES, unblocked: [{ itemId: 'U', title: 't' }] })] } })
  assert.deepEqual(wrapped, plain)
})

test('S10 (absent arrays): an element with no cascades and no unblocked, and an empty results list, give four empty lists', () => {
  for (const answer of [{ results: [element()] }, { results: [] }]) {
    const out = advanceFollowUps(answer)
    assert.deepEqual([out.unblocked, out.seatBlocked, out.gateBlocked, out.reviewPending], [[], [], [], []])
  }
})

test('S10 (many elements): follow-ups from every element are collected, in element order', () => {
  const out = advanceFollowUps({
    results: [
      element({ itemId: 'c1', cascades: [{ itemId: 'P1', previousRole: 'work', targetRole: 'terminal', applied: false, blocked: 'seat' }] }),
      element({ itemId: 'c2', cascades: [{ itemId: 'P2', previousRole: 'work', targetRole: 'terminal', applied: false, blocked: 'seat' }], unblocked: [{ itemId: 'U2', title: 't' }] }),
    ],
  })
  assert.deepEqual(out.seatBlocked, ['P1', 'P2'])
  assert.deepEqual(out.unblocked, ['U2'])
})

test('S10 (negative): blocked: ownership, dependency, resource and role cascades are not seat-blocked, gate-blocked or review-pending', () => {
  const others = ['ownership', 'dependency', 'resource', 'role'].map((b, i) => ({
    itemId: `O${i}`, previousRole: 'work', targetRole: 'terminal', applied: false, blocked: b,
  }))
  const out = advanceFollowUps({ results: [element({ cascades: others })] })
  assert.deepEqual([out.seatBlocked, out.gateBlocked, out.reviewPending], [[], [], []])
})

test('S10 (CLI): follow-ups --in reads an advance answer file and prints the same classification; an unreadable file exits 2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'run-ops-fu-'))
  const answer = { results: [element({ cascades: CASCADES, unblocked: [{ itemId: 'U', title: 't' }] })] }
  const res = runCli(['follow-ups', '--in', writeJson(dir, 'answer.json', answer)])
  assert.equal(res.status, 0, res.stderr)
  const out = JSON.parse(res.stdout)
  assert.deepEqual(out.seatBlocked, ['P'])
  assert.deepEqual(out.reviewPending, ['R'])
  const missing = runCli(['follow-ups', '--in', join(dir, 'nope.json')])
  assert.equal(missing.status, 2)
})

// ============================================================================================
// AC12 - the acceptance walk over independent-two
// ============================================================================================

function env(output, extra = {}) {
  return {
    status: 'done', reason: 'ok', notes: [], commits: { pre: '', post: '' }, files: [],
    modelReported: 'fake', entry: { applied: true, newRole: 'work' }, output, ...extra,
  }
}
function plannerOut(mainFiles = []) {
  return {
    proceed: true, blockReason: 'none', diagnosisCorrections: 'none', defectClassSiblings: 'none',
    decisions: 'none', missingApiOrSeam: 'none', testPlanStatus: 'none',
    mainFiles, docFiles: [], testFiles: [], existingTestEdits: [], redProofShape: 'none', sweep: [],
  }
}
function implementerOut() {
  return {
    mainFilesChanged: [], docFilesChanged: [], verify: [], failingExistingTests: [],
    preExistingFailures: [], publicSurface: 'none', deviations: 'none',
  }
}

test('AC12 walk: open -> bind-run -> assign (four) -> stage results -> end-seats -> close completed; provenance carries server-run', () => {
  const { dir, doc, planPath } = planDoc()
  // 1. open
  const opened = ops(planPath, 'open')
  assert.equal(opened.ops[0].op, 'open')
  // 2. bind
  const bindRes = bind(dir, planPath)
  assert.equal(bindRes.status, 0, bindRes.stderr)
  const bound = JSON.parse(bindRes.stdout)
  const boundPath = writeJson(dir, 'bound.json', bound)
  // 3. assign renders four ops
  assert.equal(ops(boundPath, 'assign').ops.length, 4)
  // 4. stage results (Method B drive over the bound plan)
  const core = loadWaveCore()
  let state = initState(bound, 'B')
  // each seat reports its own schema notes (a done stage with owned notes must name them)
  const scripted = (itemShort, seat) => {
    const stage = bound.args.items.find((it) => it.short === itemShort).stages.find((st) => st.seat === seat)
    return env(seat === 'planner' ? plannerOut([`src/${itemShort}.js`]) : implementerOut(), { notes: stage.notes.map((key) => ({ key })) })
  }
  for (let i = 0; i < 20; i += 1) {
    const r = next(core, bound, state)
    if (r.complete) break
    for (const d of r.dispatch) {
      const res = stageResult(core, bound, state, d.item, d.seat, JSON.stringify(scripted(d.item, d.seat)))
      assert.equal(res.status, 'done', `${d.seat}:${d.item} -> ${res.status}/${res.reason}`)
      state = res.state
    }
  }
  const result = resultFromState(core, bound, state)
  assert.equal(result.started, true)
  assert.equal(result.items.length, 2)
  assert.ok(result.items.every((it) => it.status === 'done'), JSON.stringify(result.items.map((it) => [it.short, it.status, it.reason])))
  const resultPath = writeJson(dir, 'result.json', result)
  // 5. end-seats: the four seats are still active on the server
  const active = {
    runId: SERVER_RUN,
    seats: [
      seatRow(null, 'orchestrator', 'active'),
      ...bound.args.items.flatMap((it) => it.stages.filter((s) => !s.inserted).map((s) => seatRow(it.id, s.seat, 'active'))),
    ],
  }
  const ended = ops(boundPath, 'end-seats', ['--seats', writeJson(dir, 'seats.json', active), '--result', resultPath])
  assert.equal(ended.ops.length, 4)
  assert.ok(ended.ops.every((o) => o.outcome === 'done'))
  // 6. close completed
  assert.deepEqual(ops(boundPath, 'close', ['--result', resultPath]).ops, [{ op: 'close', runId: SERVER_RUN, reason: 'completed' }])
  // provenance carries the server run id
  const lines = provenance({ core, doc: bound, result, method: 'B', turns: 1 })
  assert.equal(Object.keys(lines).length, 2)
  for (const line of Object.values(lines)) {
    assert.ok(line.includes(` server-run=${SERVER_RUN}`), line)
    assert.ok(line.split(' ').includes(`run=${doc.args.runId}`), line)
  }
})

// ============================================================================================
// S17 - the contract-names baseline [AC1]
// ============================================================================================

test('S17: the contract-names baseline lists no row owned by cac1bffa and none of this item\'s files, and adds no proseExceptions', () => {
  const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'))
  assert.deepEqual(baseline.proseExceptions, [])
  const mine = ['scripts/run-exec-lib.mjs', 'scripts/run-exec.mjs', 'scripts/lib/run-verify.mjs', 'scripts/lib/session-meters.mjs', 'scripts/lib/run-kernel.mjs', 'scripts/run-planner-lib.mjs', 'scripts/run-planner.mjs', 'scripts/lib/wave-core.mjs']
  const owned = (row) =>
    row.owner === 'cac1bffa' || row.file.startsWith('workflows/') || row.file.startsWith('skills/run-wave/') || mine.includes(row.file)
  const stale = baseline.pendingPort.filter(owned)
  assert.deepEqual(stale, [], 'every pendingPort row of this item must be deleted')
  assert.ok(Array.isArray(baseline.pendingPort), 'pendingPort stays an array')
})

// ============================================================================================
// Prose twins and the run lifecycle text (AC2, AC3, AC9, AC10, AC13, CHANGELOG)
// ============================================================================================
// The assertions read the run-wave skill text at test time and check for oracle strings taken from the
// task-scope acceptance criteria. They use assert.ok(cond, label) so a failure never echoes the file body.

const SKILL_DIR = join(PLUGIN_ROOT, 'skills', 'run-wave')
const REPO_ROOT_DIR = join(PLUGIN_ROOT, '..', '..')
function skillText(rel) {
  return readFileSync(join(SKILL_DIR, rel), 'utf8')
}
function has(text, needle) {
  return text.includes(needle)
}

test('AC3: no run-wave text persists the plan or state as a document - no docs_write, manage_plan_documents or planDocSlug in SKILL.md, method-b.md, post-run.md, snapshot.md or code-mode.md', () => {
  for (const rel of ['SKILL.md', 'references/method-b.md', 'references/post-run.md', 'references/snapshot.md', 'references/code-mode.md']) {
    const text = skillText(rel)
    for (const retired of ['manage_plan_documents', 'planDocSlug', 'slug:"run/', 'kind:"plan"']) {
      assert.ok(!has(text, retired), `${rel} still contains ${retired}`)
    }
    text.split(/\r?\n/).forEach((line, i) => {
      if (has(line, 'docs_write')) {
        assert.ok(has(line, 'kind:"rule"'), `${rel}:${i + 1} has docs_write without kind:"rule" (only rule seeding may use it)`)
      }
    })
  }
})

test('AC3: SKILL.md names the run helpers and the run tools: run-ops, bind-run, runs_write and runs_read', () => {
  const text = skillText('SKILL.md')
  for (const needle of ['run-ops', 'bind-run', 'runs_write', 'runs_read', 'seatToken']) {
    assert.ok(has(text, needle), `SKILL.md does not mention ${needle}`)
  }
  // F7 and Resume read the run view, matching hints.plan
  assert.ok(has(text, 'hints.plan'), 'SKILL.md Resume/F7 must match hints.plan on the open runs')
})

test('AC2: SKILL.md carries the one RESULTS rule (per-element data.results[i].error; partial_failure only means look per element)', () => {
  const text = skillText('SKILL.md')
  assert.ok(has(text, 'data.results[i]'), 'per-element results')
  assert.ok(has(text, 'partial_failure'), 'partial_failure rule')
  assert.ok(/atomic/.test(text), 'atomic exception')
})

test('AC2: snapshot.md reads the item traits from the top-level traits array, not properties.traits', () => {
  const text = skillText('references/snapshot.md')
  assert.ok(has(text, 'traits'), 'traits')
  assert.ok(!has(text, 'properties.traits'), 'the 3.x properties.traits path must be gone')
})

test('AC13: the run-wave front door refuses to start on a non-null probe.serverCompat', () => {
  assert.ok(has(skillText('SKILL.md'), 'serverCompat'), 'SKILL.md must name probe.serverCompat in its start gate')
})

test('AC8: SKILL.md and post-run.md carry the parent check - the parent= pointer field on the run-wave session-tracking line and the blocked: seat re-send', () => {
  const skill = skillText('SKILL.md')
  const post = skillText('references/post-run.md')
  assert.ok(has(skill, 'parent=') || has(post, 'parent='), 'the parent= field of the pointer line')
  assert.ok(has(post, 'blocked: seat'), 'post-run must teach the blocked: seat parent re-send')
  assert.ok(has(post, 'follow-ups'), 'post-run must name the follow-ups helper')
})

test('AC10: post-run.md carries the P31 live-owed hold, a convention-neutral append-only conflict line and Step 7b with the review-pending twist', () => {
  const post = skillText('references/post-run.md')
  assert.ok(has(post, 'Live-owed'), 'P31: the **Live-owed** line')
  assert.ok(!has(post, 'resolve-changelog'), 'P32: no changelog resolver is shipped')
  assert.ok(has(post.replace(/\s+/g, ' '), "conflicts on an `appendOnlyFiles` file is resolved by the project's own workflow"), 'P32: an append-only conflict goes to the project workflow')
  assert.ok(has(post, 'Step 7b'), 'P36: Step 7b')
  assert.ok(has(post, 'review-pending'), 'P36 twist: review-pending suppression')
})

test('AC9: the plugin ships no changelog resolver', () => {
  assert.ok(!existsSync(join(PLUGIN_ROOT, 'scripts', 'resolve-changelog.mjs')))
  assert.ok(!existsSync(join(PLUGIN_ROOT, 'scripts', 'resolve-changelog-lib.mjs')))
})

test('CHANGELOG: the 4.0.0 Plugin section announces the coordinator move (server runs, token files) and the marketplace remove and re-add', () => {
  const log = readFileSync(join(REPO_ROOT_DIR, 'CHANGELOG.md'), 'utf8')
  const unreleased = log.slice(log.indexOf('## [4.0.0]'), log.indexOf('\n## [', log.indexOf('## [4.0.0]') + 5))
  const plugin = unreleased.slice(unreleased.indexOf('### Plugin'))
  assert.ok(plugin.length > 0, 'a 4.0.0 ### Plugin section exists')
  assert.ok(/server run/i.test(plugin), 'names server runs')
  assert.ok(/token file/i.test(plugin), 'names token files')
  assert.ok(/re-add/.test(plugin), 'names the marketplace remove and re-add')
})

// ============================================================================================
// Coordinator report (item 666c5e8f): the `report` helper and the run-ops open token file
// ============================================================================================

function reportOut(planPath, args) {
  const res = runCli(['report', '--plan', planPath, ...args])
  return res
}
const DEC = 'd3c1a2b4-0000-4000-8000-00000000d3c1'

test('REPORT S1: a closed report with 2 stopped items has the fixed lines in order, headed TO report', () => {
  const { dir, boundPath: planPath } = boundDoc()
  const result = resultDoc({
    items: [
      { id: A, short: 'aaaaaaaa', status: 'stopped', reason: 'run_paused', stages: [{ ...stageStatus('implementer', 'stopped'), decisionId: DEC }], outputs: {} },
      { id: B, short: 'bbbbbbbb', status: 'stopped', reason: 'gate_blocked', stages: [stageStatus('implementer', 'stopped')], outputs: {} },
    ],
  })
  const close = { data: { results: [{ ok: true, snapshot: { reason: 'failed', openDecisions: 1 } }] } }
  const res = reportOut(planPath, [
    '--event', 'closed', '--result', writeJson(dir, 'result.json', result), '--close', writeJson(dir, 'close.json', close),
  ])
  assert.equal(res.status, 0, res.stderr)
  const lines = res.stdout.trim().split('\n')
  assert.match(lines[0], /^TO report: run r-\d+-[0-9a-f]+ \(8f14e45f\) closed: /)
  assert.deepEqual(lines.map((l) => l.split(':')[0]), ['TO report', 'run', 'decisions', 'items', 'stopped', 'close', 'needs'])
  assert.equal(lines[1], 'run: status closed phase - method A')
  assert.equal(lines[2], 'decisions: d3c1a2b4 item aaaaaaaa')
  assert.equal(lines[3], 'items: done 0, stopped 2, deferred 0, held 0, excluded 0')
  assert.equal(lines[4], 'stopped: aaaaaaaa run_paused; bbbbbbbb gate_blocked')
  assert.equal(lines[5], 'close: failed, open decisions 1 (ids unlisted)')
  assert.equal(lines[6], 'needs: nothing')
})

test('REPORT S2: a 300-char reason is cut to 120 and a stage carrying prose or a seatToken key contributes nothing', () => {
  const { dir, boundPath: planPath } = boundDoc()
  const long = 'x'.repeat(300)
  const result = resultDoc({
    items: [{
      id: A, short: 'aaaaaaaa', status: 'stopped', reason: long,
      stages: [{ ...stageStatus('implementer', 'stopped'), seatToken: 'SECRET-TOKEN-VALUE', prose: 'DIFF BODY TEXT', notes: [{ key: 'k', body: 'NOTE BODY TEXT' }] }],
      outputs: { implementer: { text: 'OUTPUT PROSE', seatToken: 'SECRET-TOKEN-VALUE' } },
    }],
  })
  const res = reportOut(planPath, ['--event', 'closed', '--result', writeJson(dir, 'result.json', result)])
  assert.equal(res.status, 0, res.stderr)
  const stopped = res.stdout.split('\n').find((l) => l.startsWith('stopped:'))
  assert.ok(stopped.length <= 'stopped: aaaaaaaa '.length + 120, `reason cut: ${stopped.length}`)
  for (const leak of ['SECRET-TOKEN-VALUE', 'DIFF BODY TEXT', 'NOTE BODY TEXT', 'OUTPUT PROSE']) {
    assert.equal(res.stdout.includes(leak), false, `${leak} must not appear`)
  }
})

test('REPORT S3: an unknown or missing --event exits 2 invalid args', () => {
  const { planPath } = planDoc()
  for (const extra of [['--event', 'nope'], []]) {
    const res = reportOut(planPath, extra)
    assert.equal(res.status, 2)
    assert.equal(JSON.parse(res.stderr).error, 'invalid args')
  }
})

test('REPORT S4: planned from a plan with excluded items says needs approve launch; a clean plan says nothing', () => {
  const clean = planDoc()
  assert.equal(reportOut(clean.planPath, ['--event', 'planned']).stdout.trim().split('\n').pop(), 'needs: nothing')
  const dirty = JSON.parse(JSON.stringify(clean.doc))
  dirty.meta.excluded = [{ id: 'cccccccc-3333-4333-8333-333333333333', reason: 'container' }]
  const res = reportOut(writeJson(clean.dir, 'dirty.json', dirty), ['--event', 'planned'])
  assert.equal(res.status, 0, res.stderr)
  assert.equal(res.stdout.trim().split('\n').pop(), 'needs: approve launch')
  assert.match(res.stdout, /excluded 1/)
})

test('REPORT S5: a paused run.json plus the saved run_paused answer gives the pause line and puts the pause decision in decisions', () => {
  const { dir, boundPath: planPath } = boundDoc()
  // The run view carries pauseReason only (RunView has no pauseDecisionId); the id arrives in the run_paused error detail.
  const run = { data: { runId: SERVER_RUN, status: 'paused', pauseReason: 'attempts', hints: { phase: 'launched', method: 'A' } } }
  const answer = { ok: false, data: { results: [{ ok: false, error: { code: 'run_paused', detail: { runId: SERVER_RUN, pauseReason: 'attempts', pauseDecisionId: DEC } } }] } }
  const res = reportOut(planPath, [
    '--event', 'paused', '--run', writeJson(dir, 'run.json', run), '--paused', writeJson(dir, 'paused.json', answer),
  ])
  assert.equal(res.status, 0, res.stderr)
  const lines = res.stdout.split('\n')
  assert.equal(lines[1], 'run: status paused phase launched method A')
  assert.equal(lines[2], 'decisions: d3c1a2b4 item -')
  assert.equal(lines[3], 'pause: attempts decision d3c1a2b4')
})

test('REPORT S6: 12 stopped items list 10 then and 2 more; zero items gives all-zero counts and a failed close', () => {
  const { dir, boundPath: planPath } = boundDoc()
  const items = Array.from({ length: 12 }, (_, i) => ({
    id: `0000000${i.toString(16)}-0000-4000-8000-000000000000`, short: `0000000${i.toString(16)}`, status: 'stopped', reason: `r${i}`, stages: [], outputs: {},
  }))
  const res = reportOut(planPath, ['--event', 'closed', '--result', writeJson(dir, 'many.json', resultDoc({ items }))])
  const stopped = res.stdout.split('\n').find((l) => l.startsWith('stopped:'))
  assert.equal(stopped.split('; ').length, 11, '10 entries then the and-N-more entry')
  assert.ok(stopped.endsWith('and 2 more'))
  const none = { contract: 'implement-wave/result-v1', started: false, reason: 'nothing admitted', items: [], refused: [], deferred: [] }
  const z = reportOut(planPath, ['--event', 'closed', '--result', writeJson(dir, 'none.json', none)])
  assert.match(z.stdout, /items: done 0, stopped 0, deferred 0, held 0, excluded 0/)
  assert.match(z.stdout, /close: failed/)
})

test('REPORT S9: run-ops open names the coordinator token file, keeps the ops and carries no seatToken key', () => {
  const { doc, planPath } = planDoc()
  const out = ops(planPath, 'open')
  assert.equal(canonPath(out.tokenFile), canonPath(`${doc.args.project.scratchDir}/tokens/coordinator.token`))
  assert.equal(out.ops.length, 1)
  assert.equal(hasKeyDeep(out, 'seatToken'), false)
})

test('run-pointers: SKILL.md names both pointer notes in the stale-pointer sentence, and post-run.md names run-pointers', () => {
  const skill = skillText('SKILL.md')
  const post = skillText('references/post-run.md')
  assert.ok(has(skill, 'in `run-pointers` (or `session-tracking`)'), 'the stale-pointer sentence names both notes')
  assert.ok(has(post, 'run-pointers'), 'post-run.md names run-pointers')
})

test('run-pointers: an optional run-pointers work note the server owns to the orchestrator plans into orchestratorNotes and out of every stage', () => {
  // 0024: seat-less items are no longer planned, so the note's owner is the served one (orchestratorNotes).
  const snap = loadFixture('independent-two.json')
  snap.features.push('orchestratorNotes')
  for (const n of snap.schemas[A].notes) n.owningSeat = n.seat
  snap.schemas[A].notes.push({ key: 'run-pointers', role: 'work', required: false, seat: null, owningSeat: 'orchestrator' })
  const dir = mkdtempSync(join(tmpdir(), 'run-pointers-'))
  const res = runCli(['plan', '--now', NOW, '--scratchpad', join(dir, 'sp')], { input: snap })
  assert.equal(res.status, 0, res.stderr)
  const item = JSON.parse(res.stdout).args.items.find((i) => i.short === 'aaaaaaaa')
  assert.ok(item.orchestratorNotes.includes('run-pointers'), 'planned into orchestratorNotes')
  assert.equal(item.stages.some((st) => (st.notes || []).includes('run-pointers')), false, 'no stage holds the key')
})

// ============================================================================================
// adopt-notes (item 533315bf): pre-filled planner notes re-created under the planner seat
// ============================================================================================

function observedNote(key, seat, body = `body of ${key}`) {
  return { key, role: 'queue', body, version: 2, owner: seat ? { id: 'local', seat } : { id: 'local' } }
}
function adoptFiles(w, observed, mutate) {
  const doc = JSON.parse(JSON.stringify(w.bound))
  if (mutate) mutate(doc)
  const planPath = writeJson(w.dir, 'adopt-plan.json', doc)
  const notesPath = writeJson(w.dir, 'adopt-notes.json', observed)
  return ['adopt-notes', ['--notes', notesPath], planPath]
}

test('adopt-notes AC1/AC2: a token-less note renders delete+upsert (body, expectedVersion 0), both under the planner token file', () => {
  const w = boundDoc()
  // 0024: every planned item declares its seats, so no delete is ever token-less.
  const [phase, extra, planPath] = adoptFiles(w, { [A]: [observedNote('specification', null, 'SPEC A')] })
  const out = ops(planPath, phase, extra)
  assert.equal(out.tool, 'notes_write')
  assert.deepEqual(out.ops, [
    { op: 'delete', itemId: A, key: 'specification', expectedVersion: 2 },
    { op: 'upsert', itemId: A, key: 'specification', role: 'queue', body: 'SPEC A', expectedVersion: 0 },
  ])
  assert.match(canonPath(out.tokenFiles[0]), /tokens\/aaaaaaaa\.planner\.token$/)
  assert.match(canonPath(out.tokenFiles[1]), /tokens\/aaaaaaaa\.planner\.token$/)
  assert.equal(hasKeyDeep(out, 'seatToken'), false)
})

test('adopt-notes AC1: a note already owned by the planner seat is skipped; unknown keys and absent items are ignored; short ids match', () => {
  const w = boundDoc()
  const [phase, extra, planPath] = adoptFiles(w, {
    [A]: [observedNote('specification', 'planner'), observedNote('not-a-stage-key', null)],
    bbbbbbbb: [observedNote('specification', null, 'SPEC B')],
  })
  const out = ops(planPath, phase, extra)
  assert.equal(out.ops.length, 2)
  assert.equal(out.ops[0].itemId, B)
  assert.equal(out.ops[1].body, 'SPEC B')
})

test('adopt-notes AC2: on a seat-aware schema (no implicitOwner stage) the delete goes under the planner token file too', () => {
  const w = boundDoc()
  const [phase, extra, planPath] = adoptFiles(w, { [A]: [observedNote('specification', null)] }, (doc) => {
    for (const it of doc.args.items) for (const s of it.stages) delete s.implicitOwner
  })
  const out = ops(planPath, phase, extra)
  assert.equal(out.tokenFiles.length, 2)
  assert.equal(out.tokenFiles[0], out.tokenFiles[1])
  assert.match(canonPath(out.tokenFiles[0]), /aaaaaaaa\.planner\.token$/)
})

test('adopt-notes: a non-string body, a missing --notes and an unbound plan are invalid args (exit 2)', () => {
  const w = boundDoc()
  const bad = adoptFiles(w, { [A]: [{ key: 'specification', role: 'queue', body: 5, owner: { id: 'local' } }] })
  assert.equal(runCli(['run-ops', '--plan', bad[2], '--phase', 'adopt-notes', ...bad[1]]).status, 2)
  assert.equal(runCli(['run-ops', '--plan', w.boundPath, '--phase', 'adopt-notes']).status, 2)
  const p = planDoc()
  const notesPath = writeJson(p.dir, 'n.json', {})
  assert.equal(runCli(['run-ops', '--plan', p.planPath, '--phase', 'adopt-notes', '--notes', notesPath]).status, 2)
})

test('adopt-notes A1/O1: the delete carries expectedVersion from the observed note version; the upsert keeps expectedVersion 0', () => {
  const w = boundDoc()
  const note = { ...observedNote('specification', null), version: 7 }
  const [phase, extra, planPath] = adoptFiles(w, { [A]: [note] })
  const out = ops(planPath, phase, extra)
  assert.equal(out.ops[0].op, 'delete')
  assert.equal(out.ops[0].expectedVersion, 7)
  assert.equal(out.ops[1].expectedVersion, 0)
})

test('adopt-notes A1/O2: an unresolved planner token file with a note to adopt exits 2 naming the item and seat; no token-less upsert is rendered', () => {
  const w = boundDoc()
  const [phase, extra, planPath] = adoptFiles(w, { [A]: [observedNote('specification', null)] }, (doc) => {
    for (const s of doc.args.items.find((i) => i.id === A).stages) if (s.output === 'planner-v1') s.inserted = true
  })
  const res = runCli(['run-ops', '--plan', planPath, '--phase', phase, ...extra])
  assert.equal(res.status, 2, `${res.status} ${res.stdout}`)
  assert.ok(res.stderr.includes('aaaaaaaa') && res.stderr.includes('planner'), res.stderr)
  assert.equal(res.stdout.trim(), '')
})

test('adopt-notes A1/O3: --item renders only that item; an id matching no plan item exits 2', () => {
  const w = boundDoc()
  const [phase, extra, planPath] = adoptFiles(w, {
    [A]: [observedNote('specification', null, 'SPEC A')],
    [B]: [observedNote('specification', null, 'SPEC B')],
  })
  const all = ops(planPath, phase, extra)
  assert.deepEqual([...new Set(all.ops.map((o) => o.itemId))].sort(), [A, B].sort())
  const one = ops(planPath, phase, [...extra, '--item', 'bbbbbbbb'])
  assert.equal(one.ops.length, 2)
  assert.ok(one.ops.every((o) => o.itemId === B))
  const bad = runCli(['run-ops', '--plan', planPath, '--phase', phase, ...extra, '--item', 'deadbeef'])
  assert.equal(bad.status, 2, `${bad.status} ${bad.stdout}`)
  assert.ok(bad.stderr.includes('deadbeef'))
})

test('REPORT friction: a closed report puts friction: between close: and needs:, and none or empty adds no line', () => {
  const base = { event: 'closed', label: 'r-1', runId: '8f14e45f-ceea-4672-8a3e-5e8f4a9b7c10', closeReason: 'completed', counts: { done: 2 } }
  const text = (fields) => formatCoordinatorReport({ ...base, ...fields })
  const keys = (fields) => text(fields).split('\n').map((l) => l.split(':')[0])
  assert.deepEqual(keys({ friction: 'two seats raced a lock' }), ['TO report', 'run', 'decisions', 'items', 'close', 'friction', 'needs'])
  assert.ok(text({ friction: 'two seats raced a lock' }).endsWith('\nfriction: two seats raced a lock\nneeds: nothing'))
  for (const friction of ['none', 'None', '', undefined]) {
    assert.ok(!keys({ friction }).includes('friction'), String(friction))
  }
  assert.ok(!keys({ event: 'decision', friction: 'x' }).includes('friction'), 'only a closed report carries it')
  assert.equal(text({ friction: 'y'.repeat(300) }).split('\n').find((l) => l.startsWith('friction:')).length, 'friction: '.length + 120)
})

test('REPORT notice (8934e6dd N3): notice is a report event; a headline given to reportFields becomes the headline, and none leaves every other block unchanged', () => {
  const { bound } = boundDoc()
  const notice = formatCoordinatorReport(reportFields(bound, { event: 'notice', headline: 'routes aaaaaaaa: routed by the orchestrator', needs: 'nothing' }))
  const lines = notice.split('\n')
  assert.match(lines[0], /^TO report: run \S+ \([0-9a-f-]{1,8}\) notice: routes aaaaaaaa: routed by the orchestrator$/)
  assert.equal(lines.at(-1), 'needs: nothing')
  assert.equal(lines.find((l) => l.startsWith('decisions:')), 'decisions: none', 'a notice waits on nothing')
  assert.match(formatCoordinatorReport(reportFields(bound, { event: 'notice' })), /^TO report: .* notice: notice\n/)
  for (const event of ['planned', 'decision', 'paused', 'closed']) {
    // the options carry no headline key at all, so the block is the one reportFields builds without the new option
    const opts = { event, result: resultDoc() }
    assert.equal(Object.hasOwn(opts, 'headline'), false)
    const plain = formatCoordinatorReport(reportFields(bound, opts))
    assert.equal(plain, formatCoordinatorReport(reportFields(bound, { ...opts, headline: undefined })), event)
    const custom = formatCoordinatorReport(reportFields(bound, { ...opts, headline: 'custom' })).split(String.fromCharCode(10))
    assert.match(custom[0], /^TO report: run \S+ \([0-9a-f-]{1,8}\) \w+: custom$/, event)
    assert.ok(custom[0].includes(` ${event}: custom`), event)
    assert.deepEqual(custom.slice(1), plain.split(String.fromCharCode(10)).slice(1), `${event}: only the headline differs`)
  }
  assert.throws(() => reportFields(bound, { event: 'nope' }), /--event must be one of planned, decision, paused, closed, notice/)
})

test('REPORT decisions (8934e6dd O2): decisions a step raised itself are listed in a decision report and counted in its headline, once each; a notice still names none', () => {
  const { bound } = boundDoc()
  const raised = [{ decisionId: 'dddddddd-0000-4000-8000-000000000001', itemId: A }, { decisionId: 'dddddddd-0000-4000-8000-000000000001', itemId: A }]
  const text = formatCoordinatorReport(reportFields(bound, { event: 'decision', decisions: raised, needs: 'answer it' }))
  const lines = text.split(String.fromCharCode(10))
  assert.ok(lines[0].endsWith(' decision: 1 open decision'), lines[0])
  assert.equal(lines.find((l) => l.startsWith('decisions:')), 'decisions: dddddddd item aaaaaaaa')
  const notice = formatCoordinatorReport(reportFields(bound, { event: 'notice', decisions: raised }))
  assert.equal(notice.split(String.fromCharCode(10)).find((l) => l.startsWith('decisions:')), 'decisions: none')
  const none = formatCoordinatorReport(reportFields(bound, { event: 'decision' }))
  assert.equal(none.split(String.fromCharCode(10)).find((l) => l.startsWith('decisions:')), 'decisions: none')
})

test('REPORT settled (8934e6dd S5): a closed report puts settled: between friction: and needs:, and prints it only when given', () => {
  const base = { event: 'closed', label: 'r-1', runId: '8f14e45f-ceea-4672-8a3e-5e8f4a9b7c10', closeReason: 'completed', counts: { done: 2 }, friction: 'one lock race' }
  const keys = (fields) => formatCoordinatorReport({ ...base, ...fields }).split('\n').map((l) => l.split(':')[0])
  const line = 'findings fixed 2, follow-up 1, accepted 3; carry-ins rejected 0; ownership declared 1'
  assert.deepEqual(keys({ settled: line }), ['TO report', 'run', 'decisions', 'items', 'close', 'friction', 'settled', 'needs'])
  assert.ok(formatCoordinatorReport({ ...base, settled: line }).includes(`\nsettled: ${line}\nneeds: nothing`))
  assert.ok(!keys({}).includes('settled'), 'absent when not given')
  assert.ok(!keys({ settled: '' }).includes('settled'))
  assert.ok(!formatCoordinatorReport({ ...base, event: 'decision', settled: line }).includes('settled:'), 'only a closed report carries it')
  const { bound } = boundDoc()
  assert.equal(reportFields(bound, { event: 'closed', result: resultDoc(), close: {}, settled: line }).settled, line)
  assert.equal(Object.hasOwn(reportFields(bound, { event: 'closed', result: resultDoc(), close: {} }), 'settled'), false)
})
