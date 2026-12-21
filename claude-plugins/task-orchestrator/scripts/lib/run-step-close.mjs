// run-step-close.mjs - post-run stage 7 of run-step.mjs: closing the run, the post-merge step and the feature
// closure. Each takes the step context `ctx`; none writes state.json (only run-step.mjs does).

import { runOps, reportBlock } from '../run-exec-lib.mjs'
import { provenance } from './run-verify.mjs'
import { resolveSeatDispatch as resolveDispatch } from '../../hooks/lib/seat-skills.mjs'
import { invalid, refused, callError, dataOf, firstError, reportText, PENDING, BAD, runTokenCall } from './run-step-ctx.mjs'
import { changedFiles, projectSteps, shipAfterMerge } from './run-step-ship.mjs'
import { REVIEW_FAIL_RE, formatReviewFail } from './provenance.mjs'
import { purposeKey } from '../../hooks/lib/note-purpose.mjs'
import { DISPOSITION_RE } from '../../hooks/lib/parsed-formats.mjs'
import { handOff, sweepSeats, declaredOwnership, parentMerge, reviewSeatOf, writeConfirmation } from './run-step-common.mjs'

/**
 * The close, once more after a re-sweep on invalid_run_state. run_closed means the run was closed elsewhere.
 * Any other refusal leaves the run open: a decision report and a wait for `retry` or `abandon`; retry sends the
 * close again under the next attempt's names, abandon ends the sequence with the close left to a person.
 * -> {close}, {close, elsewhere: true}, {abandoned: true}, or PENDING.
 */
function closeRun(ctx) {
  const c = runOps(ctx.core, ctx.doc, { phase: 'close', result: ctx.result })
  const send = (name) => ctx.call(name, runTokenCall(ctx, { tool: c.tool, ops: c.ops }))
  const run8 = ctx.plan.serverRunId.slice(0, 8)
  for (let a = 0; ; a += 1) {
    const tag = a === 0 ? '' : `-${a}`
    let close = send(`close${tag}`)
    if (close === PENDING) return PENDING
    let e = firstError(close)
    if (e && e.code === 'invalid_run_state' && c.ops[0].reason === 'completed') {
      if (!sweepSeats(ctx, `-close2${tag}`)) return PENDING
      close = send(`close-again${tag}`)
      if (close === PENDING) return PENDING
      e = firstError(close)
    }
    if (e && e.code === 'run_closed') return { close, elsewhere: true }
    if (!e) return { close }
    const w = handOff(ctx, {
      report: `report-close-failed${tag}`, wait: `close-retry${tag}`, accept: ['retry', 'abandon'], stopWord: 'abandon', step: 'close', items: [run8],
      needs: `the close of run ${run8} was refused ${e.code || 'failed'}; the orchestrator clears the cause, then answers retry (or abandon)`,
    })
    if (w === PENDING) return PENDING
    if (w.word === 'abandon') {
      const text = reportText(ctx, 'decision', { needs: `close run ${run8} by hand` })
      ctx.report(`report-close-abandoned${tag}`, 'decision', text)
      return { abandoned: true, text }
    }
  }
}

/** The closed report's needs: the decisions the close snapshot counts open, the items still held, then the gaps. */
function closedNeeds(ctx, close) {
  const needs = []
  const d = dataOf(close)
  const snap = (d && d.snapshot) || (d && Array.isArray(d.results) && d.results[0] && d.results[0].snapshot) || {}
  const open = snap.openDecisions
  if (Number.isInteger(open) && open > 0) needs.push(`${open} open decision${open === 1 ? '' : 's'}`)
  const held = ctx.plan.items.filter((it) => ctx.item(it.short).status === 'held').map((it) => it.short)
  if (held.length > 0) needs.push(`held live-owed ${held.join(',')}`)
  // the gaps first: the line is clipped, and a gap is the one a person cannot see elsewhere
  return [...ctx.gaps, ...needs]
}

/**
 * What the orchestrator settled, counted from the answers saved in the run folder: the item dispositions (the second
 * answer when the first was re-asked; an item stopped on invalid dispositions counts none), the late carry-ins
 * rejected, and the ownership findings declared. Feature dispositions come after the close and are not counted.
 */
function settledLine(ctx) {
  let fixed = 0
  let followUp = 0
  let accepted = 0
  for (const item of ctx.plan.items) {
    const it = ctx.item(item.short)
    if (it.status === 'stopped' && it.reason === 'dispositions judgement invalid twice') continue
    const out = ctx.read(ctx.file(`${item.short}/dispositions.r1`)) || ctx.read(ctx.file(`${item.short}/dispositions`))
    for (const line of out && Array.isArray(out.lines) ? out.lines : []) {
      const m = DISPOSITION_RE.exec(String(line))
      if (!m) continue
      if (m[2].startsWith('fixed ')) fixed += 1
      else if (m[2].startsWith('follow-up ')) followUp += 1
      else accepted += 1
    }
  }
  // every planning generation saved its own late carry-in answers: plan/ first, then plan/g<gen> of each resume
  const gens = ctx.state.planning && Number.isInteger(ctx.state.planning.gen) ? ctx.state.planning.gen : 0
  let rejected = 0
  for (let g = 0; g <= gens; g += 1) {
    const base = g === 0 ? 'plan' : `plan/g${g}`
    const late = ctx.read(ctx.file(`${base}/late-carry-ins.r1`)) || ctx.read(ctx.file(`${base}/late-carry-ins`))
    rejected += (late && Array.isArray(late.lines) ? late.lines : []).filter((l) => l && /^\S+: rejected because /.test(String(l.line))).length
  }
  // the ownership findings of the declared items, one per file
  const declared = Object.values(declaredOwnership(ctx)).reduce((n, o) => n + ((o && o.files) || []).length, 0)
  return `findings fixed ${fixed}, follow-up ${followUp}, accepted ${accepted}; carry-ins rejected ${rejected}; ownership declared ${declared}`
}

/** Step 7: the sweep, the declared post-run steps, close, the closed report, done. */
export function stage7(ctx) {
  if (ctx.result.started !== false) {
    if (!sweepSeats(ctx, '-close')) return false
    const changed = changedFiles(ctx, 'post-run', `${ctx.plan.baseSha}..HEAD`)
    if (changed.error) {
      // the run still closes, and steps matching the files that were read still run; a person checks the rest
      const text = `post-run: ${changed.error}, check its appliesTo steps`
      if (!ctx.gaps.includes(text)) (ctx.pr.gaps = ctx.pr.gaps || []).push(text)
    }
    if (!projectSteps(ctx, 'post-run', changed.files, 'post-run')) return false
  }
  const closed = closeRun(ctx)
  if (closed === PENDING) return false
  if (closed.abandoned) {
    // the run stays open and the phase unchanged; the sequence ends with the close left to a person
    ctx.pr.closedReport = closed.text
    return true
  }
  const close = closed.elsewhere ? { reason: 'closed elsewhere' } : closed.close
  if (closed.elsewhere) {
    // stage 7 re-runs while the parent merge is pending, so the gap goes in once
    const text = `run ${ctx.plan.serverRunId.slice(0, 8)} was closed elsewhere`
    if (!ctx.gaps.includes(text)) ctx.pr.gaps = [text, ...ctx.gaps]
  }
  ctx.state.phase = 'closed'
  // Recovery snapshots of items whose seats committed are deleted (git reads here, deletes as actions).
  for (const item of ctx.plan.items) {
    const st = ctx.item(item.short)
    if (st.status === 'stopped') continue
    const r = ctx.io.git(item.worktree, ['for-each-ref', '--format=%(refname)', `refs/wip/${item.short}`, `refs/wip/${item.short}-*`])
    String((r && r.stdout) || '').split('\n').map((x) => x.trim()).filter(Boolean).forEach((ref, i) => {
      const path = ctx.file(`${item.short}/wip-delete-${i}`)
      if (ctx.read(path) === undefined) ctx.emit({ kind: 'git', argv: ['-C', item.worktree, 'update-ref', '-d', ref], saveAs: path })
    })
  }
  // The run's friction joins the parent's session-tracking Friction line, per run, so an earlier run's stays.
  // the planning half's friction (fallbacks, other runs left alone, scan hits) joins the judged run friction
  const planned = ((ctx.state.planning && ctx.state.planning.friction) || []).filter((x) => typeof x === 'string' && x)
  const judged = String(ctx.pr.runFriction || '').replace(/\s+/g, ' ').trim()
  const friction = [/^none$/i.test(judged) ? '' : judged, ...planned].filter(Boolean).join('; ') || judged
  if (friction && !/^none$/i.test(friction)) {
    const run8 = ctx.plan.serverRunId.slice(0, 8)
    const edit = (body) => {
      const lines = String(body || '').split('\n')
      const at = lines.findIndex((l) => l.startsWith('Friction:'))
      const entry = `run ${run8}: ${friction}`
      if (at === -1) {
        while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
        lines.push(`Friction: ${entry}`)
      } else if (lines[at].includes(`run ${run8}`)) return body
      else if (/^Friction:\s*none\s*$/i.test(lines[at])) lines[at] = `Friction: ${entry}`
      else lines[at] = `${lines[at]}; ${entry}`
      return lines.join('\n')
    }
    if (!parentMerge(ctx, 'closure-record', edit)) return false
  }
  const text = reportText(ctx, 'closed', { close, friction: planned.length > 0 ? friction : ctx.pr.runFriction, settled: settledLine(ctx), needs: closedNeeds(ctx, close).join('; ') })
  ctx.report('report-closed', 'closed', text)
  ctx.pr.closedReport = text
  ctx.removeDirs.push(`${ctx.runDir}/tokens`)
  return true
}

/** Ship's after-merge half and Step 7b, entered on a closed run by a merged or closure event. */
export function postMerge(ctx, event) {
  if (event.event === 'merged') {
    const shipped = shipAfterMerge(ctx, event)
    if (!shipped.settled) return false
    // a held item is not terminal, and a feature is not reviewed while a post-merge step waits
    if (shipped.held) return true
  }
  return featureClosure(ctx, event.turn)
}

/** The event of a closed run's --result, or null when it is not one `step` takes. */
export function closedEvent(results, plan) {
  const e = Array.isArray(results) && results.length === 1 ? results[0] : null
  if (!e) return null
  if (e.event === 'closure') return e
  if (e.items !== undefined && !(Array.isArray(e.items) && e.items.length > 0 && e.items.every((s) => plan.items.some((it) => it.short === s)))) return null
  if (e.event === 'ship') return e
  return e.event === 'merged' && typeof e.sha === 'string' && /^[0-9a-f]{7,64}$/.test(e.sha) ? e : null
}

/** Every child of `parentId`, over all pages. -> {children, error}, or PENDING while a page is unanswered. */
function childrenOf(ctx, prefix, turn, parentId) {
  const children = []
  let cursor
  let page = 0
  do {
    page += 1
    const args = { select: 'list', parentId, ...(cursor ? { cursor } : {}) }
    const ans = ctx.call(`${prefix}/children-t${turn}${page > 1 ? `-p${page}` : ''}`, { tool: 'items_read', args })
    if (ans === PENDING) return PENDING
    const error = callError(ans)
    if (error) return { children, error }
    children.push(...(dataOf(ans).items || []))
    cursor = (dataOf(ans).page || {}).next
  } while (cursor)
  return { children, error: null }
}

/**
 * Step 7b: one feature reviewer over a parent with a review phase and every child terminal. The parent and its
 * children are read again on each entry (`turn`): a later merge can be the one that finishes the last child.
 */
function featureClosure(ctx, turn) {
  const parentId = ctx.doc.meta && ctx.doc.meta.scopeId
  if (typeof parentId !== 'string' || !parentId) return true
  const p = parentId.replace(/-/g, '').slice(0, 8)
  const context = ctx.call(`feature-${p}/context-t${turn}`, { tool: 'items_read', args: { select: 'context', itemId: parentId } })
  const kids = childrenOf(ctx, `feature-${p}`, turn, parentId)
  if (context === PENDING || kids === PENDING) return false
  const cx = dataOf(context)
  if (kids.error) {
    ctx.report(`feature-${p}/report-children-t${turn}`, 'notice', reportBlock(ctx.doc, { event: 'notice', needs: `read the children of the feature ${p} (${kids.error.code || 'failed'}), then retry the feature review` }))
    return true
  }
  const { children } = kids
  const schemaHasReview = (cx.schema || []).some((n) => n && n.role === 'review')
  // Every parent with a review phase is reviewed, one child or many (record 0025): the server keeps it in review.
  const allTerminal = children.length >= 1 && children.every((c) => c && c.role === 'terminal')
  if (!schemaHasReview || !allTerminal) return true
  // The parent's own schema names its reviewer seat's agent, model and effort (decision 0024). It is read and checked
  // before the parent is started, so a parent is never moved into review that no reviewer can be dispatched for.
  const parentSchema = ctx.call(`feature-${p}/schema`, { tool: 'items_read', args: { select: 'schema', itemId: parentId } })
  if (parentSchema === PENDING) return false
  const se = callError(parentSchema)
  if (se) {
    ctx.report(`feature-${p}/report-schema`, 'notice', reportBlock(ctx.doc, { event: 'notice', needs: `read the schema of the feature ${p} (${se.code || 'failed'}), then retry the feature review` }))
    return true
  }
  const parentData = dataOf(parentSchema)
  const d = resolveDispatch(parentData, reviewSeatOf(parentData), 'review', { implicitOwner: true })
  if (!d.model || !d.effort) {
    ctx.report(`feature-${p}/report-dispatch`, 'notice', reportBlock(ctx.doc, { event: 'notice', needs: `declare model and effort on the review seat of ${p}` }))
    return true
  }
  const role = cx.item && cx.item.role
  if (role === 'work') {
    const adv = ctx.call(`feature-${p}/start`, { tool: 'advance', ops: [{ op: 'transition', itemId: parentId, trigger: 'start' }] })
    if (adv === PENDING) return false
    const ae = firstError(adv)
    if (ae) {
      // no reviewer is dispatched at a parent that did not enter review
      ctx.report(`feature-${p}/report-start`, 'notice', reportBlock(ctx.doc, { event: 'notice', needs: `start the feature ${p} into review (${ae.code})` }))
      return true
    }
  }
  const review = ctx.dispatch(`feature-${p}/review`, {
    subagent_type: d.agent || 'task-orchestrator:reviewer',
    model: d.model,
    effort: d.effort,
    description: `reviewer:${p}`,
    prompt: `SEAT: reviewer for the feature ${parentId} (${p}). Fill its review-phase notes over the merged range of its children's owned files; write feature-level findings only.`,
  })
  if (review === PENDING) return false
  const outcome = ctx.decide(`feature-${p}/outcome`, 'review-outcome', { short: p, cycle: 0, review: ctx.file(`feature-${p}/review`) })
  if (outcome === PENDING) return false
  if (outcome !== BAD && outcome.verdict === 'fail') {
    // Record 0025: a feature has no planner seat, so the orchestrator rules its Fail; the run dispatches no fix seat, and
    // the orchestrator's fix seats (each a child's declared seat) are written into the line's fix-seats later.
    const runId = ctx.doc.args.runId
    const edit = (body) => {
      const lines = String(body || '').split('\n')
      while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
      const runTag = ` run=${runId} `
      const at = lines.findIndex((l) => REVIEW_FAIL_RE.test(l.trim()) && l.includes(runTag))
      const n = at !== -1 ? Number(REVIEW_FAIL_RE.exec(lines[at].trim())[1]) : 1 + lines.filter((l) => REVIEW_FAIL_RE.test(l.trim())).length
      const line = formatReviewFail({ cycle: n, cls: outcome.class, ruledBy: 'orchestrator', fixSeats: [], run: runId, reason: outcome.reason })
      if (at !== -1) lines[at] = line
      else lines.push(line)
      return lines.join('\n')
    }
    if (!parentMerge(ctx, 'dispatch-provenance', edit, '-review-fail')) return false
    ctx.report(`feature-${p}/report`, 'notice', reportBlock(ctx.doc, { event: 'notice', needs: `feature review of ${p} failed (${outcome.class}): the orchestrator rules its fix cycle` }))
    return true
  }
  if (outcome === BAD) {
    ctx.report(`feature-${p}/report`, 'notice', reportBlock(ctx.doc, { event: 'notice', needs: `feature review of ${p} needs a fix cycle` }))
    return true
  }
  const findings = [...outcome.blocking, ...outcome.observations]
  const disp = ctx.decide(`feature-${p}/dispositions`, 'dispositions', { short: p, findings, blocking: outcome.blocking })
  if (disp === PENDING) return false
  if (disp === BAD) {
    // the parent is not completed without its dispositions
    ctx.report(`feature-${p}/report-dispositions`, 'notice', reportBlock(ctx.doc, { event: 'notice', needs: `feature dispositions of ${p} invalid twice` }))
    return true
  }
  const confirmKey = purposeKey(ctx.doc.meta && ctx.doc.meta.scopeNotePurposes, 'finding-dispositions')
  const w = writeConfirmation(ctx, `feature-${p}/confirmation`, parentId, 'review', disp, false, confirmKey)
  if (w === PENDING) return false
  const we = firstError(w)
  if (we) {
    // the parent is not completed without its dispositions
    ctx.report(`feature-${p}/report-confirmation`, 'notice', reportBlock(ctx.doc, { event: 'notice', needs: `write the ${confirmKey} of ${p} (${we.code})` }))
    return true
  }
  const done = ctx.call(`feature-${p}/complete`, { tool: 'advance', ops: [{ op: 'transition', itemId: parentId, trigger: 'complete' }] })
  if (done === PENDING) return false
  const de = firstError(done)
  if (de) {
    // the feature is not closed: its complete was refused
    ctx.report(`feature-${p}/report-complete`, 'notice', reportBlock(ctx.doc, { event: 'notice', needs: `complete the feature ${p} (${de.code})` }))
  }
  return true
}
