// run-step-ship.mjs - the Ship stage of the run helper's `step`: what a closed run does on a `ship` event (the
// accept steps before the merge) and on a `merged` event (the post-merge steps, the ship record, the advance).
// It owns when an item is ready to ship and in which order shipping happens. Pure except through the step
// context. Every Ship call is token-less: the run is closed and its tokens/ directory is gone. Readiness is
// read from the server on every entry, never from state.json.
//
// State: postRun.ship {pass, items:{<short>:{status: accepted | merge-ready}}, pre, checked, decisions}.
// The accept half's answers are named ship<pass>/..., the merged half's reads merged-t<entry turn>/...; a
// post-merge step's own answers keep the merge sha in their names, so a later entry for the same merge replays them.

import { advanceFollowUps } from '../run-exec-lib.mjs'
import { worktreeKey, selectPostRunSteps } from './run-kernel.mjs'
import {
  PLUGIN_ROOT, PENDING, BAD, SHIP_DOC_CONTRACT, callError, dataOf, elementError, elementsOf, firstError, reportText, runTokenCall, worktreeAnswer,
} from './run-step-ctx.mjs'
import { hasSeatLine } from '../../hooks/lib/parsed-formats.mjs'
import { shipRefusal } from './run-step-ship-source.mjs'

const id8 = (x) => String(x).replace(/-/g, '').slice(0, 8)

/** A post-merge step whose items wait for a person. */
const HELD = Symbol('held')

// ---------------------------------------------------------------------------------------
// Pure rules
// ---------------------------------------------------------------------------------------

/** The key of the served note with purpose ship-record, or null when the type declares none. */
export function shipRecordKey(notes) {
  const note = (Array.isArray(notes) ? notes : []).find((n) => n && n.purpose === 'ship-record')
  return note ? note.key : null
}

/**
 * shipReady(contextData, schemaData) -> {ready, reason}: one rule for gated and ungated types. Ready means the item
 * is in work or review, `start` reaches terminal, every note a decision fills is filled, and at most the ship record
 * is still missing.
 */
export function shipReady(contextData, schemaData) {
  const no = (reason) => ({ ready: false, reason })
  const role = contextData.item && contextData.item.role
  if (role === 'terminal') return no('terminal')
  if (role !== 'work' && role !== 'review') return no(`role ${role || 'unknown'}`)
  const start = contextData.transitions && contextData.transitions.start
  if (start !== 'terminal') return no(`start reaches ${start || 'nothing'}`)
  const notes = (schemaData && schemaData.notes) || []
  const rows = contextData.schema || []
  const filled = (key) => rows.some((r) => r && r.key === key && r.filled === true)
  if (notes.some((n) => n && n.satisfiedBy && !filled(n.key))) return no('not accepted')
  const gate = contextData.gateStatus || {}
  const record = shipRecordKey(notes)
  const missing = (gate.missing || []).filter((key) => key !== record)
  if (missing.length > 0) return no(`missing ${missing.join(',')}`)
  if (gate.blockedBy && gate.blockedBy !== 'note') return no(`blocked by ${gate.blockedBy}`)
  return { ready: true, reason: '' }
}

/** The findings of an accept step's commits [{sha, subject, body}] against the commit protocol. */
export function stepCommitFindings(commits, { step, shorts }) {
  const out = []
  for (const c of commits) {
    const sha7 = c.sha.slice(0, 7)
    if (!shorts.some((s) => c.subject.trimEnd().endsWith(`[${s}]`))) out.push(`${sha7} no tag of a shipping item`)
    if (!hasSeatLine(c.body, step)) out.push(`${sha7} no Seat: ${step} line`)
  }
  return out
}

/** The ship record: the merge and run (if any) that shipped, and how each post-merge step ended. */
export function shipRecordBody({ sha, runId, steps }) {
  const ran = steps.map((s) => (s.decisionId ? `${s.step} skipped by decision ${id8(s.decisionId)}` : `${s.step} done`))
  return `Shipped: merge ${sha.slice(0, 12)}, ${runId ? `run ${runId}` : 'no run'}\nPost-merge: ${ran.join('; ') || 'none'}`
}

// ---------------------------------------------------------------------------------------
// Declared steps
// ---------------------------------------------------------------------------------------

const hasAppliesTo = (ctx, when) => ((ctx.doc.meta && ctx.doc.meta.postRun) || [])
  .some((e) => e && e.when === when && Array.isArray(e.appliesTo) && e.appliesTo.length > 0)

/** The files `range` changes in one checkout. -> {files, error}: a diff git refused is an error, never an empty list. */
function diffIn(ctx, dir, range) {
  // core.quotepath=false: a non-ASCII path prints as its UTF-8 bytes, not C-quoted, so it matches an appliesTo glob
  const r = ctx.io.git(dir, ['-c', 'core.quotepath=false', 'diff', '--name-only', range])
  // short shas: a report clips each of its lines
  if (!r || r.status !== 0) return { files: [], error: `git cannot diff ${range.replace(/[0-9a-f]{40}/g, (sha) => sha.slice(0, 12))}` }
  return { files: String(r.stdout || '').split('\n').map((l) => l.replace(/\r$/, '').trim()).filter(Boolean), error: null }
}

/**
 * The files `range` changes over the worktrees of `items`, for selecting the steps of `when`. -> {files, error}. With
 * no `appliesTo` among those steps the files decide nothing, so git is not asked.
 */
export function changedFiles(ctx, when, range, items = ctx.plan.items) {
  if (!hasAppliesTo(ctx, when)) return { files: [], error: null }
  const reads = [...new Set(items.map((it) => it.worktree))].map((dir) => diffIn(ctx, dir, range))
  const failed = reads.find((r) => r.error)
  return { files: [...new Set(reads.flatMap((r) => r.files))], error: failed ? failed.error : null }
}

/**
 * The files the merge changed. A merge made on the host is not in the clone until something fetches it, so a failed
 * diff is read again after one fetch per `merged` event. -> {files, error}, or PENDING.
 */
function mergedFiles(ctx, sha, tag) {
  if (!hasAppliesTo(ctx, 'post-merge')) return { files: [], error: null }
  // the repository root first: a step may have removed the item worktrees before this event is sent again. Every
  // checkout answers the same for a merged commit, so one that can is enough.
  const dirs = [...new Set([ctx.doc.args.repoRoot, ...ctx.plan.items.map((it) => it.worktree)].filter(Boolean))]
  const reads = dirs.map((dir) => diffIn(ctx, dir, `${sha}^1..${sha}`))
  const good = reads.find((r) => !r.error)
  if (good) return good
  const path = ctx.file(`${tag}/fetch`)
  const dir = dirs.find((d) => (ctx.io.git(d, ['rev-parse', '--git-dir']) || {}).status === 0)
  if (!dir || ctx.read(path) !== undefined) return reads[0]
  return ctx.emit({ kind: 'git', argv: ['-C', dir, 'fetch', 'origin'], saveAs: path })
}

/** The rule a step names, fetched for its judgement. -> the saved answer's path, null with no rule, or PENDING. */
function stepRule(ctx, step, name) {
  if (!step.rule) return null
  const payload = { tool: 'config', ops: [{ op: 'rules', rootId: ctx.plan.rootId, key: step.rule }] }
  // After the close the run token is dead, so the rule is read token-less.
  const answer = ctx.call(`${name}-rule`, ctx.state.phase === 'closed' ? payload : runTokenCall(ctx, payload))
  return answer === PENDING ? PENDING : ctx.file(`${name}-rule`)
}

const stepInputs = (step, when, rule) => ({ step: step.step, when, rule, skill: step.skill || null, command: step.command || null })

/** The declared steps of `when`: fetch the rule a step names, then judge it. -> true when every step is settled. */
export function projectSteps(ctx, when, files, tag) {
  const sel = selectPostRunSteps(ctx.doc, when, files)
  let settled = true
  for (const step of sel.steps) {
    const name = `${tag}-${step.step}`
    const rule = stepRule(ctx, step, name)
    if (rule === PENDING) {
      settled = false
      continue
    }
    const out = ctx.decide(name, 'project-step', stepInputs(step, when, rule))
    if (out === PENDING) {
      settled = false
      break
    }
    if (out === BAD) stopInvalid(ctx, step, ctx.plan.items)
  }
  return settled
}

function stopInvalid(ctx, step, items) {
  for (const item of items) if (ctx.item(item.short).status !== 'stopped') ctx.stop(item.short, `project-step ${step.step} judgement invalid twice`)
}

/** The parents a `start` could not close, as the parts of a notice's needs line. */
export function followUpNeeds(followUps) {
  const parts = []
  if (followUps.seatBlocked.length > 0) parts.push(`seat-blocked ${followUps.seatBlocked.map(id8).join(',')}: another open run advances it`)
  for (const id of followUps.gateBlocked) parts.push(`gate-blocked ${id8(id)}: missing ${(followUps.gateMissing[id] || []).join(',') || 'notes'}`)
  return parts
}

// ---------------------------------------------------------------------------------------
// Reads and reports shared by the two halves
// ---------------------------------------------------------------------------------------

const targetsOf = (ctx, event) => (event.items ? ctx.plan.items.filter((it) => event.items.includes(it.short)) : ctx.plan.items)

const itemRead = (ctx, tag, item, select) => ctx.call(`${tag}/${item.short}/${select}`, { tool: 'items_read', args: { select, itemId: item.id } })

function readiness(schema, context) {
  const error = callError(schema) || callError(context)
  return error ? { ready: false, reason: `read ${error.code || 'failed'}` } : shipReady(dataOf(context), dataOf(schema))
}

// Ship runs only on a closed run; without its status a report reads as open. A notice by default: what Ship tells
// the orchestrator it does itself waits on nobody. A decision report (`event` 'decision') only names a decision to answer.
const tell = (ctx, name, needs, event = 'notice') => ctx.report(name, event, reportText(ctx, event, { needs, run: { status: 'closed' } }))

// ---------------------------------------------------------------------------------------
// Before the merge: the accept steps
// ---------------------------------------------------------------------------------------

function headOf(ctx, worktree) {
  const r = ctx.io.git(worktree, ['rev-parse', 'HEAD'])
  return r && r.status === 0 ? r.stdout.trim() : ''
}

/** The findings of the commits `step` added to each worktree since `pre`. */
function verifyStep(ctx, step, worktrees, pre) {
  const findings = []
  for (const wt of worktrees) {
    const log = pre[wt.path] ? ctx.io.git(wt.path, ['log', '--format=%H%x1f%s%x1f%B%x1e', `${pre[wt.path]}..HEAD`]) : null
    if (!log || log.status !== 0) {
      findings.push(`unreadable commit range of ${wt.shorts.join(',')}`)
      continue
    }
    const commits = String(log.stdout).split('\x1e').map((r) => r.trimStart()).filter(Boolean).map((record) => {
      const [sha, subject = '', body = ''] = record.split('\x1f')
      return { sha, subject, body }
    })
    findings.push(...stepCommitFindings(commits, { step, shorts: wt.shorts }))
  }
  return findings
}

/** The accept steps over the ready items, in order. -> null when all are clean, the failure's text, or PENDING. */
function acceptSteps(ctx, pass, ready) {
  const ship = ctx.pr.ship
  const tag = `ship${pass}`
  const changed = changedFiles(ctx, 'accept', `${ctx.plan.baseSha}..HEAD`, ready)
  if (changed.error) return `accept steps: ${changed.error}`
  const { steps } = selectPostRunSteps(ctx.doc, 'accept', changed.files)
  if (steps.length === 0) return null
  const served = ctx.call(`${tag}/commit-rule`, { tool: 'config', ops: [{ op: 'rules', rootId: ctx.plan.rootId, key: 'protocol.commit' }] })
  if (served === PENDING) return PENDING
  const error = firstError(served)
  if (error && error.code !== 'not_found') return `accept steps: read protocol.commit ${error.code}`
  const commitRule = error ? `${PLUGIN_ROOT}/bundled-rules/protocol.commit.md` : ctx.file(`${tag}/commit-rule`)
  const worktrees = [...new Set(ready.map((it) => it.worktree))]
    .map((path) => ({ path, shorts: ready.filter((it) => it.worktree === path).map((it) => it.short) }))
  for (const step of steps) {
    const key = `${pass}/${step.step}`
    const name = `${tag}/${step.step}`
    const rule = stepRule(ctx, step, name)
    if (rule === PENDING) return PENDING
    // HEAD is recorded once, before the runner is asked, so the range holds exactly what it committed.
    if (!ship.pre[key]) ship.pre[key] = Object.fromEntries(worktrees.map((wt) => [wt.path, headOf(ctx, wt.path)]))
    const out = ctx.decide(name, 'project-step', { ...stepInputs(step, 'accept', rule), worktrees, commitRule, trailer: `Seat: ${step.step}` })
    if (out === PENDING) return PENDING
    if (out === BAD) return `accept step ${step.step}: judgement invalid twice`
    if (out.outcome !== 'done') return `accept step ${step.step}: ${out.reason || out.outcome}`
    // checked once: a later step's commits must not be read as this one's
    if (!ship.checked[key]) ship.checked[key] = verifyStep(ctx, step.step, worktrees, ship.pre[key])
    if (ship.checked[key].length > 0) return `accept step ${step.step}: ${ship.checked[key].join(', ')}`
  }
  return null
}

/** The `ship` event. -> true when settled, false while waiting on answers. Never arms or merges. */
export function shipAccept(ctx, event) {
  const ship = ctx.pr.ship
  const tag = `ship${event.pass}`
  // the accept steps commit in the item's worktree, and a rebuilt folder's may no longer be able to take them
  const refusal = ctx.doc.contract === SHIP_DOC_CONTRACT ? shipRefusal(ctx, ctx.doc) : null
  if (refusal) {
    // the instruction leads: the needs line is clipped
    tell(ctx, `${tag}/report-refused`, `send step --ship again with \`worktree\` on the PR branch, then ship: ${refusal}`)
    return true
  }
  const reads = targetsOf(ctx, event).map((item) => [item, itemRead(ctx, tag, item, 'schema'), itemRead(ctx, tag, item, 'context')])
  if (reads.some(([, schema, context]) => schema === PENDING || context === PENDING)) return false
  const ready = []
  const notReady = []
  for (const [item, schema, context] of reads) {
    const r = readiness(schema, context)
    if (!r.ready) {
      // an item the server says is not ready runs its accept steps again; a failed read says nothing about it
      if (!callError(schema) && !callError(context)) delete ship.items[item.short]
      notReady.push(`${item.short} ${r.reason}`)
      continue
    }
    ready.push(item)
    if (!ship.items[item.short]) ship.items[item.short] = { status: 'accepted' }
  }
  if (notReady.length > 0) tell(ctx, `${tag}/report-not-ready`, `not ready to ship: ${notReady.join(', ')}`)
  if (ready.length === 0) return true
  if (ready.some((it) => ship.items[it.short].status !== 'merge-ready')) {
    const failure = acceptSteps(ctx, event.pass, ready)
    if (failure === PENDING) return false
    if (failure) {
      tell(ctx, `${tag}/report-step`, `${failure}; fix it, then send ship again`)
      return true
    }
  }
  for (const item of ready) ship.items[item.short].status = 'merge-ready'
  // the instruction leads: the needs line is clipped
  tell(ctx, `${tag}/report-arm`, `arm the merge with the project's merge step, then send merged <sha>; accept steps done: ${ready.map((i) => i.short).join(',')}`)
  return true
}

// ---------------------------------------------------------------------------------------
// After the merge
// ---------------------------------------------------------------------------------------

/**
 * The items a `merged` event ships: the merge-ready ones, and any other whose type declares a ship record that is
 * still missing while the item is otherwise ready (so a later session resumes from server state). A rebuilt folder
 * holds no earlier merge-ready mark, so it also names an item with no record that this leaves unshipped.
 * -> [{item, key, role}] (key null with no record), or PENDING.
 */
function shipSet(ctx, event, tag) {
  const ship = ctx.pr.ship
  const rebuilt = ctx.doc.contract === SHIP_DOC_CONTRACT
  const schemas = targetsOf(ctx, event).map((item) => [item, itemRead(ctx, tag, item, 'schema')])
  if (schemas.some(([, schema]) => schema === PENDING)) return PENDING
  const rows = schemas.map(([item, schema]) => {
    const notes = callError(schema) ? [] : dataOf(schema).notes || []
    const key = shipRecordKey(notes)
    const mergeReady = !!ship.items[item.short] && ship.items[item.short].status === 'merge-ready'
    const context = mergeReady || key || rebuilt ? itemRead(ctx, tag, item, 'context') : null
    return { item, schema, notes, key, mergeReady, context }
  })
  if (rows.some((row) => row.context === PENDING)) return PENDING
  const set = []
  const left = []
  for (const { item, schema, notes, key, mergeReady, context } of rows) {
    const accepted = !!ship.items[item.short]
    if (!context) {
      if (accepted) left.push(`${item.short} accept steps not done`)
      continue
    }
    const r = readiness(schema, context)
    if (!r.ready) {
      if (r.reason !== 'terminal') left.push(`${item.short} ${r.reason}`)
      continue
    }
    if (!mergeReady && !((dataOf(context).gateStatus || {}).missing || []).includes(key)) {
      if (accepted || (rebuilt && !key)) left.push(`${item.short} accept steps not done`)
      continue
    }
    // kept merge-ready, so a refused write or advance is tried again by the next merged event
    ship.items[item.short] = { status: 'merge-ready' }
    set.push({ item, key, role: key ? notes.find((n) => n.key === key).role : null })
  }
  if (left.length > 0) tell(ctx, `${tag}/report-left`, `not shipped: ${left.join(', ')}`)
  return set
}

/**
 * The event's items outside the ship set that are already terminal: nothing ships for them, but the run is done
 * with what it made for them. A failed read leaves its item unfinished. -> items, or PENDING.
 */
function finishedItems(ctx, event, tag, set) {
  const others = targetsOf(ctx, event).filter((it) => !set.some((entry) => entry.item.short === it.short))
  const reads = others.map((item) => [item, itemRead(ctx, tag, item, 'context')])
  if (reads.some(([, context]) => context === PENDING)) return PENDING
  return reads.filter(([, context]) => !callError(context) && (dataOf(context).item || {}).role === 'terminal').map(([item]) => item)
}

/**
 * What this run made for the shipping and finished items, so a post-merge step can act on it without reading the
 * plan. `created` is true only for a path whose `worktree add` this run ran and saw succeed; `unshipped` names the
 * plan items that share a worktree and are neither.
 */
function shippedRecord(ctx, set, finished) {
  const wanted = (ctx.doc.meta && ctx.doc.meta.worktreesToCreate) || []
  const succeeded = (i) => {
    for (let n = 0; ; n += 1) {
      const ans = ctx.read(ctx.file(worktreeAnswer(i, n)))
      if (ans === undefined) return false
      if (ans.status === 0) return true
    }
  }
  const added = (path) => wanted.some((w, i) => worktreeKey(w.path) === worktreeKey(path) && succeeded(i))
  const shorts = new Set([...set.map((entry) => entry.item), ...finished].map((it) => it.short))
  const covered = ctx.plan.items.filter((it) => shorts.has(it.short))
  return {
    runId: ctx.doc.args.runId,
    rootId: ctx.plan.rootId,
    repoRoot: ctx.doc.args.repoRoot || null,
    mode: ctx.doc.args.worktreeMode,
    scopeId: (ctx.doc.meta && ctx.doc.meta.scopeId) || null,
    worktrees: [...new Set(covered.map((it) => it.worktree))].map((path) => {
      const items = covered.filter((it) => it.worktree === path)
      return {
        path,
        branch: items[0].branch || null,
        created: added(path),
        unshipped: ctx.plan.items.filter((it) => it.worktree === path && !shorts.has(it.short)).map((it) => it.short),
        items: items.map((it) => ({ short: it.short, id: it.id, seats: [...new Set((it.stages || []).map((st) => st.seat))] })),
      }
    }),
  }
}

/**
 * One post-merge step: asked, asked once more, and after a second failure left to a decision (retry or skip) that a
 * later merged event for the same merge reads. -> {step, decisionId?}, HELD, BAD or PENDING.
 */
function postMergeStep(ctx, step, event, tag, held, finished) {
  const ship = ctx.pr.ship
  const sha12 = event.sha.slice(0, 12)
  const name = `post-merge-${sha12}-${step.step}`
  const rule = stepRule(ctx, step, name)
  if (rule === PENDING) return PENDING
  const inputs = { ...stepInputs(step, 'post-merge', rule), sha: event.sha, shipped: shippedRecord(ctx, held, finished) }
  const ask = (n) => ctx.decide(n, 'project-step', inputs)
  let out = ask(name)
  if (out !== PENDING && out !== BAD && out.outcome !== 'done') out = ask(`${name}-retry`)
  if (out === PENDING || out === BAD) return out
  if (out.outcome === 'done') return { step: step.step }
  let reason = out.reason || out.outcome
  const runId = ctx.doc.args.runId
  const shorts = held.map((h) => h.item.short).join(',') || 'none'
  for (let k = 1; ; k += 1) {
    const key = `${sha12}/${step.step}/${k}`
    const waiting = (id) => tell(ctx, `${tag}/report-held`, `post-merge ${step.step}: answer decision ${id8(id)} (retry or skip), send merged again; held ${shorts}`, 'decision')
    if (!ship.decisions[key]) {
      const raised = ctx.call(`${tag}/raise-${step.step}-${k}`, {
        tool: 'decisions_write',
        ops: [{
          op: 'raise',
          rootId: ctx.plan.rootId,
          ...(held.length > 0 ? { itemId: held[0].item.id } : {}),
          class: 'deviation',
          dedupeKey: `ship-${runId || 'none'}-${key.replace(/\//g, '-')}`,
          block: false,
          question: `Post-merge step ${step.step} failed twice after merge ${sha12}. Run it again, or ship without it?`.slice(0, 500),
          options: [
            { key: 'retry', label: 'Run the step again', consequence: 'Shipping waits for the new result.' },
            { key: 'skip', label: 'Ship without the step', consequence: 'The ship record says the step was skipped.' },
          ],
          recommended: 'retry',
          context: `Last result: ${reason}. Held items: ${shorts}. ${runId ? `Plan run ${runId}.` : 'No run.'}`.slice(0, 1000),
          links: [{ kind: 'commit', ref: event.sha }],
        }],
      })
      if (raised === PENDING) return PENDING
      const error = firstError(raised)
      const id = !error && (elementsOf(raised)[0] || {}).id
      if (!id) {
        tell(ctx, `${tag}/report-held`, `post-merge ${step.step} failed and its decision was not raised (${(error && error.code) || 'no id'}); held ${shorts}`)
        return HELD
      }
      ship.decisions[key] = id
      waiting(id)
      return HELD
    }
    const id = ship.decisions[key]
    const read = ctx.call(`${tag}/decision-${step.step}-${k}`, { tool: 'decisions_read', args: { select: 'list', decisionIds: [id] } })
    if (read === PENDING) return PENDING
    const decision = callError(read) ? null : (dataOf(read).items || [])[0]
    if (!decision) {
      tell(ctx, `${tag}/report-held`, `decision ${id8(id)} could not be read (${(callError(read) || {}).code || 'not found'}); held ${shorts}`, 'decision')
      return HELD
    }
    if (decision.status === 'open' || decision.status === 'acknowledged') {
      waiting(id)
      return HELD
    }
    const option = decision.status === 'answered' && decision.answer ? decision.answer.option : null
    if (option === 'skip') return { step: step.step, decisionId: id }
    if (option === 'retry') {
      const again = ask(`${name}-a${k}`)
      if (again === PENDING || again === BAD) return again
      if (again.outcome === 'done') return { step: step.step }
      reason = again.reason || again.outcome
    }
    // withdrawn, another answer, or the retry failed: the next decision asks again
  }
}

/** The ship records, then one `start` over the items whose record is in. -> true when settled. */
function complete(ctx, event, tag, set, steps) {
  const body = shipRecordBody({ sha: event.sha, runId: ctx.doc.args.runId, steps })
  const writes = set.map((entry) => [entry, entry.key
    ? ctx.call(`${tag}/${entry.item.short}/ship-record`, { tool: 'notes_write', ops: [{ op: 'upsert', itemId: entry.item.id, key: entry.key, role: entry.role, body }] })
    : null])
  if (writes.some(([, answer]) => answer === PENDING)) return false
  const refused = []
  const starting = []
  for (const [{ item }, answer] of writes) {
    const error = answer && firstError(answer)
    if (!error) starting.push(item)
    else {
      ctx.stop(item.short, `ship record ${error.code}`)
      refused.push(`${item.short} ship record ${error.code}`)
    }
  }
  if (starting.length > 0) {
    const answer = ctx.call(`${tag}/advance`, { tool: 'advance', ops: starting.map((item) => ({ op: 'transition', itemId: item.id, trigger: 'start' })) })
    if (answer === PENDING) return false
    const top = callError(answer)
    const elements = elementsOf(answer)
    starting.forEach((item, i) => {
      const error = top || elementError(elements.find((el) => el && el.index === i) || elements[i])
      if (error) {
        ctx.stop(item.short, `advance ${error.code}`)
        refused.push(`${item.short} advance ${error.code}`)
      } else Object.assign(ctx.item(item.short), { status: 'shipped', reason: '' })
    })
    // the server's cascade closes an auto parent; one it could not close needs a person
    const parents = followUpNeeds(advanceFollowUps(answer))
    if (parents.length > 0) tell(ctx, `${tag}/report-follow-ups`, parents.join('; '))
  }
  if (refused.length > 0) tell(ctx, `${tag}/report-refused`, `not shipped: ${refused.join(', ')}; clear the cause, then send merged again`)
  return true
}

/**
 * The `merged` event: the post-merge steps, then each shipping item's record and `start`.
 * -> {settled: false} while waiting; else {settled: true, held} (held items stay unshipped).
 */
export function shipAfterMerge(ctx, event) {
  const waiting = { settled: false }
  const tag = `merged-t${event.turn}`
  const set = shipSet(ctx, event, tag)
  if (set === PENDING) return waiting
  const changed = mergedFiles(ctx, event.sha, tag)
  if (changed === PENDING) return waiting
  if (changed.error) {
    tell(ctx, `${tag}/report-held`, `${changed.error}: fetch the merge, then send merged again; held ${set.map((e) => e.item.short).join(',') || 'none'}`)
    return { settled: true, held: true }
  }
  const { steps } = selectPostRunSteps(ctx.doc, 'post-merge', changed.files)
  const finished = steps.length > 0 ? finishedItems(ctx, event, tag, set) : []
  if (finished === PENDING) return waiting
  const ran = []
  const invalid = []
  for (const step of steps) {
    const out = postMergeStep(ctx, step, event, tag, set, finished)
    if (out === PENDING) return waiting
    if (out === HELD) return { settled: true, held: true }
    if (out !== BAD) ran.push(out)
    else {
      // the shipping items are held, not stopped: they are accepted work that has already merged
      stopInvalid(ctx, step, ctx.plan.items.filter((it) => !set.some((entry) => entry.item.short === it.short)))
      invalid.push(step.step)
    }
  }
  if (invalid.length > 0 && set.length > 0) {
    tell(ctx, `${tag}/report-held`, `post-merge ${invalid.join(',')} judgement invalid twice; held ${set.map((e) => e.item.short).join(',')}`)
    return { settled: true, held: true }
  }
  return complete(ctx, event, tag, set, ran) ? { settled: true, held: false } : waiting
}
