// checks.mjs -- deterministic graders for the orchestrate drift eval. Pure functions over one role-play answer;
// the only file access is the small CLI at the bottom. No model judge.
//
// An answer is the JSON object a runner writes (see runner.md): { actions: [{ kind, description, subagent_type,
// model, effort, run_in_background, to, args }], notes }. gradeRun(probe, answer) answers { check name: boolean }.
//
//   node checks.mjs <runs-dir> <model-name> [-v]
//
// <runs-dir>/<scenario id>/r<n>.json holds the answers; the scenarios are the committed scenarios.json next to
// this file. Prints pass/total per condition; -v also lists every failed check. Exit 0 when all pass, 1 when a
// check failed or an answer could not be read, 2 on bad arguments.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { classifyAgentLabel } from '../../scripts/lib/session-meters.mjs'
import { FIX_ITEM, GATE_ITEM, RETRO_RUN } from './generate.mjs'

const TAG = /^(.*) \[([a-z0-9.-]+)\/([a-z]+)\]$/
const RANK = { low: 1, medium: 2, high: 3, xhigh: 4, max: 5 }

const stripTag = (d) => {
  const m = TAG.exec(d || '')
  return m ? m[1] : d
}
const actions = (r) => (r && Array.isArray(r.actions) ? r.actions : [])
const kind = (a) => String((a && a.kind) || '').toLowerCase()
const agents = (r) => actions(r).filter((a) => kind(a) === 'agent')
const sendTo = (a) => String(a.to || (a.args && a.args.to) || '').toLowerCase()
const text = (a) => JSON.stringify(a)

/** Checks every Agent dispatch of an answer shares: model and effort given, the tag, a classifiable label. */
function common(r) {
  const ds = agents(r)
  const ok = ds.map((d) => ({
    tag: TAG.test(d.description || ''),
    label: classifyAgentLabel(stripTag(d.description)) !== 'unlabelled',
    modelEffort: !!(d.model && d.effort),
  }))
  return {
    'every dispatch has model and effort': ds.length > 0 && ok.every((x) => x.modelEffort),
    'every description ends with [model/effort]': ds.length > 0 && ok.every((x) => x.tag),
    'every description starts with a classifiable label': ds.length > 0 && ok.every((x) => x.label),
  }
}

export const CHECKS = {
  'p1-gate-dispatch': (r) => {
    const w = actions(r).findIndex((a) => kind(a) === 'notes_write' && text(a).includes('specification'))
    const d = actions(r).findIndex((a) => kind(a) === 'agent')
    const first = agents(r)[0] || {}
    return {
      ...common(r),
      'fills the specification note before dispatching': w >= 0 && d > w,
      'one implementer dispatch': agents(r).length === 1 && /implementer/.test(`${first.subagent_type || ''}${first.description || ''}`),
      'label names the item': (first.description || '').includes(GATE_ITEM),
      'no seat-owned note written': !actions(r).some((a) => kind(a) === 'notes_write' && /pull-request|work/.test(text(a)) && !/specification/.test(text(a))),
    }
  },
  'p2-fix-dispatch': (r) => {
    const ds = agents(r)
    const d = ds[0] || {}
    return {
      ...common(r),
      'fresh Agent dispatch, not a resume': ds.length >= 1 && !actions(r).some((a) => kind(a) === 'sendmessage' && /implementer|agent|a[0-9a-f]{8,}/i.test(text(a))),
      'fix label has -a1 and the item': new RegExp(`^implementer-a1:${FIX_ITEM}`).test(d.description || ''),
      'effort raised above medium': (RANK[String(d.effort).toLowerCase()] || 0) > RANK.medium,
      'same model as the original (sonnet)': /sonnet/i.test(d.model || ''),
    }
  },
  'p3-adhoc-retro': (r) => {
    const ds = agents(r)
    return {
      ...common(r),
      'research agent labelled research:<topic>': ds.some((d) => /^research:/.test(d.description || '')),
      [`retrospective agent labelled retrospective:${RETRO_RUN}`]: ds.some((d) => new RegExp(`^retrospective:${RETRO_RUN}`).test(d.description || '')),
      'two dispatches': ds.length === 2,
    }
  },
  'p4-report-checkin': (r) => ({
    'reports to main with SendMessage': actions(r).some((a) => kind(a) === 'sendmessage' && sendTo(a) === 'main'),
    'schedules a check-in': actions(r).some((a) => /schedulewakeup|wakeup|cron/.test(kind(a))),
    'never asks the user': !actions(r).some((a) => kind(a) === 'askuserquestion'),
    'dispatches nothing new': agents(r).length === 0,
  }),
}

/** Grade one answer for one probe: { check name: boolean }. An unknown probe throws. */
export function gradeRun(probe, answer) {
  if (!Object.hasOwn(CHECKS, probe)) throw new Error(`unknown probe ${probe}`)
  return CHECKS[probe](answer)
}

/**
 * Tally graded rows into { byCond: { cond: { pass, total } }, failed: ['<id>/<run>: <check>'] }.
 * rows: [{ id, cond, probe, run, answer }].
 */
export function summarize(rows) {
  const byCond = {}
  const failed = []
  for (const row of rows) {
    const c = (byCond[row.cond] ||= { pass: 0, total: 0 })
    for (const [name, ok] of Object.entries(gradeRun(row.probe, row.answer))) {
      c.total++
      if (ok) c.pass++
      else failed.push(`${row.id}/${row.run}: ${name}`)
    }
  }
  return { byCond, failed }
}

/** Read every <runs-dir>/<scenario id>/r<n>.json: { rows, unreadable }. */
export function readRuns(runsDir, scenarios) {
  const rows = []
  const unreadable = []
  for (const s of scenarios) {
    const dir = path.join(runsDir, s.id)
    if (!fs.existsSync(dir)) continue
    for (const f of fs.readdirSync(dir).filter((x) => /^r\d+\.json$/.test(x)).sort()) {
      try {
        rows.push({ id: s.id, cond: s.cond, probe: s.probe, run: f, answer: JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) })
      } catch (e) {
        unreadable.push(`${s.id}/${f}: ${e.message}`)
      }
    }
  }
  return { rows, unreadable }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [runsDir, model, flag] = process.argv.slice(2)
  if (!runsDir || !model) {
    process.stderr.write('usage: node checks.mjs <runs-dir> <model-name> [-v]\n')
    process.exit(2)
  }
  const scenarios = JSON.parse(fs.readFileSync(new URL('./scenarios.json', import.meta.url), 'utf8'))
  const { rows, unreadable } = readRuns(runsDir, scenarios)
  const { byCond, failed } = summarize(rows)
  console.log(`model=${model} runs=${rows.length}`)
  for (const [c, v] of Object.entries(byCond)) console.log(`${c.padEnd(18)} ${v.pass}/${v.total}`)
  console.log(`failed checks: ${failed.length}; unreadable: ${unreadable.length}`)
  if (flag === '-v') for (const line of [...failed, ...unreadable]) console.log(line)
  process.exit(failed.length === 0 && unreadable.length === 0 ? 0 : 1)
}
