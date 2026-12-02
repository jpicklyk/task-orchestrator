// Item d6282659 (P12 A1): the SEAT RULES hint under the two rule classes. Scenario S10 of the frozen test-plan, as spawned node
// hook runs against a stub server (the wire shapes of seat-rules-hint.test.mjs).
//
// Oracles: task-scope AC2 and AC6: implementer keys [protocol.entry-seat, protocol.commit, closure-notes, commit-message];
// a served read that answers without protocol.commit gives the list without it, and the fatal clause still names the seat's
// own protocol key (decision D2). The text form is the one pinned in seat-rules-hint.test.mjs expectedTexts.
// BLIND test author: no production file was opened.
//
// Fixture condition for each absence assertion: the twin run with protocol.commit served lists it.
// Forbidden-construct declaration: none.

import './hermetic-claude-config.mjs'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const HINT = fileURLToPath(new URL('../seat-skill-hint.mjs', import.meta.url))
const READ_TOOL = 'mcp__mcp-task-orchestrator__items_read'
const R = '11111111-1111-1111-1111-111111111111'
const U1 = '4a468f6c-9434-4cbf-97e8-b6c546c1b112'
const PC = 'protocol.commit'
const SERVED_FEATURES = ['seats', 'dispatchBySeat', 'seatDispatch', 'seatSkills', 'seatWrites']
const OTHER = ['commit-message', 'closure-notes', 'planning-sweeps', 'review-cited-claims', 'review-scoping', 'protocol.in-phase-seat', 'protocol.entry-seat', 'protocol.read-only-agent']

const tracked = []
after(() => {
  for (const d of tracked) rmSync(d, { recursive: true, force: true })
})
const fresh = (prefix) => {
  const d = mkdtempSync(join(tmpdir(), prefix))
  tracked.push(d)
  return d
}
const fixture = () => {
  const dir = fresh('to-rc-hint-')
  mkdirSync(join(dir, '.taskorchestrator'), { recursive: true })
  writeFileSync(join(dir, '.taskorchestrator', 'config.yaml'), `project:\n  rootId: ${R}\n`, 'utf-8')
  return { dir, tmp: fresh('to-rc-hint-tmp-') }
}

const okEnvelope = (data) => ({ status: 200, body: { ok: true, data, meta: { reqId: 'req00001' } } })
const rulesOk = (keys) => okEnvelope({ results: [{ ok: true, rootId: R, rules: keys.map((key) => ({ key, rulesVersion: 'v1', updatedAt: '2026-01-01T00:00:00Z' })) }], summary: { ok: 1, failed: 0 } })
const SEATS = [
  { name: 'planner', phase: 'queue', model: 'opus', effort: 'high', writes: false, skills: [], rules: ['planning-sweeps', 'review-cited-claims'] },
  { name: 'implementer', phase: 'work', model: 'sonnet', effort: 'medium', enters: true, writes: true, skills: [], rules: ['closure-notes', 'commit-message'] },
  { name: 'test-author', phase: 'work', model: 'sonnet', effort: 'medium', writes: true, skills: [], rules: ['commit-message'] },
  { name: 'reviewer', phase: 'review', model: 'opus', effort: 'high', writes: false, skills: [], rules: ['review-scoping', 'review-cited-claims'] },
]
const schemaView = (features) => okEnvelope({ type: 'feature-task', configFingerprint: 'fp', configSource: 'per-root', notes: [], seats: SEATS, features })

async function withStub({ rules, features }, body) {
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (d) => {
      raw += d
    })
    req.on('end', () => {
      let b = {}
      try {
        b = JSON.parse(raw)
      } catch {
        /* leave empty */
      }
      let reply = { status: 404, body: { ok: false, error: { code: 'not_found', kind: 'permanent', message: 'x' }, meta: { reqId: 'r2' } } }
      if (req.method === 'POST' && req.url === '/api/v1/ops/items_read' && b.select === 'schema') reply = schemaView(features)
      if (req.method === 'POST' && req.url === '/api/v1/ops/config' && b?.ops?.[0]?.op === 'rules') reply = rulesOk(rules)
      res.writeHead(reply.status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(reply.body))
    })
  })
  const sockets = new Set()
  server.on('connection', (s) => {
    sockets.add(s)
    s.on('close', () => sockets.delete(s))
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  try {
    return await body(`http://127.0.0.1:${server.address().port}`, fixture())
  } finally {
    for (const s of sockets) s.destroy()
    await new Promise((r) => server.close(r))
  }
}

function run(payload, fx, apiUrl) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, TEMP: fx.tmp, TMP: fx.tmp, TMPDIR: fx.tmp, TASK_ORCHESTRATOR_HOME: join(fx.dir, 'to-home-empty'), TASK_ORCHESTRATOR_CEILING: fx.dir, AGENT_CONFIG_DIR: fx.dir, TASK_ORCHESTRATOR_API_URL: apiUrl }
    delete env.TASK_ORCHESTRATOR_API_TOKEN
    delete env.TASK_ORCHESTRATOR_MODE
    delete env.CLAUDE_PROJECT_DIR
    const child = spawn(process.execPath, [HINT], { env, cwd: fx.dir })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => {
      stdout += d
    })
    child.stderr.on('data', (d) => {
      stderr += d
    })
    child.on('error', reject)
    child.on('close', (status) => resolve({ status, stdout, stderr }))
    child.stdin.end(JSON.stringify(payload))
  })
}

const ctxCall = ({ agentType, role, callerSeat }) => ({
  session_id: `rc-${randomUUID()}`,
  agent_id: 'agent-1',
  agent_type: agentType,
  tool_name: READ_TOOL,
  tool_input: { select: 'context', itemId: U1 },
  tool_response: {
    content: [{ type: 'text', text: 'ok' }],
    structuredContent: { ok: true, data: { item: { id: 'c0ffee00', title: 'Widget', role }, callerSeat }, meta: { reqId: 'req00001' } },
  },
})
const CTX = {
  implementer: { agentType: 'task-orchestrator:implementer', role: 'work', callerSeat: 'implementer' },
  author: { agentType: 'task-orchestrator:test-author', role: 'work', callerSeat: 'test-author' },
  planner: { agentType: 'task-orchestrator:planner', role: 'queue', callerSeat: 'planner' },
}

async function hintText({ rules, features = SERVED_FEATURES, ctx }) {
  return withStub({ rules, features }, async (apiUrl, fx) => {
    const res = await run(ctxCall(ctx), fx, apiUrl)
    assert.equal(res.status, 0, res.stderr)
    const out = res.stdout.trim() === '' ? {} : JSON.parse(res.stdout)
    return out.hookSpecificOutput?.additionalContext ?? ''
  })
}

/** The list after "in this order: " and the key the fatal clause names. */
function parsed(text) {
  const m = text.match(/in this order: (.*?)\. A not_found answer for ([^ ]+) is fatal/)
  assert.ok(m, `no SEAT RULES text in:\n${text}`)
  return { keys: m[1].split(', '), fatal: m[2] }
}

test('S10: a served implementer is told protocol.entry-seat, protocol.commit, closure-notes, commit-message; the fatal clause names the entry protocol', async () => {
  const text = await hintText({ rules: [PC, ...OTHER], ctx: CTX.implementer })
  const p = parsed(text)
  assert.deepEqual(p.keys, ['protocol.entry-seat', PC, 'closure-notes', 'commit-message'])
  assert.equal(p.fatal, 'protocol.entry-seat')
})

test('S10: a served read that answers without protocol.commit gives the list without it and the fatal clause still names protocol.entry-seat', async () => {
  const text = await hintText({ rules: OTHER, ctx: CTX.implementer })
  const p = parsed(text)
  assert.deepEqual(p.keys, ['protocol.entry-seat', 'closure-notes', 'commit-message'])
  assert.equal(p.fatal, 'protocol.entry-seat')
  assert.equal(text.includes(PC), false, 'the unserved key is not named anywhere in the hint')
})

test('S10 probes: a served test-author gets in-phase, protocol.commit, commit-message; a planner gets no protocol.commit; the old path (no seatWrites) keeps the implementer list', async () => {
  const author = parsed(await hintText({ rules: [PC, ...OTHER], ctx: CTX.author }))
  assert.deepEqual(author.keys, ['protocol.in-phase-seat', PC, 'commit-message'])
  assert.equal(author.fatal, 'protocol.in-phase-seat')
  const planner = parsed(await hintText({ rules: [PC, ...OTHER], ctx: CTX.planner }))
  assert.deepEqual(planner.keys, ['protocol.read-only-agent', 'planning-sweeps', 'review-cited-claims'])
  const old = parsed(await hintText({ rules: [PC, ...OTHER], features: ['seats', 'dispatchBySeat', 'seatDispatch', 'seatSkills'], ctx: CTX.implementer }))
  assert.deepEqual(old.keys, ['protocol.entry-seat', PC, 'closure-notes', 'commit-message'])
})
