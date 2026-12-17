// run-step-common.mjs - the helpers more than one post-run stage file of run-step.mjs uses: the note-key
// lookup, the hand-off report, the parent and orphan-aware note writes, the review-lane primitives and the
// confirmation note. Each takes the step context `ctx`; none writes state.json (only run-step.mjs does).

import { runOps, next } from '../run-exec-lib.mjs'
import { ORCHESTRATOR_NOTES_FEATURE } from './run-kernel.mjs'
import { callError, dataOf, firstError, reportText, PENDING, BAD, runTokenCall } from './run-step-ctx.mjs'
import { purposeKey } from '../../hooks/lib/note-purpose.mjs'
import { DISPOSITION_RE, DISPOSED_COUNT_RE, RULING_LINE_RE } from '../../hooks/lib/parsed-formats.mjs'

/** The key an item's schema gives a note purpose (the legacy key on a plan that carries no map). */
export const keyOf = (item, purpose) => purposeKey(item.notePurposes, purpose)

// ---------------------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------------------

export function hasReviewPhase(schemaAns) {
  return (dataOf(schemaAns).notes || []).some((n) => n && n.role === 'review')
}

export function schemaNote(schemaAns, key) {
  return (dataOf(schemaAns).notes || []).find((n) => n && n.key === key) || null
}

/**
 * The seats a fix cycle reseats, from the plan's stages and never from seat names (decision 0024): `planner` is the
 * seat of the item's planner-v1 stage (its first queue seat, which owns the amendment) or null when it has none;
 * `work` the writing work seats in stage order, the run-inserted extractor left out; `entry` the seat entering work
 * (the implementer-v1 stage), else the first work seat.
 */
export function fixSeatsOf(item) {
  const stages = (item && item.stages) || []
  const planner = stages.find((x) => x.output === 'planner-v1')
  const work = stages.filter((x) => x.phase === 'work' && x.inserted !== true && x.writes !== false).map((x) => x.seat)
  const entering = stages.find((x) => x.output === 'implementer-v1' && work.includes(x.seat))
  return { planner: planner ? planner.seat : null, work, entry: entering ? entering.seat : (work[0] || null) }
}

// ---------------------------------------------------------------------------------------
// The post-run stages, each (ctx) -> true when finished, false while waiting on answers
// ---------------------------------------------------------------------------------------

/** The name a step's notice is saved under: its report's name with `notice-` before the last segment. */
const noticeName = (report) => report.replace(/[^/]*$/, (last) => `notice-${last}`)

/**
 * The orchestrator's own step (the waits answered resolved, routed, amended, ruled, retry or abandon). In the user's
 * session it stays a decision report and a wait, the text saying the orchestrator does the step. A background
 * orchestrator or a Code Mode loop does it as its own action: a decide of kind orchestrator-step saved under the
 * wait's own name (an answer an earlier folder saved at that name still reads), no decision report before it, and a
 * notice after it. -> {word, text} (`bad` set when the answer was invalid twice and `word` is the step's stop word,
 * null when it has none), or PENDING.
 */
export function handOff(ctx, { report, wait, accept, stopWord, step, items, needs, routes }) {
  if (ctx.executor.kind === 'user-session') {
    ctx.report(report, 'decision', reportText(ctx, 'decision', routes ? { needs, routes } : { needs }))
    return ctx.ask(wait, accept)
  }
  const out = ctx.decide(wait, 'orchestrator-step', { step, needs, accept, items, ...(routes ? { routes } : {}) })
  if (out === PENDING) return PENDING
  if (out === BAD) return { word: stopWord, text: stopWord || '', bad: true }
  const text = out.text.trim()
  const word = text.split(/\s+/)[0].toLowerCase()
  ctx.report(noticeName(report), 'notice', reportText(ctx, 'notice', { headline: `${step} ${items.join(',')}: ${word} by the orchestrator`, needs: 'nothing' }))
  return { word, text }
}

/** Step 0b (and the sweeps before close): one end_seat per active member seat, under its own token file. */
export function sweepSeats(ctx, tag) {
  const runId = ctx.plan.serverRunId
  const seats = ctx.call(`seats${tag}`, runTokenCall(ctx, { tool: 'runs_read', args: { select: 'seats', runId } }))
  if (seats === PENDING) return false
  const r = runOps(ctx.core, ctx.doc, { phase: 'end-seats', seats: dataOf(seats), result: ctx.result })
  let waiting = false
  r.ops.forEach((op, i) => {
    // unauthenticated: the seat was superseded or ended meanwhile; recorded by its saved answer, never retried
    if (ctx.call(`end-seat${tag}-${i}`, { tool: r.tool, ops: [op], tokenFile: r.tokenFiles[i] }) === PENDING) waiting = true
  })
  return !waiting
}

/** The items a judgement declared to have written files outside their declared set: {<short>: {reason, files}}. */
export const declaredOwnership = (ctx) => ctx.pr.unowned || {}

export function stageOwns(item, key) {
  return item.stages.some((st) => (st.notes || []).includes(key))
}

/**
 * The wave parent (meta.scopeId) when it is neither a run item nor the root, else null: the target of the
 * run's token-less parent notes.
 */
function parentTarget(ctx) {
  const id = ctx.doc.meta && ctx.doc.meta.scopeId
  if (typeof id !== 'string' || !id) return null
  const flat = id.replace(/-/g, '')
  const same = (x) => typeof x === 'string' && x.replace(/-/g, '') === flat
  if (ctx.plan.items.some((it) => same(it.id)) || same(ctx.plan.rootId)) return null
  return { id, p: flat.slice(0, 8) }
}

/**
 * parentMerge(ctx, purpose, edit) -> true when settled, false while a call is pending. Reads the parent's schema
 * (token-less), skips a parent whose schema does not declare the purpose's key (from `meta.scopeNotePurposes`, the
 * legacy key without it), reads the note, and writes edit(body) whole
 * under the version it read. Any error is a gap named in the closed report's needs. `tag` keeps a second merge of the
 * same key apart from the first: its read and write are saved under their own names.
 */
export function parentMerge(ctx, purpose, edit, tag = '') {
  const t = parentTarget(ctx)
  if (!t) return true
  const key = purposeKey(ctx.doc.meta && ctx.doc.meta.scopeNotePurposes, purpose)
  const gap = (code) => {
    const text = `parent ${t.p} ${key} not updated (${code})`
    if (!ctx.gaps.includes(text)) (ctx.pr.gaps = ctx.pr.gaps || []).push(text)
    return true
  }
  const schema = ctx.call(`parent-${t.p}/schema`, { tool: 'items_read', args: { select: 'schema', itemId: t.id } })
  if (schema === PENDING) return false
  const se = callError(schema)
  if (se) return gap(se.code || 'failed')
  const decl = schemaNote(schema, key)
  if (!decl) return true
  const cur = ctx.call(`parent-${t.p}/${key}${tag}-read`, { tool: 'notes_read', args: { select: 'get', itemId: t.id, key } })
  if (cur === PENDING) return false
  const ce = callError(cur)
  if (ce && ce.code !== 'not_found') return gap(ce.code || 'failed')
  const body = ce ? '' : String(dataOf(cur).body || '')
  const next = edit(body)
  if (next === body) return true
  const version = ce ? 0 : dataOf(cur).version
  const op = { op: 'upsert', itemId: t.id, key, role: decl.role || 'work', body: next }
  if (Number.isInteger(version)) op.expectedVersion = version
  const w = ctx.call(`parent-${t.p}/${key}${tag}-write`, { tool: 'notes_write', ops: [op] })
  if (w === PENDING) return false
  const we = firstError(w)
  return we ? gap(we.code || 'failed') : true
}

/** An upsert under the run token; a note_owned_by_other with no ownerSeat is re-sent once token-less. */
export function upsertOrphanAware(ctx, name, op) {
  const ans = ctx.call(name, runTokenCall(ctx, { tool: 'notes_write', ops: [op] }))
  if (ans === PENDING || ans === BAD) return ans
  const err = firstError(ans)
  if (err && err.code === 'note_owned_by_other' && !(err.detail && err.detail.ownerSeat)) {
    return ctx.call(`${name}.tokenless`, { tool: 'notes_write', ops: [op] })
  }
  return ans
}

/** Whether the served schemas carry each note's computed owner (the plan's capabilities, as the planner read them). */
export const ownerServedOf = (ctx) => Boolean(ctx.plan.capabilities && Array.isArray(ctx.plan.capabilities.features) && ctx.plan.capabilities.features.includes(ORCHESTRATOR_NOTES_FEATURE))

export function laneOf(item) {
  return (item.reviewSeats || ['reviewer'])[0]
}

/** The seat name of cycle `n`'s in-run re-review (n >= 1, counted after any carry-in amendment). */
export function reReviewSeat(n) {
  return `reviewer-a${n}`
}

/** The name of a schema's declared review-phase seat (the first), else 'reviewer'. */
export function reviewSeatOf(schema) {
  const seat = ((schema && schema.seats) || []).find((x) => x && x.phase === 'review' && x.name !== 'orchestrator')
  return seat ? seat.name : 'reviewer'
}

export function assignCall(ctx, item, seat) {
  const r = runOps(ctx.core, ctx.doc, { phase: 'assign', item: item.short, seat })
  return runTokenCall(ctx, { tool: r.tool, ops: r.ops, tokenOut: [{ path: r.tokenFiles[0], field: 'data.results.0.seatToken' }] })
}

/** assigned(ans) -> true when the assign's element is ok; stops the item on a permanent error. */
export function assignedOk(ctx, item, ans) {
  if (ans === PENDING) return false
  if (ans === BAD) {
    ctx.stop(item.short, 'run_paused')
    return false
  }
  const e = firstError(ans)
  if (e) {
    ctx.stop(item.short, `assign ${e.code}`)
    return false
  }
  return true
}

export function headOf(ctx, item) {
  const r = ctx.io.git(item.worktree, ['rev-parse', 'HEAD'])
  return r && r.status === 0 ? String(r.stdout || '').trim() : ''
}

/**
 * The orchestrator-confirmation body: the current body upserted whole, never dropping a line. `A<n>:`
 * ruling lines stay first, a finding line the new dispositions cover is replaced in place, new ones
 * follow, and the `N of N disposed` count is recomputed over finding lines only.
 */
function mergeConfirmation(current, lines) {
  const fresh = new Map(lines.map((l) => [DISPOSITION_RE.exec(l)[1], l]))
  const rulings = []
  const other = []
  const findingLines = []
  for (const l of String(current || '').split('\n')) {
    if (!l.trim() || DISPOSED_COUNT_RE.test(l.trim())) continue
    if (RULING_LINE_RE.test(l)) {
      rulings.push(l)
      continue
    }
    const m = DISPOSITION_RE.exec(l)
    if (!m) other.push(l)
    else if (fresh.has(m[1])) {
      findingLines.push(fresh.get(m[1]))
      fresh.delete(m[1])
    } else findingLines.push(l)
  }
  findingLines.push(...fresh.values())
  const n = findingLines.length
  return [...rulings, ...other, ...findingLines, `${n} of ${n} disposed`].join('\n')
}

/** The orchestrator-confirmation upsert, after reading the current body. -> the write's answer, or PENDING. */
export function writeConfirmation(ctx, name, itemId, role, disp, tokened, key) {
  const wrap = (payload) => (tokened ? runTokenCall(ctx, payload) : payload)
  const cur = ctx.call(`${name}-read`, wrap({ tool: 'notes_read', args: { select: 'get', itemId, key } }))
  if (cur === PENDING) return PENDING
  const e = callError(cur)
  // A body that could not be read is never overwritten: its lines would be lost.
  if (e && e.code !== 'not_found') return cur
  const op = { op: 'upsert', itemId, key, role, body: mergeConfirmation(e ? '' : dataOf(cur).body, disp.lines) }
  return ctx.call(name, wrap({ tool: 'notes_write', ops: [op] }))
}
