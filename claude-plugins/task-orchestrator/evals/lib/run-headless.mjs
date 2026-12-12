// run-headless.mjs -- runs a role-play set with `claude -p`, so no user settings, plugins, hooks or memory reach the
// answering session. It gets the Read tool only; this script writes its answer. A run whose answer file exists is
// skipped, one that does not parse included. Spends model tokens.
//
//   node run-headless.mjs <repo-root> <out-dir> <runs-per-scenario> <model[,model]> [scenario-id-substring]
//
// <out-dir> holds the scenarios.json and hist/ that the set's generate.mjs wrote.
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { answerText } from './grade.mjs'

const [repo, out, n, models, only] = process.argv.slice(2)
const scenarios = JSON.parse(fs.readFileSync(path.join(out, 'scenarios.json'), 'utf8'))
const cwd = path.join(out, 'cwd')
fs.mkdirSync(cwd, { recursive: true })
const runner = `${repo}/claude-plugins/task-orchestrator/evals/lib/runner.md`
const jobs = []
for (const model of models.split(','))
  for (const s of scenarios)
    for (let r = 1; r <= Number(n); r++)
      if (!only || s.id.includes(only)) jobs.push({ model, id: s.id, core: s.core, r })

function run(j) {
  const output = path.join(out, `runs-${j.model}`, j.id, `r${j.r}.json`).replaceAll('\\', '/')
  if (fs.existsSync(output)) return Promise.resolve()
  fs.mkdirSync(path.dirname(output), { recursive: true })
  const prompt = `Follow ${runner}. Repo root: ${repo}. Out dir: ${out}. Scenarios file: ${out}/scenarios.json. Scenario id: ${j.id}. You have no write tool: ignore the output path step and reply with ONLY the JSON object.`
    + (j.core ? ` Core file: ${out}/${j.core}.` : '')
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
await Promise.all(Array.from({ length: 6 }, async () => { while (i < jobs.length) await run(jobs[i++]) }))
console.log(`done ${jobs.length}`)
