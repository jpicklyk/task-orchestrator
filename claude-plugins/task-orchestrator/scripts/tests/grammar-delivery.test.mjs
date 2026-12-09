// Grammar delivery by note purpose (0021 answers 3-4, 0015; item 1d0be9fc). G1-G7 and R1-R2 match the item's
// task-scope Tests list. Oracles: decisions 0021/0015 and the frozen D1-D6, never the code's output. Fixture note keys
// are not legacy keys, so only the purpose can select a grammar. Each absence assertion has a twin that shows the key.

import '../../hooks/tests/hermetic-claude-config.mjs'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

import * as seatRules from '../../hooks/lib/seat-rules.mjs'
import { deriveStages, buildPlanDoc, planOrchestratorLine } from '../run-planner-lib.mjs'
import * as execLib from '../run-exec-lib.mjs'
import { verify } from '../lib/run-verify.mjs'
import { loadWaveCore } from '../lib/wave-core.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = resolve(HERE, '..', '..')
const FIXTURES = join(HERE, 'fixtures', 'run-planner')
const NOW = '2026-09-28T12:00:00Z'
const ITEM = 'aaaaaaaa-1111-4111-8111-111111111111'

const GRAMMAR = {
  'closure-record': 'grammar.closure-record',
  'findings-register': 'grammar.findings-register',
  'finding-dispositions': 'grammar.finding-dispositions',
  'test-plan': 'grammar.test-plan',
}
const GRAMMAR_KEYS = Object.values(GRAMMAR)
const PROTOCOLS = ['protocol.entry-seat', 'protocol.in-phase-seat', 'protocol.read-only-agent', 'protocol.orchestrator', 'protocol.commit']
const served = (...keys) => keys.map((key) => ({ key, rulesVersion: '1' }))
const FEATURES = ['seats', 'dispatchBySeat', 'seatDispatch', 'independent_of', 'rules', 'seatSkills', 'seatWrites', 'orchestratorNotes', 'orchestratorBinding']
const TABLE = seatRules.loadSeatRules()
const onlyGrammar = (keys) => (keys ?? []).filter((k) => k.startsWith('grammar.'))

// ---- the replaced-everything fixture --------------------------------------------------------------------------------

const note = (key, role, seat, purpose) => ({
  key, role, required: true, seat, owningSeat: seat, guidance: '', ...(purpose ? { purpose } : {}),
})
const seatDef = (name, phase, extra = {}) => ({ name, phase, model: 'sonnet', effort: 'medium', writes: false, skills: [], rules: [], ...extra })

/** A type whose every project default is empty: no skills, no rules, no orchestrator binding, blank guidance. */
function replacedSchema({ purposes = true } = {}) {
  const p = (x) => (purposes ? x : undefined)
  return {
    status: 'ok', type: 'scratch-a', configFingerprint: 'fp1', configSource: 'per-root',
    seats: [
      seatDef('planner', 'queue'),
      seatDef('implementer', 'work', { enters: true, writes: true }),
      seatDef('reviewer', 'review'),
      seatDef('auditor', 'review'),
    ],
    notes: [
      note('plan-of-tests', 'queue', 'planner', p('test-plan')),
      note('build-log', 'work', 'implementer'),
      note('wrap-up', 'work', 'orchestrator', p('closure-record')),
      note('verdicts', 'review', 'reviewer', p('findings-register')),
      note('audit-log', 'review', 'auditor'),
      note('dispositions-log', 'review', 'orchestrator', p('finding-dispositions')),
    ],
    orchestrator: { rules: [], skills: [], traits: [] },
  }
}

function snapshotOf(schema, rulesServed = served(...PROTOCOLS, ...GRAMMAR_KEYS), features = FEATURES) {
  const snap = JSON.parse(readFileSync(join(FIXTURES, 'independent-two.json'), 'utf8'))
  snap.features = features
  snap.rulesServed = rulesServed
  snap.candidates = snap.candidates.filter((c) => c.id === ITEM)
  snap.schemas = { [ITEM]: schema }
  return snap
}

function planOf(snap) {
  const built = buildPlanDoc(snap, { now: NOW })
  assert.equal(built.ok, true, JSON.stringify(built.errors))
  return built.doc
}

function doneResult(doc, commitsBySeat = {}, outputs = {}) {
  const item = doc.args.items[0]
  return {
    contract: 'implement-wave/result-v1', started: true, runId: doc.args.runId, planDocSlug: 'run/x',
    items: [{
      id: item.id, short: item.short, status: 'done', reason: 'ok', outputs,
      stages: item.stages.map((s) => ({ seat: s.seat, status: 'done', reason: 'ok', modelReported: 'sonnet', notes: [], commits: commitsBySeat[s.seat] ?? { pre: '', post: '' }, files: [] })),
    }],
    refused: [], deferred: [],
  }
}

function lanesOf(doc, snap) {
  const args = execLib.reviewWaveArgs(loadWaveCore(), doc, snap, doneResult(doc), [doc.args.items[0].short])
  return Object.fromEntries(args.items[0].stages.map((s) => [s.seat, s]))
}

const lineKeys = (line) => {
  // Keys are lower case and hold dots, so the list ends at the last dot before the next (capitalised) sentence.
  const m = line.match(/in this order: ([a-z0-9._, -]*[a-z0-9_-])\./)
  assert.ok(m, `no key list in: ${line}`)
  return m[1].split(', ')
}

// ---- G1-G2: the resolver ----------------------------------------------------------------------------------------------

test('G1: seatRulesFor orders commit, grammar, note, declared; an unserved grammar is dropped and reported', () => {
  const base = { seat: 'implementer', enters: true, writes: true, protocol: 'protocol.entry-seat', grammar: ['grammar.closure-record'], noteRules: ['note-rule'] }
  const all = new Set(['protocol.commit', 'grammar.closure-record', 'note-rule', 'x-rule'])
  assert.deepEqual(
    seatRules.seatRulesFor(TABLE, { ...base, declared: ['x-rule', 'grammar.closure-record'], served: all }).rules,
    ['protocol.commit', 'grammar.closure-record', 'note-rule', 'x-rule'],
  )
  const unserved = seatRules.seatRulesFor(TABLE, { ...base, declared: [], served: new Set(['protocol.commit', 'note-rule']) })
  assert.deepEqual(unserved.rules, ['protocol.commit', 'note-rule'])
  assert.deepEqual(unserved.degradations, ['seat rule grammar.closure-record not served (implementer)'])
  assert.deepEqual(seatRules.seatRulesFor(TABLE, { ...base, declared: [], served: null }).rules, ['protocol.commit', 'grammar.closure-record', 'note-rule'])
})

test('G2: grammarRulesFor maps purposes in note order, distinct, and ignores every other purpose and shape', () => {
  const notes = [
    { key: 'a', purpose: 'finding-dispositions' }, { key: 'b', purpose: 'carry-in-dispositions' }, { key: 'c', purpose: 'goal' },
    { key: 'd' }, null, 'test-plan', ['test-plan'], { key: 'e', purpose: 7 }, { key: 'f', purpose: 'toString' },
    { key: 'g', purpose: 'test-plan' }, { key: 'h', purpose: 'finding-dispositions' },
  ]
  assert.deepEqual(seatRules.grammarRulesFor(TABLE, notes), ['grammar.finding-dispositions', 'grammar.test-plan'])
  const { grammar, ...bare } = TABLE
  assert.deepEqual(seatRules.grammarRulesFor(bare, notes), [])
  assert.deepEqual(seatRules.grammarRulesFor(TABLE, undefined), [])
})

// ---- G3-G5: the run planner -------------------------------------------------------------------------------------------

const candidate = { id: ITEM, short: 'aaaaaaaa', title: 'A', type: 'scratch-a', role: 'queue', parentId: null, traits: [] }

test('G3: a planner owning a test-plan note with rules [] gets grammar.test-plan; without the purpose it gets none', () => {
  const ctx = { rulesServed: served(...PROTOCOLS, ...GRAMMAR_KEYS), noteOwners: [], features: FEATURES }
  const stageOf = (schema, seat) => deriveStages(candidate, schema, ctx).stages.find((s) => s.seat === seat)
  assert.deepEqual(stageOf(replacedSchema(), 'planner').rules, ['grammar.test-plan'])
  assert.deepEqual(onlyGrammar(stageOf(replacedSchema({ purposes: false }), 'planner').rules), [])
  assert.deepEqual(onlyGrammar(stageOf(replacedSchema(), 'implementer').rules), [], 'the orchestrator-owned closure note is not the implementer\'s')
})

test('G4: the lane of the findings-register owner carries grammar.findings-register; another review seat carries none', () => {
  const snap = snapshotOf(replacedSchema())
  const lanes = lanesOf(planOf(snap), snap)
  assert.deepEqual(lanes.reviewer.rules, ['grammar.findings-register'])
  assert.deepEqual(onlyGrammar(lanes.auditor.rules), [])
})

test('G5: the plan line names the grammar of the orchestrator\'s notes after protocol.orchestrator', () => {
  const schema = replacedSchema()
  schema.orchestrator = { rules: ['x-rule'], skills: [] }
  const rulesServed = served(...PROTOCOLS, ...GRAMMAR_KEYS, 'x-rule')
  const line = planOrchestratorLine(snapshotOf(schema, rulesServed), [ITEM])
  assert.deepEqual(lineKeys(line), ['protocol.orchestrator', 'grammar.closure-record', 'grammar.finding-dispositions', 'x-rule'])
})

test('G5: without orchestratorBinding the grammar is still named and no project rule is', () => {
  const schema = replacedSchema()
  schema.orchestrator = { rules: ['x-rule'], skills: [] }
  const features = FEATURES.filter((f) => f !== 'orchestratorBinding')
  const line = planOrchestratorLine(snapshotOf(schema, served(...PROTOCOLS, ...GRAMMAR_KEYS, 'x-rule'), features), [ITEM])
  assert.deepEqual(lineKeys(line), ['protocol.orchestrator', 'grammar.closure-record', 'grammar.finding-dispositions'])
  assert.ok(!line.includes('only the protocol key is named'), line)
  assert.ok(line.includes('no project rule'), line)
})

test('G5: without orchestratorNotes the owner is the note\'s seat', () => {
  const schema = replacedSchema()
  for (const n of schema.notes) delete n.owningSeat
  const line = planOrchestratorLine(snapshotOf(schema, undefined, FEATURES.filter((f) => f !== 'orchestratorNotes')), [ITEM])
  assert.deepEqual(lineKeys(line), ['protocol.orchestrator', 'grammar.closure-record', 'grammar.finding-dispositions'])
})

test('G5: an unserved orchestrator grammar is dropped and reported', () => {
  const line = planOrchestratorLine(snapshotOf(replacedSchema(), served(...PROTOCOLS, 'grammar.finding-dispositions')), [ITEM])
  assert.deepEqual(lineKeys(line), ['protocol.orchestrator', 'grammar.finding-dispositions'])
  assert.ok(line.includes('orchestrator rule grammar.closure-record not served'), line)
})

// ---- G6: the seat hint hook -------------------------------------------------------------------------------------------

const HINT = join(PLUGIN, 'hooks', 'seat-skill-hint.mjs')
const temps = []
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }) })
const fresh = (prefix) => { const d = mkdtempSync(join(tmpdir(), prefix)); temps.push(d); return d }

async function hintText(schema) {
  const ok = (data) => ({ ok: true, data, meta: { reqId: 'req00001' } })
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (d) => { raw += d })
    req.on('end', () => {
      const body = JSON.parse(raw || '{}')
      const reply = req.url === '/api/v1/ops/items_read'
        ? ok(schema)
        : ok({ results: [{ ok: true, rules: served(...PROTOCOLS, ...GRAMMAR_KEYS) }], summary: { ok: 1, failed: 0 } })
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(reply))
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  try {
    const dir = fresh('to-grammar-hint-')
    const tmp = fresh('to-grammar-hint-tmp-')
    mkdirSync(join(dir, '.taskorchestrator'), { recursive: true })
    writeFileSync(join(dir, '.taskorchestrator', 'config.yaml'), 'project:\n  rootId: 11111111-1111-1111-1111-111111111111\n')
    const env = { ...process.env, TEMP: tmp, TMP: tmp, TMPDIR: tmp, TASK_ORCHESTRATOR_HOME: join(dir, 'home'), TASK_ORCHESTRATOR_CEILING: dir, AGENT_CONFIG_DIR: dir, TASK_ORCHESTRATOR_API_URL: `http://127.0.0.1:${server.address().port}` }
    delete env.TASK_ORCHESTRATOR_API_TOKEN
    delete env.TASK_ORCHESTRATOR_MODE
    delete env.CLAUDE_PROJECT_DIR
    const payload = {
      session_id: `g6-${randomUUID()}`, agent_id: 'agent-1', agent_type: 'task-orchestrator:planner',
      tool_name: 'mcp__mcp-task-orchestrator__items_read', tool_input: { select: 'context', itemId: ITEM },
      tool_response: { content: [{ type: 'text', text: 'ok' }], structuredContent: { ok: true, data: { item: { id: 'aaaaaaaa', role: 'queue' }, callerSeat: 'planner' } } },
    }
    const stdout = await new Promise((done, fail) => {
      const child = spawn(process.execPath, [HINT], { env, cwd: dir })
      let out = ''
      child.stdout.on('data', (d) => { out += d })
      child.on('error', fail)
      child.on('close', () => done(out))
      child.stdin.end(JSON.stringify(payload))
    })
    return JSON.parse(stdout || '{}').hookSpecificOutput?.additionalContext ?? ''
  } finally {
    server.closeAllConnections()
    await new Promise((r) => server.close(r))
  }
}

test('G6: the SEAT RULES line names the grammar of the notes the seat owns, and none without the purpose', async () => {
  const marked = await hintText(replacedSchema())
  assert.ok(marked.includes('in this order: protocol.in-phase-seat, grammar.test-plan.'), marked)
  const plain = await hintText(replacedSchema({ purposes: false }))
  assert.ok(plain.includes('in this order: protocol.in-phase-seat.'), plain)
})

// ---- G7: the table ----------------------------------------------------------------------------------------------------

test('G7: the table maps the four parsed purposes to bundled grammar keys and the generated regions are current', () => {
  assert.deepEqual(TABLE.grammar, GRAMMAR)
  const manifest = JSON.parse(readFileSync(join(PLUGIN, 'bundled-rules', 'manifest.json'), 'utf8'))
  for (const key of Object.values(TABLE.grammar)) {
    assert.ok(key.startsWith('grammar.'), key)
    assert.ok(Object.prototype.hasOwnProperty.call(manifest, key), key)
  }
  const check = spawnSync(process.execPath, [join(PLUGIN, 'scripts', 'gen-seat-rules.mjs'), '--check'], { encoding: 'utf8' })
  assert.equal(check.status, 0, check.stdout + check.stderr)
})

// ---- R1-R2: replace everything (AC3) ----------------------------------------------------------------------------------

function replaceEverything(purposes) {
  const snap = snapshotOf(replacedSchema({ purposes }))
  const doc = planOf(snap)
  const item = doc.args.items[0]
  const sha = 'b'.repeat(40)
  const base = doc.args.baseSha
  const planner = {
    proceed: true, blockReason: 'none', diagnosisCorrections: 'none', defectClassSiblings: 'none', decisions: 'none',
    missingApiOrSeam: 'none', testPlanStatus: 'none', mainFiles: ['src/x.js'], docFiles: [], testFiles: [], existingTestEdits: [], redProofShape: 'none', sweep: [],
  }
  const result = doneResult(doc, { planner: { pre: base, post: base }, implementer: { pre: base, post: sha } }, { planner })
  const gitFacts = { exists: { [base]: true, [sha]: true }, commits: [{ sha, subject: `feat(x): build [${item.short}]`, body: 'why\n\nSeat: implementer', files: ['src/x.js'] }] }
  const verified = verify(doc, result, gitFacts)
  const stages = Object.fromEntries(item.stages.map((s) => [s.seat, onlyGrammar(s.rules)]))
  const lanes = Object.fromEntries(Object.entries(lanesOf(doc, snap)).map(([seat, s]) => [seat, onlyGrammar(s.rules)]))
  return { doc, verified, stages, lanes, orchestrator: onlyGrammar(lineKeys(doc.args.orchestratorLine)) }
}

test('R1: with every default list empty and every guidance blank the run plans and verifies, and each owner has its grammar', () => {
  const r = replaceEverything(true)
  assert.deepEqual(r.stages, { planner: ['grammar.test-plan'], implementer: [] })
  assert.deepEqual(r.lanes, { reviewer: ['grammar.findings-register'], auditor: [] })
  assert.deepEqual(r.orchestrator, ['grammar.closure-record', 'grammar.finding-dispositions'])
  assert.deepEqual(r.doc.meta.degradations, [])
  assert.equal(r.verified.ok, true, JSON.stringify(r.verified))
})

test('R2: the same with the purposes stripped delivers no grammar anywhere', () => {
  const r = replaceEverything(false)
  assert.deepEqual(r.stages, { planner: [], implementer: [] })
  assert.deepEqual(r.lanes, { reviewer: [], auditor: [] })
  assert.deepEqual(r.orchestrator, [])
  assert.equal(r.verified.ok, true, JSON.stringify(r.verified))
})
