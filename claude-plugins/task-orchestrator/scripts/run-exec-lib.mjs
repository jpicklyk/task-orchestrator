// run-exec-lib.mjs - Method B over the SAME run plan Method A (workflows/implement-wave.js) runs: scheduling
// ("next"), prompt rendering, the out-of-run reseat, envelope parsing and mapping, the declarations scan
// report, the result document, the review prompt and review-wave args, the server-run ops the orchestrator
// sends (runOps, closeReason, advanceFollowUps) and the coordinator report.
//
// Every function takes the loaded core (scripts/lib/wave-core.mjs) as an injected first parameter where it
// needs core behaviour. Besides that core, the files it reads are the dispatch policy and the seat rule table
// (named at their imports) and, once per process, the core region that lib/wave-core.mjs's relativizePath and
// normalizePath load; nothing here calls io, the server or the clock.
//
// No function here renders a seat token or a run token: the orchestrator holds them, writes seat tokens to the
// token files runOps names, and adds the right token as the top-level seatToken of each call it sends.

import { extractLastBalancedJson } from './lib/balanced-json.mjs'
import { FIX_CYCLE_SEAT_RE } from './lib/provenance.mjs'
import { formatCoordinatorReport, REPORT_EVENTS } from './lib/coordinator-report.mjs'
// The dispatch policy and the seat rule table are the files read here: reseat escalates a fix cycle's
// effort with the policy; reseat, the review prompt and review-wave args take seat keys from the table.
import { escalate, ceilingReached, loadPolicy } from './lib/dispatch-policy.mjs'
import { loadSeatRules, promptKeysFor, seatProtocolFor } from '../hooks/lib/seat-rules.mjs'
import { STATE_CONTRACT, resolvePlan, findItem, findStage, itemRootsOf, laneSeatOf, laneReviewNotes, ORCHESTRATOR_NOTES_FEATURE } from './lib/run-kernel.mjs'
import { resolveSeatDispatch } from '../hooks/lib/seat-skills.mjs'
import { purposeKey } from '../hooks/lib/note-purpose.mjs'
import { plannerOutputFor, ownedDiffFor, isUnrooted } from './lib/run-verify.mjs'
import { relativizePath, normalizePath } from './lib/wave-core.mjs'

// ---------------------------------------------------------------------------------------
// State helpers
// ---------------------------------------------------------------------------------------

/**
 * initState(doc, method) -> {contract, runId, phase:'planned', method, turns:0, stages:{}, outs:{}}
 * An absent or {} state file reads as initState(doc) (method left undefined).
 */
export function initState(doc, method) {
  return {
    contract: STATE_CONTRACT,
    runId: doc.args.runId,
    phase: 'planned',
    method,
    turns: 0,
    stages: {},
    outs: {},
  }
}

/**
 * checkState(doc, state) -> {ok:true} | {ok:false, error}.
 * runId mismatch always checked when state carries one; contract checked only when present.
 */
export function checkState(doc, state) {
  if (!state) return { ok: true }
  if (state.runId !== undefined && state.runId !== doc.args.runId) {
    return { ok: false, error: 'state runId mismatch' }
  }
  if (state.contract !== undefined && state.contract !== STATE_CONTRACT) {
    return { ok: false, error: `state contract ${state.contract}` }
  }
  return { ok: true }
}

function cloneState(state) {
  return JSON.parse(JSON.stringify(state || { stages: {}, outs: {} }))
}

// ---------------------------------------------------------------------------------------
// Scheduling
// ---------------------------------------------------------------------------------------

/** outsBySeat(item, state) -> {[seat]: state.outs['<short>:<seat>']} (defined entries only). */
export function outsBySeat(item, state) {
  const out = {}
  const outs = (state && state.outs) || {}
  for (const stage of item.stages) {
    const key = `${item.short}:${stage.seat}`
    if (Object.prototype.hasOwnProperty.call(outs, key) && outs[key] !== undefined) {
      out[stage.seat] = outs[key]
    }
  }
  return out
}

function stageStateStatus(state, item, stage) {
  const key = `${item.short}:${stage.seat}`
  const entry = state && state.stages && state.stages[key]
  if (!entry || entry.status === undefined) return 'pending'
  if (entry.status === 'done' || entry.status === 'stopped' || entry.status === 'deferred') return entry.status
  return 'in-flight'
}

function computeItemStatus(item, state, refusedById) {
  if (refusedById.has(item.id)) {
    return { terminal: true, inFlight: false, status: 'refused', reason: refusedById.get(item.id) }
  }
  for (const stage of item.stages) {
    const st = stageStateStatus(state, item, stage)
    if (st === 'pending') return { terminal: false, inFlight: false }
    if (st === 'in-flight') return { terminal: false, inFlight: true, stage }
    if (st === 'stopped' || st === 'deferred') {
      const entry = state.stages[`${item.short}:${stage.seat}`]
      return { terminal: true, inFlight: false, status: st, reason: entry.reason }
    }
    // 'done' -> keep scanning later stages
  }
  return { terminal: true, inFlight: false, status: 'done', reason: 'all stages done' }
}

/**
 * cascadeDeferrals(plan, state, statusByItemId, byId, refusedById) -> Map(itemId -> reason).
 * B3 fix: an item settled deferred THIS pass (its in-run blocker failed, or is itself
 * cascade-deferred) must be visible to LATER items in the same next() call - otherwise a
 * dependent of a same-pass deferral only ever sees 'waiting', and the run can never reach
 * complete:true. Runs to a fixpoint since a chain (A->B->C) can cascade more than one hop.
 * A blocker's failure point is "at or before the milestone" either when a real per-stage
 * entry up to and including the milestone is stopped/deferred, the blocker was
 * preflight-refused, or the blocker is ITSELF cascade-deferred this pass (which, by
 * construction, only ever happens before its own stage 0 runs - i.e. always before any
 * milestone).
 */
function cascadeDeferrals(plan, state, statusByItemId, byId, refusedById) {
  const cascade = new Map()
  let changed = true
  while (changed) {
    changed = false
    for (const item of plan.items) {
      const st = statusByItemId.get(item.id)
      if (st.terminal || cascade.has(item.id)) continue
      if (!Array.isArray(item.waitsFor) || item.waitsFor.length === 0) continue
      const stageIndex = item.stages.findIndex((s) => stageStateStatus(state, item, s) === 'pending')
      if (stageIndex !== 0) continue

      for (const w of item.waitsFor) {
        const blocker = byId.get(w.item)
        const blockerShort = blocker ? blocker.short : w.item

        if (cascade.has(w.item)) {
          cascade.set(item.id, `in-run blocker ${blockerShort} did not reach ${w.milestone}`)
          changed = true
          break
        }

        const blockerStatus = statusByItemId.get(w.item)
        if (!blockerStatus || !blockerStatus.terminal || blockerStatus.status === 'done') continue

        if (refusedById.has(w.item)) {
          cascade.set(item.id, `in-run blocker ${blockerShort} did not reach ${w.milestone}`)
          changed = true
          break
        }

        const milestoneStage = blocker.stages.find((s) => s.seat === w.milestone)
        const milestoneIndex = blocker.stages.indexOf(milestoneStage)
        let failed = false
        for (let j = 0; j <= milestoneIndex; j++) {
          const sjStatus = stageStateStatus(state, blocker, blocker.stages[j])
          if (sjStatus === 'stopped' || sjStatus === 'deferred') {
            failed = true
            break
          }
        }
        if (failed) {
          cascade.set(item.id, `in-run blocker ${blockerShort} did not reach ${w.milestone}`)
          changed = true
          break
        }
      }
    }
  }
  return cascade
}

/**
 * next(core, doc, state) -> {dispatch, waiting, settled, complete}.
 * Args order then stage order, deterministic. Per item, only the first unsettled stage is
 * considered (<=1 in flight per item). See Appendix D of the f8d3232e dispatch contract for
 * the full waitsFor / per-item-overlap / lock gating algorithm this mirrors.
 */
export function next(core, doc, state) {
  const { plan, preflight } = resolvePlan(core, doc)
  const refusedById = new Map(preflight.refused.map((r) => [r.id, r.reason]))
  const byId = new Map(plan.items.map((it) => [it.id, it]))

  const statusByItemId = new Map()
  for (const item of plan.items) statusByItemId.set(item.id, computeItemStatus(item, state, refusedById))

  const cascade = cascadeDeferrals(plan, state, statusByItemId, byId, refusedById)
  const isSettled = (itemId) => statusByItemId.get(itemId).terminal || cascade.has(itemId)

  const inFlightLockKeys = new Set()
  for (const item of plan.items) {
    const st = statusByItemId.get(item.id)
    if (st.inFlight) {
      const keys = core.lockKeysFor(item, st.stage, outsBySeat(item, state), plan)
      for (const k of keys) inFlightLockKeys.add(k)
    }
  }

  const dispatch = []
  const waiting = []
  const settled = []
  const chosenLockKeys = new Set()

  for (const item of plan.items) {
    const st = statusByItemId.get(item.id)
    if (st.terminal) {
      settled.push({ item: item.short, status: st.status, reason: st.reason })
      continue
    }
    if (cascade.has(item.id)) {
      settled.push({ item: item.short, status: 'deferred', reason: cascade.get(item.id) })
      continue
    }
    if (st.inFlight) continue

    const stageIndex = item.stages.findIndex((s) => stageStateStatus(state, item, s) === 'pending')
    const stage = item.stages[stageIndex]

    // stage-0 waitsFor gating. Any blocker that would FAIL this item was already resolved by
    // cascadeDeferrals above (this item would be in `cascade`, handled by the branch above) -
    // so every remaining blocker here is still legitimately pending/in-flight.
    if (stageIndex === 0 && Array.isArray(item.waitsFor) && item.waitsFor.length > 0) {
      let waitOn = null
      for (const w of item.waitsFor) {
        const blocker = byId.get(w.item)
        const blockerShort = blocker ? blocker.short : w.item
        const milestoneStage = blocker.stages.find((s) => s.seat === w.milestone)
        if (stageStateStatus(state, blocker, milestoneStage) !== 'done') {
          waitOn = `${blockerShort}:${w.milestone}`
          break
        }
      }
      if (waitOn) {
        waiting.push({ item: item.short, seat: stage.seat, on: waitOn })
        continue
      }
    }

    // per-item-mode overlap gating, once the item's own planner-v1 stage is done
    const plannerStage = item.stages.find((s) => s.output === 'planner-v1')
    if (plan.worktreeMode !== 'shared' && plannerStage && stage !== plannerStage &&
        stageStateStatus(state, item, plannerStage) === 'done') {
      const idx = plan.items.indexOf(item)
      const earlierItems = plan.items.slice(0, idx)
      let waitOnPlanner = null
      for (const earlier of earlierItems) {
        const earlierPlanner = earlier.stages.find((s) => s.output === 'planner-v1')
        if (!earlierPlanner) continue
        const pStatus = stageStateStatus(state, earlier, earlierPlanner)
        if (!isSettled(earlier.id) && pStatus !== 'done') {
          waitOnPlanner = `planner ${earlier.short}`
          break
        }
      }
      if (waitOnPlanner) {
        waiting.push({ item: item.short, seat: stage.seat, on: waitOnPlanner })
        continue
      }
      const higher = earlierItems.map((earlier) => {
        const earlierPlanner = earlier.stages.find((s) => s.output === 'planner-v1')
        const pStatus = earlierPlanner ? stageStateStatus(state, earlier, earlierPlanner) : null
        const output = pStatus === 'done' ? outsBySeat(earlier, state)[earlierPlanner.seat] : null
        return { short: earlier.short, output, roots: itemRootsOf(plan, earlier) }
      })
      const mine = { short: item.short, output: outsBySeat(item, state)[plannerStage.seat], roots: itemRootsOf(plan, item) }
      const overlap = core.overlapDeferral(mine, higher, plan.worktreeMode, (plan.project && plan.project.appendOnlyFiles) || [])
      if (overlap) {
        settled.push({ item: item.short, status: 'deferred', reason: overlap.reason })
        continue
      }
    }

    // declaration coverage: a test-author dispatch naming a module the extractor never covered is refused
    const gap = core.declarationGap(plan, item, stage, outsBySeat(item, state))
    if (gap) {
      settled.push({ item: item.short, status: gap.status, reason: gap.reason })
      continue
    }

    // lock gating
    const keys = core.lockKeysFor(item, stage, outsBySeat(item, state), plan)
    // D3: a key contends with any held key it may overlap (directory/glob bases, worktree: keys).
    const held = [...inFlightLockKeys, ...chosenLockKeys]
    const conflict = keys.find((k) => held.some((h) => core.lockKeysConflict(h, k)))
    if (conflict) {
      waiting.push({ item: item.short, seat: stage.seat, on: `lock ${conflict}` })
      continue
    }
    for (const k of keys) chosenLockKeys.add(k)

    dispatch.push({
      item: item.short,
      seat: stage.seat,
      model: stage.dispatch.model,
      effort: stage.dispatch.effort,
      agentType: stage.dispatch.agent ?? (isMethodB(doc) && stage.output === 'independent-author-v1' ? 'task-orchestrator:test-author' : null),
      lockKeys: keys,
    })
  }

  const anyInFlight = plan.items.some((it) => statusByItemId.get(it.id).inFlight)
  const complete = dispatch.length === 0 && waiting.length === 0 && !anyInFlight

  return { dispatch, waiting, settled, complete }
}

/** Planner-v1 outputs of the other items whose planner stage is done in state: the SHARED WITH siblings. */
function siblingsFromState(plan, item, state) {
  const out = []
  for (const other of plan.items) {
    if (other.id === item.id) continue
    const plannerStage = other.stages.find((s) => s.output === 'planner-v1')
    if (!plannerStage || stageStateStatus(state, other, plannerStage) !== 'done') continue
    const output = outsBySeat(other, state)[plannerStage.seat]
    if (output) out.push({ short: other.short, output, roots: itemRootsOf(plan, other) })
  }
  return out
}

/** The same siblings from a run result (reseat): other items whose planner stage record is done with an output. */
function siblingsFromResult(plan, item, result) {
  const out = []
  for (const other of plan.items) {
    if (other.id === item.id) continue
    const plannerStage = other.stages.find((s) => s.output === 'planner-v1')
    const resOther = plannerStage && result.items.find((r) => r.id === other.id)
    if (!resOther) continue
    const rec = (resOther.stages || []).find((s) => s.seat === plannerStage.seat)
    const output = resOther.outputs && resOther.outputs[plannerStage.seat]
    if (rec && rec.status === 'done' && output) out.push({ short: other.short, output, roots: itemRootsOf(plan, other) })
  }
  return out
}

/** prompt(core, doc, state, idOrShort, seat) -> core.seatPrompt(plan, item, stage, outsBySeat(item, state), siblings). */
export function prompt(core, doc, state, idOrShort, seat) {
  const { plan } = resolvePlan(core, doc)
  const item = findItem(plan, idOrShort)
  const stage = findStage(item, seat)
  const base = core.seatPrompt(plan, item, stage, outsBySeat(item, state), siblingsFromState(plan, item, state))
  return isMethodB(doc) ? `${base}\n${methodBReturn(core, plan, stage)}` : base
}

/** Method B plans are marked by doc.meta.method (written by run-planner-lib); S6-style docs have meta:{}. */
function isMethodB(doc) {
  return !!(doc && doc.meta && doc.meta.method === 'B')
}

/**
 * Method B RETURN addendum: no StructuredOutput tool exists for a dispatched Agent, so the envelope
 * is the last JSON object of the final message; the exact schema is inlined. The core is untouched,
 * so planner stages get an explicit line superseding the core's StructuredOutput sentence.
 */
function methodBReturn(core, plan, stage) {
  const lines = [
    'METHOD B RETURN: there is no StructuredOutput tool in this run. Return the envelope as the LAST JSON object of your final message (plain JSON, no code fence required; nothing after it).',
  ]
  if (stage.output === 'planner-v1') {
    lines.push('This supersedes the earlier instruction to emit StructuredOutput: do not call StructuredOutput.')
  }
  lines.push(`Envelope JSON schema: ${JSON.stringify(core.envelopeSchema(stage.output, plan.outputSchemas, { enters: stage.enters }))}`)
  return lines.join('\n')
}

// ---------------------------------------------------------------------------------------
// reseat - out-of-run seats (breach replacements, -a<n> fix cycles)
// ---------------------------------------------------------------------------------------

const RESEAT_SEAT_RE = FIX_CYCLE_SEAT_RE

/** reseat causes: only a review Fail or a test failure is a failure that escalates effort. */
export const RESEAT_CAUSES = ['review', 'test', 'carry-in', 'breach']

const ESCALATING_CAUSES = new Set(['review', 'test'])

const ESCALATING_OUTPUTS = new Set(['implementer-v1', 'independent-author-v1'])

/** Anthropic's "stop and report when checks pass" line, added to a fix cycle that runs at the escalation ceiling. */
export const CEILING_STOP_LINE = 'When the checks pass, stop and report; do not start further review rounds.'

function isAbsentDeclaration(text) {
  if (typeof text !== 'string') return true
  const t = text.trim()
  return t === '' || t.toLowerCase() === 'none'
}

/**
 * The note-rewrite sentence of a fix-cycle prompt, keyed on the notes the BASE stage owns (never on the
 * seat name), so a seat is never told to write a note another seat owns. One sentence per owned key among
 * implementation-notes then test-manifest; '' when the base owns neither. closure-notes governs only
 * implementation-notes, so the test-manifest sentence leaves that clause out.
 */
function noteRewriteSentence(baseStage) {
  const owned = Array.isArray(baseStage.notes) ? baseStage.notes : []
  let out = ''
  if (owned.includes('implementation-notes')) {
    out += " Rewrite implementation-notes in full so it describes the final state: replace superseded text, drop every section the closure-notes rule bans (the previous seat's included), add no per-cycle section, and keep history to a final Amendments: list with one line per A<n> (what changed, commit SHA)."
  }
  if (owned.includes('test-manifest')) {
    out += ' Rewrite test-manifest in full so it describes the final state: replace superseded text, add no per-cycle section, and keep history to a final Amendments: list with one line per A<n> (what changed, commit SHA).'
  }
  return out
}

/**
 * The note-limit sentences of a fix-cycle line: one per key the line names, in the order given,
 * when the BASE stage's noteLimits carries it. A plan written before noteLimits existed gets ''.
 */
function noteLimitSentences(baseStage, keys) {
  const limits = baseStage.noteLimits && typeof baseStage.noteLimits === 'object' ? baseStage.noteLimits : {}
  let out = ''
  for (const k of keys) {
    const n = limits[k]
    if (Number.isInteger(n) && n >= 1) out += ` ${k} is limited to ${n} characters; rewrite it in full within that limit.`
  }
  return out
}

// A copy of plan whose project.verify entries that list baseSeat also list seat; the input is not mutated.
function withFixSeatVerify(plan, baseSeat, seat) {
  const verify = plan && plan.project && plan.project.verify
  if (!Array.isArray(verify)) return plan
  const copy = verify.map((v) => (
    v && Array.isArray(v.seats) && v.seats.includes(baseSeat) && !v.seats.includes(seat)
      ? Object.assign({}, v, { seats: [...v.seats, seat] })
      : v
  ))
  return Object.assign({}, plan, { project: Object.assign({}, plan.project, { verify: copy }) })
}

/**
 * The escalation step of a new fix-cycle row: 1 + the earlier ledger rows of the same base seat
 * (lower cycle, another seat id) whose cause is review or test. A row with no cause (written before
 * causes were recorded) counts, which matches the old rule of one level per cycle.
 */
function escalationStep(ledger, seat, baseSeat, cycle) {
  let n = 0
  for (const r of ledger) {
    if (!r || r.baseSeat !== baseSeat || r.seat === seat) continue
    if (!(Number(r.cycle) < cycle)) continue
    if (r.cause === undefined || r.cause === null || ESCALATING_CAUSES.has(r.cause)) n += 1
  }
  return 1 + n
}

/** Validates the reseat arguments and returns the parsed seat, cycle, cause and normalised lists. */
function parseReseatArgs(seat, opts) {
  const m = RESEAT_SEAT_RE.exec(String(seat || ''))
  if (!m) throw new Error(`invalid args: seat ${seat} must be <stageSeat>-a<n> with n >= 1`)
  const cause = opts.cause
  if (!RESEAT_CAUSES.includes(cause)) {
    throw new Error(`invalid args: cause ${cause === undefined ? '(missing)' : cause} must be one of ${RESEAT_CAUSES.join('|')}`)
  }
  let findings = null
  if (opts.findings !== undefined && opts.findings !== null) {
    if (cause !== 'review') throw new Error(`invalid args: --findings requires cause review, got ${cause}`)
    if (!Array.isArray(opts.findings) || opts.findings.length === 0) {
      throw new Error('invalid args: --findings needs at least one finding id')
    }
    findings = opts.findings.map((f) => (typeof f === 'string' ? f.trim() : ''))
    if (findings.some((f) => f === '')) throw new Error('invalid args: --findings has an empty finding id')
  }
  let givenCarryIns = null
  if (opts.carryIns !== undefined && opts.carryIns !== null) {
    if (cause !== 'carry-in') throw new Error(`invalid args: --carry-in requires cause carry-in, got ${cause}`)
    if (!Array.isArray(opts.carryIns) || opts.carryIns.length === 0) {
      throw new Error('invalid args: --carry-in needs at least one carry-in key')
    }
    givenCarryIns = []
    for (const raw of opts.carryIns) {
      const k = typeof raw === 'string' ? raw.trim() : ''
      if (k === '') throw new Error('invalid args: --carry-in has an empty key')
      if (!k.startsWith('carry-in-') || k.length > 200) {
        throw new Error(`invalid args: --carry-in key ${k} must start carry-in-, not be carry-in-dispositions and be at most 200 characters`)
      }
      if (!givenCarryIns.includes(k)) givenCarryIns.push(k)
    }
  }
  return { baseSeat: m[1], cycle: Number(m[2]), cause, findings, givenCarryIns }
}

/** Finds the plan, item, base stage and result row a reseat targets, and refuses a replay that changes its recorded lists. */
function resolveReseatTarget(core, doc, result, idOrShort, seat, args, opts) {
  const { baseSeat, findings, givenCarryIns } = args
  const { plan } = resolvePlan(core, doc)
  const item = findItem(plan, idOrShort)
  // the record notes themselves (the item's resolved key and the legacy key) are never a carry-in key
  const recordKeys = [purposeKey(item.notePurposes, 'carry-in-dispositions'), purposeKey(undefined, 'carry-in-dispositions')]
  for (const k of givenCarryIns || []) {
    if (recordKeys.includes(k)) {
      throw new Error(`invalid args: --carry-in key ${k} must start carry-in-, not be carry-in-dispositions and be at most 200 characters`)
    }
  }
  // opts.baseStage stands in for a declared seat the plan did not stage (the planner of an item resumed in work).
  const baseStage = item.stages.find((s) => s.seat === baseSeat)
    || (opts.baseStage && opts.baseStage.seat === baseSeat ? opts.baseStage : null)
  if (!baseStage) throw new Error(`invalid args: unknown base seat ${baseSeat} for ${item.short}`)
  if (!result || !Array.isArray(result.items)) throw new Error('invalid args: result required')
  const resItem = result.items.find((r) => r.id === item.id)
  if (!resItem) throw new Error(`invalid args: no result for item ${item.short}`)
  if (givenCarryIns && baseStage.output !== 'planner-v1') {
    throw new Error(`invalid args: --carry-in is valid only for a planner-v1 base seat, ${baseSeat} is not`)
  }
  const priorRow = (Array.isArray(resItem.reseats) ? resItem.reseats : []).find((e) => e.seat === seat)
  const sameList = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])
  if (givenCarryIns && priorRow && Array.isArray(priorRow.carryIns) && priorRow.carryIns.length > 0 && !sameList(givenCarryIns, priorRow.carryIns)) {
    throw new Error(`invalid args: ${seat} was recorded with --carry-in ${priorRow.carryIns.join(', ')}; a different list is a different amendment and takes the next cycle seat`)
  }
  if (findings && priorRow && Array.isArray(priorRow.findings) && priorRow.findings.length > 0 && !sameList(findings, priorRow.findings)) {
    throw new Error(`invalid args: ${seat} was recorded with --findings ${priorRow.findings.join(', ')}; a different list is a different cycle and takes the next cycle seat`)
  }
  const carryIns = givenCarryIns || (priorRow && Array.isArray(priorRow.carryIns) && priorRow.carryIns.length > 0 ? priorRow.carryIns : null)
  return { plan, item, baseStage, resItem, carryIns }
}

/** Builds the outputs a reseat prompt renders, applying --declarations; {error} when a test-author base has none. */
function reseatOutputs(item, baseStage, resItem, seat, declarations) {
  const outs = Object.assign({}, resItem.outputs || {})
  const declStage = item.stages.find((s) => s.output === 'declarations-v1')
  if (declarations !== undefined && declarations !== null) {
    if (baseStage.output !== 'independent-author-v1') {
      throw new Error('invalid args: --declarations is valid only for a test-author base seat')
    }
    if (!declStage) {
      throw new Error('invalid args: --declarations is only valid for a test-author base with a declarations stage')
    }
    if (!isAbsentDeclaration(declarations)) {
      outs[declStage.seat] = Object.assign({}, outs[declStage.seat] || {}, { declarations })
    }
  }
  if (baseStage.output === 'independent-author-v1' && declStage) {
    const d = outs[declStage.seat]
    if (!d || isAbsentDeclaration(d.declarations)) {
      return { error: `missingDeclaration: ${seat} has no declarations` }
    }
  }
  return { outs }
}

/** Renders the seat prompt over a non-entering clone of the base stage, plus the bound-run token part. */
function renderReseatPrompt(core, plan, item, baseStage, seat, outs, carryIns, result) {
  const stage = Object.assign({}, baseStage, { seat, enters: false })
  // Served path: the reseat never enters, so it loses start and takes the in-phase (or read-only) protocol.
  if (Array.isArray(baseStage.transitions)) stage.transitions = baseStage.transitions.filter((t) => t !== 'start')
  if (typeof baseStage.protocol === 'string') {
    const reseatProtocol = seatProtocolFor(loadSeatRules(), { enters: false, writes: Boolean(baseStage.writes) })
    if (reseatProtocol) stage.protocol = reseatProtocol
  }
  // The server knows only the base seat: the fix cycle reads the base seat's token file.
  const tokenFile = core.seatTokenFile(plan, item, baseStage)
  const verifyPlan = withFixSeatVerify(plan, baseStage.seat, seat)
  const promptPlan = tokenFile ? Object.assign({}, verifyPlan, { serverRunId: null }) : verifyPlan
  const promptItem = carryIns
    ? Object.assign({}, item, {
      carryIns: [...(item.carryIns || []), ...carryIns.filter((k) => !(item.carryIns || []).includes(k))],
    })
    : item
  let text = core.seatPrompt(promptPlan, promptItem, stage, outs, siblingsFromResult(plan, item, result))
  if (tokenFile) text = withRunsWriteTool(text, plan) + `\n${reseatTokenPart(plan, baseStage, tokenFile)}`
  return { text, stage, tokenFile }
}

/** The ruling clause of a fix-cycle line (findings, carry-ins, breach, amendments note or section) and the note keys it names. */
function rulingClause(item, baseStage, baseSeat, cycle, cause, findings, carryIns) {
  // A writing seat on a review or test fix is not limited to the findings, ruling or section it is given.
  const open = Boolean(baseStage.writes) && (cause === 'review' || cause === 'test')
  const work = open ? 'work' : 'work only'
  const rulingsKey = purposeKey(item.notePurposes, 'fix-cycle-rulings')
  const hasAmendmentsNote = (item.stages || []).some((st) => Array.isArray(st.notes) && st.notes.includes(rulingsKey))
  const ownedRewrites = ['implementation-notes', 'test-manifest']
    .filter((k) => Array.isArray(baseStage.notes) && baseStage.notes.includes(k))
  if (findings) {
    return { clause: `${work} findings ${findings.join(', ')} in the item's review register.`, namedKeys: ownedRewrites, open }
  }
  if (carryIns) {
    const keyList = carryIns.join(', ')
    const ownsRecord = Array.isArray(baseStage.notes) && baseStage.notes.includes(purposeKey(item.notePurposes, 'carry-in-dispositions'))
    let clause
    let namedKeys
    if (hasAmendmentsNote) {
      clause = `write ruling A${cycle} in the item's ${rulingsKey} note for carry-in notes ${keyList}, and work only that ruling.`
      namedKeys = [rulingsKey, ...ownedRewrites]
    } else {
      clause = `write section "## Amendment A${cycle}" of the item's planning note for carry-in notes ${keyList}, and work only that section.`
      namedKeys = ownedRewrites
    }
    if (!ownsRecord) {
      clause += hasAmendmentsNote
        ? ' Put the carry-in dispositions in that ruling, never in the frozen planning note.'
        : ' Put the carry-in dispositions in that section, never in the frozen planning note.'
    }
    return { clause, namedKeys }
  }
  if (cause === 'breach') {
    return { clause: `redo the ${baseSeat} seat's work from the item's notes; this seat replaces one that breached.`, namedKeys: ownedRewrites }
  }
  if (hasAmendmentsNote) {
    return { clause: `${work} ruling A${cycle} in the item's ${rulingsKey} note and the blocking findings it cites.`, namedKeys: [rulingsKey, ...ownedRewrites], open }
  }
  return { clause: `${work} section "## Amendment A${cycle}" of the item's planning note and the blocking findings it cites.`, namedKeys: ownedRewrites, open }
}

/** The "FIX CYCLE A<n>: ..." line: the ruling clause, then the commit, related-bug, note-rewrite and note-limit sentences. */
function fixCycleLine(item, baseStage, baseSeat, cycle, cause, findings, carryIns) {
  const rewriteSentence = noteRewriteSentence(baseStage)
  // Only a writing seat commits; a read-only base gets the ruling clause alone.
  const commitSentence = baseStage.writes
    ? ' Commit your owned paths as soon as each fix is done (git commit --only -- <paths>) and revert only your own paths, never the whole tree.'
    : ''
  const { clause, namedKeys, open } = rulingClause(item, baseStage, baseSeat, cycle, cause, findings, carryIns)
  const relatedSentence = open ? ' A related bug in your owned paths: fix it too and report it. Only report one elsewhere, or one whose fix changes scope, a test oracle or a design decision.' : ''
  return `\nFIX CYCLE A${cycle}: ${clause}${commitSentence}${relatedSentence}${rewriteSentence}${noteLimitSentences(baseStage, namedKeys)}`
}

/** The escalation step, recorded effort and ceiling state of a reseat; throws when the base stage declares no effort. */
function reseatEffort(baseStage, baseSeat, cause, ledger, entry, seat, cycle, policyPath) {
  // The base seat's declared dispatch (decision 0024): the planner refuses a seat with no effort, so a plan stage
  // without one is a malformed plan, never a reason to fall back to a class chosen by the seat's name.
  const baseEffort = baseStage.dispatch && baseStage.dispatch.effort
  if (!baseEffort) throw new Error(`invalid args: base seat ${baseSeat} has no dispatch effort`)
  const escalates = ESCALATING_CAUSES.has(cause) && ESCALATING_OUTPUTS.has(baseStage.output)
  // A replay returns what the row recorded; a new row (or an old row lacking step) computes it.
  const step = entry && Number.isInteger(entry.step) && entry.step >= 1
    ? entry.step
    : escalationStep(ledger, seat, baseSeat, cycle)
  const computedEffort = escalates ? escalate(baseEffort, step, policyPath) : baseEffort
  const effort = entry && entry.effort ? entry.effort : computedEffort
  const atCeiling = escalates ? ceilingReached(baseEffort, step, policyPath) : false
  const stopLine = escalates && effort === loadPolicy(policyPath).escalation.ceiling ? `\n${CEILING_STOP_LINE}` : ''
  return { step, effort, atCeiling, stopLine }
}

/** Adds the ledger row of a new reseat seat, or fills and updates the row of a replay; mutates only the given ledger. */
function upsertReseatRow(ledger, entry, seat, fields, opts) {
  const { baseSeat, cycle, step, effort, cause, findings, givenCarryIns, baseDispatch } = fields
  if (!entry) {
    entry = {
      seat, baseSeat, cycle, step,
      model: opts.model || baseDispatch || 'unknown',
      tokens: opts.tokens !== undefined && opts.tokens !== null ? opts.tokens : 'unknown',
      effort, cause,
    }
    if (findings) entry.findings = findings
    if (givenCarryIns) entry.carryIns = givenCarryIns
    entry.pre = opts.pre || ''
    if (opts.assignment) entry.assignment = opts.assignment
    ledger.push(entry)
  } else {
    if (opts.model) entry.model = opts.model
    if (opts.tokens !== undefined && opts.tokens !== null) entry.tokens = opts.tokens
    if (opts.assignment) entry.assignment = opts.assignment
    if (!entry.effort) entry.effort = effort
    if (!entry.cause) entry.cause = cause
    if (!(Number.isInteger(entry.step) && entry.step >= 1)) entry.step = step
    if (findings && !Array.isArray(entry.findings)) entry.findings = findings
    if (givenCarryIns && !Array.isArray(entry.carryIns)) entry.carryIns = givenCarryIns
  }
}

/**
 * reseat(core, doc, result, idOrShort, seat, opts) ->
 *   {ok:true, prompt, seat, baseSeat, cycle, step, cause, effort, ceilingReached, tokenFile, result}
 *   | {ok:false, error}.
 * seat = '<stageSeat>-a<n>' (n >= 1, no leading zero; the base must be a non-reviewer stage seat
 * of the item). opts.cause is required, one of RESEAT_CAUSES. cycle is the amendment index A<n> (the
 * seat suffix). step = 1 + the earlier ledger rows of the same base seat (lower cycle, another seat
 * id) whose cause is review or test; an old row without a cause counts. effort: for cause review|test
 * on an implementer-v1 or independent-author-v1 base, escalate(base effort, step) (capped at the policy ceiling);
 * otherwise the base effort. The base effort is the base stage's dispatch.effort; a base stage without one is invalid args.
 * ceilingReached is true when an escalating cycle runs at the ceiling (a further failure goes
 * to the decision path). A replay of a recorded seat returns the row's recorded effort and step. The
 * prompt is core.seatPrompt over a clone of the base stage renamed to `seat` with enters:false, outs
 * from the result item's outputs (keyed by base seat), plus a FIX CYCLE line (ending with a
 * rewrite-in-full instruction for each of implementation-notes and test-manifest the base stage owns,
 * then a limit sentence for each key the line names that the base stage's noteLimits carries),
 * CEILING_STOP_LINE when an escalated cycle runs at the policy escalation ceiling, and the Method B
 * addendum on Method B plans. opts.findings (string[], cause review only) is the mechanical class: the
 * line's ruling clause becomes "work findings <ids> in the item's review register" ("work only" for a read-only base), so no
 * amending planner runs. The prompt's plan is a copy in which every project.verify entry that lists the base
 * seat also lists the fix seat, so the fix seat gets the base seat's VERIFY commands. With cause breach and neither
 * findings nor carry-ins, the ruling clause is "redo the <base> seat's work from the item's notes; this seat
 * replaces one that breached" (no ruling or amendment is named). opts.carryIns (string[], cause carry-in on a planner-v1 base only) names carry-in
 * notes written after the plan: CARRY-INS lists the plan item's carryIns then each given key not in it
 * (the plan is not mutated), and the FIX CYCLE ruling clause names the given keys. Each key must start
 * 'carry-in-', not be 'carry-in-dispositions' and be at most 200 chars, else invalid args. opts =
 * {cause, findings?, carryIns?, declarations?, model?, tokens?, pre?, assignment?, policyPath?, baseStage?}; baseStage, used
 * only when the plan has no stage of the base seat, is that seat's derived stage. On a bound run the reseat runs under the BASE seat's server assignment (the
 * orchestrator re-assigns the base seat first, which supersedes it as attempt n+1, and writes the new
 * token to the base seat's token file); the prompt names that file (tokenFile, null when unbound).
 * `result` in the return is a copy with items[i].reseats upserted {seat, baseSeat, cycle, step, model,
 * tokens, effort, cause, findings?, carryIns?, pre, assignment?}: model/tokens/assignment update only when
 * passed; a replay without opts.carryIns renders the row's recorded carryIns; a replay whose opts.carryIns or
 * opts.findings differs (ordered, after normalization) from the row's recorded list throws invalid args, an equal list
 * or a row with no recorded list does not;
 * pre, step, effort, cause, findings and carryIns are recorded once (filled on an older row that lacks them); the
 * input is not mutated. Throws 'invalid args: ...' for argument errors; returns {ok:false} for a
 * missing declaration.
 */
export function reseat(core, doc, result, idOrShort, seat, opts = {}) {
  const args = parseReseatArgs(seat, opts)
  const { baseSeat, cycle, cause, findings, givenCarryIns } = args
  const { plan, item, baseStage, resItem, carryIns } = resolveReseatTarget(core, doc, result, idOrShort, seat, args, opts)
  const declared = reseatOutputs(item, baseStage, resItem, seat, opts.declarations)
  if (declared.error) return { ok: false, error: declared.error }

  const { text: promptText, stage, tokenFile } = renderReseatPrompt(core, plan, item, baseStage, seat, declared.outs, carryIns, result)
  let text = promptText + fixCycleLine(item, baseStage, baseSeat, cycle, cause, findings, carryIns)

  const out = JSON.parse(JSON.stringify(result))
  const outItem = out.items.find((r) => r.id === item.id)
  const ledger = Array.isArray(outItem.reseats) ? outItem.reseats : []
  const entry = ledger.find((e) => e.seat === seat)

  const { step, effort, atCeiling, stopLine } = reseatEffort(baseStage, baseSeat, cause, ledger, entry, seat, cycle, opts.policyPath)
  text += stopLine
  if (isMethodB(doc)) text += `\n${methodBReturn(core, plan, stage)}`

  const baseDispatch = baseStage.dispatch && baseStage.dispatch.model
  upsertReseatRow(ledger, entry, seat, { baseSeat, cycle, step, effort, cause, findings, givenCarryIns, baseDispatch }, opts)
  outItem.reseats = ledger

  return {
    ok: true, prompt: text, seat, baseSeat, cycle, step, cause, effort, ceilingReached: atCeiling,
    tokenFile: tokenFile || null, result: out,
  }
}

const DEFAULT_MCP_SERVER_KEY = 'mcp-task-orchestrator'

/** plan.capabilities.mcpServerKey when a non-empty string, else the default entry key. */
function planMcpServerKey(plan) {
  const key = plan && plan.capabilities && plan.capabilities.mcpServerKey
  return typeof key === 'string' && key !== '' ? key : DEFAULT_MCP_SERVER_KEY
}

/**
 * A bound fix cycle's prompt is rendered token-less (serverRunId null), so its TOOLS line lacks
 * runs_write: add it to that one line, so the seat needs no second ToolSearch for END SEAT.
 */
function withRunsWriteTool(text, plan) {
  const name = `mcp__${planMcpServerKey(plan)}__runs_write`
  return text.replace(/^(TOOLS: load with ToolSearch select:)(\S+?)(\. If that finds nothing)/m, (m, head, names, tail) =>
    names.split(',').includes(name) ? m : `${head}${names},${name}${tail}`)
}

/**
 * The SEAT TOKEN, DEVIATION and END SEAT parts of a fix-cycle seat on a bound run. The fix cycle is
 * not a schema seat, so it runs under the base seat's fresh assignment and token file.
 */
function reseatTokenPart(plan, baseStage, tokenFile) {
  return [
    `SEAT TOKEN: run ${plan.serverRunId}. This fix cycle runs under the ${baseStage.seat} seat's fresh assignment: your seat token is the single line in the file ${tokenFile}. ` +
      'Read it with your file tool, trim it, and pass it as the top-level seatToken field of every task-orchestrator call you make, reads included. ' +
      'In Code Mode, read the token file again inside each REPL script that makes a call; never keep the token in a variable a later script may reuse. ' +
      'Never print, quote, echo, log or commit the token or the file content. A call refused unauthenticated ("The seat token is not accepted.") means ' +
      'this assignment was superseded or ended: stop at once and return status "stopped", reason "seat-token-rejected".',
    'END SEAT: as your last task-orchestrator call, end the seat with your seat token: runs_write(ops:[{op:"end_seat", outcome, summary}]); ' +
      'outcome "done" for status done, "failed" for stopped, "abandoned" for deferred. Set seatEnded: true in the envelope when it succeeded.',
  ].join('\n')
}

// ---------------------------------------------------------------------------------------
// Envelope validation
// ---------------------------------------------------------------------------------------

function typeOfValue(v) {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  return typeof v
}

function matchesType(v, t) {
  if (t === 'null') return v === null
  if (t === 'array') return Array.isArray(v)
  if (t === 'integer') return typeof v === 'number' && Number.isInteger(v)
  if (t === 'object') return v !== null && typeof v === 'object' && !Array.isArray(v)
  return typeof v === t
}

/**
 * validateAgainst(schema, value) -> string[] of '<$.path>: <problem>'.
 * Covers type (incl. type arrays and null), required, properties, items, enum, const.
 */
export function validateAgainst(schema, value, path = '$') {
  const errors = []
  if (!schema) return errors

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type]
    if (!types.some((t) => matchesType(value, t))) {
      errors.push(`${path}: expected type ${types.join('|')}, got ${typeOfValue(value)}`)
      return errors
    }
  }

  if (schema.enum !== undefined) {
    if (!schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) {
      errors.push(`${path}: not in enum [${schema.enum.join(',')}]`)
    }
  }

  if (schema.const !== undefined && JSON.stringify(schema.const) !== JSON.stringify(value)) {
    errors.push(`${path}: expected const ${JSON.stringify(schema.const)}`)
  }

  const isObjectValue = value !== null && typeof value === 'object' && !Array.isArray(value)
  if ((schema.type === 'object' || schema.properties) && isObjectValue) {
    for (const r of schema.required || []) {
      if (!(r in value)) errors.push(`${path}.${r}: required`)
    }
    const props = schema.properties || {}
    for (const [k, sub] of Object.entries(props)) {
      if (k in value) errors.push(...validateAgainst(sub, value[k], `${path}.${k}`))
    }
  }

  if (schema.type === 'array' && schema.items && Array.isArray(value)) {
    value.forEach((item, i) => {
      errors.push(...validateAgainst(schema.items, item, `${path}[${i}]`))
    })
  }

  return errors
}

/**
 * stageResult(core, doc, state, idOrShort, seat, finalText, {agentTypeUsed, agentTypeFallback, knownTokens}={})
 * -> {status, reason, state} (a NEW state object; input not mutated).
 * Parse via extractLastBalancedJson -> JSON.parse -> validateAgainst(envelopeSchema). Empty/
 * whitespace text and unparseable text are both treated as an invalid envelope. First
 * failure -> retry (envelopeRetries:1 recorded); second failure -> stopped 'invalid envelope'.
 * A valid envelope maps via core.mapStageResult and records outs[key] = env.output after core.stripTokens(env, opts.knownTokens) removes
 * seatToken/orchestratorToken/coordinatorToken keys and redacts every known token value.
 */
export function stageResult(core, doc, state, idOrShort, seat, finalText, opts = {}) {
  const { plan } = resolvePlan(core, doc)
  const item = findItem(plan, idOrShort)
  const stage = findStage(item, seat)
  const key = `${item.short}:${seat}`
  const prevEntry = (state && state.stages && state.stages[key]) || {}
  const prevRetries = prevEntry.envelopeRetries || 0

  const text = finalText === null || finalText === undefined ? '' : String(finalText)
  let env = null
  let parseError = null

  if (text.trim().length === 0) {
    parseError = 'empty response'
  } else {
    try {
      env = JSON.parse(text)
    } catch {
      const extracted = extractLastBalancedJson(text)
      if (extracted) {
        try {
          env = JSON.parse(extracted)
        } catch {
          parseError = 'unparseable JSON'
        }
      } else {
        parseError = 'unparseable JSON'
      }
    }
  }

  let validationErrors = []
  if (!parseError) {
    env = core.stripTokens(env, opts.knownTokens || [])
    const schema = core.envelopeSchema(stage.output, plan.outputSchemas, { enters: stage.enters })
    validationErrors = validateAgainst(schema, env)
  }

  const newState = cloneState(state)
  newState.stages = newState.stages || {}
  newState.outs = newState.outs || {}

  if (parseError || validationErrors.length > 0) {
    const detail = parseError || validationErrors[0]
    if (prevRetries >= 1) {
      newState.stages[key] = Object.assign({}, prevEntry, {
        status: 'stopped',
        reason: 'invalid envelope',
        envelopeRetries: prevRetries + 1,
      })
      return { status: 'stopped', reason: 'invalid envelope', state: newState }
    }
    newState.stages[key] = Object.assign({}, prevEntry, {
      status: 'retry-pending',
      envelopeRetries: prevRetries + 1,
    })
    return { status: 'retry', reason: `invalid envelope: ${detail}`, state: newState }
  }

  const mapped = core.mapStageResult(stage, env, plan.entryMode, item)
  newState.stages[key] = Object.assign({}, prevEntry, {
    status: mapped.status,
    reason: mapped.reason,
    pre: (env.commits && env.commits.pre) || '',
    post: (env.commits && env.commits.post) || '',
    modelReported: env.modelReported || '',
    agentTypeUsed: opts.agentTypeUsed || null,
    agentTypeFallback: !!opts.agentTypeFallback,
    notes: env.notes || [],
    files: env.files || [],
  })
  const raised = typeof env.decisionId === 'string' && env.decisionId
    ? env.decisionId
    : env.paused && typeof env.paused.decisionId === 'string' ? env.paused.decisionId : ''
  if (raised) newState.stages[key].decisionId = raised
  newState.outs[key] = env.output

  return { status: mapped.status, reason: mapped.reason, state: newState }
}

/**
 * scanReport(core, text) -> {clean, hits:[{line (1-based), word}], redacted}.
 * hits.length === core.scanDeclarations(text).stripped.length by construction (the core's own
 * word list, core.SCAN_WORDS, the same 'runtime call order:' and comment-line exemptions; one hit
 * recorded per stripped line).
 */
export function scanReport(core, text) {
  const lines = String(text).split('\n')
  const hits = []
  lines.forEach((line, idx) => {
    if (line.trim().toLowerCase().startsWith('runtime call order:')) return
    // Comment lines are exempt. Twin: scanDeclarations in workflows/implement-wave.js.
    const lead = line.trimStart()
    if (lead.startsWith('/**') || lead.startsWith('*') || lead.startsWith('//')) return
    for (const w of core.SCAN_WORDS) {
      const re = new RegExp(`\\b${w.replace(/ /g, '\\s+')}\\b`, 'i')
      if (re.test(line)) {
        hits.push({ line: idx + 1, word: w })
        break
      }
    }
  })
  const scanned = core.scanDeclarations(text)
  return { clean: hits.length === 0, hits, redacted: scanned.text }
}

/**
 * resultFromState(core, doc, state) -> result-v1, matching runPlan's own shape.
 * An item's status/reason is its first non-done stage. A pending stage with no state entry
 * takes `next(core, doc, state)`'s settled reason for this item when `next` would settle it
 * this pass (e.g. an in-run blocker failure or an overlap deferral it never got to start) -
 * only a genuinely missing result (agent dispatched, no stage-result ever recorded, and
 * `next` does NOT consider the item settled) falls back to 'agent returned null'. Refused
 * items are reported ONLY via `refused`, never duplicated into `items`.
 */
export function resultFromState(core, doc, state) {
  const { plan, preflight } = resolvePlan(core, doc)
  const nextInfo = next(core, doc, state)
  const settledByShort = new Map(nextInfo.settled.map((s) => [s.item, s]))

  const items = []
  for (const item of plan.items) {
    const settledInfo = settledByShort.get(item.short)
    if (settledInfo && settledInfo.status === 'refused') continue

    const stagesOut = []
    const outputs = {}
    let status = 'done'
    let reason = 'all stages done'

    for (const stage of item.stages) {
      const key = `${item.short}:${stage.seat}`
      const entry = state && state.stages && state.stages[key]
      if (!entry || entry.status === undefined) {
        if (settledInfo && settledInfo.status !== 'done') {
          stagesOut.push({
            seat: stage.seat, status: settledInfo.status, reason: settledInfo.reason,
            modelReported: '', agentTypeUsed: null, agentTypeFallback: false,
            notes: [], commits: { pre: '', post: '' }, files: [],
          })
          status = settledInfo.status
          reason = settledInfo.reason
        } else {
          stagesOut.push({
            seat: stage.seat, status: 'stopped', reason: 'agent returned null',
            modelReported: '', agentTypeUsed: null, agentTypeFallback: false,
            notes: [], commits: { pre: '', post: '' }, files: [],
          })
          status = 'stopped'
          reason = 'agent returned null'
        }
        break
      }
      stagesOut.push({
        seat: stage.seat,
        status: entry.status,
        reason: entry.reason,
        modelReported: entry.modelReported || '',
        agentTypeUsed: entry.agentTypeUsed || null,
        agentTypeFallback: !!entry.agentTypeFallback,
        notes: entry.notes || [],
        // stageResult() writes flat pre/post; a state entry built by hand from a raw envelope
        // (as an agent would return, or as a caller migrating an in-flight run might stash it)
        // carries them nested under commits - accept either.
        commits: {
          pre: entry.pre !== undefined ? entry.pre : ((entry.commits && entry.commits.pre) || ''),
          post: entry.post !== undefined ? entry.post : ((entry.commits && entry.commits.post) || ''),
        },
        files: entry.files || [],
        ...(typeof entry.decisionId === 'string' && entry.decisionId ? { decisionId: entry.decisionId } : {}),
      })
      if (state.outs && key in state.outs) outputs[stage.seat] = state.outs[key]
      if (entry.status !== 'done') {
        status = entry.status
        reason = entry.reason
        break
      }
    }

    items.push({ id: item.id, short: item.short, status, reason, stages: stagesOut, outputs })
  }

  return {
    contract: 'implement-wave/result-v1',
    started: true,
    runId: plan.runId,
    serverRunId: plan.serverRunId || null,
    items,
    refused: preflight.refused,
    deferred: plan.deferred || [],
  }
}

// ---------------------------------------------------------------------------------------
// The review prompt
// ---------------------------------------------------------------------------------------

/**
 * reviewPrompt(core, doc, idOrShort, result?) -> text joined by '\n\n'.
 * On a bound run (args.serverRunId) it names the review lane seat's token file
 * (<scratchDir>/tokens/<short>.<lane seat>.token) and the END SEAT call; the token itself never appears.
 * Seat line, the owned-file diff command (planner output's mainFiles+docFiles+testFiles+
 * existingTestEdits, relativized against the worktree and args.repoRoot, as quoted ':(literal)'/
 * ':(glob)' pathspecs when a result is given, deduped after relativizePath canonicalization (so
 * 'src/./a.js' and 'src//a.js' give one ':(literal)src/a.js'), plus an 'UNROOTED (not in
 * pathspec): ...' part naming each distinct non-empty unrooted entry (still absolute, or
 * containing '..'); else a bare diff noting 'owned files: planner output'), a line to fill the
 * review-phase notes and the reviewer's rule keys (seat rule table, promptKeysFor over the union of
 * item.reviewRules) by key (no rule text).
 * Whole tree (D5): when any owned entry relativizes to '' ('.', './', the worktree or repo root
 * itself), the diff line is the bare `git -C <worktree> diff <base>..HEAD` with no ' -- '
 * pathspec at all; non-empty unrooted entries are still named on the UNROOTED line.
 */
export function reviewPrompt(core, doc, idOrShort, result, priorResult) {
  const { plan } = resolvePlan(core, doc)
  const item = findItem(plan, idOrShort)
  const parts = []

  // The lane seat comes from the declared seats (planner reviewSeats); 'reviewer' when the plan carries none.
  const laneSeat = (item.reviewSeats || ['reviewer'])[0]
  parts.push(`SEAT: ${laneSeat} for item ${item.id} (${item.short}) "${item.title || item.short}". Run ${plan.runId}.`)

  if (result || priorResult) {
    const { command, unrooted, known } = ownedDiffFor(plan, item, result, priorResult, plan.baseSha)
    if (known) {
      parts.push(command)
      if (unrooted.length > 0) parts.push(`UNROOTED (not in pathspec): ${unrooted.join(' ')}`)
    } else {
      parts.push(`${command} (owned files: planner output)`)
    }
  } else {
    parts.push(`git -C ${item.worktree} diff ${plan.baseSha}..HEAD (no result \u2014 owned files: planner output)`)
  }

  parts.push(
    'Fill this item\'s review-phase notes (items_read(select:"context", itemId) lists them under schema, role review). ' +
    'Pass keys:[...] on every notes_read list call; write with notes_write upsert, body inline.'
  )
  if (Array.isArray(item.orchestratorNotes) && item.orchestratorNotes.length > 0) {
    parts.push(`Never write orchestrator-owned notes [${item.orchestratorNotes.join(', ')}]: the orchestrator records them.`)
  }

  parts.push(
    `RULES: fetch each key below via config(ops:[{op:"rules", rootId:"${plan.rootId}", key:<key>}]) ` +
    `and follow the returned body. Keys: ${promptKeysFor(loadSeatRules(), { phase: 'review', rules: [...new Set(Object.values(item.reviewRules || {}).flat())] }).join(', ')}.`
  )

  const seatSkillUnion = []
  for (const list of Object.values(item.reviewSeatSkills || {})) {
    if (!Array.isArray(list)) continue
    for (const k of list) if (typeof k === 'string' && k !== '' && !seatSkillUnion.includes(k)) seatSkillUnion.push(k)
  }
  if (seatSkillUnion.length > 0) {
    parts.push(`SEAT SKILLS: invoke each skill below with the Skill tool, in this order, before your seat's first file edit or note write: ${seatSkillUnion.join(', ')}.`)
  }

  const tokenFile = core.seatTokenFile(plan, item, { seat: laneSeat })
  if (tokenFile) {
    parts.push(
      `SEAT TOKEN: run ${plan.serverRunId}. Your seat token is the single line in the file ${tokenFile}. Read it with your file tool, ` +
      'trim it, and pass it as the top-level seatToken field of every task-orchestrator call you make, reads included. ' +
      'In Code Mode, read the token file again inside each REPL script that makes a call; never keep the token in a variable a later script may reuse. Never print, ' +
      'quote, echo, log or commit the token or the file content. A call refused unauthenticated ("The seat token is not accepted.") ' +
      'means the lane was superseded or ended: stop and return status "stopped", reason "seat-token-rejected".'
    )
    parts.push(
      'END SEAT: as your last task-orchestrator call, end the lane with your seat token: runs_write(ops:[{op:"end_seat", outcome, summary}]); ' +
      'outcome "done" when your notes are filled, "failed" otherwise. Set seatEnded: true in the envelope when it succeeded. ' +
      'end_seat is the only runs_write call this seat makes; it never raises.'
    )
  }

  return parts.join('\n\n')
}

// ---------------------------------------------------------------------------------------
// Server-run ops (pure). The orchestrator sends what these render; the Workflow runtime has no
// MCP access and this file never calls the server.
// ---------------------------------------------------------------------------------------

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const CLOSE_REASONS = ['completed', 'cancelled', 'failed', 'abandoned']

const BUDGET_KEYS = ['attemptsPerSeat', 'maxActiveSeats']

/**
 * closeReason(result, override?) -> 'completed' | 'failed' | 'cancelled' | 'abandoned'.
 * override 'cancelled' or 'abandoned' (an explicit user stop, or a Resume re-plan of an unrecoverable
 * run) wins; any other non-empty override throws 'invalid args: ...'. Else 'completed' when
 * result.started === true, 'failed' when it is false or there is no result (the launch threw).
 */
export function closeReason(result, override) {
  if (override !== undefined && override !== null && override !== '') {
    if (override === 'cancelled' || override === 'abandoned') return override
    throw new Error(`invalid args: --reason must be cancelled or abandoned, got ${JSON.stringify(override)}`)
  }
  return result && result.started === true ? 'completed' : 'failed'
}

function resultsOf(advanceResult) {
  if (!advanceResult || typeof advanceResult !== 'object') return []
  const data = advanceResult.data && typeof advanceResult.data === 'object' ? advanceResult.data : advanceResult
  return Array.isArray(data.results) ? data.results : []
}

/**
 * advanceFollowUps(advanceResult) -> {unblocked, seatBlocked, gateBlocked, reviewPending, gateMissing}.
 * advanceResult is an advance response (the envelope or its data): data.results[i] per transition.
 * Over the successful elements: unblocked = unblocked[].itemId; from cascades[] with applied false,
 * seatBlocked = blocked "seat" (the run token re-sends the parent's transition), reviewPending
 * = blocked "gate" with reason "review-pending" (a terminal cascade into a parent in review, by design),
 * gateBlocked = any other blocked "gate" (gateMissing[itemId] = its missing[].key). Every array holds
 * item ids, deduplicated, in result order; every member is present ([] / {} when nothing applies).
 */
export function advanceFollowUps(advanceResult) {
  const out = { unblocked: [], seatBlocked: [], gateBlocked: [], reviewPending: [], gateMissing: {} }
  const add = (list, id) => {
    if (typeof id === 'string' && id && !list.includes(id)) list.push(id)
  }
  for (const r of resultsOf(advanceResult)) {
    if (!r || r.ok === false) continue
    for (const u of r.unblocked || []) add(out.unblocked, u && u.itemId)
    for (const c of r.cascades || []) {
      if (!c || c.applied !== false) continue
      if (c.blocked === 'seat') add(out.seatBlocked, c.itemId)
      else if (c.blocked === 'gate' && c.reason === 'review-pending') add(out.reviewPending, c.itemId)
      else if (c.blocked === 'gate') {
        add(out.gateBlocked, c.itemId)
        const keys = (c.missing || []).map((m) => m && m.key).filter((k) => typeof k === 'string')
        out.gateMissing[c.itemId] = Array.from(new Set([...(out.gateMissing[c.itemId] || []), ...keys]))
      }
    }
  }
  return out
}

function requireBound(doc) {
  const id = doc && doc.args && doc.args.serverRunId
  if (typeof id !== 'string' || !UUID_RE.test(id)) {
    throw new Error('invalid args: the plan is not bound to a server run (run bind-run first)')
  }
  return id
}

function seatRowsOf(seats) {
  if (Array.isArray(seats)) return seats
  if (!seats || typeof seats !== 'object') return []
  const data = seats.data && typeof seats.data === 'object' ? seats.data : seats
  if (Array.isArray(data.seats)) return data.seats
  if (Array.isArray(data.items)) return data.items
  return []
}

function stageOutcome(result, itemId, seat) {
  const resItem = result && Array.isArray(result.items) ? result.items.find((r) => r.id === itemId) : null
  const st = resItem && (resItem.stages || []).find((s) => s.seat === seat)
  if (st && st.status === 'done') return 'done'
  if (st && st.status === 'stopped') return 'failed'
  return 'abandoned'
}

function runHints(doc, phase) {
  const hints = {
    plan: doc.args.runId,
    method: (doc.meta && doc.meta.method) || 'A',
    worktreeMode: doc.args.worktreeMode,
  }
  // shared mode: the run's one feature worktree and branch, so a planner on another run refuses to reuse them
  const first = (doc.args.items || [])[0]
  if (doc.args.worktreeMode === 'shared' && first && typeof first.worktree === 'string' && typeof first.branch === 'string') {
    hints.worktree = first.worktree
    hints.branch = first.branch
  }
  if (phase) hints.phase = phase
  return hints
}

/**
 * runOps(core, doc, opts) -> {tool, ops, tokenFiles?} - the exact ops array the orchestrator sends.
 * Never carries a seatToken key: the orchestrator adds the right token top-level (the run
 * token, except end_seat, which goes under each seat's own token).
 * opts.phase:
 *   open      runs_write open {rootId, items, scopeId?, label: runId, title, hints:{plan, method,
 *             worktreeMode, worktree?, branch?}, budget?} (worktree and branch in shared mode only) (budget only from the profile's opt-in runBudget, meta.runBudget);
 *             also tokenFile: <scratchDir>/tokens/coordinator.token, where the orchestrator persists the
 *             run token so a restart or compaction can read it back (the file is redacted by value).
 *   assign    runs_write assign {runId, itemId, seat}; without opts.item every non-inserted stage of
 *             every item (Method A, at launch), with opts.item + opts.seat that one seat (Method B, a
 *             review lane, a reseat's base seat). tokenFiles[i] is where results[i].seatToken goes.
 *   update    runs_write update {runId, hints} with hints.phase = opts.runPhase (the hints replace).
 *   end-seats one runs_write end_seat per still-active member seat in opts.seats (runs_read seats
 *             data); outcome done/failed/abandoned from opts.result's stage status; the coordinator
 *             row and ended rows are skipped; tokenFiles[i] names the seat's token file.
 *   adopt-notes re-creates the pre-filled planner-stage notes under the planner seat, after assign.
 *             opts.notes is a JSON object keyed by item id (full or short) whose value is an array of
 *             notes_read get data objects ({key, role, body, owner:{id, seat?}, version}) for the keys of
 *             that item's planner-v1 stage. A note already owned by the stage's seat is skipped; any other
 *             yields {op:'delete', itemId, key, expectedVersion: note.version} then {op:'upsert', itemId, key, role, body, expectedVersion:0}.
 *             tokenFiles[i]: the upsert and the delete both go under the stage's seat token file (every planned
 *             item declares its seats, decision 0024). opts.item (short or full id) renders only
 *             that item (an id matching no plan item throws); an unresolved seat token file throws.
 *   close     runs_write close {runId, reason: closeReason(opts.result, opts.reason)}.
 * Throws 'invalid args: ...' on bad input.
 */
export function runOps(core, doc, opts = {}) {
  if (!doc || !doc.args) throw new Error('invalid args: not a plan document')
  const phase = opts.phase
  const items = doc.args.items || []
  if (phase === 'open') {
    if (items.length === 0) throw new Error('invalid args: the plan admits no items')
    const op = {
      op: 'open',
      rootId: doc.args.rootId,
      items: items.map((it) => it.id),
    }
    const scopeId = doc.meta && doc.meta.scopeId
    if (typeof scopeId === 'string' && scopeId) op.scopeId = scopeId
    op.label = doc.args.runId
    op.title = `run-wave ${doc.args.runId} (${items.length} item${items.length === 1 ? '' : 's'})`
    op.hints = runHints(doc)
    const rb = doc.meta && doc.meta.runBudget
    if (rb && typeof rb === 'object' && !Array.isArray(rb)) {
      const budget = {}
      for (const k of BUDGET_KEYS) if (typeof rb[k] === 'number' && rb[k] > 0) budget[k] = rb[k]
      if (Object.keys(budget).length > 0) op.budget = budget
    }
    const out = { tool: 'runs_write', ops: [op] }
    const scratch = doc.args.project && doc.args.project.scratchDir
    if (typeof scratch === 'string' && scratch) {
      out.tokenFile = `${normalizePath(scratch).replace(/\/+$/, '')}/tokens/coordinator.token`
    }
    return out
  }
  if (phase === 'assign') {
    const runId = requireBound(doc)
    const { plan } = resolvePlan(core, doc)
    const ops = []
    const tokenFiles = []
    if (opts.item || opts.seat) {
      if (!opts.item || !opts.seat) throw new Error('invalid args: assign takes --item and --seat together')
      const item = findItem(plan, opts.item)
      const stage = item.stages.find((s) => s.seat === opts.seat)
      if (stage && stage.inserted) throw new Error(`invalid args: ${opts.seat} is an inserted stage and runs token-less`)
      ops.push({ op: 'assign', runId, itemId: item.id, seat: opts.seat })
      tokenFiles.push(core.seatTokenFile(plan, item, stage || { seat: opts.seat }))
    } else {
      for (const item of plan.items) {
        for (const stage of item.stages) {
          const file = core.seatTokenFile(plan, item, stage)
          if (!file) continue
          ops.push({ op: 'assign', runId, itemId: item.id, seat: stage.seat })
          tokenFiles.push(file)
        }
      }
    }
    return { tool: 'runs_write', ops, tokenFiles }
  }
  if (phase === 'update') {
    const runId = requireBound(doc)
    if (typeof opts.runPhase !== 'string' || !/^[a-z][a-z-]{0,31}$/.test(opts.runPhase)) {
      throw new Error('invalid args: update needs --run-phase <name>')
    }
    return { tool: 'runs_write', ops: [{ op: 'update', runId, hints: runHints(doc, opts.runPhase) }] }
  }
  if (phase === 'end-seats') {
    requireBound(doc)
    const { plan } = resolvePlan(core, doc)
    const byId = new Map(plan.items.map((it) => [it.id.toLowerCase(), it]))
    const ops = []
    const tokenFiles = []
    for (const row of seatRowsOf(opts.seats)) {
      if (!row || row.status !== 'active' || row.seat === 'orchestrator' || !row.itemId) continue
      const item = byId.get(String(row.itemId).toLowerCase())
      if (!item) continue
      const stage = item.stages.find((s) => s.seat === row.seat)
      const outcome = stageOutcome(opts.result, item.id, row.seat)
      ops.push({ op: 'end_seat', outcome, summary: `run-wave ${doc.args.runId}: ended by the post-run sweep (${outcome})` })
      tokenFiles.push(core.seatTokenFile(plan, item, stage || { seat: row.seat }))
    }
    return { tool: 'runs_write', ops, tokenFiles }
  }
  if (phase === 'adopt-notes') {
    requireBound(doc)
    const { plan } = resolvePlan(core, doc)
    const observed = opts.notes
    if (!observed || typeof observed !== 'object' || Array.isArray(observed)) {
      throw new Error('invalid args: adopt-notes needs --notes <json object keyed by item id>')
    }
    const ops = []
    const tokenFiles = []
    const only = opts.item ? findItem(plan, opts.item) : null
    for (const item of plan.items) {
      if (only && item !== only) continue
      const stage = item.stages.find((s) => s.output === 'planner-v1')
      if (!stage) continue
      const id = item.id.toLowerCase()
      const hit = Object.keys(observed).find((k) => {
        const kk = String(k).toLowerCase()
        return kk.length >= 8 && id.startsWith(kk)
      })
      if (hit === undefined) continue
      const list = observed[hit]
      if (!Array.isArray(list)) throw new Error(`invalid args: --notes[${hit}] must be an array of notes`)
      const file = core.seatTokenFile(plan, item, stage)
      const keys = Array.isArray(stage.notes) ? stage.notes : []
      for (const note of list) {
        if (!note || typeof note.key !== 'string' || !keys.includes(note.key)) continue
        if (note.owner && note.owner.seat === stage.seat) continue
        if (typeof note.body !== 'string') throw new Error(`invalid args: note ${note.key} of ${hit} has no string body`)
        if (!file) throw new Error(`invalid args: no token file resolves for seat ${stage.seat} of item ${item.short}; adopt-notes never renders a token-less upsert`)
        const del = { op: 'delete', itemId: item.id, key: note.key }
        if (Number.isInteger(note.version)) del.expectedVersion = note.version
        ops.push(del)
        tokenFiles.push(file)
        ops.push({ op: 'upsert', itemId: item.id, key: note.key, role: note.role, body: note.body, expectedVersion: 0 })
        tokenFiles.push(file)
      }
    }
    return { tool: 'notes_write', ops, tokenFiles }
  }
  if (phase === 'close') {
    const runId = requireBound(doc)
    return { tool: 'runs_write', ops: [{ op: 'close', runId, reason: closeReason(opts.result, opts.reason) }] }
  }
  throw new Error(`invalid args: --phase must be open, assign, adopt-notes, update, end-seats or close, got ${JSON.stringify(phase)}`)
}

// ---------------------------------------------------------------------------------------
// Orchestrator report (pure) and the review-wave args builder (pure).
// ---------------------------------------------------------------------------------------

function unwrapObject(value, depth = 0) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 4) return {}
  if (value.data && typeof value.data === 'object' && !Array.isArray(value.data)) return unwrapObject(value.data, depth + 1)
  if (Array.isArray(value.results) && value.results[0] && typeof value.results[0] === 'object') {
    return unwrapObject(value.results[0], depth + 1)
  }
  if (value.run && typeof value.run === 'object' && !Array.isArray(value.run)) return Object.assign({}, value, value.run)
  return value
}

/**
 * runPausedError(value) -> the run_paused error object ({code, detail}) inside a saved runs_write
 * answer, or null. Accepts a write answer (data.results[i].error or results[i].error), a top-level
 * {error}, or a bare {code, detail}.
 */
export function runPausedError(value, depth = 0) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 4) return null
  if (value.code === 'run_paused') return value
  if (value.error && typeof value.error === 'object' && value.error.code === 'run_paused') return value.error
  if (value.data && typeof value.data === 'object') {
    const hit = runPausedError(value.data, depth + 1)
    if (hit) return hit
  }
  if (Array.isArray(value.results)) {
    for (const r of value.results) {
      const hit = runPausedError(r, depth + 1)
      if (hit) return hit
    }
  }
  return null
}

/**
 * reportFields(doc, opts) -> the fields formatCoordinatorReport takes, built from ids, counts and
 * short reasons only. opts: {event, result, run, close, paused, needs, friction, settled, routes, headline, decisions}. `decisions`
 * is [{decisionId, itemId}] a step raised itself, listed after the ones the result's stages carry. `paused` is a saved run_paused answer. `result` is a result-v1, `run` a saved
 * runs_read get (or runs_write) answer, `close` a saved runs_write close answer.
 */
export function reportFields(doc, opts = {}) {
  if (!doc || !doc.args) throw new Error('invalid args: not a plan document')
  const meta = doc.meta || {}
  const args = doc.args
  const event = opts.event
  if (!REPORT_EVENTS.includes(event)) {
    throw new Error(`invalid args: --event must be one of ${REPORT_EVENTS.join(', ')}, got ${JSON.stringify(event)}`)
  }
  const run = unwrapObject(opts.run)
  const close = unwrapObject(opts.close)
  const snapshot = close.snapshot && typeof close.snapshot === 'object' ? close.snapshot : {}
  const result = opts.result && typeof opts.result === 'object' ? opts.result : null

  const fields = {
    event,
    label: args.runId,
    runId: args.serverRunId || run.runId || run.id || '',
    method: meta.method === 'B' ? 'B' : 'A',
    phase: (run.hints && run.hints.phase) || '',
    status: run.status || close.status || undefined,
    counts: { done: 0, stopped: 0, deferred: 0, held: 0, excluded: (meta.excluded || []).length },
    decisions: [],
    stopped: [],
    needs: opts.needs || '',
  }
  if (opts.friction !== undefined) fields.friction = opts.friction
  if (opts.settled !== undefined) fields.settled = opts.settled
  if (opts.routes !== undefined) fields.routes = opts.routes

  const deferredPlan = (Array.isArray(args.deferred) ? args.deferred : meta.deferred) || []
  if (result) {
    for (const it of result.items || []) {
      if (it.status === 'done') fields.counts.done++
      else if (it.status === 'stopped') {
        fields.counts.stopped++
        fields.stopped.push({ item: it.short || it.id, reason: it.reason })
      } else if (it.status === 'deferred') fields.counts.deferred++
      else fields.counts.held++
      for (const st of it.stages || []) {
        if (typeof st.decisionId === 'string' && st.decisionId) {
          fields.decisions.push({ decisionId: st.decisionId, itemId: it.id })
        }
      }
    }
    fields.counts.deferred += (result.deferred || []).length
    fields.counts.excluded += (result.refused || []).length
    if (result.started === false) {
      fields.stopped.push({ item: '-', reason: result.reason || 'wave did not start' })
    }
  } else {
    fields.counts.deferred = deferredPlan.length
  }
  for (const d of Array.isArray(opts.decisions) ? opts.decisions : []) {
    if (d && typeof d.decisionId === 'string' && d.decisionId && !fields.decisions.some((x) => x.decisionId === d.decisionId)) {
      fields.decisions.push({ decisionId: d.decisionId, itemId: d.itemId || '' })
    }
  }

  const pausedErr = runPausedError(opts.paused)
  const pausedDetail = pausedErr && pausedErr.detail && typeof pausedErr.detail === 'object' ? pausedErr.detail : {}
  const pauseDecisionId = typeof pausedDetail.pauseDecisionId === 'string' ? pausedDetail.pauseDecisionId : ''
  if (run.status === 'paused' || event === 'paused') {
    fields.pauseReason = pausedDetail.pauseReason || run.pauseReason || ''
    fields.pauseDecisionId = pauseDecisionId
    if (pauseDecisionId && !fields.decisions.some((d) => d.decisionId === pauseDecisionId)) {
      fields.decisions.push({ decisionId: pauseDecisionId, itemId: '' })
    }
  }

  if (event === 'closed') {
    fields.status = 'closed'
    fields.closeReason = snapshot.reason || close.terminalReason || close.reason || (result && result.started === true ? 'completed' : 'failed')
    const od = snapshot.openDecisions
    if (Number.isInteger(od) && od >= 0) fields.openDecisionCount = od
    fields.headline = `${fields.closeReason}; ${fields.counts.done} done, ${fields.counts.stopped} stopped`
  } else if (event === 'planned') {
    const admitted = (args.items || []).length
    fields.headline = `${admitted} item${admitted === 1 ? '' : 's'} planned, ${deferredPlan.length} deferred`
    fields.counts.deferred = deferredPlan.length
    // A member exactly false in meta.allow (the probe's allow rules) is a missing allow rule. Method B makes no
    // Workflow call, so a missing `workflow` rule is not named for it (meta.allow itself stays the probe verbatim).
    const allow = meta.allow && typeof meta.allow === 'object' && !Array.isArray(meta.allow) ? meta.allow : {}
    const missingAllow = ['workflow', 'mcp', 'bashGit', 'bashNode'].filter((k) => allow[k] === false && !(k === 'workflow' && meta.method === 'B'))
    if (!fields.needs && missingAllow.length > 0) {
      fields.needs = `approve launch; allow rules missing: ${missingAllow.length} (${missingAllow.join(', ')})`
    } else if (!fields.needs && ((meta.excluded || []).length > 0 || (meta.degradations || []).length > 0)) {
      fields.needs = 'approve launch'
    }
  } else if (event === 'paused') {
    fields.status = 'paused'
    fields.headline = `run paused (${fields.pauseReason || 'unknown'})`
    if (!fields.needs) fields.needs = 'answer the pause decision (a manual pause is resumed instead), or close the run'
  } else if (event === 'notice') {
    // nothing waits on a notice: it names no decision, whatever the result's seats raised
    fields.decisions = []
    if (!fields.needs) fields.needs = 'nothing'
  } else {
    fields.headline = `${fields.decisions.length} open decision${fields.decisions.length === 1 ? '' : 's'}`
    if (!fields.needs) fields.needs = 'answer the decision'
  }
  if (opts.headline !== undefined) fields.headline = opts.headline
  return fields
}

/**
 * reviewWaveArgs(core, doc, snapshot, result, shorts) -> review-wave/args-v1 over the given items.
 * Lanes are the item's review-role schema notes grouped by (seat or reviewer, skills): the lane id is
 * `<seat>.<skill>` when a note names one skill, `<seat>.<a>--<b>` for several (in order), else the seat alone (no
 * framework is assumed). A note's skills are its `skills` array when non-empty, else its `skill` string. The stage
 * carries `skillMode: 'method-on-diff'` only when the note says so; two notes in one lane that disagree throw.
 * A note's declared `lane` (from the item's schema) gives the stage its output: 'findings-v1' iff
 * `lane.output === 'findings'`, else 'review-v1'. `lane.after` keys name other review notes; the stage's `after` is
 * the ids of the lanes holding them (deduped, first-seen order, set only when non-empty). Cycles are the workflow
 * preflight's check, not this one.
 * Throws 'invalid args: ...' for an unknown short, an item with no review notes, a lane that mixes skill modes or
 * outputs, or an `after` key that names no lane of the item or the note's own lane.
 * A note skill that the snapshot's `rulesServed` lists by key goes to the stage's `rules` (note rules first, then the
 * seat's `reviewRules`, each once), not to `skills`; the lane id keeps every skill.
 */
export function reviewWaveArgs(core, doc, snapshot, result, shorts, priorResult) {
  const { plan } = resolvePlan(core, doc)
  if (!Array.isArray(shorts) || shorts.length === 0) throw new Error('invalid args: --items needs at least one item')
  const out = {
    contract: 'review-wave/args-v1',
    runId: plan.runId,
    rootId: plan.rootId,
    baseSha: plan.baseSha,
    worktreeMode: plan.worktreeMode,
    entryMode: 'pre-entered',
    capabilities: plan.capabilities,
    items: [],
  }
  if (plan.serverRunId) out.serverRunId = plan.serverRunId
  // The reviewer row of the seat rule table names the lanes' protocol key.
  const reviewerProtocol = (loadSeatRules().roles.reviewer || {}).protocol || null
  // Served owner: the snapshot's features list orchestratorNotes (notes carry owningSeat); old path otherwise.
  const ownerServed = Boolean(snapshot && Array.isArray(snapshot.features) && snapshot.features.includes(ORCHESTRATOR_NOTES_FEATURE))
  // Served rule keys: a note skill that names one is delivered to its lane as a rule, not a skill.
  const served = new Set(
    snapshot && Array.isArray(snapshot.rulesServed)
      ? snapshot.rulesServed.filter((e) => e && typeof e === 'object' && typeof e.key === 'string').map((e) => e.key)
      : []
  )
  for (const raw of shorts) {
    const item = findItem(plan, raw)
    const schema = (snapshot && snapshot.schemas && snapshot.schemas[item.id]) || {}
    // Orchestrator-owned review notes (seat orchestrator, or listed in the planned item's
    // orchestratorNotes) are written by the orchestrator: they belong to no lane and to neither list.
    const orchestratorOwned = new Set(item.orchestratorNotes || [])
    const reviewNotes = laneReviewNotes(schema, ownerServed, orchestratorOwned)
    if (reviewNotes.length === 0) throw new Error(`invalid args: ${item.short} has no review-phase notes`)
    const groups = new Map()
    for (const n of reviewNotes) {
      const seat = laneSeatOf(n, schema, ownerServed)
      const skills =
        Array.isArray(n.skills) && n.skills.length > 0
          ? n.skills.filter((s) => typeof s === 'string' && s)
          : typeof n.skill === 'string' && n.skill
            ? [n.skill]
            : []
      const mode = n.skillMode === 'method-on-diff' ? 'method-on-diff' : 'invoke'
      const key = skills.length > 0 ? `${seat}.${skills.join('--')}` : seat
      const output = n.lane && n.lane.output === 'findings' ? 'findings-v1' : 'review-v1'
      if (!groups.has(key)) groups.set(key, { seat, skills, mode, output, notes: [] })
      const group = groups.get(key)
      if (group.mode !== mode) throw new Error(`invalid args: ${item.short} lane ${key} mixes skill modes`)
      if (group.output !== output) throw new Error(`invalid args: ${item.short} lane ${key} mixes lane outputs`)
      group.notes.push(n.key)
    }
    const laneOfNote = new Map()
    for (const [lane, g] of groups) for (const k of g.notes) laneOfNote.set(k, lane)
    for (const [lane, g] of groups) {
      g.after = []
      for (const n of reviewNotes) {
        if (laneOfNote.get(n.key) !== lane) continue
        const named = n.lane && Array.isArray(n.lane.after) ? n.lane.after : []
        for (const x of named) {
          const target = laneOfNote.get(x)
          if (target === undefined) {
            throw new Error(`invalid args: ${item.short} note ${n.key} is after ${x}, which is in no lane`)
          }
          if (target === lane) throw new Error(`invalid args: ${item.short} lane ${lane} is after itself`)
          if (!g.after.includes(target)) g.after.push(target)
        }
      }
    }
    const stages = []
    for (const [lane, g] of groups) {
      // The lane seat's own dispatch, then the review phase's, then its per-seat override, field by field (0024).
      const dispatch = Object.fromEntries(
        Object.entries(resolveSeatDispatch(schema, g.seat, 'review', { implicitOwner: true })).filter(([, v]) => v != null)
      )
      const stage = {
        seat: g.seat,
        lane,
        phase: 'review',
        notes: g.notes,
        writes: false,
        protocol: reviewerProtocol,
        dispatch,
        output: g.output,
      }
      if (g.after.length > 0) stage.after = g.after.slice()
      const noteRules = g.skills.filter((s) => served.has(s))
      const laneSkills = g.skills.filter((s) => !served.has(s))
      if (laneSkills.length > 0) stage.skills = laneSkills
      if (g.mode === 'method-on-diff') stage.skillMode = 'method-on-diff'
      const seatRules = item.reviewRules && item.reviewRules[g.seat]
      // Another role's protocol key (from a note skill or the seat's rules) is dropped silently; the run planner reports it.
      const laneRules = [...new Set([...noteRules, ...(Array.isArray(seatRules) ? seatRules : [])])]
        .filter((k) => typeof k === 'string' && !(k.startsWith('protocol.') && k !== reviewerProtocol))
      if (laneRules.length > 0) stage.rules = laneRules
      const laneSeatSkills = item.reviewSeatSkills && item.reviewSeatSkills[g.seat]
      if (Array.isArray(laneSeatSkills) && laneSeatSkills.length > 0) stage.seatSkills = laneSeatSkills.slice()
      const tokenFile = core.seatTokenFile(plan, item, { seat: g.seat })
      if (tokenFile) stage.tokenFile = tokenFile
      stages.push(stage)
    }
    const resItem = result && (result.items || []).find((r) => r.id === item.id)
    const plannerOut = resItem || priorResult ? plannerOutputFor(resItem || { stages: [], outputs: {} }, item, priorResult) : null
    const roots = itemRootsOf(plan, item)
    const rel = (list) => {
      const seen = []
      for (const p of list) {
        const r = relativizePath(p, roots)
        if (!isUnrooted(r) && !seen.includes(r)) seen.push(r)
      }
      return seen
    }
    const po = plannerOut || {}
    // The implementer and independent-author stages by their output contract, never by seat name (decision 0024).
    const seatOfOutput = (output) => {
      const st = (item.stages || []).find((s) => s && s.output === output)
      return st ? st.seat : null
    }
    const postOf = (seat) => {
      if (!seat) return []
      const st = resItem && (resItem.stages || []).find((s) => s.seat === seat)
      const post = st && st.commits && st.commits.post
      return post ? [post] : []
    }
    out.items.push({
      id: item.id,
      short: item.short,
      title: item.title,
      type: item.type,
      configFingerprint: item.configFingerprint === undefined ? null : item.configFingerprint,
      traits: item.traits || [],
      worktree: item.worktree,
      stages,
      review: {
        requiredReviewNotes: reviewNotes.filter((n) => n.required).map((n) => n.key),
        optionalReviewNotes: reviewNotes.filter((n) => !n.required).map((n) => n.key),
        ownedFiles: {
          implementer: rel(po.mainFiles || []),
          testAuthor: rel([].concat(po.testFiles || [], (po.existingTestEdits || []).filter((e) => e && e.file).map((e) => e.file))),
          docs: rel(po.docFiles || []),
        },
        commits: {
          implementer: postOf(seatOfOutput('implementer-v1')),
          testAuthor: postOf(seatOfOutput('independent-author-v1')),
          fixtureRepairs: [],
        },
      },
    })
  }
  return out
}

/** reportBlock(doc, opts) -> the formatted TO report block for a plan, result, run and close answer. */
export function reportBlock(doc, opts = {}) {
  return formatCoordinatorReport(reportFields(doc, opts))
}
