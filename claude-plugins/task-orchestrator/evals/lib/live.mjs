// live.mjs -- the skill-independent half of a set's live cases (run-live.mjs): one `claude -p` per case against a
// throwaway server, then a read-back over REST. The container, the sandbox, the gh stub and the child environment are
// the director eval's (../director/run-evals.mjs, see its README). Needs Docker and spends model tokens; CI does not
// run it.
//
//   node run-live.mjs [--case <id>]... [--model <alias>] [--image <tag>]
//
// A case is { id, seed(api, ctx) -> state, prompt(state), read(api, state) -> observed, grade(observed, state) ->
// { check name: boolean } }. ctx: { rootId, name, work, writeConfig(yaml) }. Exit codes: 0 every check passed, 1 a
// check failed or a case errored, 2 bad arguments or a missing image, 3 the gh preflight refused.

import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  buildChildEnv, ghPreflight, makeApi, makeSandbox, owned, resolveOn, startServer, teardown,
} from '../director/run-evals.mjs'

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const DEFAULT_IMAGE = 'task-orchestrator:dev'
const MAX_TURNS = 40
const TIMEOUT_MS = 7 * 60 * 1000

export function parseLiveArgs(argv) {
  const a = { cases: [], model: null, image: DEFAULT_IMAGE }
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]]
    if (!['--case', '--model', '--image'].includes(flag)) throw new Error(`unknown argument ${flag}`)
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value`)
    if (flag === '--case') a.cases.push(value)
    else a[flag.slice(2)] = value
  }
  return a
}

/** The items the server holds beyond the seeded ids, each as items_read get answers it. */
export async function newItems(api, seeded) {
  const listed = await api.read('items_read', { select: 'list', limit: 200 })
  const fresh = listed.items.filter((i) => !seeded.some((id) => id.startsWith(i.id) || i.id.startsWith(id)))
  return Promise.all(fresh.map((i) => api.read('items_read', { select: 'get', itemId: i.id })))
}

/** A note of an item as notes_read get answers it, or null. */
export async function noteOf(api, itemId, key) {
  const listed = await api.read('notes_read', { select: 'list', itemId })
  if (!(listed.items || []).some((n) => n.key === key)) return null
  return api.read('notes_read', { select: 'get', itemId, key })
}

function runClaude(a, prompt, base, sandbox, work) {
  const mcpConfig = path.join(sandbox.dir, 'mcp.json')
  fs.writeFileSync(mcpConfig, JSON.stringify({
    mcpServers: {
      'mcp-task-orchestrator': { type: 'http', url: `${base}/mcp` },
      'mcp-task-orchestrator-director': { type: 'http', url: `${base}/mcp/director` },
    },
  }))
  const { env } = buildChildEnv(sandbox)
  Object.assign(env, { TASK_ORCHESTRATOR_API_URL: base, AGENT_CONFIG_DIR: work, TASK_ORCHESTRATOR_CEILING: work })
  delete env.TASK_ORCHESTRATOR_API_TOKEN
  const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') || 'PATH'
  const claude = resolveOn('claude', process.env[key])
  if (!claude) throw new Error('claude is not on PATH')
  const args = [
    '-p', prompt, '--plugin-dir', PLUGIN, '--strict-mcp-config', '--mcp-config', mcpConfig, '--setting-sources', 'project',
    '--max-turns', String(MAX_TURNS), ...(a.model ? ['--model', a.model] : []), '--effort', 'medium',
    '--disallowedTools', 'Agent', 'Task',
    '--allowedTools', 'mcp__mcp-task-orchestrator', 'mcp__mcp-task-orchestrator-director', 'Skill', 'Read', 'Bash(git:*)', 'Bash(node:*)',
    '--output-format', 'stream-json', '--verbose',
  ]
  return new Promise((resolve) => {
    const child = spawn(claude, args, { cwd: work, env, stdio: ['ignore', 'pipe', 'pipe'] })
    owned.children.add(child)
    let out = ''
    let err = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS)
    const done = (code) => {
      clearTimeout(timer)
      owned.children.delete(child)
      const dir = path.join(os.tmpdir(), 'to-eval-live-transcripts')
      fs.mkdirSync(dir, { recursive: true })
      const transcript = path.join(dir, `${path.basename(sandbox.dir)}.jsonl`)
      fs.writeFileSync(transcript, out)
      console.log(`  claude exit=${code} transcript: ${transcript}${code === 0 ? '' : `\n  ${err.slice(-400)}`}`)
      resolve()
    }
    child.on('close', done)
    child.on('error', (e) => {
      err += String(e)
      done(-1)
    })
  })
}

async function runCase(a, c) {
  const sandbox = makeSandbox()
  const pre = ghPreflight(sandbox)
  if (!pre.ok) return { preflight: pre.problems }
  const server = await startServer(a.image)
  try {
    const api = makeApi(server.base)
    const name = `eval-${c.id}-${randomBytes(3).toString('hex')}`
    const work = fs.mkdtempSync(path.join(sandbox.work, 'cwd-'))
    const root = await api.write('items_write', [{ op: 'create', type: 'project', title: name }])
    const writeConfig = async (yaml) => {
      // the child's config-sync hook pushes the file in its directory, so it must equal what is seeded here
      const text = `project:\n  rootId: "${root.id}"\n  name: "${name}"\n\n${yaml}\nextensions:\n  claude-code:\n    retrospective:\n      mode: off\n`
      fs.mkdirSync(path.join(work, '.taskorchestrator'), { recursive: true })
      fs.writeFileSync(path.join(work, '.taskorchestrator', 'config.yaml'), text)
      await api.write('config', [{ op: 'push', rootId: root.id, configYaml: text }])
    }
    const state = await c.seed(api, { rootId: root.id, name, work, writeConfig })
    await runClaude(a, c.prompt(state), server.base, sandbox, work)
    return { checks: c.grade(await c.read(api, state), state) }
  } finally {
    teardown()
  }
}

/** Runs the picked cases and returns the exit code. */
export async function runLive(cases, argv = process.argv.slice(2)) {
  let a
  try {
    a = parseLiveArgs(argv)
  } catch (e) {
    console.error(`run-live: ${e.message}`)
    return 2
  }
  const picked = cases.filter((c) => a.cases.length === 0 || a.cases.includes(c.id))
  if (picked.length === 0) {
    console.error(`run-live: no case matches ${a.cases.join(', ')}; cases: ${cases.map((c) => c.id).join(', ')}`)
    return 2
  }
  if (spawnSync('docker', ['image', 'inspect', a.image]).status !== 0) {
    console.error(`run-live: image ${a.image} not found. Build it from the checkout, or pass --image <existing tag>`)
    return 2
  }
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { teardown(); process.exit(130) })
  process.on('exit', teardown)
  let failed = false
  for (const c of picked) {
    console.log(`== ${c.id} image=${a.image} model=${a.model || 'default'}`)
    try {
      const out = await runCase(a, c)
      if (out.preflight) {
        console.error(`preflight: ${out.preflight.join('; ')}`)
        return 3
      }
      const failing = Object.entries(out.checks).filter(([, ok]) => !ok).map(([k]) => k)
      console.log(`  ${failing.length === 0 ? 'PASS' : `FAIL: ${failing.join('; ')}`} (${Object.keys(out.checks).length - failing.length}/${Object.keys(out.checks).length})`)
      if (failing.length > 0) failed = true
    } catch (e) {
      console.log(`  error: ${e.message}`)
      failed = true
    }
  }
  return failed ? 1 : 0
}
