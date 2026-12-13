// run-headless.mjs -- runs a role-play set with `claude -p`, so no user settings, plugins, hooks or memory reach the
// answering session. It gets the Read tool only; this script writes its answer. A run whose answer file exists is
// skipped, one that does not parse included. Spends model tokens.
//
// The prompt carries the server's Task Orchestrator tool definitions, read from the goldens that the server's own
// ToolSchemaGoldenTest keeps equal to its tool list. No server runs and no tool can be called.
//
//   node run-headless.mjs <repo-root> <out-dir> <runs-per-scenario> <model[,model]> [scenario-id-substring]
//
// <out-dir> holds the scenarios.json and hist/ that the set's generate.mjs wrote.
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { answerText, isMain } from './grade.mjs'

const GOLDENS = 'current/src/test/resources/golden/tools'
// both connections of a set-up project: the director profile holds the answer, pause and reissue ops
const SERVERS = { orchestration: 'mcp-task-orchestrator', director: 'mcp-task-orchestrator-director' }

// a knowledge connection has one entry, under the orchestration server's name
const KNOWLEDGE_SERVERS = { knowledge: 'mcp-task-orchestrator' }

/**
 * The tool definitions as a session lists them, under its server's tool name: every golden of both profiles, or of the
 * knowledge profile alone for a scenario with `profile: "knowledge"`.
 */
export function toolSchemas(repo, connection) {
  const dir = path.join(repo, GOLDENS)
  const files = fs.readdirSync(dir).sort()
  return Object.entries(connection === 'knowledge' ? KNOWLEDGE_SERVERS : SERVERS).flatMap(([profile, server]) => {
    const own = files.filter((f) => f.endsWith(`.${profile}.json`))
    if (own.length === 0) throw new Error(`no ${profile} tool goldens in ${dir}`)
    return own.map((f) => {
      const tool = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
      return { ...tool, name: `mcp__${server}__${tool.name}` }
    })
  })
}

/** What one session is told: the runner instructions to follow, its scenario and the tool definitions. */
export function buildPrompt(repo, out, id, core, connection) {
  const runner = `${repo}/claude-plugins/task-orchestrator/evals/lib/runner.md`
  return [
    `Follow ${runner}. Repo root: ${repo}. Out dir: ${out}. Scenarios file: ${out}/scenarios.json. Scenario id: ${id}. You have no write tool: ignore the output path step and reply with ONLY the JSON object.`
      + (core ? ` Core file: ${out}/${core}.` : ''),
    '',
    '## Tool definitions',
    'The session you role-play has these Task Orchestrator tools. You cannot call them.',
    ...toolSchemas(repo, connection).map((t) => JSON.stringify(t)),
  ].join('\n')
}

function main([repo, out, n, models, only]) {
  const scenarios = JSON.parse(fs.readFileSync(path.join(out, 'scenarios.json'), 'utf8'))
  const cwd = path.join(out, 'cwd')
  fs.mkdirSync(cwd, { recursive: true })
  const jobs = []
  for (const model of models.split(','))
    for (const s of scenarios)
      for (let r = 1; r <= Number(n); r++)
        if (!only || s.id.includes(only)) jobs.push({ model, id: s.id, core: s.core, connection: s.profile, r })

  function run(j) {
    const output = path.join(out, `runs-${j.model}`, j.id, `r${j.r}.json`).replaceAll('\\', '/')
    if (fs.existsSync(output)) return Promise.resolve()
    fs.mkdirSync(path.dirname(output), { recursive: true })
    const prompt = buildPrompt(repo, out, j.id, j.core, j.connection)
    const args = ['-p', '--model', j.model, '--effort', 'medium', '--setting-sources', 'project', '--strict-mcp-config',
      '--tools', 'Read', '--add-dir', repo, out]
    return new Promise((resolve) => {
      const c = spawn('claude', args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
      let log = ''
      let stdout = ''
      c.stdout.on('data', (d) => { stdout += d; log += d })
      c.stderr.on('data', (d) => (log += d))
      const t = setTimeout(() => c.kill(), 300000)
      c.on('close', (code) => {
        clearTimeout(t)
        const text = answerText(code, stdout)
        if (text !== null) fs.writeFileSync(output, text)
        console.log(`${j.model} ${j.id} r${j.r} exit=${code} ${fs.existsSync(output) ? 'ok' : 'NO-OUTPUT ' + log.slice(-2500)}`)
        resolve()
      })
      c.stdin.end(prompt)
    })
  }

  let i = 0
  return Promise.all(Array.from({ length: 6 }, async () => { while (i < jobs.length) await run(jobs[i++]) }))
    .then(() => console.log(`done ${jobs.length}`))
}

if (isMain(import.meta.url)) await main(process.argv.slice(2))
