// Grammar text is not replaceable (0021 answer 4; item 1d0be9fc, AC2). C1-C6 match the item's task-scope Tests list.
// Oracles: decision 0021 and the frozen D4, never the hook's output. Each reserved-key assertion has a non-reserved twin.

import './hermetic-claude-config.mjs'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  configFingerprint,
  normalizeForFingerprint,
  planRuleSync,
  planBundledSync,
  planBundledArchive,
  formatRuleSyncSummary,
} from '../config-sync.mjs'

const HOOK = fileURLToPath(new URL('../config-sync.mjs', import.meta.url))
const BUNDLED_DIR = fileURLToPath(new URL('../../bundled-rules/', import.meta.url))
const sha = (buf) => createHash('sha256').update(buf).digest('hex')
const UNKNOWN = 'f'.repeat(64)
const G = 'grammar.test-plan'
const REASON = 'grammar text is not replaceable'

const cur = Buffer.from('current\n')
const OLD = sha(Buffer.from('older\n'))
const manifest = { [G]: [OLD, sha(cur)], plain: [OLD, sha(cur)] }
const bundled = [{ key: G, bytes: cur }, { key: 'plain', bytes: cur }]

test('C1: a workspace grammar file is skipped with the reason, and a plain one is pushed', () => {
  const bytes = Buffer.from('mine\n')
  const plan = planRuleSync([{ key: 'grammar.x', bytes }, { key: 'plain', bytes }], new Map())
  assert.deepEqual(plan.skipped, [{ key: 'grammar.x', reason: REASON }])
  assert.deepEqual(plan.toPush.map((r) => r.key), ['plain'])
  assert.equal(plan.unchangedCount, 0)
  const same = planRuleSync([{ key: 'grammar.x', bytes }], new Map([['grammar.x', sha(bytes)]]))
  assert.deepEqual(same.skipped, [{ key: 'grammar.x', reason: REASON }], 'never counted in sync either')
  assert.equal(same.unchangedCount, 0)
})

test('C2: a workspace key never suppresses a bundled grammar, and a customised copy is pushed over', () => {
  const workspaceKeys = new Set([G, 'plain'])
  const absent = planBundledSync({ bundled, manifest, serverVersions: new Map(), workspaceKeys })
  assert.deepEqual(absent.toPush.map((r) => [r.key, r.reason]), [[G, 'absent']])
  for (const hash of [UNKNOWN, null, '']) {
    const plan = planBundledSync({ bundled, manifest, serverVersions: new Map([[G, hash], ['plain', hash]]), workspaceKeys: new Set() })
    assert.deepEqual(plan.toPush.map((r) => [r.key, r.reason]), [[G, 'customised']], JSON.stringify(hash))
    assert.deepEqual(plan.untouched, ['plain'])
  }
})

test('C3: a customised grammar copy is archived in a lifecycle-free root; a customised plain copy is kept', () => {
  const plan = planBundledArchive({
    manifest, serverVersions: new Map([[G, UNKNOWN], ['plain', UNKNOWN]]), archivedKeys: new Set(), workspaceKeys: new Set([G, 'plain']),
  })
  assert.deepEqual(plan, { toArchive: [G], untouched: [] })
  const twin = planBundledArchive({ manifest, serverVersions: new Map([[G, UNKNOWN], ['plain', UNKNOWN]]), archivedKeys: new Set(), workspaceKeys: new Set() })
  assert.deepEqual(twin, { toArchive: [G], untouched: ['plain'] })
})

test('C4: an archived grammar copy at an unknown hash is restored and brought current', () => {
  const plan = planBundledSync({
    bundled, manifest, serverVersions: new Map(), workspaceKeys: new Set(), archivedVersions: new Map([[G, UNKNOWN], ['plain', UNKNOWN]]),
  })
  assert.deepEqual(plan.toUnarchive.map((r) => [r.key, r.upsert]), [[G, true]])
  assert.deepEqual(plan.untouched, ['plain'])
})

// ---- C5: the hook end to end ----------------------------------------------------------------------------------------

const temps = []
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }) })
const fresh = (prefix) => { const d = mkdtempSync(join(tmpdir(), prefix)); temps.push(d); return d }
const bundledBody = (key) => normalizeForFingerprint(readFileSync(join(BUNDLED_DIR, `${key}.md`)))

test('C5: the workspace grammar text is never sent and a customised server copy is replaced and named', async () => {
  const dir = fresh('to-grammar-sync-')
  const configText = 'project:\n  rootId: "root-grammar"\n'
  mkdirSync(join(dir, '.taskorchestrator', 'rules'), { recursive: true })
  writeFileSync(join(dir, '.taskorchestrator', 'config.yaml'), configText)
  writeFileSync(join(dir, '.taskorchestrator', 'rules', `${G}.md`), 'workspace replacement\n')

  const RETIRED_KEYS = ['commit-discipline'] // manifest entry kept, body file deleted
  const keys = Object.keys(JSON.parse(readFileSync(join(BUNDLED_DIR, 'manifest.json'), 'utf8'))).filter((k) => !RETIRED_KEYS.includes(k))
  // G is absent on the server; the closure grammar is customised there.
  const items = keys.filter((k) => k !== G).map((k) => ({
    slug: k, version: 3, contentHash: k === 'grammar.closure-record' ? UNKNOWN : sha(bundledBody(k)),
  }))
  const writes = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (d) => { raw += d })
    req.on('end', () => {
      const body = JSON.parse(raw)
      const ok = (data) => ({ ok: true, data, meta: { reqId: 'req00001' } })
      let reply
      if (req.url === '/api/v1/ops/config') {
        reply = ok({ results: [{ ok: true, version: 1, fingerprint: configFingerprint(Buffer.from(configText)), relation: 'current' }] })
      } else if (req.url === '/api/v1/ops/docs_read') {
        reply = ok({ items, page: {} })
      } else {
        writes.push(body.ops[0])
        reply = ok({ results: [{ ok: true }] })
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(reply))
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  let stdout
  try {
    const env = { ...process.env, TASK_ORCHESTRATOR_HOME: fresh('to-grammar-home-'), AGENT_CONFIG_DIR: dir, TASK_ORCHESTRATOR_API_URL: `http://127.0.0.1:${server.address().port}` }
    delete env.TASK_ORCHESTRATOR_API_TOKEN
    delete env.TASK_ORCHESTRATOR_CEILING
    stdout = await new Promise((done, fail) => {
      const child = spawn(process.execPath, [HOOK], { env, cwd: dir })
      let out = ''
      child.stdout.on('data', (d) => { out += d })
      child.on('error', fail)
      child.on('close', () => done(out))
      child.stdin.end(JSON.stringify({ hook_event_name: 'SessionStart' }))
    })
  } finally {
    server.closeAllConnections()
    await new Promise((r) => server.close(r))
  }
  const line = JSON.parse(stdout).hookSpecificOutput.additionalContext
  assert.deepEqual(writes.map((w) => [w.op, w.slug]).sort(), [['upsert', 'grammar.closure-record'], ['upsert', G]])
  for (const w of writes) assert.equal(w.body, bundledBody(w.slug).toString('utf8'), w.slug)
  assert.ok(line.includes(`skipped: ${G} (${REASON})`), line)
  assert.ok(line.includes('replaced customised grammar copy: grammar.closure-record'), line)
  assert.ok(!line.includes('kept unrecognized server copy'), line)
})

test('C6: the replaced clause follows unarchived and precedes skipped', () => {
  const text = formatRuleSyncSummary({
    pushedKeys: [G], unchangedCount: 1, failed: [], skipped: [{ key: 'grammar.x', reason: REASON }],
    archivedKeys: ['a'], unarchivedKeys: ['u'], replacedKeys: [G, 'grammar.closure-record'],
  })
  assert.equal(text, `pushed 1 (${G}); 1 in sync.; archived bundled build rules: a; unarchived: u; replaced customised grammar copy: ${G}, grammar.closure-record; skipped: grammar.x (${REASON})`)
  assert.ok(!formatRuleSyncSummary({ pushedKeys: [], unchangedCount: 0, skipped: [], failed: [] }).includes('replaced'))
})
