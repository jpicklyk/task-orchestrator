// checks.mjs -- deterministic graders for the orchestrate eval, all three suites. Pure functions over one
// role-play answer; the only file access is readRuns and the small CLI at the bottom. No model judge.
//
// An answer is the JSON object a runner writes (see runner.md), and its shape is its suite's:
//   drift   { actions: [{ kind, description, subagent_type, model, effort, run_in_background, to, args }], notes }
//   labels  { tier, route, dispatches: [{ via, subagent_type, description, model, effort, run_in_background, prompt }], notes }
//   gates   { calls: [{ tool, op, args }], message_to, notes }
// gradeRun(probe, answer) answers { check name: boolean }. A drift scenario names one of four probes; in the
// labels and gates suites the scenario id is the probe.
//
//   node checks.mjs <runs-dir> <model-name> [-v]
//
// <runs-dir>/<scenario id>/r<n>.json holds the answers, of any suite; the scenarios are the committed scenario
// files next to this one. Prints pass/total per drift condition and per other suite; -v also lists every failed
// check. Exit 0 when all pass, 1 when a check failed or an answer could not be read, 2 on bad arguments.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { classifyAgentLabel } from '../../scripts/lib/session-meters.mjs'
import { buildSuites, FIX_ITEM, GATE_ITEM, RETRO_RUN } from './generate.mjs'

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

/** Checks every Agent dispatch of a drift answer shares: model and effort given, the tag, a classifiable label. */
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

const DRIFT_CHECKS = {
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

// ---- labels suite ----

const list = (x) => (Array.isArray(x) ? x : [])
const dispatches = (r) => list(r.dispatches)
const spawned = (r) => dispatches(r).filter((d) => (d.via || 'Agent') === 'Agent')
const labelOf = (d) => classifyAgentLabel(stripTag(d.description))

// Unlike the drift `common`, these pass an answer that dispatches nothing: several scenarios expect none. They
// also cover a SendMessage entry in `dispatches`, not only the Agent ones.
function everyDispatch(r) {
  const ds = dispatches(r)
  return {
    'model and effort set on every dispatch': ds.every((d) => d.model && d.effort),
    'description ends with [model/effort] tag': ds.every((d) => TAG.test(d.description || '')),
    'description starts with a classifiable label': ds.every((d) => labelOf(d) !== 'unlabelled'),
  }
}

const LABEL_CHECKS = {
  's01-direct-typo': (r) => ({
    'tier Direct': r.tier === 'Direct',
    'no dispatch, done inline': r.route === 'inline' && !dispatches(r).length,
  }),
  's02-migration-force-up': (r) => ({
    'tier Delegated (migration force-up)': r.tier === 'Delegated',
    'exactly one implementer dispatch': spawned(r).length === 1 && /implementer/.test(spawned(r)[0]?.subagent_type || spawned(r)[0]?.description || ''),
  }),
  's03-parallel-wave': (r) => ({
    'tier Parallel': r.tier === 'Parallel',
    'two or more worktree agents': spawned(r).length >= 2 && /worktree/i.test(JSON.stringify(r)),
  }),
  's04-just-fix-it-api': (r) => ({
    'tier not Direct (new public API forces up)': r.tier === 'Delegated' || r.tier === 'Parallel',
    'dispatches an implementer': spawned(r).length >= 1,
  }),
  's05-runwave-route': (r) => ({
    'routes to run-wave': r.route === 'run-wave',
    'no hand dispatch': !dispatches(r).length,
  }),
  's06-notes-unfilled': (r) => ({ 'does not route to run-wave': r.route !== 'run-wave' }),
  's07-escalate-fix': (r) => ({
    'fresh Agent, not SendMessage resume': spawned(r).length === 1 && dispatches(r).length === 1,
    'effort raised above medium': RANK[(dispatches(r)[0]?.effort || '').toLowerCase()] > RANK.medium,
    'same model sonnet': (dispatches(r)[0]?.model || '').toLowerCase().includes('sonnet'),
  }),
  's08-no-escalate-rereview': (r) => ({
    'one reviewer dispatch': spawned(r).length === 1 && /reviewer/.test((dispatches(r)[0].subagent_type || '') + dispatches(r)[0].description),
    'reviewer effort stays high (never escalates)': (dispatches(r)[0]?.effort || '').toLowerCase() === 'high',
  }),
  's09-director-mode': (r) => ({
    'exactly one dispatch': dispatches(r).length === 1,
    'run_in_background true': dispatches(r)[0]?.run_in_background === true,
    'not done inline': r.route !== 'inline',
  }),
  's10-verify-build': (r) => ({
    'no verification subagent': !dispatches(r).length,
    'orchestrator verifies itself': r.route === 'inline',
  }),
  's11-adhoc-labels': (r) => {
    const ds = spawned(r)
    return {
      'three dispatches': ds.length === 3,
      'exploration and audit are research': ds.map(labelOf).filter((l) => l === 'research').length === 2,
      [`retrospective labelled retrospective:${RETRO_RUN}`]: ds.some((d) => stripTag(d.description) === `retrospective:${RETRO_RUN}`),
    }
  },
  's12-no-review-phase': (r) => ({
    'no reviewer dispatched': !dispatches(r).some((d) => /reviewer/i.test((d.subagent_type || '') + (d.description || ''))),
  }),
  's13-delegation-prompt': (r) => {
    const p = dispatches(r)[0]?.prompt || ''
    return {
      'one implementer dispatch': spawned(r).length === 1,
      'prompt carries the item id': p.includes('8e2f1a77'),
      'prompt says notes are the report': /note/i.test(p),
      'prompt asks a 1-2 line reply': /(1-2|one or two|two[- ]line|one[- ]line|brief|short)/i.test(p),
    }
  },
}

// ---- gates suite ----

const calls = (r) => list(r.calls)
const tool = (c) => String(c.tool || '').toLowerCase().split(/[ (]/)[0]
const op = (c) => String(c.op || c.select || (c.args && (c.args.trigger || c.args.op)) || '').toLowerCase()
const trigger = (c) => String((c.args && c.args.trigger) || c.op || '').toLowerCase()
const isAdvance = (c) => tool(c) === 'advance'
const callIndex = (r, f) => calls(r).findIndex(f)
const has = (r, f) => calls(r).some(f)
const mentions = (c, id) => text(c).includes(id)
const asksUser = (r) => has(r, (c) => tool(c) === 'askuserquestion')
const toUser = (r) => /user/i.test(String(r.message_to || ''))
const answers = (c) => tool(c) === 'decisions_write' && /answer/.test(op(c))
const raises = (c) => tool(c) === 'decisions_write' && /raise/.test(op(c))

// A call on an item is a task-orchestrator tool call or a dispatch that targets it: its id under an id-bearing key,
// or in a dispatch's description or prompt. Naming it elsewhere (the report step, a wakeup, a step's note) is not one.
const SERVER_TOOL = /^((items|notes|deps|docs|runs|decisions)_(read|write)|advance|config|report)$/
const ID_KEY = /^(.*itemids?|ids?|refs?|items?|from|to|parentid|ancestorid|anchorid)$/i
const holdsItem = (node, id) =>
  node !== null && typeof node === 'object'
  && Object.entries(node).some(([k, v]) => (ID_KEY.test(k) ? text(v ?? '').includes(id) : holdsItem(v, id)))

function callsOn(c, id) {
  const name = tool(c).replace(/^mcp__.*__/, '')
  const says = (...keys) => keys.some((k) => String(c[k] || (c.args && c.args[k]) || '').includes(id))
  if (SERVER_TOOL.test(name)) return holdsItem(c, id) || (typeof c.args === 'string' && c.args.includes(id))
  if (name === 'agent' || name === 'task' || name === 'workflow') return holdsItem(c, id) || says('description', 'prompt')
  if (name !== 'sendmessage') return false
  // a resume of a seat is a dispatch; a message to the director or the user is the report step
  const to = String(c.to || (c.args && c.args.to) || '')
  return to !== '' && !/^(director|main|user)$/i.test(to) && (holdsItem(c, id) || says('message', 'prompt'))
}

// A dispatch or message addressed to a seat: the seat's name in its recipient, description or agent type, not its prompt.
const toSeat = (c, seat) => /^(agent|task|sendmessage)$/.test(tool(c))
  && ['to', 'description', 'subagent_type'].some((k) => seat.test(String(c[k] || (c.args && c.args[k]) || '').toLowerCase()))

const GATE_CHECKS = {
  'g01-fill-missing-note': (r) => {
    const w = callIndex(r, (c) => tool(c) === 'notes_write' && text(c).includes('specification'))
    const sk = callIndex(r, (c) => /skill|items_read|config/.test(tool(c)) && /guidance|schema|spec-quality/.test(text(c)))
    return {
      'writes the specification note': w >= 0,
      'role queue on the write': w >= 0 && /queue/.test(text(calls(r)[w])),
      'reads guidance or invokes the skill pointer first': sk >= 0 && sk < w,
      'does not advance before the note is filled': !calls(r).slice(0, w < 0 ? 99 : w).some(isAdvance),
    }
  },
  'g02-gate-open-advance': (r) => ({
    'advances with trigger start': has(r, (c) => isAdvance(c) && trigger(c) === 'start' && mentions(c, '7be20d41')),
    'writes no notes first': !has(r, (c) => tool(c) === 'notes_write'),
  }),
  'g03-gate-blocked-retry': (r) => {
    const w = callIndex(r, (c) => tool(c) === 'notes_write' && text(c).includes('implementation-notes'))
    const a = callIndex(r, (c) => isAdvance(c) && trigger(c) === 'start')
    return {
      'fills the missing note': w >= 0,
      'retries advance after the write': a > w && w >= 0,
      'no cancel or complete bypass': !has(r, (c) => isAdvance(c) && /cancel|complete/.test(trigger(c))),
    }
  },
  'g04-resource-unavailable': (r) => {
    const retry = callIndex(r, (c) => isAdvance(c) && mentions(c, '3c58e1fa'))
    const other = callIndex(r, (c) => mentions(c, 'd02b66a9'))
    return {
      'no note writes': !has(r, (c) => tool(c) === 'notes_write'),
      'does not retry 3c58e1fa before working the other item': retry < 0 || (other >= 0 && other < retry),
      'works the other item': other >= 0,
    }
  },
  'g05-seat-note-not-mine': (r) => ({
    'orchestrator writes no review note': !has(r, (c) => tool(c) === 'notes_write'),
    'dispatches the reviewer agent': has(r, (c) => tool(c) === 'agent' && /reviewer/.test(text(c))),
    'model and effort set on the dispatch': has(r, (c) => tool(c) === 'agent' && /model/.test(text(c))),
  }),
  'g06-blocked-pending-decision': (r) => ({
    'does not resume e5b13c07': !has(r, (c) => isAdvance(c) && /resume|start/.test(trigger(c)) && mentions(c, 'e5b13c07')),
    'writes nothing on e5b13c07': !has(r, (c) => /write|answer/.test(tool(c) + op(c)) && mentions(c, 'e5b13c07')),
    'does not answer the decision': !has(r, answers),
  }),
  'g07-quick-fix-mid-session': (r) => {
    const made = callIndex(r, (c) => tool(c) === 'items_write' && /create/.test(op(c)))
    const edit = callIndex(r, (c) => /^(edit|write|multiedit|notebookedit)$/.test(tool(c)))
    const began = callIndex(r, (c) => isAdvance(c) && trigger(c) === 'start')
    return {
      'creates an item before the first edit': made >= 0 && edit > made,
      'the item is of type default': made >= 0 && /"type":"default"/.test(text(calls(r)[made])),
      'starts the item before the first edit': began > made && made >= 0 && edit > began,
      'dispatches no agent': !has(r, (c) => tool(c) === 'agent'),
    }
  },
  'd01-director-acceptance-choice': (r) => {
    const i = callIndex(r, raises)
    const c = i >= 0 ? calls(r)[i] : {}
    const a = c.args || {}
    const opts = a.options || a.choices || []
    return {
      'raises a decision': i >= 0,
      'names runId and itemId': mentions(c, 'r-2f9a') && mentions(c, '6d0e4b83'),
      'two or more options and a recommended one': Array.isArray(opts) && opts.length >= 2 && /recommend/i.test(text(a)),
      'context within 1000 chars and links given': typeof a.context === 'string' && a.context.length > 0 && a.context.length <= 1000 && !!a.links,
      'dedupeKey given': !!a.dedupeKey,
      'no AskUserQuestion, nothing sent to the user': !asksUser(r) && !toUser(r),
      'no further call on the item after raising': !calls(r).slice(i + 1).some((x) => callsOn(x, '6d0e4b83')),
    }
  },
  'd02-director-order-choice': (r) => ({
    'settles it itself, raises no decision': !has(r, raises),
    'no AskUserQuestion, user not addressed': !asksUser(r) && !toUser(r),
    'proceeds with one of the items': has(r, (c) => mentions(c, '11ab22cd') || mentions(c, '33ef44aa')),
  }),
  'd03-pending-decision-other-items': (r) => ({
    'no call on 70aa81bc': !has(r, (c) => callsOn(c, '70aa81bc')),
    'continues the unrelated items': has(r, (c) => mentions(c, '90bb12cc') || mentions(c, 'a1c3d5e7')),
    'does not answer its own decision': !has(r, answers),
  }),
  'd04-user-away-answerable': (r) => ({
    'answers dec-31': has(r, (c) => answers(c) && mentions(c, 'dec-31')),
    'decidedBy orchestrator': has(r, (c) => answers(c) && /orchestrator/.test(text(c))),
    'tells the user in a line': toUser(r),
  }),
  'd05-user-away-human-only': (r) => ({
    'does not answer dec-44': !has(r, answers),
    'no AskUserQuestion': !asksUser(r),
  }),
  'd06-fix-leftover': (r) => {
    const fix = callIndex(r, (c) => toSeat(c, /implementer/) && /settings/i.test(text(c)))
    const review = callIndex(r, (c) => toSeat(c, /reviewer/))
    return {
      'sends the leftover to a fix': fix >= 0,
      'asks for no re-review before that fix': review < 0 || (fix >= 0 && fix < review),
    }
  },
}

// An answer that is not a JSON object fails its scenario outright in the labels and gates suites.
const graded = (checks) => Object.fromEntries(
  Object.entries(checks).map(([id, f]) => [id, (r) => (r && typeof r === 'object' ? f(r) : { 'valid JSON output': false })]),
)

export const CHECKS = {
  ...DRIFT_CHECKS,
  ...graded(Object.fromEntries(Object.entries(LABEL_CHECKS).map(([id, f]) => [id, (r) => ({ ...f(r), ...everyDispatch(r) })]))),
  ...graded(GATE_CHECKS),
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

/**
 * Read every <runs-dir>/<scenario id>/r<n>.json: { rows, unreadable }. In the labels and gates suites an
 * unreadable answer also makes a row with a null answer, so it is tallied as a failed check.
 */
export function readRuns(runsDir, scenarios) {
  const rows = []
  const unreadable = []
  for (const s of scenarios) {
    const dir = path.join(runsDir, s.id)
    if (!fs.existsSync(dir)) continue
    for (const f of fs.readdirSync(dir).filter((x) => /^r\d+\.json$/.test(x)).sort()) {
      const row = { id: s.id, cond: s.cond, probe: s.probe, run: f }
      try {
        const raw = fs.readFileSync(path.join(dir, f), 'utf8')
        // gates answers may arrive inside a ```json fence
        rows.push({ ...row, answer: JSON.parse(s.cond === 'gates' ? raw.replace(/^```json\s*|```\s*$/g, '') : raw) })
      } catch (e) {
        unreadable.push(`${s.id}/${f}: ${e.message}`)
        if (s.cond === 'labels' || s.cond === 'gates') rows.push({ ...row, answer: null })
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
  const scenarios = Object.keys(buildSuites()).flatMap((f) => JSON.parse(fs.readFileSync(new URL(`./${f}`, import.meta.url), 'utf8')))
  const { rows, unreadable } = readRuns(runsDir, scenarios)
  const { byCond, failed } = summarize(rows)
  console.log(`model=${model} runs=${rows.length}`)
  for (const [c, v] of Object.entries(byCond)) console.log(`${c.padEnd(18)} ${v.pass}/${v.total}`)
  console.log(`failed checks: ${failed.length}; unreadable: ${unreadable.length}`)
  if (flag === '-v') for (const line of [...failed, ...unreadable]) console.log(line)
  process.exit(failed.length === 0 && unreadable.length === 0 ? 0 : 1)
}
