// run-step-review.mjs - post-run stage 5 of run-step.mjs: the review lanes, each item's review and the amendment
// routes. The fix cycle is run-step-fix-cycle.mjs. Each takes the step context `ctx`; none writes state.json
// (only run-step.mjs does).

import { reviewPrompt, reviewWaveArgs, reseat } from '../run-exec-lib.mjs'
import { laneReviewNotes } from './run-kernel.mjs'
import { verify, provenance, ownedDiffCommand } from './run-verify.mjs'
import { resolveSeatDispatch as resolveDispatch } from '../../hooks/lib/seat-skills.mjs'
import { invalid, dataOf, firstError, reportText, PENDING, BAD, runTokenCall, updatePhaseOps } from './run-step-ctx.mjs'
import { fixSeatsOf, ownerServedOf, handOff, laneOf, headOf, keyOf, schemaNote, reReviewSeat, assignCall, assignedOk, writeConfirmation } from './run-step-common.mjs'
import { fixSeat, recordReviewFail, ruleReviewFail, writeCycleProvenance } from './run-step-fix-cycle.mjs'

/**
 * The amendment routes step applies itself, in plan order: {<T>: {n, keys}}. T must be a plan item in review
 * with a planner-v1 stage and a work seat (fixSeatsOf); n is the next amendment index of T (1 + the
 * highest cycle of its reseat ledger); keys are one carry-in-route-<hit> per hit item whose file routes to T.
 */
function planRouteApply(ctx, routes, hits) {
  const out = {}
  for (const item of ctx.plan.items) {
    const mine = routes.filter((r) => r.owner === `amendment:${item.short}`)
    if (mine.length === 0 || ctx.item(item.short).status !== 'reviewing') continue
    const seats = fixSeatsOf(item)
    if (!seats.planner || !seats.entry) continue
    const keys = []
    for (const h of hits) {
      if (!mine.some((r) => r.file === h.file)) continue
      const key = `carry-in-route-${h.short}`
      if (!keys.includes(key)) keys.push(key)
    }
    const resItem = (ctx.result.items || []).find((r) => r.id === item.id) || {}
    const cycles = (Array.isArray(resItem.reseats) ? resItem.reseats : []).map((e) => e.cycle).filter(Number.isInteger)
    out[item.short] = { n: 1 + Math.max(0, ...cycles), keys }
  }
  return out
}

/** The carry-in note body for hit item `hit` routed to amendment A<n> of its target. */
function routeNoteBody(ctx, hit, files, n) {
  return `Source: run ${ctx.doc.args.runId} verify, docs sweep of item ${hit}: unowned ${files.join(', ')}. ` +
    "Routed to this item's amendment by the route-unowned judgement.\n" +
    `Do: in amendment A${n}, rule what each file needs to match ${hit}'s change (its planning notes and commits), or reject it with a reason.`
}

/**
 * Per applied target, in order: write the carry-in notes (one atomic notes_write, created, never overwritten),
 * then the planner-a<n> and implementer-a<n> carry-in reseats. A write error moves the target's routes to the
 * human list. -> false while an answer is pending.
 */
function applyAmendmentRoutes(ctx, routes, hits) {
  for (const item of ctx.plan.items) {
    const ra = ctx.pr.routeApply[item.short]
    if (!ra || ra.failed) continue
    const mine = routes.filter((r) => r.owner === `amendment:${item.short}`)
    const ops = ra.keys.map((key) => {
      const hit = key.slice('carry-in-route-'.length)
      const files = mine.filter((r) => hits.some((h) => h.short === hit && h.file === r.file)).map((r) => r.file)
      return { op: 'upsert', itemId: item.id, key, role: 'queue', expectedVersion: 0, body: routeNoteBody(ctx, hit, files, ra.n) }
    })
    const ans = ctx.call(`${item.short}/route-carry-in`, runTokenCall(ctx, { tool: 'notes_write', args: { ops, atomic: true } }))
    if (ans === PENDING) return false
    if (ans === BAD || firstError(ans)) {
      ra.failed = true
      continue
    }
    const it = ctx.item(item.short)
    if (it.amendBase === undefined) it.amendBase = ra.n
    const seats = fixSeatsOf(item)
    if (!fixSeat(ctx, item, seats.planner, ra.n, 'carry-in', undefined, ra.keys)) {
      if (it.status === 'stopped') {
        ra.stopped = true
        continue
      }
      return false
    }
    if (!fixSeat(ctx, item, seats.entry, ra.n, 'carry-in', undefined, undefined)) {
      if (it.status === 'stopped') {
        ra.stopped = true
        continue
      }
      return false
    }
  }
  return true
}

/** An item with no review lane: its saved schema holds no review note a lane could take (never read from item.reviewSeats, which a legacy plan lacks). */
function lanelessIn(ctx, item) {
  const schema = dataOf(ctx.answer(`${item.short}/schema`))
  return laneReviewNotes(schema, ownerServedOf(ctx), item.orchestratorNotes).length === 0
}

/** The items just advanced into review that have no review lane are reviewed: no assign, no reviewer, no project step. */
function settleLaneless(ctx) {
  for (const item of ctx.plan.items) {
    const it = ctx.item(item.short)
    if (it.status !== 'reviewing' || !lanelessIn(ctx, item)) continue
    it.status = 'reviewed'
    it.reason = NO_LANE
  }
}

const NO_LANE = 'no review lane'

/** Step 5 entry: route the unowned docs hits, record the review phase. */
export function stage5Entry(ctx) {
  settleLaneless(ctx)
  const files = []
  const hits = []
  for (const w of ctx.pr.verify.warnings || []) {
    const m = /^([0-9a-f]{8}) docs sweep unowned (.+)$/.exec(String(w))
    if (!m) continue
    hits.push({ short: m[1], file: m[2] })
    if (!files.includes(m[2])) files.push(m[2])
  }
  if (files.length > 0 && !ctx.pr.routes) {
    const out = ctx.decide('route-unowned', 'route-unowned', { files, hits })
    if (out === PENDING) return false
    if (out === BAD) {
      for (const h of hits) ctx.stop(h.short, 'route-unowned judgement invalid twice')
      ctx.pr.routes = []
    } else ctx.pr.routes = out.routes
  }
  // The orchestrator's own step (in the user's session the same wait is a decision report, its text naming the orchestrator): an
  // amendment route step cannot apply, one whose target stopped while step applied it, and a follow-up item that does not exist or cannot be read.
  const routes = ctx.pr.routes || []
  if (routes.length > 0) {
    const missing = []
    for (const r of routes) {
      const m = /^follow-up:(\S+)$/.exec(r.owner)
      if (!m) continue
      const safe = m[1].replace(/[^A-Za-z0-9-]/g, '_')
      const got = ctx.call(`route-${safe}`, runTokenCall(ctx, { tool: 'items_read', args: { select: 'get', itemId: m[1] } }))
      if (got === PENDING) return false
      const err = firstError(got)
      if (err) {
        const fid = m[1].replace(/-/g, '').toLowerCase().slice(0, 8)
        const code = err.code
        missing.push({ route: r, mark: code === 'not_found' ? `follow-up:${fid} not found` : `follow-up:${fid} error ${code || 'unknown'}` })
      }
    }
    if (!ctx.pr.routeApply) ctx.pr.routeApply = planRouteApply(ctx, routes, hits)
    if (!applyAmendmentRoutes(ctx, routes, hits)) return false
    const applied = (r) => {
      const m = /^amendment:([0-9a-f]{8})$/.exec(r.owner)
      const ra = m && ctx.pr.routeApply[m[1]]
      return Boolean(ra && !ra.failed && !ra.stopped)
    }
    const markOf = (r) => {
      const m = /^amendment:([0-9a-f]{8})$/.exec(r.owner)
      const ra = m && ctx.pr.routeApply[m[1]]
      return ra && ra.stopped ? `${r.owner} stopped` : r.owner
    }
    const needed = routes.filter((r) => (r.owner.startsWith('amendment:') && !applied(r)) || missing.some((x) => x.route === r))
    if (needed.length > 0) {
      const w = handOff(ctx, {
        report: 'report-routes', wait: 'routes-wait', accept: ['routed', 'stop'], stopWord: 'stop', step: 'routes',
        items: [...new Set(hits.filter((h) => needed.some((r) => r.file === h.file)).map((h) => h.short))],
        needs: 'the orchestrator applies the routes, then answers routed (or stop)',
        routes: needed.map((r) => ({ file: r.file, owner: (missing.find((x) => x.route === r) || {}).mark || markOf(r) })),
      })
      if (w === PENDING) return false
      if (w.word === 'stop') {
        const why = w.bad ? 'route-unowned: orchestrator answer invalid twice' : 'route-unowned stopped by ruling'
        for (const h of hits) if (needed.some((r) => r.file === h.file)) ctx.stop(h.short, why)
      }
    }
  }
  const upd = ctx.call('phase-review', updatePhaseOps(ctx, 'review'))
  if (upd === PENDING) return false
  ctx.state.phase = 'review'
  return true
}

/** The review lane's Agent call, or null when its seat's dispatch resolves with no model or effort (decision 0024). */
function reviewerDispatch(ctx, item, label, prompt) {
  const schema = dataOf(ctx.answer(`${item.short}/schema`))
  const d = resolveDispatch(schema, laneOf(item), 'review', { implicitOwner: true })
  if (!d.model || !d.effort) return null
  return { subagent_type: d.agent || 'task-orchestrator:reviewer', model: d.model, effort: d.effort, description: label, prompt }
}

/**
 * The HEAD cycle k's reviewer judges, recorded on the entry that dispatches it and never moved: a
 * replay after the fix seat committed must still name it as the re-review's base.
 */
function recordReviewedSha(ctx, item, k) {
  const it = ctx.item(item.short)
  if (!it.reviewedShas) it.reviewedShas = {}
  if (typeof it.reviewedShas[k] !== 'string') it.reviewedShas[k] = headOf(ctx, item)
}

/**
 * The planner seat the item's type declares (its served schema): the first queue seat with no `after`, else the first
 * queue seat, the orchestrator excluded; null when the type declares none. It rules a ruling-needed Fail (record 0025)
 * even when the plan has no planner stage, as on an item resumed in work.
 */
export function declaredPlannerOf(schemaData) {
  const seats = ((schemaData && schemaData.seats) || [])
    .filter((x) => x && typeof x.name === 'string' && x.name && x.name !== 'orchestrator' && x.phase === 'queue')
  const first = seats.find((x) => !(Array.isArray(x.after) && x.after.length > 0)) || seats[0]
  return first ? first.name : null
}

/** Step 5, per item in review: reviewer, verdict, fix cycles on the same run, dispositions. -> true when settled. */
function reviewItem(ctx, item, reviewWave) {
  const s = item.short
  const it = ctx.item(s)
  const lane = laneOf(item)
  const seats = fixSeatsOf(item)
  // A carry-in amendment applied by step took A1..A<amendBase>: the review cycles number after it.
  const off = it.amendBase || 0
  const onFail = (ctx.doc.meta && ctx.doc.meta.review && ctx.doc.meta.review.onFail) || 'fix-cycle'
  // Every register id of every cycle is disposed once; an id any cycle called blocking can only be fixed.
  const findings = []
  const blocking = []
  // Observation ids fixed in any cycle, and the ones the previous cycle's fix sent to a re-review (null after a Fail).
  const fixed = []
  let reviewedFixed = null
  const addIds = (into, ids) => {
    for (const id of ids) if (!into.includes(id)) into.push(id)
  }
  for (let k = 0; k < 1000; k += 1) {
    it.cycle = k
    let reviewAns
    if (k === 0 && reviewWave) {
      reviewAns = reviewWave
    } else {
      const label = k === 0 ? `reviewer:${s}` : `${reReviewSeat(off + k)}:${s}`
      if (!assignedOk(ctx, item, ctx.call(`${s}/assign-${lane}-${k}`, assignCall(ctx, item, lane), { kind: 'assign' }))) return it.status === 'stopped'
      let prompt = reviewPrompt(ctx.core, ctx.doc, s, ctx.result, ctx.prior())
      if (k > 0) {
        const prev = (it.reviewedShas && it.reviewedShas[k - 1]) || ctx.plan.baseSha
        const target = reviewedFixed ? `fixed observations ${reviewedFixed.join(', ')}` : `blocking findings ${(it.blocking || []).join(', ')}`
        prompt += `\nRE-REVIEW A${off + k}: judge only git diff ${prev}..HEAD of the owned files against ${target}, and any related fix in that diff.`
      }
      recordReviewedSha(ctx, item, k)
      const reviewCall = reviewerDispatch(ctx, item, label, prompt)
      if (!reviewCall) {
        ctx.stop(s, `review seat ${laneOf(item)} has no model or effort: declare them on the seat`)
        return true
      }
      reviewAns = ctx.dispatch(`${s}/review-${k}`, reviewCall)
      if (reviewAns === PENDING) return false
      if (reviewAns === BAD) {
        ctx.stop(s, 'run_paused')
        return true
      }
    }
    const outcome = ctx.decide(`${s}/outcome-${k}`, 'review-outcome', {
      short: s, cycle: k, review: ctx.file(k === 0 && reviewWave ? 'review-wave' : `${s}/review-${k}`), fixSeats: seats.work,
    })
    if (outcome === PENDING) return false
    if (outcome === BAD) {
      ctx.stop(s, 'review-outcome judgement invalid twice')
      return true
    }
    addIds(findings, [...outcome.blocking, ...outcome.observations])
    addIds(blocking, outcome.blocking)
    if (outcome.verdict !== 'fail') {
      if (outcome.fixObservations.length > 0) {
        const done = fixSeat(ctx, item, outcome.fixSeat || seats.entry, off + k + 1, 'review', outcome.fixObservations)
        if (!done) return it.status === 'stopped'
        addIds(fixed, outcome.fixObservations)
        const base = (it.reviewedShas && it.reviewedShas[k]) || ctx.plan.baseSha
        const beyond = ctx.decide(`${s}/observation-fix-${k}`, 'observation-fix', { short: s, cycle: off + k + 1, findings: outcome.fixObservations, base, worktree: item.worktree, diff: ownedDiffCommand(ctx.core, ctx.doc, s, ctx.result, ctx.prior(), base) })
        if (beyond === PENDING) return false
        if (beyond === BAD) {
          ctx.stop(s, 'observation-fix judgement invalid twice')
          return true
        }
        if (beyond.beyondFinding) {
          reviewedFixed = outcome.fixObservations
          continue
        }
      }
      const disp = ctx.decide(`${s}/dispositions`, 'dispositions', { short: s, findings, blocking, fixed })
      if (disp === PENDING) return false
      if (disp === BAD) {
        ctx.stop(s, 'dispositions judgement invalid twice')
        return true
      }
      const schema = ctx.answer(`${s}/schema`)
      const ocKey = keyOf(item, 'finding-dispositions')
      const oc = schemaNote(schema, ocKey)
      if (oc) {
        const w = writeConfirmation(ctx, `${s}/${ocKey}`, item.id, oc.role || 'review', disp, true, ocKey)
        if (w === PENDING) return false
        const we = firstError(w)
        if (we) {
          ctx.stop(s, `${ocKey} ${we.code}`)
          return true
        }
      }
      it.status = 'reviewed'
      it.reason = outcome.verdict
      return true
    }
    it.blocking = outcome.blocking
    reviewedFixed = null
    // The ruling replaces the judged class when onFail is stop: mechanical [<work seat>], ruling-needed or stop.
    let cls = outcome.class
    let reason = outcome.reason
    let fixBase = outcome.fixSeat || seats.entry
    if (onFail === 'stop' && ctx.read(ctx.file(`${s}/ruling-${k}`)) !== undefined) {
      // A folder that saved a ruling word before the fail became a decision keeps asking for the word.
      ctx.report(`${s}/report-fail-${k}`, 'decision', reportText(ctx, 'decision', { needs: `rule the review fail class of ${s} (cycle A${off + k + 1}): mechanical [seat], ruling-needed or stop` }))
      const ruling = ctx.ask(`${s}/ruling-${k}`, ['mechanical', 'ruling-needed', 'stop'])
      if (ruling === PENDING) return false
      if (ruling.word === 'stop') {
        ctx.stop(s, 'review fail stopped by ruling')
        return true
      }
      // A ruling that changes the judged class carries its own reason: the answer's words after the class word.
      if (ruling.word !== cls) {
        const words = String(ruling.text || '').trim().split(/\s+/).slice(1)
        if (words.length > 0 && seats.work.some((w) => w.toLowerCase() === words[0].toLowerCase())) words.shift()
        reason = words.join(' ') || `ruled ${ruling.word} by decision`
      }
      cls = ruling.word
      const seatWord = String(ruling.text.split(/\s+/)[1] || '').toLowerCase()
      fixBase = seats.work.find((w) => w.toLowerCase() === seatWord) || seats.entry
    } else if (onFail === 'stop') {
      const ruled = ruleReviewFail(ctx, item, k, off + k + 1, outcome, seats)
      if (ruled === PENDING) return false
      if (ruled.stop) {
        ctx.stop(s, ruled.stop)
        return true
      }
      cls = ruled.cls
      reason = ruled.reason
      fixBase = ruled.fixBase
    }
    const n = off + k + 1
    // Record 0025: the class, its reason and who rules the fix. A ruling-needed Fail is ruled by the planner seat the
    // item's type declares (dispatched as <planner>-a<n> even when the plan has no planner stage, as on an item resumed
    // in work), else by the orchestrator; a mechanical Fail needs no ruling beyond its class.
    const planner = seats.planner || declaredPlannerOf(dataOf(ctx.answer(`${s}/schema`)))
    recordReviewFail(ctx, item, { cycle: n, cls, reason, ruledBy: cls === 'ruling-needed' && planner ? planner : 'orchestrator' })
    if (cls === 'mechanical') {
      if (!fixSeat(ctx, item, fixBase, n, 'review', outcome.blocking)) return it.status === 'stopped'
    } else {
      const bases = [...(planner ? [planner] : []), ...seats.work]
      if (!planner) {
        // No planner seat (a story without one): the orchestrator rules the Fail and writes amendment A<n>, then the
        // fix seats run. No planner-a<n> seat is dispatched for an item that declares no planner.
        const amended = handOff(ctx, {
          report: `${s}/report-ruling-${k}`, wait: `${s}/amended-${k}`, accept: ['amended', 'stop'], stopWord: 'stop', step: 'amended', items: [s],
          needs: `the orchestrator rules fail A${n} of ${s} (no planner seat): write amendment A${n}, then answer amended`,
        })
        if (amended === PENDING) return false
        if (amended.word === 'stop') {
          ctx.stop(s, amended.bad ? 'ruling-needed fix cycle: orchestrator answer invalid twice' : 'ruling-needed fix cycle stopped by ruling')
          return true
        }
      }
      for (const b of bases) if (!fixSeat(ctx, item, b, n, 'review', undefined)) return it.status === 'stopped'
      const v = (ctx.pr.verify.items || []).find((x) => x.short === s) || {}
      // A shape the project lists as needing no orchestrator turn asks for no re-proof after the cycle.
      const noTurn = !!(v.redProof && v.redProof.shape && v.redProof.orchestratorTurn === false)
      if (!noTurn) {
        const rp = ctx.decide(`${s}/red-proof-a${n}`, 'red-proof', { baseSha: ctx.plan.baseSha, items: [{ short: s, worktree: item.worktree, shape: (v.redProof && v.redProof.shape) || null, commands: [] }] })
        if (rp === PENDING) return false
        if (rp === BAD || !rp.items[0].ok) {
          ctx.stop(s, `red-proof A${n} failed`)
          return true
        }
      }
    }
  }
  return true
}

/** The first review lane assign of every item still in review. -> true when none is waiting on an answer. */
function assignLanes(ctx, reviewing) {
  let waiting = false
  for (const it of reviewing) {
    if (ctx.item(it.short).status !== 'reviewing') continue
    const a = ctx.call(`${it.short}/assign-${laneOf(it)}-0`, assignCall(ctx, it, laneOf(it)), { kind: 'assign' })
    if (a === PENDING) waiting = true
    else assignedOk(ctx, it, a)
  }
  return !waiting
}

/** Step 5: hand-off, review wave or one reviewer per item; then Step 6. */
export function stage5(ctx) {
  const reviewing = ctx.plan.items.filter((it) => ctx.item(it.short).inReview)
  if (reviewing.length === 0) return true
  const review = (ctx.doc.meta && ctx.doc.meta.review) || {}
  if (review.mode === 'handoff') {
    // a review lane seat per item, then the project's own review step with the run open
    if (!assignLanes(ctx, reviewing)) return false
    const asked = reviewing.filter((i) => !(ctx.item(i.short).status === 'reviewed' && ctx.item(i.short).reason === NO_LANE))
    if (asked.length === 0) return true
    const out = ctx.decide('handoff', 'project-step', { step: review.step || review.skill || 'review', skill: review.skill || null, items: asked.map((i) => i.short) })
    if (out === PENDING) return false
    for (const it of reviewing) {
      const st = ctx.item(it.short)
      if (st.status !== 'reviewing') continue
      if (out === BAD) ctx.stop(it.short, 'hand-off judgement invalid twice')
      else {
        st.status = 'reviewed'
        st.reason = `hand-off ${out.outcome}`
      }
    }
    return true
  }
  let wave = null
  if (ctx.executor.workflow && ctx.plan.serverRunId && !ctx.pr.paused) {
    // The review-wave args read the items' schemas: the run's snapshot, else the schema answers step saved.
    let snapshot = ctx.read(`${ctx.runDir}/snapshot.json`)
    if (!snapshot) {
      const schemas = {}
      for (const it of reviewing) schemas[it.id] = dataOf(ctx.answer(`${it.short}/schema`))
      snapshot = { schemas, features: (ctx.plan.capabilities && ctx.plan.capabilities.features) || [], rulesServed: [] }
    }
    if (!assignLanes(ctx, reviewing)) return false
    const active = reviewing.filter((it) => ctx.item(it.short).status === 'reviewing')
    const path = ctx.file('review-wave')
    wave = ctx.read(path)
    if (wave === undefined) {
      if (active.length === 0) return true
      const args = reviewWaveArgs(ctx.core, ctx.doc, snapshot, ctx.result, active.map((i) => i.short), ctx.prior())
      for (const it of active) recordReviewedSha(ctx, it, 0)
      ctx.emit({ kind: 'workflow', name: 'task-orchestrator:review-wave', args, saveAs: path })
      return false
    }
  }
  let settled = true
  for (const it of reviewing) {
    if (ctx.item(it.short).status !== 'reviewing') continue
    if (!reviewItem(ctx, it, wave)) settled = false
  }
  // A settled item with a recorded Fail or a fix-cycle reseat gets its fix-cycle lines in its dispatch provenance while the run is open.
  for (const it of reviewing) {
    if (ctx.item(it.short).status === 'reviewing') continue
    const resItem = (ctx.result.items || []).find((r) => r.id === it.id)
    const fails = resItem && Array.isArray(resItem.reviewFails) ? resItem.reviewFails.length : 0
    const reseats = resItem && Array.isArray(resItem.reseats) ? resItem.reseats.length : 0
    if (fails === 0 && reseats === 0) continue
    if (!writeCycleProvenance(ctx, it)) settled = false
  }
  return settled
}
