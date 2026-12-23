// retro-metrics-refusals.test.mjs -- the refusals section of `run-planner retro-metrics` and of the pure
// module scripts/lib/retro-metrics.mjs, plus the text pins of the retrospective skill files (item 27d5be5a,
// unit B, scenarios R1-R7). Oracles: the item's specification section 4 and the api-reference `report`
// `refusals` select (current/docs/api-reference.md, refusals row); every number is hand-summed here.

import '../../hooks/tests/hermetic-home.mjs'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { retroMetrics } from '../lib/retro-metrics.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = join(HERE, '..', '..')
const RUN_PLANNER = join(HERE, '..', 'run-planner.mjs')
const TMP = mkdtempSync(join(tmpdir(), 'retro-refusals-'))
after(() => rmSync(TMP, { recursive: true, force: true }))

const ID_A = 'aaaaaaaa-1111-4111-8111-111111111111'
const ROOT = 'ce064d2c-7c03-4eac-ae7d-89a14c2ba273'
const text = (rel) => readFileSync(join(PLUGIN, rel), 'utf8')

// -- the pure module (R1, R2) ----------------------------------------------------------------------

// byCheck: exit/notes-missing 3 (implementer) + 2 (reviewer) = 5; dispatch/model-missing 5 (tie on count, so
// point order: dispatch before exit); seat_entry/skills-missing 1.
const SERVED = (total) => ({
  scope: { rootId: ROOT },
  window: { since: '2026-12-01T00:00:00.000Z', until: '2026-12-08T00:00:00.000Z' },
  refusals: {
    total,
    items: [
      { point: 'exit', check: 'notes-missing', seat: 'implementer', count: 3 },
      { point: 'dispatch', check: 'model-missing', count: 5 },
      { point: 'exit', check: 'notes-missing', seat: 'reviewer', count: 2 },
      { point: 'seat_entry', check: 'skills-missing', seat: 'implementer', count: 1 },
    ],
  },
  ruleDigests: { total: 0, items: [] },
  rejections: { total: 1, items: [{ code: 'gate_blocked', count: 1 }] },
  overflow: false,
})

test('R1: refusals pass through, byCheck sums over seat and sorts, byCheckPartial follows total', () => {
  const r = retroMetrics({ refusals: SERVED(11) }).refusals
  assert.deepEqual(r.window, SERVED(11).window)
  assert.equal(r.rootId, ROOT)
  assert.deepEqual(r.refusals, SERVED(11).refusals)
  assert.deepEqual(r.ruleDigests, { total: 0, items: [] })
  assert.deepEqual(r.rejections, { total: 1, items: [{ code: 'gate_blocked', count: 1 }] })
  assert.equal(r.overflow, false)
  assert.deepEqual(r.byCheck, [
    { point: 'dispatch', check: 'model-missing', count: 5 },
    { point: 'exit', check: 'notes-missing', count: 5 },
    { point: 'seat_entry', check: 'skills-missing', count: 1 },
  ])
  assert.equal(r.byCheckPartial, false)
  // total 51 against 11 served rows' sum of 4 groups: the select capped its list
  const partial = SERVED(51)
  partial.refusals.items = Array.from({ length: 50 }, (_, i) => ({ point: 'exit', check: 'c' + String(i).padStart(2, '0'), count: 1 }))
  assert.equal(retroMetrics({ refusals: partial }).refusals.byCheckPartial, true)
})

test('R2: no input reads not measured', () => {
  assert.deepEqual(retroMetrics({}).refusals, { measured: false, reason: 'not measured' })
  assert.deepEqual(retroMetrics({ refusals: { measured: false, reason: 'no --root' } }).refusals, { measured: false, reason: 'no --root' })
})

// -- the CLI against a fake server (R3-R6) ---------------------------------------------------------

function startFake({ features, refusalsAnswer }) {
  const calls = []
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        let body = {}
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch { body = {} }
        const m = /^\/api\/v1\/ops\/([^/?]+)/.exec(req.url)
        calls.push({ method: req.method, url: req.url, tool: m ? m[1] : null, body })
        const send = (status, json) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(json)) }
        const okj = (data) => send(200, { ok: true, data, meta: { reqId: 'x' } })
        if (req.url.startsWith('/.well-known/')) return features ? send(200, { version: '4.0.0', features }) : send(404, {})
        const tool = m && m[1]
        if (tool === 'items_read') {
          if (body.select === 'get') return okj({ id: ID_A, type: 'feature-task', rootId: ROOT, role: 'terminal', traits: [] })
          if (body.select === 'schema') return okj({ type: 'feature-task', notes: [] })
          return okj({ items: [], page: { total: 0, truncated: false } })
        }
        if (tool === 'notes_read') return send(404, { ok: false, error: { code: 'not_found', message: 'x' }, meta: { reqId: 'x' } })
        if (tool === 'report' && body.select === 'refusals') {
          const a = refusalsAnswer(body)
          return a.status ? send(a.status, a.json) : okj(a)
        }
        if (tool === 'report') return okj({ items: [], page: { total: 0, truncated: false }, window: { since: body.since } })
        return send(404, { ok: false, error: { code: 'not_found', message: 'x' }, meta: { reqId: 'x' } })
      })
    })
    server.listen(0, '127.0.0.1', () => resolve({ server, calls, url: 'http://127.0.0.1:' + server.address().port }))
  })
}
const stop = (f) => new Promise((r) => f.server.close(r))

function runCli(args, url) {
  const dir = mkdtempSync(join(TMP, 'cwd-'))
  const env = { ...process.env, CLAUDE_CONFIG_DIR: join(dir, 'cc'), TASK_ORCHESTRATOR_CEILING: dir, AGENT_CONFIG_DIR: dir, HOME: dir, USERPROFILE: dir, TASK_ORCHESTRATOR_HOME: join(dir, 'to') }
  delete env.TASK_ORCHESTRATOR_API_TOKEN
  if (url) env.TASK_ORCHESTRATOR_API_URL = url
  else delete env.TASK_ORCHESTRATOR_API_URL
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [RUN_PLANNER, 'retro-metrics', ...args], { cwd: dir, env })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (c) => { stdout += c })
    child.stderr.on('data', (c) => { stderr += c })
    child.on('close', (status) => resolve({ status, stdout, stderr }))
  })
}
const json = (r) => { assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout) }
const SINCE = () => new Date(Date.now() - 2 * 86400000).toISOString()
const answer = (body) => ({ ...SERVED(11), window: { since: body.since, until: new Date().toISOString() } })

test('R3: one refusals report call with the noteVolume window, no runId, no groupBy; the section is filled', async () => {
  const fake = await startFake({ features: ['refusalLog'], refusalsAnswer: answer })
  try {
    const since = SINCE()
    const doc = json(await runCli(['--root', ROOT, '--item', ID_A, '--since', since], fake.url))
    const reads = fake.calls.filter((c) => c.tool === 'report' && c.body.select === 'refusals')
    assert.equal(reads.length, 1)
    assert.equal(reads[0].body.rootId, ROOT)
    assert.equal(reads[0].body.since, since)
    assert.equal(reads[0].body.since, doc.noteVolume.window.since)
    assert.equal('runId' in reads[0].body, false)
    assert.equal('groupBy' in reads[0].body, false)
    assert.equal(doc.refusals.rootId, ROOT)
    assert.equal(doc.refusals.byCheck[0].count, 5)
    assert.equal(doc.refusals.byCheckPartial, false)
  } finally { await stop(fake) }
})

test('R4: a server whose well-known lacks refusalLog gets no refusals call; noteVolume is unchanged', async () => {
  const fake = await startFake({ features: null, refusalsAnswer: answer })
  try {
    const doc = json(await runCli(['--root', ROOT, '--item', ID_A, '--since', SINCE()], fake.url))
    assert.deepEqual(doc.refusals, { measured: false, reason: 'server without refusalLog' })
    assert.equal(fake.calls.some((c) => c.body && c.body.select === 'refusals'), false)
    assert.ok(doc.noteVolume.window, 'noteVolume measured')
  } finally { await stop(fake) }
})

test('R5: an error code reads as the reason; the other sections stay and gaps is unchanged', async () => {
  const good = await startFake({ features: ['refusalLog'], refusalsAnswer: answer })
  const bad = await startFake({ features: ['refusalLog'], refusalsAnswer: () => ({ status: 403, json: { ok: false, error: { code: 'forbidden', message: 'x' }, meta: { reqId: 'x' } } }) })
  try {
    const since = SINCE()
    const base = json(await runCli(['--root', ROOT, '--item', ID_A, '--since', since], good.url))
    const doc = json(await runCli(['--root', ROOT, '--item', ID_A, '--since', since], bad.url))
    assert.deepEqual(doc.refusals, { measured: false, reason: 'forbidden' })
    assert.ok(doc.noteVolume.window)
    assert.deepEqual(doc.gaps, base.gaps)
  } finally { await stop(good); await stop(bad) }
})

test('R6: no --root reads no --root; --self-only carries no refusals', async () => {
  const fake = await startFake({ features: ['refusalLog'], refusalsAnswer: answer })
  try {
    const noRoot = json(await runCli(['--item', ID_A], fake.url))
    assert.deepEqual(noRoot.refusals, { measured: false, reason: 'no --root' })
    const selfOnly = json(await runCli(['--root', ROOT, '--self-only'], fake.url))
    assert.equal('refusals' in selfOnly, false)
    assert.equal(fake.calls.some((c) => c.body && c.body.select === 'refusals'), false)
  } finally { await stop(fake) }
})

// -- text pins (R7) --------------------------------------------------------------------------------

test('R7: the skill files carry the refusals text', () => {
  const metrics = text('skills/session-retrospective/references/metrics.md')
  assert.match(metrics, /^\| `refusals` \|/m)
  assert.match(metrics, /byCheckPartial/)
  assert.match(metrics, /overflow/)
  const evaluation = text('skills/session-retrospective/references/evaluation.md')
  const trends = evaluation.slice(evaluation.indexOf('## Standing trends'))
  assert.match(trends, /^Three trends get one evidence note every run/m)
  assert.match(trends, /guard-refusals/)
  assert.match(evaluation, /Refusals:/)
  assert.match(text('skills/session-retrospective/references/routing.md'), /guard-refusals/)
  assert.match(text('skills/session-retrospective/SKILL.md'), /`refusals`/)
  assert.match(text('skills/configure-server/SKILL.md'), /refusal log[\s\S]{0,120}`runs`/)
})
