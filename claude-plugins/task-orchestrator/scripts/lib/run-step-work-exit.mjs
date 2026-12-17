// run-step-work-exit.mjs - post-run stage 4 of run-step.mjs: the work-exit advance, the orchestrator-notes step,
// the live-owed hold and the tracking note body. Each takes the step context `ctx`; none writes state.json
// (only run-step.mjs does).

import { advanceFollowUps, next } from '../run-exec-lib.mjs'
import { noteOwnerOf } from './run-kernel.mjs'
import { verify, provenance } from './run-verify.mjs'
import { invalid, callError, dataOf, elementsOf, elementError, reportText, PENDING, runTokenCall, updatePhaseOps } from './run-step-ctx.mjs'
import { followUpNeeds } from './run-step-ship.mjs'
import { keyOf, hasReviewPhase, declaredOwnership, handOff, stageOwns, ownerServedOf } from './run-step-common.mjs'

const REVIEW_NOTE_RULE = 'Review: pending - verdict in'

/** The open entries of a **Live-owed**: line, or of a State matrix's live-owed cells when no line exists. */
export function liveOwedOpen(trackingBody, specBodies) {
  const m = /\*\*Live-owed\*\*:([^\n]*(?:\n[ \t]+[^\n]*)*)/.exec(String(trackingBody || ''))
  if (m) {
    const entries = m[1].split(/;|\n/).map((e) => e.trim()).filter((e) => e !== '' && !/^(none|n\/a)\b/i.test(e))
    return entries.some((e) => !/\brun \d{4}-\d{2}-\d{2}:/.test(e) && !/\bdeferred:/.test(e))
  }
  for (const body of specBodies) {
    const text = String(body || '')
    const at = text.search(/State matrix/i)
    if (at !== -1 && /\blive-owed:/i.test(text.slice(at))) return true
  }
  return false
}

/** The text of each `live-owed:` cell of a spec note's State matrix, in order (the cell ends at `|` or a line break). */
export function matrixLiveOwed(specBodies) {
  const out = []
  for (const body of specBodies) {
    const text = String(body || '')
    const at = text.search(/State matrix/i)
    if (at === -1) continue
    // a `;` inside a cell would split it into two Live-owed entries, so it becomes `,`
    for (const m of text.slice(at).matchAll(/\blive-owed:([^|\n]*)/gi)) out.push(m[1].replace(/;/g, ',').trim() || 'live-owed cell')
  }
  return out
}

/** The lines of a session-tracking body step keeps: `run-wave:` and `**Live-owed**:` with continuations. */
function keptTrackingLines(body) {
  const out = []
  const lines = String(body || '').split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i]
    if (/^run-wave:/.test(l)) out.push(l)
    else if (/^\*\*Live-owed\*\*:/.test(l)) {
      out.push(l)
      while (i + 1 < lines.length && /^[ \t]+\S/.test(lines[i + 1])) out.push(lines[++i])
    }
  }
  return out
}

function commitsLine(resItem) {
  const stages = (resItem && resItem.stages) || []
  const pres = stages.map((s) => s.commits && s.commits.pre).filter((x) => typeof x === 'string' && x)
  const posts = stages.map((s) => s.commits && s.commits.post).filter((x) => typeof x === 'string' && x)
  const post = posts[posts.length - 1]
  if (!post) return 'none'
  return pres[0] && pres[0] !== post ? `${pres[0]}..${post}` : post
}

export function trackingBody(ctx, item, schema, judged) {
  const resItem = (ctx.result.items || []).find((r) => r.id === item.id)
  const st = ctx.item(item.short)
  const review = hasReviewPhase(schema)
  const reviewKey = ((dataOf(schema).notes || []).find((n) => n.role === 'review' && n.key === keyOf(item, 'findings-register')) ||
    (dataOf(schema).notes || []).find((n) => n.role === 'review') || {}).key
  const failed = st.status === 'stopped' || st.status === 'failed'
  const outcome = failed ? `stopped: ${st.reason}` : review ? 'implemented, review pending' : 'success'
  const rp = ctx.pr.redProof && ctx.pr.redProof[item.short]
  const verified = rp && rp.verified && rp.verified.command
    ? `${rp.verified.command} ${rp.verified.green ? 'green' : 'red'} at ${rp.verified.sha}`
    : 'not run (no orchestrator verify command)'
  const existing = ctx.answer(`${item.short}/${keyOf(item, 'closure-record')}`)
  // a declared ownership finding joins the judged deviations (judgement unowned-writes)
  const own = declaredOwnership(ctx)[item.short]
  const judgedDeviations = String(judged.deviations || 'none')
  const ownership = own ? `wrote ${own.files.join(', ')} outside its declared files: ${own.reason}` : ''
  const deviations = ownership ? (/^none$/i.test(judgedDeviations.trim()) ? ownership : `${judgedDeviations}; ${ownership}`) : judgedDeviations
  const out = [
    `Outcome: ${outcome}`,
    `Commits: ${commitsLine(resItem)}`,
    `Verified: ${verified}`,
    `Deviations: ${deviations}`,
    `Friction: ${judged.friction || 'none'}`,
  ]
  if (judged.observations) out.push(`Observations: ${judged.observations}`)
  out.push(`Follow-ups: see ${keyOf(item, 'finding-dispositions')}`)
  const kept = keptTrackingLines(callError(existing) ? '' : dataOf(existing).body)
  // rule live-checks: the first fill writes the **Live-owed** line from the spec note's matrix
  if (!kept.some((l) => /^\*\*Live-owed\*\*:/.test(l))) {
    const cells = matrixLiveOwed(specBodiesOf(ctx, item))
    if (cells.length > 0) out.push(`**Live-owed**: ${cells.join('; ')}`)
  }
  out.push(...kept)
  // the Review line ends the body
  if (review && reviewKey) out.push(`${REVIEW_NOTE_RULE} ${reviewKey}; fix cycles are recorded in the item's ${keyOf(item, 'fix-cycle-rulings')} note or its planning note's Amendment A<n> sections`)
  return out.join('\n')
}

function specBodiesOf(ctx, item) {
  return ['task-scope', 'diagnosis', 'specification'].map((k) => {
    const ans = ctx.answer(`${item.short}/spec-${k}`)
    return callError(ans) ? '' : dataOf(ans).body
  })
}

function advanceOpOf(ctx, item) {
  const schema = ctx.answer(`${item.short}/schema`)
  return { op: 'transition', itemId: item.id, trigger: hasReviewPhase(schema) ? 'start' : 'complete' }
}

/** One advance call named `name` over `ops`, its per-element outcome and follow-ups. -> true when settled. */
function sendAdvance(ctx, name, ops) {
  if (ops.length === 0) return true
  const ans = ctx.call(name, runTokenCall(ctx, { tool: 'advance', ops }))
  if (ans === PENDING) return false
  const top = callError(ans)
  const els = elementsOf(ans)
  ops.forEach((op, i) => {
    const item = ctx.plan.items.find((x) => x.id === op.itemId)
    const e = top || elementError(els.find((el) => el && el.index === i) || els[i])
    if (e) ctx.stop(item.short, `advance ${e.code}`)
    else {
      ctx.item(item.short).status = op.trigger === 'start' ? 'reviewing' : 'advanced'
      if (op.trigger === 'start') ctx.item(item.short).inReview = true
    }
  })
  const followUps = ctx.pr.followUps || (ctx.pr.followUps = {})
  if (!followUps[name]) followUps[name] = advanceFollowUps(ans)
  // A parent another run holds back, or a note it lacks, needs a person; unblocked and review-pending are by design.
  const parts = followUpNeeds(followUps[name])
  if (parts.length > 0) {
    ctx.report(name === 'advance' ? 'report-follow-ups' : `report-follow-ups-${name}`, 'notice', reportText(ctx, 'notice', { needs: parts.join('; ') }))
  }
  return true
}

/**
 * The held items wait for the orchestrator with the run open: a decision report, then `resolved` (each held item's
 * session-tracking is read again, and an item with no open entry left is advanced, so it reaches the review)
 * or `hold` (they stay in work, unreviewed). Round r's names carry `-r` after the first. -> true when settled.
 */
function liveOwedWait(ctx) {
  const lw = ctx.pr.liveOwed
  if (!lw || lw.hold) return true
  for (;;) {
    const tag = lw.round === 0 ? '' : `-${lw.round}`
    if (lw.ops[lw.round]) {
      if (!sendAdvance(ctx, `advance-live-owed${tag}`, lw.ops[lw.round])) return false
      lw.round += 1
      continue
    }
    const held = ctx.plan.items.filter((it) => ctx.item(it.short).status === 'held' && ctx.item(it.short).reason === 'live-owed')
    if (held.length === 0) return true
    const shorts = held.map((it) => it.short).join(',')
    const w = handOff(ctx, {
      report: `report-live-owed${tag}`, wait: `live-owed-wait${tag}`, accept: ['hold', 'resolved'], stopWord: 'hold', step: 'live-owed',
      items: held.map((it) => it.short),
      needs: `live-owed ${shorts}: the orchestrator runs or defers the open entries, then answers resolved (or hold: stays in work)`,
    })
    if (w === PENDING) return false
    if (w.word === 'hold') {
      lw.hold = true
      return true
    }
    const bodies = []
    let pending = false
    for (const item of held) {
      const ans = ctx.call(`${item.short}/${keyOf(item, 'closure-record')}-live${lw.round + 1}`, runTokenCall(ctx, { tool: 'notes_read', args: { select: 'get', itemId: item.id, key: keyOf(item, 'closure-record') } }))
      if (ans === PENDING) pending = true
      else bodies.push([item, callError(ans) ? '' : dataOf(ans).body])
    }
    if (pending) return false
    const ops = []
    for (const [item, body] of bodies) {
      if (liveOwedOpen(body, specBodiesOf(ctx, item))) continue
      ctx.item(item.short).status = 'active'
      ctx.item(item.short).reason = ''
      ops.push(advanceOpOf(ctx, item))
    }
    // an empty round still moves on, to the next report and wait
    lw.ops[lw.round] = ops.length > 0 ? ops : []
    if (ops.length === 0) lw.round += 1
  }
}

/** The required orchestrator-owned work notes of an item that nothing in the run writes: not the helper's own notes, not a seat's. */
function owedOrchestratorNotes(ctx, item) {
  const served = ownerServedOf(ctx)
  const owned = new Set(item.orchestratorNotes || [])
  const helper = ['closure-record', 'dispatch-provenance', 'run-pointer'].map((p) => keyOf(item, p))
  return (dataOf(ctx.answer(`${item.short}/schema`)).notes || [])
    .filter((n) => n && n.role === 'work' && n.required === true && (noteOwnerOf(n, served) === 'orchestrator' || owned.has(n.key)) &&
      !helper.includes(n.key) && !stageOwns(item, n.key))
    .map((n) => n.key)
}

/**
 * Step 4, before the work-exit advance: the orchestrator writes each required orchestrator-owned work note the helper does
 * not write (a decide of kind orchestrator-step, or a decision report and wait in the user's session). One list read per
 * item that owes any; `written` is checked by a second read. -> true when settled, false while an answer is pending.
 */
function orchestratorNotesStep(ctx) {
  if (ctx.pr.orchestratorNotesDone) return true
  const owed = []
  for (const item of ctx.plan.items) {
    if (!ctx.live(item.short)) continue
    const keys = owedOrchestratorNotes(ctx, item)
    if (keys.length > 0) owed.push({ item, keys })
  }
  // `tag` names the read: '' for the first, '-r1' for the check after `written`. -> the rows still missing a key, or PENDING.
  const missingAfter = (rows, tag) => {
    const out = []
    let pending = false
    for (const row of rows) {
      const ans = ctx.call(`${row.item.short}/orchestrator-notes${tag}`, runTokenCall(ctx, { tool: 'notes_read', args: { select: 'list', itemId: row.item.id, keys: row.keys } }))
      if (ans === PENDING) {
        pending = true
        continue
      }
      const err = callError(ans)
      if (err) {
        ctx.stop(row.item.short, `read orchestrator-notes ${err.code || 'failed'}`)
        continue
      }
      const have = (dataOf(ans).items || []).map((r) => r && r.key)
      const keys = row.keys.filter((k) => !have.includes(k))
      if (keys.length > 0) out.push({ item: row.item, keys })
    }
    return pending ? PENDING : out
  }
  const missing = missingAfter(owed, '')
  if (missing === PENDING) return false
  if (missing.length > 0) {
    const w = handOff(ctx, {
      report: 'report-orchestrator-notes', wait: 'orchestrator-notes-wait', accept: ['written', 'stop'], stopWord: 'stop', step: 'orchestrator-notes',
      items: missing.map((m) => m.item.short),
      needs: `orchestrator notes ${missing.map((m) => `${m.item.short} ${m.keys.join(',')}`).join('; ')}: the orchestrator writes each note under the run token, then answers written (or stop)`,
    })
    if (w === PENDING) return false
    if (w.word === 'stop') {
      for (const m of missing) ctx.stop(m.item.short, w.bad ? 'orchestrator-notes: orchestrator answer invalid twice' : 'orchestrator notes not written')
    } else {
      const still = missingAfter(missing, '-r1')
      if (still === PENDING) return false
      for (const m of still) ctx.stop(m.item.short, `orchestrator note ${m.keys.join(',')} not written`)
    }
  }
  ctx.pr.orchestratorNotesDone = true
  return true
}

/** Step 4: the live-owed hold, one batched advance, the follow-ups, the held items' wait, the post-run phase. */
export function stage4(ctx) {
  // only before the advance ops are built, so a re-advance after the live-owed wait, and a folder an older step saved, skip it
  if (!ctx.pr.advanceOps && !orchestratorNotesStep(ctx)) return false
  if (!ctx.pr.advanceOps) {
    const ops = []
    for (const item of ctx.plan.items) {
      if (!ctx.live(item.short)) continue
      const written = ctx.pr.trackingWritten && ctx.pr.trackingWritten[item.short]
      const read = ctx.answer(`${item.short}/${keyOf(item, 'closure-record')}`)
      const tracking = typeof written === 'string' ? written : callError(read) ? '' : dataOf(read).body
      if (liveOwedOpen(tracking, specBodiesOf(ctx, item))) {
        const it = ctx.item(item.short)
        it.status = 'held'
        it.reason = 'live-owed'
        continue
      }
      ops.push(advanceOpOf(ctx, item))
    }
    ctx.pr.advanceOps = ops
  }
  // created here, not with advanceOps, so a state saved by an earlier step version that holds an item waits too
  if (!ctx.pr.liveOwed && ctx.plan.items.some((it) => ctx.item(it.short).status === 'held')) ctx.pr.liveOwed = { round: 0, ops: {} }
  if (!sendAdvance(ctx, 'advance', ctx.pr.advanceOps)) return false
  if (!liveOwedWait(ctx)) return false
  const upd = ctx.call('phase-post-run', updatePhaseOps(ctx, 'post-run'))
  if (upd === PENDING) return false
  ctx.state.phase = 'post-run'
  return true
}
