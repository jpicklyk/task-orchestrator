// run-step-fix-cycle.mjs - the review fix cycle of run-step-review.mjs: the fix seat, the cycle provenance and the
// review-fail ruling. Each takes the step context `ctx`; none writes state.json (only run-step.mjs does).

import { reseat } from '../run-exec-lib.mjs'
import { provenance } from './run-verify.mjs'
import { collectDispatchMeta, dispatchMetaLabels } from './session-meters.mjs'
import { deriveStages } from '../run-planner-lib.mjs'
import { resolveSeatDispatch as resolveDispatch } from '../../hooks/lib/seat-skills.mjs'
import { callError, dataOf, elementsOf, firstError, reportText, PENDING, BAD, runTokenCall } from './run-step-ctx.mjs'
import { REVIEW_FAIL_RE, STRUCTURED_RE } from './provenance.mjs'
import { assignCall, assignedOk, headOf, keyOf, schemaNote, stageOwns, upsertOrphanAware, laneOf, reReviewSeat } from './run-step-common.mjs'

/**
 * The stage a fix seat of `base` reseats: the plan's stage of that seat, else (a declared seat the plan did not stage,
 * such as the planner of an item resumed in work) the stage the run planner derives for it from the item's served schema.
 */
function fixStageOf(ctx, item, base) {
  const own = item.stages.find((x) => x.seat === base)
  if (own) return own
  const schema = dataOf(ctx.answer(`${item.short}/schema`))
  if (!(schema.seats || []).some((x) => x && x.name === base)) return null
  const snapshot = ctx.read(`${ctx.runDir}/snapshot.json`)
  const derived = deriveStages({ id: item.id, short: item.short, role: 'queue' }, schema, {
    features: (ctx.plan.capabilities && ctx.plan.capabilities.features) || [],
    rulesServed: (snapshot && Array.isArray(snapshot.rulesServed)) ? snapshot.rulesServed : [],
    noteOwners: [],
  })
  return (derived.stages || []).find((x) => x.seat === base && !x.inserted) || null
}

/** One fix-cycle seat: re-assign the base seat, render with reseat, dispatch fresh. -> true when its answer is saved. */
export function fixSeat(ctx, item, base, cycle, cause, findings, carryIns) {
  const s = item.short
  if (!base) {
    ctx.stop(s, `no work seat of ${s} to fix it: declare one`)
    return false
  }
  const seat = `${base}-a${cycle}`
  const stage = fixStageOf(ctx, item, base)
  if (!stage) {
    ctx.stop(s, `fix seat ${base} is not a stage of ${s}`)
    return false
  }
  const a = ctx.call(`${s}/assign-${seat}`, assignCall(ctx, item, base), { kind: 'assign' })
  if (!assignedOk(ctx, item, a)) return false
  const name = `${s}/${seat}`
  const saved = ctx.read(ctx.file(name))
  if (saved !== undefined) return true
  const el = elementsOf(a)[0] || {}
  const out = reseat(ctx.core, ctx.doc, ctx.result, s, seat, {
    cause, findings, carryIns, pre: headOf(ctx, item), assignment: typeof el.assignmentId === 'string' ? el.assignmentId : undefined,
    baseStage: stage,
  })
  if (!out.ok) {
    ctx.stop(s, out.error)
    return false
  }
  ctx.result = out.result
  ctx.resultDirty = true
  ctx.dispatch(name, {
    subagent_type: (stage.dispatch && stage.dispatch.agent) || 'general-purpose',
    model: stage.dispatch.model, effort: out.effort, description: `${seat}:${s}`, prompt: out.prompt,
  })
  return false
}

/**
 * Keeps a review Fail on the result item (`reviewFails`, one record per cycle, replaced on a replay), so provenance
 * renders its review-fail line with the fix seats the reseat ledger holds for that cycle.
 */
export function recordReviewFail(ctx, item, rec) {
  const resItem = (ctx.result.items || []).find((r) => r.id === item.id)
  if (!resItem) return
  const reason = String(rec.reason || '').replace(/\s+/g, ' ').trim()
  const row = { cycle: rec.cycle, cls: rec.cls, reason, ruledBy: rec.ruledBy }
  const list = Array.isArray(resItem.reviewFails) ? resItem.reviewFails.filter((f) => f && f.cycle !== rec.cycle) : []
  resItem.reviewFails = [...list, row].sort((a, b) => a.cycle - b.cycle)
  ctx.resultDirty = true
}

/**
 * A provenance body with `fresh` (the item's provenance lines: grammar line, extra-seats, review-fail lines) in place
 * of the current body's grammar lines; any other line of the current body (prose) is kept after them.
 */
export function mergeProvenanceBody(current, fresh) {
  const freshLines = String(fresh).replace(/\r\n/g, '\n').split('\n')
  const lines = String(current || '').replace(/\r\n/g, '\n').split('\n')
  // Only a structured grammar line is replaced; a prose first line is kept.
  if (lines.length > 0 && STRUCTURED_RE.test(lines[0])) lines.shift()
  const freshHasExtra = freshLines.some((l) => l.startsWith('extra-seats='))
  // A review-fail line is keyed by its cycle and run: the fresh line of the same key replaces it, and a line of another
  // run is kept. A malformed review-fail line is kept unless it repeats a fresh line exactly.
  const failKey = (l) => {
    const m = REVIEW_FAIL_RE.exec(l)
    if (!m) return null
    const run = / run=(\S*)/.exec(l)
    return `A${m[1]} ${run ? run[1] : ''}`
  }
  const freshKeys = new Set(freshLines.map((l) => failKey(l.trim())).filter(Boolean))
  const kept = lines.filter((l) => {
    const t = l.trim()
    if (t === '' || freshLines.includes(t)) return false
    if (t.startsWith('extra-seats=')) return !freshHasExtra
    const key = failKey(t)
    return !(key && freshKeys.has(key))
  })
  return [...freshLines, ...kept].join('\n')
}

/**
 * After an item that took a fix cycle or recorded a Fail settles, its delegation-metadata is rewritten under the run
 * token with the item's provenance (the fix seats and in-run re-reviews as extra-seats rows, then the review-fail
 * lines), keeping any prose; a failed write is a gap. -> true when settled, false while a call is pending.
 */
export function writeCycleProvenance(ctx, item) {
  const s = item.short
  const schema = ctx.answer(`${s}/schema`)
  const dmKey = keyOf(item, 'dispatch-provenance')
  const dm = schemaNote(schema, dmKey)
  if (!dm || stageOwns(item, dmKey)) return true
  const failBodies = ctx.pr.failProvenance || (ctx.pr.failProvenance = {})
  if (typeof failBodies[s] !== 'string') {
    const runView = ctx.pr.run && (ctx.pr.run.run || ctx.pr.run)
    const openedAt = runView && typeof runView.openedAt === 'string' ? Date.parse(runView.openedAt) : NaN
    const meta = collectDispatchMeta({
      io: ctx.io,
      roots: [`${ctx.io.homeDir()}/.claude/projects`],
      labels: dispatchMetaLabels(ctx.doc),
      since: Number.isNaN(openedAt) ? undefined : openedAt,
    })
    const method = ctx.state.method === 'B' || (ctx.doc.meta && ctx.doc.meta.method === 'B') ? 'B' : 'A'
    // One row per re-review dispatched: cycle k >= 1 is recorded in reviewedShas only on the dispatch branch.
    const schemaData = dataOf(schema)
    const d = resolveDispatch(schemaData, laneOf(item), 'review', { implicitOwner: true })
    const off = ctx.item(s).amendBase || 0
    const reviews = Object.keys(ctx.item(s).reviewedShas || {}).map(Number).filter((k) => Number.isInteger(k) && k >= 1).sort((x, y) => x - y)
    const extraSeats = !d.model || !d.effort ? [] : reviews.map((k) => ({ seat: reReviewSeat(off + k), model: d.model, effort: d.effort, cause: 'review' }))
    const out = provenance({ core: ctx.core, doc: ctx.doc, result: ctx.result, method, turns: ctx.state.turns, meta, item: s, extraSeats, warnings: [] })
    failBodies[s] = out[item.id]
  }
  const cur = ctx.call(`${s}/fail-provenance-read`, runTokenCall(ctx, { tool: 'notes_read', args: { select: 'get', itemId: item.id, key: dmKey } }))
  if (cur === PENDING) return false
  const gap = (code) => {
    const text = `${s} ${dmKey} fix-cycle lines not written (${code})`
    if (!ctx.gaps.includes(text)) (ctx.pr.gaps = ctx.pr.gaps || []).push(text)
    return true
  }
  const ce = callError(cur)
  if (ce && ce.code !== 'not_found') return gap(ce.code || 'failed')
  const body = mergeProvenanceBody(ce ? '' : dataOf(cur).body, failBodies[s])
  const op = { op: 'upsert', itemId: item.id, key: dmKey, role: dm.role || 'work', body }
  const version = ce ? 0 : dataOf(cur).version
  if (Number.isInteger(version)) op.expectedVersion = version
  const w = upsertOrphanAware(ctx, `${s}/fail-provenance-write`, op)
  if (w === PENDING) return false
  const we = w === BAD ? { code: 'run_paused' } : firstError(w)
  return we ? gap(we.code || 'failed') : true
}

/**
 * Under onFail stop a review Fail is a ruling the orchestrator cannot give itself: it is raised as a deviation decision
 * (the pattern Ship uses for a failed post-merge step, under the run token and not blocking), reported, waited on and
 * read. The wait takes the item's id, its short or `answered`; the step reads the decision after it. A decision still
 * open is waited on again under the next names (the report's name, report-fail-decision-<k>, is never the legacy
 * ruling-word report's report-fail-<k>); a withdrawn one, or an option the item does not offer, is raised anew
 * under the next key. -> PENDING, {stop: reason}, or {cls, reason, fixBase}.
 */
export function ruleReviewFail(ctx, item, k, n, outcome, seats) {
  const s = item.short
  const it = ctx.item(s)
  const book = it.failDecisions || (it.failDecisions = {})
  const fd = book[k] || (book[k] = { r: 0 })
  const judgedSeat = outcome.fixSeat || seats.entry
  const options = [
    ...seats.work.map((w) => ({ key: `mechanical-${w}`, label: `Fix it mechanically: ${w}`, consequence: `${w}-a${n} fixes the blocking findings, then the item is reviewed again.` })),
    { key: 'ruling-needed', label: 'Rule a fix cycle', consequence: 'The ruling seat amends the plan, then the work seats fix it and the item is reviewed again.' },
    { key: 'stop', label: 'Stop the item', consequence: 'The item stops with the review fail unresolved.' },
  ]
  const wanted = outcome.class === 'mechanical' ? `mechanical-${judgedSeat}` : outcome.class
  const recommended = options.some((o) => o.key === wanted) ? wanted : 'ruling-needed'
  const note = keyOf(item, 'findings-register')
  for (;;) {
    const tag = fd.r === 0 ? '' : `-${fd.r}`
    if (!fd.id) {
      const raised = ctx.call(`${s}/fail-raise-${k}${tag}`, runTokenCall(ctx, {
        tool: 'decisions_write',
        ops: [{
          op: 'raise',
          rootId: ctx.plan.rootId,
          runId: ctx.plan.serverRunId,
          itemId: item.id,
          class: 'deviation',
          dedupeKey: `review-fail-${ctx.plan.serverRunId}-${s}-${k}-${fd.r}`,
          block: false,
          question: `Review of ${s} failed (cycle A${n}), judged ${outcome.class}. Fix it mechanically, rule a fix cycle, or stop the item?`.slice(0, 500),
          options,
          recommended,
          context: `Judged ${outcome.class}: ${String(outcome.reason || '').replace(/\s+/g, ' ').trim()}. Blocking: ${outcome.blocking.join(', ')}. Run ${ctx.doc.args.runId}.`.slice(0, 1000),
          links: [{ kind: 'note', ref: `item:${item.id}#${note}` }],
        }],
      }))
      if (raised === PENDING) return PENDING
      const error = firstError(raised)
      const id = !error && (elementsOf(raised)[0] || {}).id
      if (!id) return { stop: `review fail decision not raised (${(error && error.code) || 'no id'})` }
      fd.id = id
    }
    ctx.report(`${s}/report-fail-decision-${k}${tag}`, 'decision', reportText(ctx, 'decision', {
      decisions: [{ decisionId: fd.id, itemId: item.id }],
      needs: `answer decision ${String(fd.id).replace(/-/g, '').toLowerCase().slice(0, 8)} (mechanical-<seat>, ruling-needed or stop) on review fail of ${s} (A${n}), then send ${s}`,
    }))
    const w = ctx.ask(`${s}/fail-answered-${k}-${fd.r}`, [item.id.toLowerCase(), s, 'answered'])
    if (w === PENDING) return PENDING
    const read = ctx.call(`${s}/fail-read-${k}-${fd.r}`, { tool: 'decisions_read', args: { select: 'list', decisionIds: [fd.id] } })
    if (read === PENDING) return PENDING
    const error = callError(read)
    const decision = error ? null : (dataOf(read).items || [])[0]
    if (!decision) return { stop: `review fail decision unreadable (${(error && error.code) || 'not found'})` }
    if (decision.status === 'open' || decision.status === 'acknowledged') {
      fd.r += 1
      continue
    }
    const answer = decision.status === 'answered' && decision.answer ? decision.answer : {}
    const option = typeof answer.option === 'string' ? answer.option : ''
    const rationale = typeof answer.rationale === 'string' ? answer.rationale.replace(/\s+/g, ' ').trim() : ''
    if (option === 'stop') return { stop: 'review fail stopped by ruling' }
    const mechanical = /^mechanical-(.+)$/.exec(option)
    const seat = mechanical && seats.work.find((x) => x.toLowerCase() === mechanical[1].toLowerCase())
    const cls = option === 'ruling-needed' ? 'ruling-needed' : seat ? 'mechanical' : null
    if (cls) {
      // An answer that changes the judged class carries its rationale as the reason, else says it was ruled by decision.
      const reason = rationale || (cls === outcome.class ? outcome.reason : `ruled ${cls} by decision`)
      return { cls, reason, fixBase: seat || judgedSeat }
    }
    // withdrawn, or an option the item does not offer: raised anew
    fd.id = null
    fd.r += 1
  }
}
