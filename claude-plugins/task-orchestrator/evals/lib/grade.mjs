// grade.mjs -- the skill-independent half of a role-play grader: read one answer's calls, tally graded runs, and the
// command line of a set's checks.mjs. A set supplies CHECKS, { probe: (answer) => { check name: boolean } }.
//
// An answer is the JSON object a runner writes (see runner.md): { actions: [{ kind, args }], notes }.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { toolOf } from './fields.mjs'

export { isMessage, isTransition } from './fields.mjs'

const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
const bare = (v) => String(v || '').toLowerCase().replace(/^mcp__.*__/, '')
// a server tool named with its operation as a suffix: the server serves no tool by that name
const SUFFIXED = /^(advance|config|report|(items|notes|deps|docs|runs|decisions)_(read|write))\./

/**
 * The calls of an answer as [{ kind, f }]: kind lower-cased without an `mcp__<server>__` prefix or `.op` suffix, f the
 * action's own fields and its args merged. A batched call is one entry per element of its list.
 *
 * The server refuses a batch named anything but `ops` (an answer written from memory may say `operations`,
 * `transitions` or `notes`) and a tool named with its operation as a suffix. Such a call is still read, so a check that
 * forbids an action sees it; `gradeRun` grades a second time with it blanked, so it earns nothing a check asks for.
 */
export function calls(answer) {
  const list = answer && Array.isArray(answer.actions) ? answer.actions : []
  return list.flatMap((raw) => {
    const a = object(raw)
    const kind = bare(a.kind).split('.')[0]
    // args may hold a whole call shape ({ tool, op, args }), one level further down
    const f = { ...a, ...object(a.args), ...object(object(a.args).args) }
    // on items_write, `notes` is create_tree's own list of note bodies, not a batch of calls
    const aliases = [f.operations, f.transitions, toolOf({ kind, f }) === 'items_write' ? undefined : f.notes]
    const batch = [f.ops, ...aliases].find(Array.isArray)
    const names = [a.kind, f.tool, kind === 'other' || kind === '' ? f.name : '']
    const refused = aliases.some(Array.isArray) || names.some((n) => SUFFIXED.test(bare(n)))
    const read = batch ? batch.map((op) => ({ kind, f: { ...f, ...object(op) } })) : [{ kind, f }]
    // a `describe: true` call answers a tool's parameters and runs nothing
    return read.filter((c) => c.f.describe !== true)
      // blanked, not dropped: the answer keeps its length and order for the checks that read those
      .map((c) => (refused && answer.servedOnly ? { kind: 'refused', f: {} } : c))
  })
}

/**
 * Grade one answer for one probe: { check name: boolean }. A check passes only if it holds for the answer as written
 * and with every refused call blanked (see `calls`). An unknown probe throws.
 */
export function gradeRun(checks, probe, answer) {
  if (!Object.hasOwn(checks, probe)) throw new Error(`unknown probe ${probe}`)
  const served = checks[probe]({ ...answer, servedOnly: true })
  return Object.fromEntries(Object.entries(checks[probe](answer)).map(([name, ok]) => [name, ok && served[name]]))
}

/** Which checks of a probe an answer fails, by name. */
export const failedChecks = (checks, probe, answer) =>
  Object.entries(gradeRun(checks, probe, answer)).filter(([, ok]) => !ok).map(([name]) => name)

/**
 * Tally graded rows into { byCond: { cond: { pass, total } }, failed: ['<id>/<run>: <check>'] }.
 * rows: [{ id, cond, probe, run, answer }]; a null answer (unreadable or missing) fails every check of its probe.
 */
export function summarize(checks, rows) {
  const byCond = {}
  const failed = []
  for (const row of rows) {
    const c = (byCond[row.cond] ||= { pass: 0, total: 0 })
    for (const [name, graded] of Object.entries(gradeRun(checks, row.probe, row.answer ?? {}))) {
      const ok = row.answer !== null && graded
      c.total++
      if (ok) c.pass++
      else failed.push(`${row.id}/${row.run}: ${name}`)
    }
  }
  return { byCond, failed }
}

/**
 * Read every <runs-dir>/<scenario id>/r<n>.json: { rows, unreadable, missing }. Runs 1 to `expected` of each scenario
 * are owed; an owed run with no file, and a file that does not parse, is a row with a null answer.
 */
export function readRuns(runsDir, scenarios, expected) {
  const rows = []
  const unreadable = []
  const missing = []
  for (const s of scenarios) {
    const dir = path.join(runsDir, s.id)
    const found = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^r\d+\.json$/.test(x)) : []
    const owed = Array.from({ length: expected }, (_, i) => `r${i + 1}.json`)
    for (const f of [...new Set([...owed, ...found])].sort()) {
      const row = { id: s.id, cond: s.cond, probe: s.probe, run: f, answer: null }
      if (!found.includes(f)) missing.push(`${s.id}/${f}: missing`)
      else {
        try {
          row.answer = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
        } catch (e) {
          unreadable.push(`${s.id}/${f}: ${e.message}`)
        }
      }
      rows.push(row)
    }
  }
  return { rows, unreadable, missing }
}

/**
 * What a headless runner keeps of a session's stdout: the JSON object in it, else the text as it is, so an answer that
 * does not parse is graded as failed and not run again. A session that did not exit 0 leaves nothing (null).
 */
export function answerText(exitCode, stdout) {
  if (exitCode !== 0) return null
  try {
    return JSON.stringify(JSON.parse(stdout.slice(stdout.indexOf('{'), stdout.lastIndexOf('}') + 1)))
  } catch {
    return stdout
  }
}

/** True when the module at metaUrl is the script node was started with. */
export const isMain = (metaUrl) => !!process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(metaUrl)

/**
 * `node checks.mjs <runs-dir> <model-name> <runs-per-scenario> [-v]`, grading against the scenarios.json next to
 * metaUrl. Prints pass/total per condition; -v also lists every failed check. Exit 0 when all pass; 1 when a check
 * failed or an owed answer is unreadable or missing; 2 on bad arguments.
 */
export function runGrader(metaUrl, checks) {
  const [runsDir, model, runs, flag] = process.argv.slice(2)
  if (!runsDir || !model || !/^[1-9]\d*$/.test(runs || '')) {
    process.stderr.write('usage: node checks.mjs <runs-dir> <model-name> <runs-per-scenario> [-v]\n')
    process.exit(2)
  }
  const scenarios = JSON.parse(fs.readFileSync(new URL('./scenarios.json', metaUrl), 'utf8'))
  const { rows, unreadable, missing } = readRuns(runsDir, scenarios, Number(runs))
  const { byCond, failed } = summarize(checks, rows)
  console.log(`model=${model} runs=${rows.length - unreadable.length - missing.length}/${rows.length}`)
  for (const [c, v] of Object.entries(byCond)) console.log(`${c.padEnd(18)} ${v.pass}/${v.total}`)
  console.log(`failed checks: ${failed.length}; unreadable: ${unreadable.length}; missing: ${missing.length}`)
  if (flag === '-v') for (const line of [...failed, ...unreadable, ...missing]) console.log(line)
  process.exit(rows.length > 0 && failed.length === 0 && unreadable.length === 0 && missing.length === 0 ? 0 : 1)
}
