// run-exec-lib.mjs — Method B scheduling ("next"), prompt rendering, envelope parsing/
// mapping, the declarations scan, post-run git verification, the notes audit, the provenance
// line, and the server-run ops the orchestrator sends (runOps, closeReason, advanceFollowUps) —
// over the SAME run plan Method A (workflows/implement-wave.js) runs.
//
// Pure except EXEC_COMMANDS' handlers, which call the injected `io` (readInput/readText/
// writeOut/fail/exit/git/loadCore) rather than fs/process/git directly — this file itself
// never references those globals. Every function below takes the loaded core
// (scripts/lib/wave-core.mjs) as an injected first parameter where it needs core behaviour;
// pure helpers (validateAgainst, scanReport's word list, verify, notesAudit, provenance,
// closeReason, advanceFollowUps) take no core because they don't call into the @core-begin region.
//
// No function here renders a seat token or a run token: the orchestrator holds them,
// writes seat tokens to the token files runOps names, and adds the right token as the top-level
// seatToken of each call it sends. The stage-result handler reads the run's token files solely
// to redact them (with any seatToken/orchestratorToken/coordinatorToken key) from the state it prints; nothing
// renders them.

import { extractLastBalancedJson } from './ralph-lib.mjs'
import { formatProvenance, formatExtraSeats, parseExtraSeats, formatReviewFail, FIX_CYCLE_SEAT_RE } from './provenance-lib.mjs'
import { sumUsage, transcriptMeters } from './lib/meters.mjs'
import { formatCoordinatorReport, REPORT_EVENTS } from './lib/coordinator-report.mjs'
// The dispatch policy and the seat rule table are the files read outside io: reseat escalates a fix cycle's
// effort with the policy; the review prompt and review-wave args take the reviewer's keys from the table.
import { escalate, ceilingReached, loadPolicy } from './lib/dispatch-policy.mjs'
import { selectPostRunSteps, POST_RUN_WHEN, laneSeatOf, resolveDispatch, ORCHESTRATOR_NOTES_FEATURE, appliesToMatch } from './run-planner-lib.mjs'
import { loadSeatRules, promptKeysFor, seatProtocolFor } from '../hooks/lib/seat-rules.mjs'
import { hasSeatLine, subjectTag } from '../hooks/lib/parsed-formats.mjs'
import { purposeKey } from '../hooks/lib/note-purpose.mjs'

export const STATE_CONTRACT = 'run-wave/state-v1'

/** Same behaviour-word list as implement-wave.js's scanDeclarations (kept in sync by hand). */
export const SCAN_WORDS = ['returns', 'throws', 'falls back', 'catches', 'calls', 'if', 'when', 'otherwise', 'instead']

// ---------------------------------------------------------------------------------------
// Path normalization (duplicated from implement-wave.js's normalizePath — verify(doc, result,
// gitFacts) is frozen without a core parameter, so it cannot reach core.normalizePath; this
// is the same trivial, pure algorithm).
// ---------------------------------------------------------------------------------------
function normalizePath(p) {
  let s = String(p).replace(/\\/g, '/')
  if (s.slice(0, 2) === './') s = s.slice(2)
  const m = /^([a-zA-Z]):\//.exec(s)
  if (m) s = m[1].toLowerCase() + s.slice(1)
  return s
}

// ---------------------------------------------------------------------------------------
// Ownership matching (verify): root-relative normalization, directory and glob ownership.
// ---------------------------------------------------------------------------------------

const HEX_SHA_RE = /^[0-9a-f]{7,40}$/

/**
 * relativizePath(p, roots) -> canonical repo-relative POSIX path ('' = the whole worktree).
 * Canonicalization (applied to p and to every root):
 *   1. every '\' becomes '/';
 *   2. an absolute prefix is kept ('/' or a drive 'x:/'); the remainder is split on '/', empty
 *      segments (from '//' runs, leading/trailing '/') and '.' segments are dropped, and '..'
 *      segments are kept verbatim (never resolved); the pieces are rejoined with '/';
 *   3. a drive letter is lowercased (normalizePath).
 *   So '.', './', './/' and '' -> ''; 'src/.' -> 'src'; 'src/./x.js' and 'src//x.js' ->
 *   'src/x.js'; '././x' -> 'x'; '//h/s/x' -> '/h/s/x'; 'src/../x' is unchanged; the filesystem
 *   roots '/' and 'x:/' stay '/' and 'x:/' (absolute, never '' or 'x:').
 * Root stripping: falsy roots and roots that canonicalize to '' or to a filesystem root ('/' or
 * 'x:/') are ignored. Roots are tried longest first; the comparison is case-insensitive when the
 * canonical path is a drive-letter path, exact otherwise. A path equal to a root returns ''; a
 * path under a root ('<root>/...') returns the remainder after '<root>/'. The first match wins.
 * A path under no root is returned in canonical form (an absolute path stays absolute, so callers
 * treat it as unrooted).
 * Duplicated from implement-wave.js's core relativizePath (verify has no core parameter); a
 * parity test pins the two copies together.
 */
export function relativizePath(p, roots) {
  const canon = (x) => {
    const t = String(x).replace(/\\/g, '/')
    const m = /^[a-zA-Z]:\//.exec(t) || /^\//.exec(t)
    const prefix = m ? m[0] : ''
    const segs = t.slice(prefix.length).split('/').filter((g) => g !== '' && g !== '.')
    return normalizePath(prefix + segs.join('/'))
  }
  const s = canon(p)
  const normRoots = (roots || [])
    .filter((r) => r)
    .map(canon)
    .filter((r) => r && !r.endsWith('/'))
    .sort((a, b) => b.length - a.length)
  const drive = /^[a-z]:\//i.test(s)
  const fold = (x) => (drive ? x.toLowerCase() : x)
  for (const r of normRoots) {
    const fs = fold(s)
    const fr = fold(r)
    if (fs === fr) return ''
    if (fs.startsWith(fr + '/')) return s.slice(r.length + 1)
  }
  return s
}

function isGlob(entry) {
  return entry.includes('*') || entry.includes('?')
}

/** The roots an item's declared paths are relativized against: its worktree, then args.repoRoot. */
function itemRootsOf(plan, item) {
  return [item && item.worktree, plan && plan.repoRoot].filter((r) => typeof r === 'string' && r)
}

/** Empty, still absolute, or containing a '..' segment: not a repo-relative location. */
function isUnrooted(rel) {
  return !rel || /^\//.test(rel) || /^[a-z]:\//i.test(rel) || rel.split('/').includes('..')
}

/** Double-quotes a pathspec for a POSIX shell, escaping the characters still live inside quotes. */
function shellQuote(s) {
  return '"' + s.replace(/(["\\$`])/g, '\\$1') + '"'
}

/** globToRegExp: '**' = any number of segments, '*' = within one segment, '?' = one non-'/' char. */
function globToRegExp(glob) {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        i++
        if (glob[i + 1] === '/') {
          i++
          re += '(?:.*/)?'
        } else {
          re += '.*'
        }
      } else {
        re += '[^/]*'
      }
    } else if (ch === '?') {
      re += '[^/]'
    } else {
      re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
  }
  return new RegExp(`^${re}$`)
}

/** makeOwner(entries, roots) -> {exact:Set, owns(f), ownsExact(f)}; entries are raw declared paths. */
function makeOwner(entries, roots) {
  const exact = new Set()
  const globs = []
  for (const raw of entries) {
    const e = relativizePath(raw, roots)
    if (!e) continue
    if (isGlob(e)) globs.push(globToRegExp(e))
    else exact.add(e)
  }
  return {
    exact,
    ownsExact: (f) => exact.has(f),
    owns(f) {
      if (exact.has(f)) return true
      for (const d of exact) if (f.startsWith(d + '/')) return true
      return globs.some((g) => g.test(f))
    },
  }
}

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
// Plan resolution
// ---------------------------------------------------------------------------------------

/**
 * resolvePlan(core, doc) -> {plan, preflight}.
 * plan = core.normalizeArgs(doc.args).plan; throws 'invalid args: <reason>' on failure — the
 * schema-level reasons normalizeArgs returns already carry that prefix, and the run-level
 * guard reasons (e.g. 'server lacks seats; …', 'seat entry requires phase0Hooks') do not, so
 * it is added here when missing, per Appendix D.
 */
export function resolvePlan(core, doc) {
  const normalized = core.normalizeArgs(doc.args)
  if (!normalized.ok) {
    const reason = normalized.reason && normalized.reason.startsWith('invalid args:')
      ? normalized.reason
      : `invalid args: ${normalized.reason}`
    throw new Error(reason)
  }
  const preflight = core.preflight(normalized.plan)
  return { plan: normalized.plan, preflight }
}

export function findItem(plan, idOrShort) {
  const found = plan.items.find((it) => it.id === idOrShort || it.short === idOrShort)
  if (!found) throw new Error(`unknown item ${idOrShort}`)
  return found
}

export function findStage(item, seat) {
  const stage = item.stages.find((s) => s.seat === seat)
  if (!stage) throw new Error(`unknown seat ${seat} for ${item.short}`)
  return stage
}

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
 * cascade-deferred) must be visible to LATER items in the same next() call — otherwise a
 * dependent of a same-pass deferral only ever sees 'waiting', and the run can never reach
 * complete:true. Runs to a fixpoint since a chain (A->B->C) can cascade more than one hop.
 * A blocker's failure point is "at or before the milestone" either when a real per-stage
 * entry up to and including the milestone is stopped/deferred, the blocker was
 * preflight-refused, or the blocker is ITSELF cascade-deferred this pass (which, by
 * construction, only ever happens before its own stage 0 runs — i.e. always before any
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
    // cascadeDeferrals above (this item would be in `cascade`, handled by the branch above) —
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

/**
 * reseat(core, doc, result, idOrShort, seat, opts) ->
 *   {ok:true, prompt, seat, baseSeat, cycle, step, cause, effort, ceilingReached, tokenFile, result}
 *   | {ok:false, error}.
 * seat = '<stageSeat>-a<n>' (n >= 1, no leading zero; the base must be a non-reviewer stage seat
 * of the item). opts.cause is required, one of RESEAT_CAUSES. cycle is the amendment index A<n> (the
 * seat suffix). step = 1 + the earlier ledger rows of the same base seat (lower cycle, another seat
 * id) whose cause is review or test; an old row without a cause counts. effort: for cause review|test
 * on an implementer or test-author base, escalate(base effort, step) (capped at the policy ceiling);
 * otherwise the base effort. The base effort is the base stage's dispatch.effort, else its policy class
 * effort. ceilingReached is true when an escalating cycle runs at the ceiling (a further failure goes
 * to the decision path). A replay of a recorded seat returns the row's recorded effort and step. The
 * prompt is core.seatPrompt over a clone of the base stage renamed to `seat` with enters:false, outs
 * from the result item's outputs (keyed by base seat), plus a FIX CYCLE line (ending with a
 * rewrite-in-full instruction for each of implementation-notes and test-manifest the base stage owns,
 * then a limit sentence for each key the line names that the base stage's noteLimits carries),
 * CEILING_STOP_LINE when an escalated cycle runs at the policy escalation ceiling, and the Method B
 * addendum on Method B plans. opts.findings (string[], cause review only) is the mechanical class: the
 * line's ruling clause becomes "work only blocking findings <ids> in the item's review register", so no
 * amending planner runs. opts.carryIns (string[], cause carry-in on a planner-v1 base only) names carry-in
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
  const baseSeat = m[1]
  const cycle = Number(m[2])
  const { plan } = resolvePlan(core, doc)
  let item
  try {
    item = findItem(plan, idOrShort)
  } catch (e) {
    throw new Error(`invalid args: ${e.message}`)
  }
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

  const outs = Object.assign({}, resItem.outputs || {})
  const declStage = item.stages.find((s) => s.output === 'declarations-v1')
  if (opts.declarations !== undefined && opts.declarations !== null) {
    if (baseStage.output !== 'independent-author-v1') {
      throw new Error('invalid args: --declarations is valid only for a test-author base seat')
    }
    if (!declStage) {
      throw new Error('invalid args: --declarations is only valid for a test-author base with a declarations stage')
    }
    if (!isAbsentDeclaration(opts.declarations)) {
      outs[declStage.seat] = Object.assign({}, outs[declStage.seat] || {}, { declarations: opts.declarations })
    }
  }
  if (baseStage.output === 'independent-author-v1' && declStage) {
    const d = outs[declStage.seat]
    if (!d || isAbsentDeclaration(d.declarations)) {
      return { ok: false, error: `missingDeclaration: ${seat} has no declarations` }
    }
  }

  const stage = Object.assign({}, baseStage, { seat, enters: false })
  // Served path: the reseat never enters, so it loses start and takes the in-phase (or read-only) protocol.
  if (Array.isArray(baseStage.transitions)) stage.transitions = baseStage.transitions.filter((t) => t !== 'start')
  if (typeof baseStage.protocol === 'string') {
    const reseatProtocol = seatProtocolFor(loadSeatRules(), { enters: false, writes: Boolean(baseStage.writes) })
    if (reseatProtocol) stage.protocol = reseatProtocol
  }
  // The server knows only the base seat: the fix cycle reads the base seat's token file.
  const tokenFile = core.seatTokenFile(plan, item, baseStage)
  const promptPlan = tokenFile ? Object.assign({}, plan, { serverRunId: null }) : plan
  const promptItem = carryIns
    ? Object.assign({}, item, {
      carryIns: [...(item.carryIns || []), ...carryIns.filter((k) => !(item.carryIns || []).includes(k))],
    })
    : item
  let text = core.seatPrompt(promptPlan, promptItem, stage, outs, siblingsFromResult(plan, item, result))
  if (tokenFile) text = withRunsWriteTool(text, plan) + `\n${reseatTokenPart(plan, baseStage, tokenFile)}`
  const rulingsKey = purposeKey(item.notePurposes, 'fix-cycle-rulings')
  const hasAmendmentsNote = (item.stages || []).some((st) => Array.isArray(st.notes) && st.notes.includes(rulingsKey))
  const rewriteSentence = noteRewriteSentence(baseStage)
  // Only a writing seat commits; a read-only base gets the ruling clause alone.
  const commitSentence = baseStage.writes
    ? ' Commit your owned paths as soon as each fix is done (git commit --only -- <paths>) and revert only your own paths, never the whole tree.'
    : ''
  const ownedRewrites = ['implementation-notes', 'test-manifest']
    .filter((k) => Array.isArray(baseStage.notes) && baseStage.notes.includes(k))
  let rulingClause
  let namedKeys
  if (findings) {
    rulingClause = `work only blocking findings ${findings.join(', ')} in the item's review register.`
    namedKeys = ownedRewrites
  } else if (carryIns) {
    const keyList = carryIns.join(', ')
    const ownsRecord = Array.isArray(baseStage.notes) && baseStage.notes.includes(purposeKey(item.notePurposes, 'carry-in-dispositions'))
    if (hasAmendmentsNote) {
      rulingClause = `write ruling A${cycle} in the item's ${rulingsKey} note for carry-in notes ${keyList}, and work only that ruling.`
      namedKeys = [rulingsKey, ...ownedRewrites]
    } else {
      rulingClause = `write section "## Amendment A${cycle}" of the item's planning note for carry-in notes ${keyList}, and work only that section.`
      namedKeys = ownedRewrites
    }
    if (!ownsRecord) {
      rulingClause += hasAmendmentsNote
        ? ' Put the carry-in dispositions in that ruling, never in the frozen planning note.'
        : ' Put the carry-in dispositions in that section, never in the frozen planning note.'
    }
  } else if (hasAmendmentsNote) {
    rulingClause = `work only ruling A${cycle} in the item's ${rulingsKey} note and the blocking findings it cites.`
    namedKeys = [rulingsKey, ...ownedRewrites]
  } else {
    rulingClause = `work only section "## Amendment A${cycle}" of the item's planning note and the blocking findings it cites.`
    namedKeys = ownedRewrites
  }
  text += `\nFIX CYCLE A${cycle}: ${rulingClause}${commitSentence}${rewriteSentence}${noteLimitSentences(baseStage, namedKeys)}`

  const out = JSON.parse(JSON.stringify(result))
  const outItem = out.items.find((r) => r.id === item.id)
  const ledger = Array.isArray(outItem.reseats) ? outItem.reseats : []
  let entry = ledger.find((e) => e.seat === seat)

  // The base seat's declared dispatch (decision 0024): the planner refuses a seat with no effort, so a plan stage
  // without one is a malformed plan, never a reason to fall back to a class chosen by the seat's name.
  const baseEffort = baseStage.dispatch && baseStage.dispatch.effort
  if (!baseEffort) throw new Error(`invalid args: base seat ${baseSeat} has no dispatch effort`)
  const escalates = ESCALATING_CAUSES.has(cause) && ESCALATING_OUTPUTS.has(baseStage.output)
  // A replay returns what the row recorded; a new row (or an old row lacking step) computes it.
  const step = entry && Number.isInteger(entry.step) && entry.step >= 1
    ? entry.step
    : escalationStep(ledger, seat, baseSeat, cycle)
  const computedEffort = escalates ? escalate(baseEffort, step, opts.policyPath) : baseEffort
  const effort = entry && entry.effort ? entry.effort : computedEffort
  const atCeiling = escalates ? ceilingReached(baseEffort, step, opts.policyPath) : false
  if (escalates && effort === loadPolicy(opts.policyPath).escalation.ceiling) text += `\n${CEILING_STOP_LINE}`
  if (isMethodB(doc)) text += `\n${methodBReturn(core, plan, stage)}`

  const baseDispatch = baseStage.dispatch && baseStage.dispatch.model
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
 * hits.length === core.scanDeclarations(text).stripped.length by construction (same word
 * list, same 'runtime call order:' exemption; one hit recorded per stripped line).
 */
export function scanReport(core, text) {
  const lines = String(text).split('\n')
  const hits = []
  lines.forEach((line, idx) => {
    if (line.trim().toLowerCase().startsWith('runtime call order:')) return
    for (const w of SCAN_WORDS) {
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
 * this pass (e.g. an in-run blocker failure or an overlap deferral it never got to start) —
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
        // carries them nested under commits — accept either.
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
// Post-run verification (pure gitFacts + no core — frozen without a core parameter)
// ---------------------------------------------------------------------------------------

function outputForStageId(resultItem, argItem, outputId) {
  const stage = argItem.stages.find((s) => s.output === outputId)
  if (!stage) return null
  return resultItem.outputs ? resultItem.outputs[stage.seat] : undefined
}

/**
 * plannerOutputFor(resultItem, argItem, priorResult) -> the item's planner-v1 output or null.
 * A planner-v1 stage in this plan wins, even when its output is missing. Without one (a re-plan of
 * a retried item) an earlier run's result is read: priorResult is a raw implement-wave/result-v1
 * (the same-id item, outputs by seat) or run-wave/state-v1 (keys '<short>:<seat>'); a candidate is
 * an output of a done stage that carries a mainFiles array. Exactly one candidate is used; none or
 * several give null, and any other document gives null.
 */
function plannerOutputFor(resultItem, argItem, priorResult) {
  if (argItem.stages.some((s) => s.output === 'planner-v1')) return outputForStageId(resultItem, argItem, 'planner-v1')
  if (!priorResult || typeof priorResult !== 'object') return null
  const hasMainFiles = (o) => !!o && typeof o === 'object' && Array.isArray(o.mainFiles)
  const found = []
  if (priorResult.contract === 'implement-wave/result-v1') {
    const prior = (priorResult.items || []).find((r) => r && r.id === argItem.id)
    for (const st of (prior && prior.stages) || []) {
      const out = prior.outputs ? prior.outputs[st.seat] : undefined
      if (st.status === 'done' && hasMainFiles(out)) found.push(out)
    }
  } else if (priorResult.contract === STATE_CONTRACT) {
    const prefix = `${argItem.short}:`
    for (const key of Object.keys(priorResult.stages || {})) {
      if (!key.startsWith(prefix)) continue
      const out = priorResult.outs ? priorResult.outs[key] : undefined
      if (priorResult.stages[key] && priorResult.stages[key].status === 'done' && hasMainFiles(out)) found.push(out)
    }
  }
  return found.length === 1 ? found[0] : null
}

/**
 * discoverPriorResult(io, runDir, doc) -> a run-wave/state-v1 document carrying the planner outputs of
 * the plan items that have no planner-v1 stage, taken from the sibling run folders of runDir (the
 * folders of earlier runs under the same parent), or undefined when none is found. A sibling's
 * result.json and state.json each count as one earlier document (plannerOutputFor: exactly one done
 * stage with mainFiles); an item that more than one sibling answers for is left out, so it still fails
 * closed. Callers use it only when no --prior-result was given.
 */
export function discoverPriorResult(io, runDir, doc) {
  const items = ((doc && doc.args && doc.args.items) || []).filter((it) => !it.stages.some((s) => s.output === 'planner-v1'))
  if (!items.length || typeof io.listDir !== 'function') return undefined
  const norm = String(runDir).replace(/\\/g, '/').replace(/\/+$/, '')
  const cut = norm.lastIndexOf('/')
  if (cut < 1) return undefined
  const parent = norm.slice(0, cut)
  const own = norm.slice(cut + 1)
  const docs = []
  for (const name of io.listDir(parent) || []) {
    if (name === own) continue
    for (const file of ['result.json', 'state.json']) {
      let parsed
      try {
        parsed = JSON.parse(String(io.readText(`${parent}/${name}/${file}`) || '').replace(/^﻿/, ''))
      } catch {
        continue
      }
      if (parsed && typeof parsed === 'object') docs.push(parsed)
    }
  }
  const stages = {}
  const outs = {}
  for (const item of items) {
    // one run holds the same output in both its files, so identical outputs count once
    const byText = new Map()
    for (const d of docs) {
      const out = plannerOutputFor({ stages: [], outputs: {} }, item, d)
      if (out) byText.set(JSON.stringify(out), out)
    }
    const found = [...byText.values()]
    if (found.length !== 1) continue
    const key = `${item.short}:planner`
    stages[key] = { status: 'done' }
    outs[key] = found[0]
  }
  return Object.keys(outs).length ? { contract: STATE_CONTRACT, stages, outs } : undefined
}

/**
 * parseGitLog(text) -> [{sha, subject, body, files:[]}] oldest-first.
 * Parses `git -c core.quotepath=false log --reverse --topo-order --format=%H%x1f%s%x1f%b%x1e --name-only <range>`
 * output (a path git still C-quotes, one holding '"', '\', a tab or a newline, stays quoted). --name-only prints each commit's changed-file list AFTER that commit's format
 * block, so splitting on the record separator (\x1e) alone puts commit N's file list at the
 * START of the (N+1)-th chunk, ahead of commit N+1's own %H%x1f header — attributing files to
 * the wrong commit if read naively. \x1f (unit separator) cannot occur in a real subject/body/
 * path, so the FIRST '<40 lowercase hex>\x1f' match in a chunk unambiguously locates the next
 * commit's header; everything before it in that chunk is the PRIOR commit's file list.
 */
export function parseGitLog(text) {
  if (!text) return []
  const HEADER_RE = /([0-9a-f]{40})\x1f([^\x1f]*)\x1f([\s\S]*)/
  const records = String(text).split('\x1e')
  const commits = []

  const attachFiles = (commit, filesText) => {
    if (!commit || !filesText) return
    const files = filesText.split('\n').map((s) => s.trim()).filter(Boolean)
    if (files.length > 0) commit.files = commit.files.concat(files)
  }

  for (let i = 0; i < records.length; i++) {
    const record = records[i]
    if (i === 0) {
      const m = HEADER_RE.exec(record)
      if (m) commits.push({ sha: m[1], subject: m[2], body: m[3], files: [] })
      continue
    }
    const m = HEADER_RE.exec(record)
    if (m) {
      const filesText = record.slice(0, m.index)
      attachFiles(commits[commits.length - 1], filesText)
      commits.push({ sha: m[1], subject: m[2], body: m[3], files: [] })
    } else {
      // Trailing record: no embedded header (end of the range) — the whole thing is the LAST
      // parsed commit's file list.
      attachFiles(commits[commits.length - 1], record)
    }
  }

  return commits
}

// hasSeatLine is defined in hooks/lib/parsed-formats.mjs; re-exported here for its importers.
export { hasSeatLine }

/**
 * attributeCommits(itemCommits, writingStages) -> Map<seat, {commits, indices}>.
 * itemCommits is this item's commits, oldest-first; writingStages is argItem.stages filtered
 * to stage.writes, in stage order, each `{seat, commits:{pre,post}}` (post resolved via
 * gitFacts; missing/unresolved post -> that stage gets an empty range here — the "missing sha"
 * finding is raised separately). Attribution order (frozen, B2'):
 *   (1) TRAILER: a commit whose body has a Seat line for one of writingStages' seats
 *       (hasSeatLine: one line exactly `Seat: <seat>`, optionally `-a<n>`, n >= 1 with no
 *       leading zero, then only spaces, tabs or a carriage return) belongs to that seat's
 *       stage, regardless of position. This is a pure, position-
 *       independent scan — a commit whose trailer names a stage that structurally falls
 *       earlier or later than its neighbours is still attributed by the trailer text, which
 *       is exactly what lets the pre-existing "test-author commit <sha7> precedes
 *       implementer" check (verify(), below) fire instead of a false ownership finding: the
 *       trailer still says which seat wrote it, so ownership is correct even when the ORDER
 *       is wrong.
 *   (2) POSITIONAL (only for commits rule 1 did not already claim for ANY seat): every commit
 *       in `(preIdx, postIdx]` when this stage's `pre` resolves to a real commit in
 *       itemCommits (the normal case — it equals the prior writing stage's real `post`); else
 *       `[firstUnattributed, postIdx]`, where `firstUnattributed` is one past the highest
 *       index any EARLIER-processed writing stage claimed (0 for the first writing stage) —
 *       this is what correctly sweeps MULTIPLE untrailed/mistrailed commits made by the first
 *       writing stage before its own `pre` (the wave's baseSha, excluded from a `baseSha..HEAD`
 *       log) into that stage, rather than attributing only its final `post` commit.
 *   (3) The stage's returned `commits` is the union of (1) and (2), sorted by position;
 *       ownership/trailer-presence checks in verify() run over that union.
 */
function attributeCommits(itemCommits, writingStages) {
  const seatSet = new Set(writingStages.map((s) => s.seat))
  const trailerSeatByIdx = new Map()
  itemCommits.forEach((c, idx) => {
    for (const seat of seatSet) {
      if (hasSeatLine(c.body, seat)) {
        trailerSeatByIdx.set(idx, seat)
        break
      }
    }
  })

  const attributedIdx = new Set()
  const rangeBySeat = new Map()
  let firstUnattributed = 0

  for (const stage of writingStages) {
    const post = stage.post
    if (!post) {
      rangeBySeat.set(stage.seat, { commits: [], indices: [] })
      continue
    }
    const postIdx = itemCommits.findIndex((c) => c.sha === post)
    if (postIdx === -1) {
      rangeBySeat.set(stage.seat, { commits: [], indices: [] })
      continue
    }

    let startIdx
    if (stage.pre) {
      const preIdx = itemCommits.findIndex((c) => c.sha === stage.pre)
      startIdx = preIdx !== -1 ? preIdx + 1 : firstUnattributed
    } else {
      startIdx = firstUnattributed
    }

    const idxSet = new Set()
    for (let i = 0; i < itemCommits.length; i++) {
      if (trailerSeatByIdx.get(i) === stage.seat) idxSet.add(i)
    }
    for (let i = startIdx; i <= postIdx; i++) {
      if (attributedIdx.has(i)) continue
      const trailerSeat = trailerSeatByIdx.get(i)
      if (trailerSeat !== undefined && trailerSeat !== stage.seat) continue
      idxSet.add(i)
    }

    const indices = Array.from(idxSet).sort((a, b) => a - b)
    for (const i of indices) attributedIdx.add(i)
    if (postIdx + 1 > firstUnattributed) firstUnattributed = postIdx + 1

    rangeBySeat.set(stage.seat, { commits: indices.map((i) => itemCommits[i]), indices })
  }

  return rangeBySeat
}

const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'ico', 'jar', 'zip', 'gz', 'pdf', 'woff', 'woff2', 'ttf', 'class', 'db', 'sqlite',
])

// Double-encoded (mojibake) markers, written as \u escapes so this source stays ASCII.
const DOUBLE_ENCODED_PATTERNS = [
  /\u00C3\u00A2\u00E2\u201A\u00AC/, // triple encoding
  /\u00E2\u20AC/, // UTF-8 punctuation read as cp1252 (em dash, quotes, ellipsis)
  /\u00C2[\u0080-\u00BF]/, // UTF-8 Latin-1 supplement read as cp1252 (nbsp, section sign)
]

/**
 * scanTextEncoding(path, bytes) -> [{line, kind}]. kind is 'non-utf8' (a line that is not valid
 * UTF-8) or 'double-encoded' (a valid line carrying mojibake markers); lines are 1-based, at most
 * one entry per line (the first kind wins). A binary file (extension in BINARY_EXTENSIONS,
 * case-insensitive, or a NUL byte in the first 8000 bytes) and null or empty bytes are skipped.
 */
export function scanTextEncoding(path, bytes) {
  if (!bytes || bytes.length === 0) return []
  const ext = /\.([^./\\]+)$/.exec(String(path || ''))
  if (ext && BINARY_EXTENSIONS.has(ext[1].toLowerCase())) return []
  const head = bytes.length > 8000 ? bytes.subarray(0, 8000) : bytes
  if (head.indexOf(0) !== -1) return []
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const hits = []
  const scanLine = (text, line) => {
    if (DOUBLE_ENCODED_PATTERNS.some((re) => re.test(text))) hits.push({ line, kind: 'double-encoded' })
  }
  let whole = null
  try {
    whole = decoder.decode(bytes)
  } catch {
    whole = null
  }
  if (whole !== null) {
    whole.split('\n').forEach((text, i) => scanLine(text, i + 1))
    return hits
  }
  let start = 0
  let line = 1
  for (let i = 0; i <= bytes.length; i++) {
    if (i < bytes.length && bytes[i] !== 0x0a) continue
    const chunk = bytes.subarray(start, i)
    let text = null
    try {
      text = decoder.decode(chunk)
    } catch {
      text = null
    }
    if (text === null) hits.push({ line, kind: 'non-utf8' })
    else scanLine(text, line)
    start = i + 1
    line++
  }
  return hits
}

/**
 * verify(doc, result, gitFacts) -> {ok, items:[{id, short, status, ok, findings, redProof}], warnings}.
 * gitFacts = {exists:{[sha]:bool}, commits:[{sha, subject, body, files[]}], roots?:{[worktree]:string[]},
 * resolved?:{[worktree]:{[ref]:sha|null}}} oldest-first (roots/resolved are optional git facts). A
 * commit belongs to an item by the '[<short>]' tag in its subject; untagged -> a run-level
 * warning. Findings: missing sha, missing Seat trailer, unowned files written by the
 * implementer/test-author, a file the writer covers only by directory/glob that another item's
 * directory/glob also covers ('<who> wrote <f> also covered by item <short>'), test-author
 * committing before the implementer's last commit, a 'reseat <seat> pre <sha7> not in run history'
 * finding for a reseat ledger `pre` that is not in the run's item history. Fix-cycle boundary: the
 * test-author-before-implementer order is judged only over item commits at or before the earliest
 * reseat ledger `pre` (the ledger `pre` is trusted as recorded). Optional gitFacts.blobs =
 * {[worktree]:{[path]:Uint8Array|null}} (keyed by the commit file path as git printed it) adds one
 * '<file>:<line> non-UTF-8 or double-encoded text' finding per scanTextEncoding hit over the files
 * of the item's tagged commits (a null blob is skipped; absent blobs means no check).
 * A commit carries its Seat trailer when hasSeatLine(body, seat) holds (an exact line, see there).
 * On an item with planner-v1 output: a planner `sweep` entry with disposed < hits is the finding
 * 'planner sweep <kind> "<grep cut to 60 characters>" disposed <d> of <h>'; a sweep that is not an
 * array is the warning '<short> planner sweep not reported' (`[]` is reported); each `unowned`
 * file of an entry is the warning '<short> docs sweep unowned <file>'. When the planner's
 * testPlanScenarios and the independent-author-v1 output's manifestScenarios are both arrays, each
 * distinct plan id absent from the manifest (exact compare, plan order) is the finding
 * 'test-manifest misses plan scenario <id>'; manifest ids absent from the plan are ignored.
 * Optional priorResult (a raw earlier result-v1 or state-v1) supplies the planner output of an item
 * whose plan has no planner-v1 stage, see plannerOutputFor.
 * An item the plan marks noPlannerSeat (its type declares no planner seat) and with no planner output has no
 * declared files: no write is reported unowned, and the warning
 * '<short> no planner seat: file ownership not checked' says so. A write to a file another item declares exactly
 * is still a finding.
 * Each item's `redProof` is the budget redProofBudget builds. Its commands are the project's
 * `orchestrator`-seat verify entries, less each entry whose appliesTo matches no file of the item's
 * tagged commits (relativized; an entry without appliesTo is always kept).
 */
export function verify(doc, result, gitFacts, priorResult) {
  const project = (doc.args && doc.args.project) || {}
  const warnings = []
  const commitsByShort = new Map()

  for (const c of (gitFacts && gitFacts.commits) || []) {
    const short = subjectTag(c.subject)
    if (!short) {
      warnings.push(`untagged commit ${c.sha.slice(0, 7)}`)
      continue
    }
    if (!commitsByShort.has(short)) commitsByShort.set(short, [])
    commitsByShort.get(short).push(c)
  }

  const resultByItemId = new Map((result.items || []).map((r) => [r.id, r]))
  const rootsFor = (argItem) => {
    const r = gitFacts && gitFacts.roots && gitFacts.roots[argItem.worktree]
    return Array.isArray(r) && r.length > 0 ? r : [argItem.worktree]
  }
  const declaredBy = (argItem) => {
    const resItem = resultByItemId.get(argItem.id) || { stages: [], outputs: {} }
    const out = plannerOutputFor(resItem, argItem, priorResult)
    return {
      plannerOut: out,
      main: (out && out.mainFiles) || [],
      docs: (out && out.docFiles) || [],
      tests: (out && out.testFiles) || [],
      edits: ((out && out.existingTestEdits) || []).map((e) => e.file),
    }
  }
  // Cross-item precedence: exact (non-glob) declarations by every item with planner output.
  const exactDeclarers = new Map() // normalized path -> [{id, short}]
  // D6: every item's full declared set, for pattern-vs-pattern (directory/glob) coverage.
  const patternOwners = [] // [{id, short, owner}]
  for (const other of doc.args.items) {
    const d = declaredBy(other)
    if (!d.plannerOut) continue
    const roots = rootsFor(other)
    patternOwners.push({ id: other.id, short: other.short, owner: makeOwner([...d.main, ...d.docs, ...d.tests, ...d.edits], roots) })
    for (const raw of [...d.main, ...d.docs, ...d.tests, ...d.edits]) {
      const e = relativizePath(raw, roots)
      if (!e || isGlob(e)) continue
      if (!exactDeclarers.has(e)) exactDeclarers.set(e, [])
      exactDeclarers.get(e).push({ id: other.id, short: other.short })
    }
  }
  const items = doc.args.items.map((argItem) => {
    const resItem = resultByItemId.get(argItem.id) || { stages: [], outputs: {} }
    const findings = []
    const itemCommits = commitsByShort.get(argItem.short) || []
    const roots = rootsFor(argItem)

    const declared = declaredBy(argItem)
    const plannerOut = declared.plannerOut
    // No planner seat in the type means no declaration to hold a write against; a stage merely absent from this
    // plan (a resumed or retried item) still fails closed.
    const ownershipUnchecked = !plannerOut && argItem.noPlannerSeat === true
    if (ownershipUnchecked && itemCommits.length > 0) warnings.push(`${argItem.short} no planner seat: file ownership not checked`)

    // D5: with no independent-author-v1 stage on this item, the implementer's owned set widens to
    // include the planner's testFiles/existingTestEdits — those tests are "unowned" by anyone
    // else, so the implementer writing them is not a foreign-file finding.
    const hasIndependentAuthorStage = argItem.stages.some((s) => s.output === 'independent-author-v1')
    const implOwner = makeOwner(
      [...declared.main, ...declared.docs, ...(hasIndependentAuthorStage ? [] : [...declared.tests, ...declared.edits])],
      roots
    )
    const authorOwner = makeOwner([...declared.tests, ...declared.edits], roots)
    const foreignOwner = (f, ownExactOwner) => {
      if (ownExactOwner.ownsExact(f)) return null
      const hit = (exactDeclarers.get(f) || []).find((o) => o.id !== argItem.id)
      return hit ? hit.short : null
    }
    // D6: the writer covers f only through a directory or glob, and another item's directory or
    // glob covers it too (two items' exact declarations of one file are serialized by locks instead).
    const patternCoOwner = (f, owner) => {
      if (owner.ownsExact(f) || !owner.owns(f)) return null
      const hit = patternOwners.find((o) => o.id !== argItem.id && !o.owner.ownsExact(f) && o.owner.owns(f))
      return hit ? hit.short : null
    }

    // Missing-sha check first (independent of attribution) over every declared stage. Symbolic
    // refs are replaced by their resolved SHA (gitFacts.resolved) and recorded in resolvedRefs.
    const resolvedRefs = []
    const resolvedMap = (gitFacts && gitFacts.resolved && gitFacts.resolved[argItem.worktree]) || {}
    const writingStages = []
    for (const stage of argItem.stages) {
      const stageRes = (resItem.stages || []).find((s) => s.seat === stage.seat)
      if (!stageRes) continue
      const commits = stageRes.commits || {}
      const resolvedStage = {}
      for (const field of ['pre', 'post']) {
        const ref = commits[field]
        if (!ref) {
          resolvedStage[field] = ref
          continue
        }
        if (HEX_SHA_RE.test(ref)) {
          resolvedStage[field] = ref
          if (!gitFacts.exists || gitFacts.exists[ref] !== true) findings.push(`missing sha ${ref}`)
          continue
        }
        const sha = typeof resolvedMap[ref] === 'string' ? resolvedMap[ref] : null
        if (!sha) {
          findings.push(`unresolved ref ${ref} (${stage.seat} ${field})`)
          resolvedStage[field] = undefined
          continue
        }
        resolvedStage[field] = sha
        resolvedRefs.push({ seat: stage.seat, field, ref, sha })
        if (field === 'post' && stage.writes && !itemCommits.some((c) => c.sha === sha)) {
          findings.push(`ref ${ref} resolved to ${sha.slice(0, 7)}, not a commit of this item`)
        }
      }
      if (stage.writes) writingStages.push({ seat: stage.seat, output: stage.output, pre: resolvedStage.pre, post: resolvedStage.post })
    }

    const rangeByStageSeat = attributeCommits(itemCommits, writingStages)
    for (const stage of writingStages) {
      const range = rangeByStageSeat.get(stage.seat)
      for (const commit of range.commits) {
        if (!hasSeatLine(commit.body, stage.seat)) {
          findings.push(`missing Seat trailer ${commit.sha.slice(0, 7)}`)
        }
        const files = (commit.files || []).map((f) => relativizePath(f, roots))
        const who = stage.seat
        const owner = stage.output === 'implementer-v1' ? implOwner
          : stage.output === 'independent-author-v1' ? authorOwner : null
        if (owner) {
          for (const f of files) {
            const foreign = foreignOwner(f, owner)
            if (foreign) findings.push(`${who} wrote ${f} owned by item ${foreign}`)
            else if (!owner.owns(f)) {
              if (!ownershipUnchecked) findings.push(`${who} wrote unowned ${f}`)
            }
            else {
              const co = patternCoOwner(f, owner)
              if (co) findings.push(`${who} wrote ${f} also covered by item ${co}`)
            }
          }
        }
      }
    }

    // Fix-cycle boundary: the earliest reseat ledger `pre` position in the run's log. Order is
    // judged only over item commits at or before it (pre == baseSha -> before every commit).
    let boundary = Infinity
    const fullLog = (gitFacts && gitFacts.commits) || []
    for (const r of resItem.reseats || []) {
      let pos
      if (r.pre && r.pre === doc.args.baseSha) pos = -1
      else {
        const idx = r.pre ? fullLog.findIndex((c) => c.sha === r.pre) : -1
        pos = idx === -1 ? undefined : idx
      }
      if (pos === undefined) findings.push(`reseat ${r.seat} pre ${String(r.pre || '').slice(0, 7)} not in run history`)
      else if (pos < boundary) boundary = pos
    }
    const inBoundary = (c) => boundary === Infinity || fullLog.findIndex((x) => x.sha === c.sha) <= boundary

    // Order: every ordered pair of writing stages (earlier, later) in plan order; the later seat's first commit
    // must come after the earlier seat's last (a seat that runs after another commits after it).
    const orderedWriters = argItem.stages.filter((s) => s.writes && rangeByStageSeat.get(s.seat))
    for (let a = 0; a < orderedWriters.length; a++) {
      for (let b = a + 1; b < orderedWriters.length; b++) {
        const earlier = orderedWriters[a]
        const later = orderedWriters[b]
        const earlierIdx = rangeByStageSeat.get(earlier.seat).indices.filter((i) => inBoundary(itemCommits[i]))
        const laterIdx = rangeByStageSeat.get(later.seat).indices.filter((i) => inBoundary(itemCommits[i]))
        if (earlierIdx.length > 0 && laterIdx.length > 0 && laterIdx[0] <= earlierIdx[earlierIdx.length - 1]) {
          findings.push(`${later.seat} commit ${itemCommits[laterIdx[0]].sha.slice(0, 7)} precedes ${earlier.seat}`)
        }
      }
    }

    // An orchestrator entry with appliesTo is kept only when a file of this item's tagged commits matches it.
    const changedFiles = [...new Set(itemCommits.flatMap((c) => c.files || []).map((f) => relativizePath(f, roots)).filter(Boolean))]
    const verifyCommands = (project.verify || [])
      .filter((v) => Array.isArray(v.seats) && v.seats.includes('orchestrator'))
      .filter((v) => !Array.isArray(v.appliesTo) || v.appliesTo.length === 0 || changedFiles.some((f) => appliesToMatch(f, v.appliesTo)))
      .map((v) => (Array.isArray(v.appliesTo) ? { name: v.name, command: v.command, appliesTo: v.appliesTo } : { name: v.name, command: v.command }))

    const blobs = gitFacts && gitFacts.blobs && gitFacts.blobs[argItem.worktree]
    if (blobs) {
      const seenFiles = new Set()
      for (const c of itemCommits) {
        for (const f of c.files || []) {
          if (seenFiles.has(f)) continue
          seenFiles.add(f)
          for (const hit of scanTextEncoding(f, blobs[f])) {
            findings.push(`${relativizePath(f, roots)}:${hit.line} non-UTF-8 or double-encoded text`)
          }
        }
      }
    }

    // Planner sweep and test-plan scenario coverage: only on an item with planner output.
    if (plannerOut) {
      if (!Array.isArray(plannerOut.sweep)) {
        warnings.push(`${argItem.short} planner sweep not reported`)
      } else {
        for (const entry of plannerOut.sweep) {
          if (!entry || typeof entry !== 'object') continue
          if (entry.disposed < entry.hits) {
            const grep = String(entry.grep ?? '').slice(0, 60)
            findings.push(`planner sweep ${entry.kind} "${grep}" disposed ${entry.disposed} of ${entry.hits}`)
          }
          for (const file of Array.isArray(entry.unowned) ? entry.unowned : []) {
            if (typeof file === 'string') warnings.push(`${argItem.short} docs sweep unowned ${file}`)
          }
        }
      }
      const planIds = plannerOut.testPlanScenarios
      const authorOut = outputForStageId(resItem, argItem, 'independent-author-v1')
      const manifestIds = authorOut ? authorOut.manifestScenarios : undefined
      if (Array.isArray(planIds) && Array.isArray(manifestIds)) {
        const inManifest = new Set(manifestIds)
        const reported = new Set()
        for (const id of planIds) {
          if (inManifest.has(id) || reported.has(id)) continue
          reported.add(id)
          findings.push(`test-manifest misses plan scenario ${id}`)
        }
      }
    }

    // An item whose run did not finish (a stopped or deferred stage) is not advanced: post-run Step 4 leaves out
    // every item that fails Step 1, and notes-audit skips unfinished stages by design (S12), so the finding is here.
    if (resultByItemId.has(argItem.id) && resItem.status && resItem.status !== 'done') {
      findings.push(`item ${resItem.status}: ${resItem.reason || 'no reason given'}`)
    }

    const status = plannerOut || ownershipUnchecked ? resItem.status || 'unknown' : 'skipped: no planner output'

    return {
      id: argItem.id,
      short: argItem.short,
      status,
      ok: findings.length === 0,
      findings,
      resolvedRefs,
      redProof: redProofBudget((plannerOut && plannerOut.redProofShape) || null, verifyCommands, project),
    }
  })

  return { ok: items.every((it) => it.ok), items, warnings, knownRed: Array.isArray(project.knownRed) ? project.knownRed : [] }
}

/**
 * redProofBudget(shape, commands, project) -> {shape, commands, orchestratorTurn}. The planner's shape is
 * kept verbatim. orchestratorTurn says whether the shape names work for the orchestrator: false for no
 * shape, and false when an entry of project.redProofShapesWithoutOrchestrator equals the trimmed shape or
 * is followed in it by a colon (`<entry>:<anything>`); true otherwise. The commands are not judged here:
 * a non-empty list is orchestrator work whatever the shape says.
 */
export function redProofBudget(shape, commands, project) {
  const listed = Array.isArray(project && project.redProofShapesWithoutOrchestrator) ? project.redProofShapesWithoutOrchestrator : []
  const s = typeof shape === 'string' ? shape.trim() : ''
  const noTurn = listed.some((e) => typeof e === 'string' && e.trim() !== '' && (s === e.trim() || s.startsWith(`${e.trim()}:`)))
  return { shape: shape || null, commands, orchestratorTurn: s !== '' && !noTurn }
}

/** redProofHasWork(redProof) -> true when a red-proof decide has something for the orchestrator to run. */
export function redProofHasWork(redProof) {
  if (!redProof) return false
  if (Array.isArray(redProof.commands) && redProof.commands.length > 0) return true
  // A verify answer saved before orchestratorTurn existed carries no flag: its shape still counts.
  return !!redProof.shape && redProof.orchestratorTurn !== false
}

/**
 * expectedNotes(doc) -> [{itemId, key, seat, optional?}] in args/stage/note order. Inserted stages
 * own no notes; orchestratorNotes are not stage-owned, so they never appear here.
 */
export function expectedNotes(doc) {
  const out = []
  for (const item of doc.args.items) {
    for (const stage of item.stages) {
      const optional = new Set(stage.optionalNotes || [])
      for (const key of stage.notes || []) {
        const row = { itemId: item.id, key, seat: stage.seat }
        if (optional.has(key)) row.optional = true
        out.push(row)
      }
    }
  }
  return out
}

/**
 * notesAudit(doc, observed, itemIds?, opts?) -> {ok, items:[{itemId, short, ok, missing, skipped?}]}.
 * observed = [{itemId, key}] (the orchestrator lists each item's notes with notes_read list keys:[...]).
 * A required stage-owned note with no observed row is `missing`; an optional one never is. Who wrote a
 * note is not audited: the server enforces each seat's lane (note_owned_by_other, seat_forbidden).
 * With opts.result (the run's result document), only stages whose result status is `done` are
 * expected; an item with no result entry, or no done stage that owns a note, reports
 * {ok:true, missing:[], skipped:true}.
 */
export function notesAudit(doc, observed, itemIds, opts) {
  const filter = itemIds ? new Set(itemIds) : null
  const resultByItemId = opts && opts.result ? new Map((opts.result.items || []).map((r) => [r.id, r])) : null
  const items = doc.args.items
    .filter((item) => !filter || filter.has(item.id) || filter.has(item.short))
    .map((item) => {
      let stages = item.stages
      if (resultByItemId) {
        const resItem = resultByItemId.get(item.id)
        const doneSeats = new Set(((resItem && resItem.stages) || []).filter((s) => s.status === 'done').map((s) => s.seat))
        stages = resItem ? item.stages.filter((s) => doneSeats.has(s.seat)) : []
        if (!stages.some((s) => (s.notes || []).length > 0)) {
          return { itemId: item.id, short: item.short, ok: true, missing: [], skipped: true }
        }
      }
      const have = new Set((observed || []).filter((o) => o && o.itemId === item.id).map((o) => o.key))
      const missing = []
      for (const stage of stages) {
        const optional = new Set(stage.optionalNotes || [])
        for (const key of stage.notes || []) {
          if (!optional.has(key) && !have.has(key) && !missing.includes(key)) missing.push(key)
        }
      }
      return { itemId: item.id, short: item.short, ok: missing.length === 0, missing }
    })
  return { ok: items.every((it) => it.ok), items }
}

/**
 * metersOf(usage) -> {input, cacheWrite, cacheRead, output} from a dispatch-meta entry's usage, or
 * undefined when the entry has none. Pure helper of provenance().
 */
function metersOf(usage) {
  if (!usage || typeof usage !== 'object') return undefined
  const n = (v) => (Number.isFinite(v) ? v : 0)
  return { input: n(usage.input), cacheWrite: n(usage.cacheWrite), cacheRead: n(usage.cacheRead), output: n(usage.output) }
}

const nonCached = (m) => m.input + m.cacheWrite + m.output

/**
 * provenance({core, doc, result, method:'A'|'B', turns, meta?, journal?}) -> {[itemId]: line}.
 * seats = result stages in order; model per seat from meta['<seat>:<short>'].model, else the
 * stage's modelReported, else its dispatch.model, else 'unknown'. model = the entry seat's
 * model (else the first work-stage seat's). isolation = 'worktree:<item.worktree>'. agents =
 * stage count. Tokens come ONLY from the seats' transcript meters, meta['<seat>:<short>'].usage
 * ({input, cacheWrite, cacheRead, output}, written by dispatch-meta): seat-meters lists each seat's
 * four meters in seats= order ('<seat>:unknown' for a seat with no meters), meters is the item's
 * sum, and tokens = input + cacheWrite + output (non-cached) over the line's seats. tokens and
 * meters are 'unknown' as soon as one seat has no meters (a gap, never zero), and each such seat
 * adds a warning to the optional `warnings` array. duration is always 'unknown' (no per-seat
 * source). Neither the workflow notification figure nor 'see:<short>' is ever written. Optional
 * extraSeats=[{seat,model,tokens?,effort?,cause?}] plus item (short|id) restricts the output to that
 * item and appends the 'extra-seats=...' line 2. deferred = result.deferred.length +
 * args.deferred.length. in-run-edges = doc.meta.inRunEdges.length. orchestrator-turns = turns.
 * substituted lists seats whose meta model differs from stage.dispatch.model. model-source is
 * 'meta' only when every seat's model came from meta, else 'self-report'. efforts lists one
 * seat:effort per seat: the meta entry's effort (observed in the seat's transcript by
 * collectDispatchMeta) when present, else the stage dispatch effort (assigned); omitted when
 * neither exists. effort-source is 'transcript' when every listed effort came from meta,
 * 'assigned' when none did, else 'mixed'. effort-substituted lists seats whose observed effort
 * differs from the assigned one.
 * extra-seats rows (ledger first, then extraSeats; the flag's model wins, ledger effort and cause
 * stay) carry six fields seat:model:tokens:effort:cause:meters when meta['<seat>:<short>'].usage
 * exists. A row's tokens and meters come only from meta: a numeric tokens value from the ledger or
 * the flag is ignored with a warning, and a row with no meters reads tokens 'unknown' plus a gap
 * warning. On the item path the item's review-fail lines (reviewFailLines) follow the extra-seats line.
 */
export function provenance({ core, doc, result, method, turns, meta, journal, extraSeats, item: onlyItem, warnings }) {
  const out = {}
  if (extraSeats && extraSeats.length > 0 && !onlyItem) {
    throw new Error('provenance: extraSeats requires a single item (--item)')
  }
  const resultByItemId = new Map((result.items || []).map((r) => [r.id, r]))
  // On the --item path only the selected item warns about its unmetered seats.
  const warnItemId = onlyItem ? findItem(resolvePlan(core, doc).plan, onlyItem).id : undefined

  for (const item of doc.args.items) {
    const resItem = resultByItemId.get(item.id)
    const resultStages = (resItem && resItem.stages && resItem.stages.length > 0) ? resItem.stages : item.stages
    const seats = []
    const substituted = []
    const efforts = []
    const effortSubstituted = []
    let anyEffortMeta = false
    let anyEffortAssigned = false
    let anyFromMeta = false
    let anySelfReport = false
    const seatMeters = []
    const itemMeters = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }
    let allMetered = true

    for (const s of resultStages) {
      const seat = s.seat
      const stageDef = item.stages.find((st) => st.seat === seat) || {}
      const metaEntry = meta && meta[`${seat}:${item.short}`]
      let model
      if (metaEntry && metaEntry.model) {
        model = metaEntry.model
        anyFromMeta = true
      } else if (s.modelReported) {
        model = s.modelReported
        anySelfReport = true
      } else {
        model = (stageDef.dispatch && stageDef.dispatch.model) || 'unknown'
        anySelfReport = true
      }
      seats.push({ seat, model })
      const seatUsage = metersOf(metaEntry && metaEntry.usage)
      seatMeters.push({ seat, meters: seatUsage || 'unknown' })
      if (seatUsage) {
        for (const key of Object.keys(itemMeters)) itemMeters[key] += seatUsage[key]
      } else {
        allMetered = false
        if (Array.isArray(warnings) && (warnItemId === undefined || warnItemId === item.id)) warnings.push(`provenance: ${item.short} seat ${seat} has no transcript meters (a gap, not zero)`)
      }
      const assignedEffort = stageDef.dispatch && stageDef.dispatch.effort
      if (metaEntry && metaEntry.effort) {
        efforts.push({ seat, effort: metaEntry.effort })
        anyEffortMeta = true
        if (assignedEffort && assignedEffort !== metaEntry.effort) effortSubstituted.push({ seat, requested: assignedEffort })
      } else if (assignedEffort) {
        efforts.push({ seat, effort: assignedEffort })
        anyEffortAssigned = true
      }
      const requested = stageDef.dispatch && stageDef.dispatch.model
      if (requested && model !== requested) substituted.push({ seat, requested })
    }

    const enterStage = item.stages.find((s) => s.enters)
    const firstWorkStage = item.stages.find((s) => s.phase === 'work')
    const entrySeatOut = enterStage && seats.find((s) => s.seat === enterStage.seat)
    const firstWorkOut = firstWorkStage && seats.find((s) => s.seat === firstWorkStage.seat)
    const modelField = (entrySeatOut && entrySeatOut.model) || (firstWorkOut && firstWorkOut.model) || 'unknown'

    const tokens = seats.length > 0 && allMetered ? nonCached(itemMeters) : 'unknown'

    const deferredCount = ((result.deferred && result.deferred.length) || 0) + ((doc.args.deferred && doc.args.deferred.length) || 0)
    const inRunEdges = (doc.meta && Array.isArray(doc.meta.inRunEdges)) ? doc.meta.inRunEdges.length : 0

    const fields = {
      adapter: method === 'A' ? 'claude-workflow' : 'claude-agent',
      run: doc.args.runId,
      seats,
      model: modelField,
      isolation: `worktree:${item.worktree}`,
      agents: resultStages.length,
      tokens,
      duration: 'unknown',
      deferred: deferredCount,
      inRunEdges,
      orchestratorTurns: turns,
    }
    if (substituted.length > 0) fields.substituted = substituted
    fields.modelSource = anyFromMeta && !anySelfReport ? 'meta' : 'self-report'
    if (journal) fields.journal = journal
    if (efforts.length > 0) {
      fields.efforts = efforts
      fields.effortSource = anyEffortMeta && !anyEffortAssigned ? 'transcript' : (anyEffortMeta ? 'mixed' : 'assigned')
    }
    if (effortSubstituted.length > 0) fields.effortSubstituted = effortSubstituted
    if (seats.length > 0) {
      fields.meters = allMetered ? itemMeters : 'unknown'
      fields.seatMeters = seatMeters
    }
    if (doc.args.serverRunId) fields.extra = { 'server-run': doc.args.serverRunId }

    out[item.id] = formatProvenance(fields)
  }

  if (onlyItem) {
    const { plan } = resolvePlan(core, doc)
    const target = findItem(plan, onlyItem)
    const line = out[target.id]
    const resTarget = resultByItemId.get(target.id)
    const merged = ((resTarget && resTarget.reseats) || []).map((r) => {
      const row = { seat: r.seat, model: r.model, tokens: r.tokens }
      if (r.effort) row.effort = r.effort
      if (r.cause) row.cause = r.cause
      return row
    })
    for (const e of extraSeats || []) {
      const at = merged.findIndex((r) => r.seat === e.seat)
      if (at === -1) merged.push(e)
      else {
        // The flag's model wins; effort and cause the flag row lacks stay from the ledger.
        const prev = merged[at]
        const row = Object.assign({}, e)
        if (!row.effort && prev.effort) row.effort = prev.effort
        if (!row.cause && prev.cause) row.cause = prev.cause
        merged[at] = row
      }
    }
    // Tokens and meters come only from the seat transcript; a ledger or flag figure is ignored.
    for (const row of merged) {
      const given = row.tokens
      if (given !== undefined && given !== null && given !== 'unknown' && Array.isArray(warnings)) {
        warnings.push(`provenance: ${target.short} seat ${row.seat} tokens ${given} ignored; transcript meters are the only source`)
      }
      const entry = meta && meta[`${row.seat}:${target.short}`]
      const m = metersOf(entry && entry.usage)
      if (m) {
        row.tokens = nonCached(m)
        row.meters = m
      } else {
        row.tokens = 'unknown'
        delete row.meters
        if (Array.isArray(warnings)) warnings.push(`provenance: ${target.short} seat ${row.seat} has no transcript meters (a gap, not zero)`)
      }
    }
    const extraLine = formatExtraSeats(merged)
    const lines = [line, ...(extraLine ? [extraLine] : []), ...reviewFailLines(resTarget, doc.args.runId)]
    return { [target.id]: lines.join('\n') }
  }

  return out
}

/**
 * reviewFailLines(resItem, runId) -> one 'review-fail=A<n>' line per record of resItem.reviewFails ({cycle, cls, reason,
 * ruledBy}, written by the run helper when a review fails), in cycle order. A record's fix seats are the reseat ledger
 * rows of its cycle with cause review (record 0025: the class, its reason, who ruled and the fix seats dispatched).
 */
export function reviewFailLines(resItem, runId) {
  const fails = (resItem && Array.isArray(resItem.reviewFails) ? resItem.reviewFails : [])
    .filter((f) => f && Number.isInteger(f.cycle))
    .slice()
    .sort((a, b) => a.cycle - b.cycle)
  const ledger = resItem && Array.isArray(resItem.reseats) ? resItem.reseats : []
  return fails.map((f) => formatReviewFail({
    cycle: f.cycle,
    cls: f.cls,
    ruledBy: f.ruledBy,
    fixSeats: ledger.filter((r) => r && r.cycle === f.cycle && r.cause === 'review').map((r) => r.seat),
    run: runId,
    reason: f.reason,
  }))
}

/**
 * The owned-file pathspec of an item's diff, shared by the reviewer prompt and the observation-fix judgement
 * so the two never disagree on which files are the item's. Returns {pathspec, unrooted}: pathspec is ''
 * (whole tree, or nothing owned) or ' -- ' plus the quoted specs; unrooted lists the non-empty entries left
 * out of it.
 * D5: every owned path (main + docs + tests + existing-test edits), relativized against the
 * worktree and repo root, deduped in order, with explicit pathspec magic so a literal path
 * never globs and a glob never matches across '/'. Unrooted entries are named, not passed.
 */
export function ownedDiffSpec(plan, item, plannerOut) {
  const owned = [].concat(
    plannerOut.mainFiles || [], plannerOut.docFiles || [], plannerOut.testFiles || [],
    ((plannerOut.existingTestEdits || []).filter((e) => e && e.file).map((e) => e.file))
  )
  const roots = itemRootsOf(plan, item)
  const specs = []
  const seen = new Set()
  // An owned entry that relativizes to '' ('.', './', the worktree or repo root itself) owns the
  // whole tree, so the diff gets no pathspec at all rather than a narrowed one.
  const unrooted = []
  let wholeTree = false
  for (const raw of owned) {
    const rel = relativizePath(raw, roots)
    if (isUnrooted(rel)) {
      if (!rel) wholeTree = true
      else if (!unrooted.includes(rel)) unrooted.push(rel)
      continue
    }
    if (seen.has(rel)) continue
    seen.add(rel)
    specs.push(shellQuote(`${isGlob(rel) ? ':(glob)' : ':(literal)'}${rel}`))
  }
  return { pathspec: !wholeTree && specs.length > 0 ? ` -- ${specs.join(' ')}` : '', unrooted }
}

/**
 * The item's owned-file diff from base to HEAD, the one lookup the reviewer prompt and the observation-fix
 * judgement share. Returns {command, unrooted, known}: known is false when no planner output is known for the
 * item (no result entry and no prior result), and command is then the bare diff; unrooted lists the owned
 * entries the pathspec cannot carry.
 */
function ownedDiffFor(plan, item, result, priorResult, base) {
  const resItem = result ? (result.items || []).find((r) => r.id === item.id) : undefined
  const plannerOut = resItem || priorResult ? plannerOutputFor(resItem || { stages: [], outputs: {} }, item, priorResult) : null
  const { pathspec, unrooted } = plannerOut ? ownedDiffSpec(plan, item, plannerOut) : { pathspec: '', unrooted: [] }
  return { command: `git -C ${item.worktree} diff ${base}..HEAD${pathspec}`, unrooted, known: Boolean(plannerOut) }
}

/**
 * The diff command of an item's fix, <base>..HEAD restricted to its owned files (the reviewer prompt's pathspec);
 * a bare diff when the planner output is unknown. Owned entries the pathspec cannot carry are named in a trailing
 * shell comment, ' # UNROOTED (not in pathspec): ...', so running the command as given still works.
 */
export function ownedDiffCommand(core, doc, idOrShort, result, priorResult, base) {
  const { plan } = resolvePlan(core, doc)
  const { command, unrooted } = ownedDiffFor(plan, findItem(plan, idOrShort), result, priorResult, base)
  return unrooted.length > 0 ? `${command} # UNROOTED (not in pathspec): ${unrooted.join(' ')}` : command
}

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
    parts.push(`git -C ${item.worktree} diff ${plan.baseSha}..HEAD (no result — owned files: planner output)`)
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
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
      if (!row || row.status !== 'active' || row.seat === 'coordinator' || !row.itemId) continue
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
 * short reasons only. opts: {event, result, run, close, paused, needs, friction, routes}. `paused` is a saved run_paused answer. `result` is a result-v1, `run` a saved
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
  } else {
    fields.headline = `${fields.decisions.length} open decision${fields.decisions.length === 1 ? '' : 's'}`
    if (!fields.needs) fields.needs = 'answer the decision'
  }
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
    // old path (the n.seat branch): remove one release after seatWrites/orchestratorNotes
    const reviewNotes = (schema.notes || []).filter(
      (n) => n && n.role === 'review' && (ownerServed ? n.owningSeat : n.seat) !== 'orchestrator' && !orchestratorOwned.has(n.key)
    )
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
        Object.entries(resolveDispatch(schema, g.seat, 'review', { implicitOwner: true })).filter(([, v]) => v != null)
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

// ---------------------------------------------------------------------------------------
// CLI command table. Each handler is (argv, io) with
// io = {readInput, readText, writeOut, fail, exit, git(cwd, args) -> {status, stdout}, loadCore}
// injected by run-planner.mjs. No fs/process/git identifier appears in this file directly —
// only calls through the injected io object.
// ---------------------------------------------------------------------------------------

function flagValue(argv, name, def) {
  const idx = argv.indexOf(name)
  if (idx !== -1 && argv[idx + 1] !== undefined) return argv[idx + 1]
  return def
}

/**
 * readStateOrFail(doc, argv, io) -> state | undefined (calls io.fail and returns undefined
 * when the state file's runId/contract disagrees with doc.args.runId/STATE_CONTRACT).
 * Runs checkState against the RAW file content (never the initState default, which always
 * agrees by construction) so a stale or foreign state file is caught before use. An absent
 * OR EMPTY ({}) state file reads as initState(doc) — {} is a truthy object, so it must be
 * checked for zero keys explicitly rather than relying on `raw || initState(doc)` (O5).
 */
function readStateOrFail(doc, argv, io) {
  const raw = io.readInput(flagValue(argv, '--state'))
  const isEmpty = !raw || Object.keys(raw).length === 0
  if (raw && !isEmpty) {
    const checked = checkState(doc, raw)
    if (!checked.ok) {
      io.fail(2, 'invalid args', checked.error)
      return undefined
    }
  }
  return isEmpty ? initState(doc) : raw
}

function execNext(argv, io) {
  const doc = io.readInput(flagValue(argv, '--plan'))
  const state = readStateOrFail(doc, argv, io)
  if (state === undefined) return
  const core = io.loadCore()
  const result = next(core, doc, state)
  io.writeOut(JSON.stringify(result))
  io.exit(0)
}

function execPrompt(argv, io) {
  const doc = io.readInput(flagValue(argv, '--plan'))
  const state = readStateOrFail(doc, argv, io)
  if (state === undefined) return
  const core = io.loadCore()
  const text = prompt(core, doc, state, flagValue(argv, '--item'), flagValue(argv, '--seat'))
  io.writeOut(text)
  io.exit(0)
}

/** Token-file values under <scratchDir>/tokens (trimmed, non-empty); used only to redact. */
function readKnownTokens(doc, io) {
  const scratch = doc && doc.args && doc.args.project && doc.args.project.scratchDir
  if (typeof scratch !== 'string' || !scratch) return []
  const dir = `${scratch.replace(/[\\/]+$/, '')}/tokens`
  const names = io.listDir(dir) || []
  const out = []
  for (const name of names) {
    if (!String(name).endsWith('.token')) continue
    const text = io.readText(`${dir}/${name}`)
    if (typeof text !== 'string') continue
    const t = text.trim()
    if (t) out.push(t)
  }
  return out
}

function execStageResult(argv, io) {
  const doc = io.readInput(flagValue(argv, '--plan'))
  const state = readStateOrFail(doc, argv, io)
  if (state === undefined) return
  const core = io.loadCore()
  const envelopeText = io.readText(flagValue(argv, '--envelope'))
  const opts = {
    knownTokens: readKnownTokens(doc, io),
    agentTypeUsed: flagValue(argv, '--agent-type', null),
    agentTypeFallback: argv.includes('--agent-type-fallback'),
  }
  const result = stageResult(core, doc, state, flagValue(argv, '--item'), flagValue(argv, '--seat'), envelopeText, opts)
  io.writeOut(JSON.stringify(result))
  io.exit(0)
}

function execScanDeclarations(argv, io) {
  const core = io.loadCore()
  const text = io.readText(flagValue(argv, '--in'))
  const result = scanReport(core, text)
  io.writeOut(JSON.stringify(result))
  io.exit(0)
}

/** resolveResultDoc(core, doc, resultDoc) -> result-v1 (converts a run-wave/state-v1 --result via resultFromState — B5). */
function resolveResultDoc(core, doc, resultDoc) {
  if (resultDoc && resultDoc.contract === STATE_CONTRACT) {
    return resultFromState(core, doc, resultDoc)
  }
  return resultDoc
}

/**
 * gatherGitFacts(doc, result, io) -> the gitFacts verify() takes: {exists, commits, resolved, roots, blobs?}.
 * Calls only io.git and, when the io has one, io.gitBytes (blobs are gathered only then). Shared by the
 * verify command and the run helper's step command.
 */
export function gatherGitFacts(doc, result, io) {
  const worktrees = Array.from(new Set(doc.args.items.map((it) => it.worktree)))
  const exists = {}
  const resolved = {}
  const roots = {}
  const commits = []
  for (const wt of worktrees) {
    // Roots to strip from declared/changed paths: the worktree top-level and the main checkout
    // (parent of the git common dir).
    const rootList = []
    const top = io.git(wt, ['rev-parse', '--show-toplevel'])
    if (top && top.status === 0 && String(top.stdout || '').trim()) rootList.push(String(top.stdout).trim())
    const common = io.git(wt, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
    if (common && common.status === 0 && String(common.stdout || '').trim()) {
      const c = normalizePath(String(common.stdout).trim()).replace(/\/+$/, '')
      const parent = c.replace(/\/\.git$/, '')
      if (parent !== c && parent) rootList.push(parent)
    }
    roots[wt] = rootList
    resolved[wt] = {}
    for (const item of doc.args.items) {
      if (item.worktree !== wt) continue
      for (const stage of item.stages) {
        const resItem = (result.items || []).find((r) => r.id === item.id)
        const stageRes = resItem && (resItem.stages || []).find((s) => s.seat === stage.seat)
        for (const ref of [stageRes && stageRes.commits && stageRes.commits.pre, stageRes && stageRes.commits && stageRes.commits.post]) {
          if (!ref) continue
          if (HEX_SHA_RE.test(ref)) {
            if (!(ref in exists)) {
              const r = io.git(wt, ['cat-file', '-e', ref])
              exists[ref] = r.status === 0
            }
          } else if (!(ref in resolved[wt])) {
            // Symbolic ref (HEAD, branch, tag...): resolve in the item's worktree; never cat-file it.
            let sha = null
            if (!ref.startsWith('-')) {
              const r = io.git(wt, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
              const out = r && r.status === 0 ? String(r.stdout || '').trim() : ''
              sha = /^[0-9a-f]{40,64}$/.test(out) ? out : null
            }
            resolved[wt][ref] = sha
          }
        }
      }
    }
    // core.quotepath=false: a non-ASCII path prints as its UTF-8 bytes, not C-quoted, so it matches the declared path.
    const log = io.git(wt, ['-c', 'core.quotepath=false', 'log', '--reverse', '--topo-order', '--format=%H%x1f%s%x1f%b%x1e', '--name-only', `${doc.args.baseSha}..HEAD`])
    commits.push(...parseGitLog(log.stdout))
  }
  const gitFacts = { exists, commits, resolved, roots }
  if (typeof io.gitBytes === 'function') {
    // Bytes of every tagged commit's files at the worktree HEAD; a non-zero status (deleted,
    // renamed away, quoted path) or a spawn failure is a null blob (skipped).
    const blobs = {}
    for (const wt of worktrees) {
      const paths = new Set()
      for (const item of doc.args.items) {
        if (item.worktree !== wt) continue
        for (const c of commits) {
          if (subjectTag(c.subject) !== item.short) continue
          for (const f of c.files || []) paths.add(f)
        }
      }
      blobs[wt] = {}
      for (const f of paths) {
        const r = io.gitBytes(wt, ['cat-file', 'blob', `HEAD:${f}`])
        blobs[wt][f] = r && r.status === 0 && r.stdout ? r.stdout : null
      }
    }
    gitFacts.blobs = blobs
  }
  return gitFacts
}

function execVerify(argv, io) {
  const doc = io.readInput(flagValue(argv, '--plan'))
  const resultDoc = io.readInput(flagValue(argv, '--result'))
  const priorResult = readPriorResult(argv, io)
  const core = io.loadCore()
  const result = resolveResultDoc(core, doc, resultDoc)
  const out = verify(doc, result, gatherGitFacts(doc, result, io), priorResult)
  io.writeOut(JSON.stringify(out))
  io.exit(out.ok ? 0 : 3)
}

function execNotesAudit(argv, io) {
  const doc = io.readInput(flagValue(argv, '--plan'))
  const notesPath = flagValue(argv, '--notes')
  if (!notesPath) {
    io.writeOut(JSON.stringify(expectedNotes(doc)))
    io.exit(0)
    return
  }
  const observed = io.readInput(notesPath)
  const itemsFlag = flagValue(argv, '--items')
  const itemIds = itemsFlag ? itemsFlag.split(',') : undefined
  // Optional --result limits expected notes to stages that actually ran (status 'done'), so an item
  // with only deferred/never-run stages is 'skipped' rather than flagged 'missing'.
  const resultPath = flagValue(argv, '--result')
  const resultDoc = resultPath ? io.readInput(resultPath) : undefined
  const core = io.loadCore()
  const result = notesAudit(doc, observed, itemIds, resultDoc ? { result: resolveResultDoc(core, doc, resultDoc) } : undefined)
  io.writeOut(JSON.stringify(result))
  io.exit(result.ok ? 0 : 3)
}

function execFollowUps(argv, io) {
  const inPath = flagValue(argv, '--in')
  const answer = inPath ? io.readInput(inPath) : null
  if (!answer) {
    io.fail(2, 'invalid args', `--in ${inPath} could not be read as an advance answer`)
    return
  }
  io.writeOut(JSON.stringify(advanceFollowUps(answer)))
  io.exit(0)
}

function execRunOps(argv, io) {
  const planPath = flagValue(argv, '--plan')
  const doc = io.readInput(planPath)
  if (!doc || !doc.args) {
    io.fail(2, 'invalid args', `--plan ${planPath} could not be read or parsed as a plan`)
    return
  }
  const core = io.loadCore()
  const read = (flag) => {
    const p = flagValue(argv, flag)
    if (!p) return undefined
    const v = io.readInput(p)
    if (v === null || v === undefined) throw new Error(`invalid args: ${flag} ${p} could not be read as JSON`)
    return v
  }
  let resultDoc = read('--result')
  const state = read('--state')
  if (resultDoc === undefined && state !== undefined) resultDoc = state
  if (resultDoc !== undefined) resultDoc = resolveResultDoc(core, doc, resultDoc)
  const out = runOps(core, doc, {
    phase: flagValue(argv, '--phase'),
    item: flagValue(argv, '--item'),
    seat: flagValue(argv, '--seat'),
    seats: read('--seats'),
    notes: read('--notes'),
    result: resultDoc,
    reason: flagValue(argv, '--reason'),
    runPhase: flagValue(argv, '--run-phase'),
  })
  io.writeOut(JSON.stringify(out))
  io.exit(0)
}

const DISPLAY_TAG_RE = / \[[^\]]*\]$/

/** stripDisplayTag('implementer:abcd1234 [sonnet/high]') -> 'implementer:abcd1234'. */
export function stripDisplayTag(label) {
  return String(label).replace(DISPLAY_TAG_RE, '')
}

function modelAliasOf(meta, modelId) {
  if (meta && typeof meta.model === 'string' && /^(haiku|sonnet|opus|fable)$/.test(meta.model)) return meta.model
  const m = /claude-(haiku|sonnet|opus|fable)/.exec(modelId || (meta && meta.model) || '')
  if (m) return m[1]
  return (meta && meta.model) || 'unknown'
}

export { sumUsage }

/**
 * transcriptFacts(text) -> {modelId, effort} of one subagent transcript, the one reader both
 * collectDispatchMeta and sessionMeters use. The assistant lines carry the model id and the effort
 * the turn ran at: effort is the most frequent value over those lines (ties -> the later value),
 * '' when none carries one; modelId is the last one seen, '' when none.
 */
function transcriptFacts(text) {
  const counts = {}
  let modelId = ''
  for (const line of String(text || '').split('\n')) {
    if (!line.includes('"assistant"')) continue
    let rec
    try { rec = JSON.parse(line) } catch (e) { continue }
    if (!rec || rec.type !== 'assistant') continue
    if (typeof rec.effort === 'string' && rec.effort) counts[rec.effort] = (counts[rec.effort] || 0) + 1
    if (rec.message && typeof rec.message.model === 'string') modelId = rec.message.model
  }
  let effort = ''
  let best = 0
  for (const [k, n] of Object.entries(counts)) {
    if (n >= best) { best = n; effort = k }
  }
  return { modelId, effort }
}

const METER_KEYS = ['input', 'cacheWrite', 'cacheRead', 'output', 'tokens']

/** addMeters(acc, u) -> acc with each of u's five meters added field-wise; an absent u adds 0. */
function addMeters(acc, u) {
  if (u) for (const k of METER_KEYS) acc[k] += Number.isFinite(u[k]) ? u[k] : 0
  return acc
}

const zeroMeters = () => ({ input: 0, cacheWrite: 0, cacheRead: 0, output: 0, tokens: 0 })

/**
 * sessionFolderOf(path) -> the Claude Code session folder a subagent file belongs to. Backslashes
 * are normalised to '/'; when a segment equals 'subagents' the result is the segments before the
 * LAST such segment, otherwise the file's directory. '<s>/subagents/workflows/wf_1/agent-2.meta.json'
 * -> '<s>'; '/s/agent-a.meta.json' -> '/s'.
 */
export function sessionFolderOf(path) {
  const segs = String(path).replace(/\\/g, '/').split('/')
  const at = segs.lastIndexOf('subagents')
  return (at !== -1 ? segs.slice(0, at) : segs.slice(0, -1)).join('/')
}

/**
 * collectDispatchMeta({io, roots, labels, since?}) -> {[label]: {label, model, modelId,
 * transcript, mtimeMs, effort?, effortSource?, usage?, dispatches}}. Claude Code writes an
 * 'agent-<id>.meta.json' beside every subagent transcript ('agent-<id>.jsonl') with the dispatch
 * description (= the run-wave label, display tag included) and the model alias. For each root,
 * io.walkMeta(root) lists those meta files with their mtime; `since` (epoch ms) drops older files,
 * and a file whose stripped description is wanted is kept. Per label the newest file (highest
 * mtime; a tie keeps the first in walk order) supplies label, model, modelId, effort, effortSource,
 * transcript and mtimeMs, read by transcriptFacts. usage is the field-wise sum of transcriptMeters
 * (lib/meters.mjs: {input, cacheWrite, cacheRead, output, tokens}, tokens = input + cacheWrite +
 * output, one count per message.id) over every same-label file in the newest file's session folder
 * (sessionFolderOf), so a re-dispatch of a seat inside one session adds its spend; a same-label file
 * of another session adds nothing; usage is absent when none of them carries usage. dispatches
 * counts those files and is the last key. Wanted: the label itself, its fix-cycle form
 * '<seat>-a<n>:<short>' when '<seat>:<short>' is wanted, and a review-lane label
 * '<seat>.<skill>:<short>' (recorded under its own full label) when '<seat>:<short>' or its fix-cycle
 * base is wanted. Pure: io supplies walkMeta/readInput/readText.
 */
export function collectDispatchMeta({ io, roots, labels, since }) {
  const wanted = new Set(labels || [])
  const isWanted = (label) => {
    if (wanted.has(label)) return true
    const colon = label.lastIndexOf(':')
    if (colon === -1) return false
    const prefix = label.slice(0, colon)
    const suffix = label.slice(colon)
    const seatPart = prefix.includes('.') ? prefix.slice(0, prefix.indexOf('.')) : prefix
    if (wanted.has(`${seatPart}${suffix}`)) return true
    const m = FIX_CYCLE_SEAT_RE.exec(seatPart)
    return Boolean(m) && wanted.has(`${m[1]}${suffix}`)
  }
  const byLabel = new Map()
  for (const root of roots || []) {
    for (const entry of io.walkMeta(root) || []) {
      if (since !== undefined && entry.mtimeMs < since) continue
      const meta = io.readInput(entry.path)
      if (!meta || typeof meta.description !== 'string') continue
      const label = stripDisplayTag(meta.description)
      if (!isWanted(label)) continue
      if (!byLabel.has(label)) byLabel.set(label, [])
      byLabel.get(label).push({ entry, meta })
    }
  }
  const out = {}
  for (const [label, found] of byLabel) {
    let newest = found[0]
    for (const f of found) if (f.entry.mtimeMs > newest.entry.mtimeMs) newest = f
    const transcriptOf = (f) => f.entry.path.replace(/\.meta\.json$/, '.jsonl')
    const transcript = transcriptOf(newest)
    const { modelId, effort } = transcriptFacts(io.readText(transcript))
    const rec = { label, model: modelAliasOf(newest.meta, modelId), modelId, transcript, mtimeMs: newest.entry.mtimeMs }
    if (effort) { rec.effort = effort; rec.effortSource = 'transcript' }
    const folder = sessionFolderOf(newest.entry.path)
    let usage
    let dispatches = 0
    for (const f of found) {
      if (sessionFolderOf(f.entry.path) !== folder) continue
      dispatches += 1
      const u = transcriptMeters(io.readText(transcriptOf(f)))
      if (u) usage = addMeters(usage || zeroMeters(), u)
    }
    if (usage) rec.usage = usage
    rec.dispatches = dispatches
    out[label] = rec
  }
  return out
}

const SHORT = '[0-9a-f]{8}'
const NAME = '[a-z][a-z0-9-]*'
const RESERVED_CLASSES = ['red-proofs', 'retrospective', 'coordinator', 'research']

/**
 * classifyAgentLabel(label) -> 'seat' | 'lane' | 'red-proofs' | 'retrospective' | 'coordinator' |
 * 'research' | 'unlabelled', by the Label rule (skills/run-wave/references/post-run.md). Whole-label,
 * case-sensitive match; <short> is 8 lowercase hex. A '<name>[-a<n>]:<short>' label whose name is a
 * reserved class prefix is not a seat; anything else, null or '' included, is unlabelled.
 */
export function classifyAgentLabel(label) {
  if (typeof label !== 'string' || label === '') return 'unlabelled'
  for (const cls of ['red-proofs', 'retrospective', 'coordinator']) {
    if (new RegExp(`^${cls}:${SHORT}$`).test(label)) return cls
  }
  if (/^research:[\s\S]+$/.test(label)) return 'research'
  if (new RegExp(`^${NAME}\\.${NAME}:${SHORT}$`).test(label)) return 'lane'
  const m = new RegExp(`^(${NAME}):${SHORT}$`).exec(label)
  if (m) {
    const fix = FIX_CYCLE_SEAT_RE.exec(m[1])
    const name = fix ? fix[1] : m[1]
    if (!RESERVED_CLASSES.includes(name)) return 'seat'
  }
  return 'unlabelled'
}

/**
 * sessionMeters({io, sessionDir, labels?, since?, until?, warnings}) -> the
 * 'run-wave/session-meters-v1' document. Every 'agent-*.jsonl' under sessionDir (io.walkTranscripts)
 * is one dispatch; its label is the stripped description of the sibling '.meta.json', null when
 * there is none. Labelled transcripts group by exact label, each null-label transcript is its own
 * row, and no transcript is dropped. model and effort come from the row's newest transcript
 * (tie -> the later path); meters are the field-wise sum of transcriptMeters after the
 * [since, until] window (windowTranscript; a transcript with no timestamped usage line counts
 * whole). main = the meters of '<sessionDir>.jsonl', null when it cannot be read. byClass sums the
 * rows of each class; lines holds one 'agent-meters=' line per requested label, '<label>:unknown'
 * plus a warning when no transcript carries it. Pure: io supplies walkTranscripts/readInput/readText.
 */
export function sessionMeters({ io, sessionDir, labels, since, until, warnings }) {
  const dir = String(sessionDir).replace(/[\\/]+$/, '') || String(sessionDir)
  const bounded = since !== undefined || until !== undefined
  let noTimestamps = 0
  let dropped = 0
  const meter = (raw) => {
    let text = String(raw || '')
    if (bounded) {
      const w = windowTranscript(text, since, until)
      if (!w.windowed) noTimestamps += 1
      dropped += w.dropped
      text = w.text
    }
    return transcriptMeters(text)
  }
  const groups = new Map()
  const nullRows = []
  for (const entry of io.walkTranscripts(dir) || []) {
    const meta = io.readInput(entry.path.replace(/\.jsonl$/, '.meta.json'))
    const stripped = meta && typeof meta.description === 'string' ? stripDisplayTag(meta.description) : ''
    const label = stripped === '' ? null : stripped
    const raw = io.readText(entry.path)
    const t = { path: String(entry.path).replace(/\\/g, '/'), mtimeMs: entry.mtimeMs, meta, facts: transcriptFacts(raw), usage: meter(raw) }
    if (label === null) nullRows.push({ label, transcripts: [t] })
    else {
      if (!groups.has(label)) groups.set(label, { label, transcripts: [] })
      groups.get(label).transcripts.push(t)
    }
  }
  const labelled = [...groups.values()].sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0))
  nullRows.sort((a, b) => (a.transcripts[0].path < b.transcripts[0].path ? -1 : a.transcripts[0].path > b.transcripts[0].path ? 1 : 0))
  const agents = [...labelled, ...nullRows].map((g) => {
    let newest = g.transcripts[0]
    for (const t of g.transcripts) {
      if (t.mtimeMs > newest.mtimeMs || (t.mtimeMs === newest.mtimeMs && t.path > newest.path)) newest = t
    }
    const m = zeroMeters()
    for (const t of g.transcripts) addMeters(m, t.usage)
    return {
      label: g.label,
      class: classifyAgentLabel(g.label),
      model: modelAliasOf(newest.meta, newest.facts.modelId),
      effort: newest.facts.effort || 'unknown',
      dispatches: g.transcripts.length,
      ...m,
    }
  })
  const mainRaw = io.readText(`${dir}.jsonl`)
  const main = mainRaw === null || mainRaw === undefined ? null : meter(mainRaw) || zeroMeters()
  const byClass = {}
  for (const row of agents) {
    if (!byClass[row.class]) byClass[row.class] = { agents: 0, ...zeroMeters() }
    byClass[row.class].agents += row.dispatches
    addMeters(byClass[row.class], row)
  }
  if (bounded && noTimestamps > 0) warnings.push(`session-meters: ${noTimestamps} transcript(s) carry no timestamps; counted whole`)
  if (bounded && dropped > 0) warnings.push(`session-meters: ${dropped} usage line(s) carry no timestamp and were not counted`)
  const lines = []
  for (const l of labels || []) {
    const row = agents.find((r) => r.label === l)
    if (row) lines.push(`agent-meters=${l}:${row.model}:${row.effort}:${row.input}/${row.cacheWrite}/${row.cacheRead}/${row.output} dispatches=${row.dispatches}`)
    else {
      lines.push(`agent-meters=${l}:unknown`)
      warnings.push(`session-meters: no transcript carries label ${l} (a gap, not zero)`)
    }
  }
  return { contract: 'run-wave/session-meters-v1', sessionDir, agents, main, byClass, lines }
}

/**
 * session-meters --session-dir <dir> [--label <l>]... [--since <epoch-ms>] [--until <epoch-ms>]
 * -> sessionMeters()'s document on stdout, its warnings as {warning} lines on stderr, exit 0. A
 * missing or non-directory --session-dir, a bound that is not an all-digit epoch-ms value, or a
 * --label without a value exits 2 with the invalid-args envelope naming the flag.
 */
function execSessionMeters(argv, io) {
  const sessionDir = flagValue(argv, '--session-dir')
  if (sessionDir === undefined) {
    io.fail(2, 'invalid args', '--session-dir is required')
    return
  }
  if (!io.isDir(sessionDir)) {
    io.fail(2, 'invalid args', `--session-dir ${sessionDir} is not a directory`)
    return
  }
  const bound = (flag) => {
    if (!argv.includes(flag)) return { ok: true }
    const v = flagValue(argv, flag)
    if (v === undefined || !/^\d+$/.test(v)) {
      io.fail(2, 'invalid args', `${flag} must be an epoch-milliseconds integer`)
      return { ok: false }
    }
    return { ok: true, value: Number(v) }
  }
  const since = bound('--since')
  if (!since.ok) return
  const until = bound('--until')
  if (!until.ok) return
  const labels = []
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] !== '--label') continue
    const v = argv[i + 1]
    if (v === undefined || v.startsWith('--')) {
      io.fail(2, 'invalid args', '--label needs a value')
      return
    }
    labels.push(v)
    i += 1
  }
  const warnings = []
  const doc = sessionMeters({ io, sessionDir, labels, since: since.value, until: until.value, warnings })
  for (const w of warnings) io.warn(w)
  io.writeOut(JSON.stringify(doc))
  io.exit(0)
}

/** dispatchMetaLabels(doc) -> the '<seat>:<short>' labels dispatch-meta wants: each stage seat, planner, reviewer and review seats. */
export function dispatchMetaLabels(doc) {
  const labels = []
  for (const item of doc.args.items) {
    const seats = (item.stages || []).map((s) => s.seat)
    for (const seat of [...seats, 'planner', 'reviewer', ...(item.reviewSeats || [])]) {
      const label = `${seat}:${item.short}`
      if (!labels.includes(label)) labels.push(label)
    }
  }
  return labels
}

/**
 * dispatch-meta --plan <plan> [--session-dir <dir> | --projects-dir <dir>] [--since <epoch-ms>]
 * -> {contract:'run-wave/dispatch-meta-v1', roots, wanted, matched, meta}. Labels are every
 * '<seat>:<short>' of each plan item's stage seats plus 'planner' and 'reviewer' (deduplicated), so
 * the out-of-run 'planner-a<n>:<short>' and 'reviewer-a<n>:<short>' labels match too. Default root: <home>/.claude/projects (every session).
 * The printed document is what provenance --meta <file> reads.
 */
function execDispatchMeta(argv, io) {
  const planPath = flagValue(argv, '--plan')
  const doc = io.readInput(planPath)
  if (!doc || !doc.args || !Array.isArray(doc.args.items)) {
    io.fail(2, 'invalid args', `--plan ${planPath} could not be read or parsed as a plan`)
    return
  }
  const labels = dispatchMetaLabels(doc)
  const sessionDir = flagValue(argv, '--session-dir')
  const projectsDir = flagValue(argv, '--projects-dir')
  const roots = sessionDir ? [sessionDir] : [projectsDir || `${io.homeDir()}/.claude/projects`]
  const sinceFlag = flagValue(argv, '--since')
  let since
  if (sinceFlag !== undefined) {
    if (!/^\d+$/.test(sinceFlag)) {
      io.fail(2, 'invalid args', '--since must be an epoch-milliseconds integer')
      return
    }
    since = Number(sinceFlag)
  }
  const meta = collectDispatchMeta({ io, roots, labels, since })
  io.writeOut(JSON.stringify({ contract: 'run-wave/dispatch-meta-v1', roots, wanted: labels.length, matched: Object.keys(meta).length, meta }))
  io.exit(0)
}

const LAYER_GAP_WARNING = {
  coordinator: 'provenance: layer coordinator has no transcript meters (a gap, not zero)',
  session: 'provenance: layer session has no transcript meters (a gap, not zero)',
}
const NO_TIMESTAMPS_WARNING = 'provenance: session transcript lines carry no timestamps; session meters cover the whole session'

/** A window bound: all-digit epoch ms, or an ISO-8601 time Date.parse accepts; otherwise a throw. */
function parseWindowBound(flag, value) {
  if (value === undefined) return undefined
  const t = /^\d+$/.test(value) ? Number(value) : Date.parse(value)
  if (!Number.isFinite(t)) throw new Error(`invalid args: provenance: ${flag} ${value} is neither epoch milliseconds nor an ISO-8601 time`)
  return t
}

/**
 * windowTranscript(text, since, until) -> {text, windowed, dropped}. When at least one
 * usage-bearing assistant line has a parseable top-level `timestamp`, only those lines whose
 * timestamp lies in [since, until] (inclusive; an absent bound is open) are kept and windowed is
 * true; otherwise the text is returned whole and windowed is false. dropped counts the
 * usage-bearing assistant lines left out for an unparseable timestamp when windowed is true, else 0.
 * Pure.
 */
export function windowTranscript(text, since, until) {
  const kept = []
  let anyTimestamp = false
  let untimed = 0
  for (const line of String(text || '').split('\n')) {
    if (!line.includes('"assistant"')) continue
    let rec
    try { rec = JSON.parse(line) } catch (e) { continue }
    if (!rec || rec.type !== 'assistant' || !rec.message || !rec.message.usage || typeof rec.message.usage !== 'object') continue
    const t = typeof rec.timestamp === 'string' ? Date.parse(rec.timestamp) : NaN
    if (!Number.isFinite(t)) { untimed += 1; continue }
    anyTimestamp = true
    if (since !== undefined && t < since) continue
    if (until !== undefined && t > until) continue
    kept.push(line)
  }
  if (!anyTimestamp) return { text: String(text || ''), windowed: false, dropped: 0 }
  return { text: kept.join('\n'), windowed: true, dropped: untimed }
}

/**
 * layerMeters({io, runId, coordinator?, roots, sessionTranscript?, since?, until?, windowFlag,
 * warnings}) -> the 'layer-meters=' line, or undefined when neither layer was asked for.
 * Coordinator: the dispatch-meta transcript whose stripped label equals `coordinator` exactly (a
 * fix-cycle variant or a prefix is not it). Session: transcriptMeters over the transcript at
 * `sessionTranscript`, windowed when windowFlag and the lines carry timestamps. A layer with no
 * meters reads '<layer>:unknown' and pushes its gap warning; never zero.
 */
export function layerMeters({ io, runId, coordinator, roots, sessionTranscript, since, until, windowFlag, warnings }) {
  if (coordinator === undefined && sessionTranscript === undefined) return undefined
  const fmt = (layer, u) => (u ? `${layer}:${u.input}/${u.cacheWrite}/${u.cacheRead}/${u.output}` : `${layer}:unknown`)
  const entries = []
  let windowToken
  if (coordinator !== undefined) {
    const found = collectDispatchMeta({ io, roots, labels: [coordinator] })
    const rec = Object.hasOwn(found, coordinator) ? found[coordinator] : undefined
    const usage = rec && rec.usage
    if (!usage) warnings.push(LAYER_GAP_WARNING.coordinator)
    entries.push(fmt('coordinator', usage))
  }
  if (sessionTranscript !== undefined) {
    const raw = io.readText(sessionTranscript)
    let usage
    if (raw !== null && raw !== undefined) {
      let text = raw
      let token = 'whole-session'
      if (windowFlag) {
        const w = windowTranscript(raw, since, until)
        if (w.windowed) { text = w.text; token = 'run' } else warnings.push(NO_TIMESTAMPS_WARNING)
      }
      usage = transcriptMeters(text)
      if (usage) windowToken = token
    }
    if (!usage) warnings.push(LAYER_GAP_WARNING.session)
    entries.push(fmt('session', usage))
  }
  return `layer-meters=${entries.join(',')} run=${runId}${windowToken ? ` session-window=${windowToken}` : ''}`
}

/**
 * provenance --plan <plan> --result <result> [...seat flags] [--coordinator <label>
 * [--session-dir <dir> | --projects-dir <dir>]] [--session-transcript <path> [--session-since <t>]
 * [--session-until <t>]] -> {<itemId>: <line>, ...}; with a layer flag one more member,
 * 'layer-meters', whose value is layerMeters()'s line. t = epoch ms or ISO-8601, inclusive. A layer
 * flag with --item, a window flag without --session-transcript, or a bad t exits 2.
 */
function execProvenance(argv, io) {
  const coordinator = flagValue(argv, '--coordinator')
  const sessionTranscript = flagValue(argv, '--session-transcript')
  const sinceFlag = flagValue(argv, '--session-since')
  const untilFlag = flagValue(argv, '--session-until')
  const windowFlag = sinceFlag !== undefined || untilFlag !== undefined
  const anyLayerFlag = coordinator !== undefined || sessionTranscript !== undefined || windowFlag
  if (anyLayerFlag && flagValue(argv, '--item') !== undefined) throw new Error('invalid args: provenance: layer meters are per run; --coordinator and --session-* do not combine with --item')
  if (windowFlag && sessionTranscript === undefined) throw new Error('invalid args: provenance: --session-since/--session-until require --session-transcript')
  const since = parseWindowBound('--session-since', sinceFlag)
  const until = parseWindowBound('--session-until', untilFlag)
  const doc = io.readInput(flagValue(argv, '--plan'))
  const resultDoc = io.readInput(flagValue(argv, '--result'))
  const core = io.loadCore()
  const result = resolveResultDoc(core, doc, resultDoc)
  const warnings = []
  // --usage is retired (tokens come from --meta); a lagging plugin cache must not fail Step 3.
  if (flagValue(argv, '--usage') !== undefined) warnings.push('provenance: --usage is ignored; tokens come from --meta')
  const metaDir = flagValue(argv, '--meta-dir')
  let meta
  if (metaDir) {
    // O3: '<seat>:<short>.meta.json' is not a legal filename on NTFS (':' is reserved), so the
    // dir is listed and each *.meta.json file's own `label` field (frozen shape
    // {label:'<seat>:<short>', model}) supplies the key instead of the filename. A label copied
    // from the workflow pane carries the display tag ' [<model>/<effort>]'; it is stripped here.
    meta = {}
    const names = (io.listDir ? io.listDir(metaDir) : []).filter((n) => n.endsWith('.meta.json'))
    for (const name of names) {
      const p = `${metaDir}/${name}`.replace(/\\/g, '/')
      const parsed = io.readInput(p)
      if (parsed && parsed.label) meta[String(parsed.label).replace(/ \[[^\]]*\]$/, '')] = parsed
    }
  }
  const metaFile = flagValue(argv, '--meta')
  if (metaFile) {
    // The dispatch-meta command's document ({meta: {...}}), or a bare {label: entry} map.
    const parsed = io.readInput(metaFile)
    const map = parsed && parsed.meta && typeof parsed.meta === 'object' ? parsed.meta : parsed
    meta = Object.assign(meta || {}, map || {})
  }
  const extraFlag = flagValue(argv, '--extra-seats')
  const itemFlag = flagValue(argv, '--item')
  if (extraFlag !== undefined && !itemFlag) throw new Error('provenance: --extra-seats requires --item')
  const extraSeats = extraFlag !== undefined ? parseExtraSeats(`x\nextra-seats=${extraFlag}`) : undefined
  const out = provenance({
    core, doc, result,
    method: flagValue(argv, '--method'),
    turns: Number(flagValue(argv, '--turns', '0')),
    meta,
    journal: flagValue(argv, '--journal'),
    extraSeats,
    item: itemFlag,
    warnings,
  })
  if (anyLayerFlag) {
    const sessionDir = flagValue(argv, '--session-dir')
    const projectsDir = flagValue(argv, '--projects-dir')
    const roots = sessionDir ? [sessionDir] : [projectsDir || `${io.homeDir()}/.claude/projects`]
    const line = layerMeters({
      io, runId: doc && doc.args ? doc.args.runId : undefined,
      coordinator, roots, sessionTranscript, since, until, windowFlag, warnings,
    })
    if (line !== undefined) out['layer-meters'] = line
  }
  if (warnings.length > 0 && io.warn) for (const w of warnings) io.warn(w)
  io.writeOut(JSON.stringify(out))
  io.exit(0)
}

function execReseat(argv, io) {
  const planPath = flagValue(argv, '--plan')
  const doc = io.readInput(planPath)
  if (!doc || !doc.args) {
    io.fail(2, 'invalid args', `--plan ${planPath} could not be read or parsed as a plan`)
    return
  }
  const runId = flagValue(argv, '--run')
  if (!runId || runId !== doc.args.runId) {
    io.fail(2, 'invalid args', `--run ${runId} does not match the plan's runId`)
    return
  }
  const cause = flagValue(argv, '--cause')
  if (!RESEAT_CAUSES.includes(cause)) {
    io.fail(2, 'invalid args', `reseat: --cause ${cause === undefined ? '(missing)' : cause} must be one of ${RESEAT_CAUSES.join('|')}`)
    return
  }
  const resultPath = flagValue(argv, '--result')
  const resultDoc = resultPath ? io.readInput(resultPath) : null
  if (!resultDoc) {
    io.fail(2, 'invalid args', '--result is required')
    return
  }
  const core = io.loadCore()
  const result = resolveResultDoc(core, doc, resultDoc)
  const item = flagValue(argv, '--item')
  const declPath = flagValue(argv, '--declarations')
  const tokensRaw = flagValue(argv, '--tokens')
  let pre = flagValue(argv, '--pre')
  if (!pre) {
    const plan = resolvePlan(core, doc).plan
    const found = findItem(plan, item)
    const r = io.git(found.worktree, ['rev-parse', 'HEAD'])
    pre = r && r.status === 0 ? String(r.stdout || '').trim() : ''
    if (!pre) {
      io.fail(2, 'invalid args', `reseat: cannot resolve pre (git rev-parse HEAD failed in ${found.worktree}): pass --pre <sha>`)
      return
    }
  }
  const declText = declPath ? io.readText(declPath) : undefined
  if (declPath && declText == null) {
    io.fail(2, 'invalid args', `--declarations ${declPath} is not readable`)
    return
  }
  const assignment = flagValue(argv, '--assignment')
  if (assignment !== undefined && !UUID_RE.test(assignment)) {
    io.fail(2, 'invalid args', `--assignment ${assignment} must be the assignment UUID runs_write assign returned`)
    return
  }
  let findings
  if (argv.includes('--findings')) {
    const raw = flagValue(argv, '--findings')
    if (raw === undefined) {
      io.fail(2, 'invalid args', 'reseat: --findings needs <id,...>')
      return
    }
    findings = raw.split(',').map((f) => f.trim())
  }
  let carryIns
  if (argv.includes('--carry-in')) {
    const raw = flagValue(argv, '--carry-in')
    if (raw === undefined) {
      io.fail(2, 'invalid args', 'reseat: --carry-in needs <key,...>')
      return
    }
    carryIns = raw.split(',').map((f) => f.trim())
  }
  const out = reseat(core, doc, result, item, flagValue(argv, '--seat'), {
    cause,
    findings,
    carryIns,
    declarations: declText,
    model: flagValue(argv, '--model'),
    tokens: tokensRaw === undefined ? undefined : (Number.isFinite(Number(tokensRaw)) ? Number(tokensRaw) : tokensRaw),
    pre,
    assignment,
  })
  io.writeOut(JSON.stringify(out))
  io.exit(out.ok ? 0 : 3)
}

function execReviewPrompt(argv, io) {
  const doc = io.readInput(flagValue(argv, '--plan'))
  const core = io.loadCore()
  const resultPath = flagValue(argv, '--result')
  const result = resultPath ? io.readInput(resultPath) : undefined
  const priorResult = readPriorResult(argv, io)
  const text = reviewPrompt(core, doc, flagValue(argv, '--item'), result, priorResult)
  io.writeOut(text)
  io.exit(0)
}

function readJsonFlag(argv, io, flag) {
  const p = flagValue(argv, flag)
  if (!p) return undefined
  const v = io.readInput(p)
  if (v === null || v === undefined) throw new Error(`invalid args: ${flag} ${p} could not be read as JSON`)
  return v
}

/** priorResultProblem(prior, path) -> why a --prior-result document is refused, or null when it is a result-v1 or state-v1. */
export function priorResultProblem(prior, path) {
  if (typeof prior !== 'object' || prior === null || (prior.contract !== 'implement-wave/result-v1' && prior.contract !== STATE_CONTRACT)) {
    return `--prior-result ${path} is neither implement-wave/result-v1 nor run-wave/state-v1`
  }
  return null
}

/** readPriorResult(argv, io) -> the raw --prior-result document, or undefined when the flag is absent; a throw is exit 2. */
function readPriorResult(argv, io) {
  const prior = readJsonFlag(argv, io, '--prior-result')
  const problem = prior === undefined ? null : priorResultProblem(prior, flagValue(argv, '--prior-result'))
  if (problem) throw new Error(`invalid args: ${problem}`)
  return prior
}

function execReport(argv, io) {
  const planPath = flagValue(argv, '--plan')
  const doc = io.readInput(planPath)
  if (!doc || !doc.args) {
    io.fail(2, 'invalid args', `--plan ${planPath} could not be read or parsed as a plan`)
    return
  }
  const core = io.loadCore()
  let result = readJsonFlag(argv, io, '--result')
  if (result !== undefined) result = resolveResultDoc(core, doc, result)
  const paused = readJsonFlag(argv, io, '--paused')
  if (paused !== undefined && !runPausedError(paused)) {
    io.fail(2, 'invalid args', `--paused ${flagValue(argv, '--paused')} carries no run_paused error`)
    return
  }
  const text = reportBlock(doc, {
    event: flagValue(argv, '--event'),
    result,
    run: readJsonFlag(argv, io, '--run'),
    close: readJsonFlag(argv, io, '--close'),
    paused,
    needs: flagValue(argv, '--needs'),
  })
  io.writeOut(text)
  io.exit(0)
}

function execReviewArgs(argv, io) {
  const planPath = flagValue(argv, '--plan')
  const doc = io.readInput(planPath)
  if (!doc || !doc.args) {
    io.fail(2, 'invalid args', `--plan ${planPath} could not be read or parsed as a plan`)
    return
  }
  const core = io.loadCore()
  const snapshot = readJsonFlag(argv, io, '--snapshot')
  if (!snapshot) {
    io.fail(2, 'invalid args', '--snapshot is required')
    return
  }
  let result = readJsonFlag(argv, io, '--result')
  if (result !== undefined) result = resolveResultDoc(core, doc, result)
  const shorts = String(flagValue(argv, '--items', '')).split(',').map((x) => x.trim()).filter(Boolean)
  const priorResult = readPriorResult(argv, io)
  const out = reviewWaveArgs(core, doc, snapshot, result, shorts, priorResult)
  io.writeOut(JSON.stringify(out))
  io.exit(0)
}

function execPostRunSteps(argv, io) {
  const planPath = flagValue(argv, '--plan')
  const when = flagValue(argv, '--when')
  const filesPath = flagValue(argv, '--files-from')
  if (!planPath || !when || !filesPath) {
    io.fail(2, 'invalid args', 'post-run-steps: --plan, --when and --files-from are required')
    return
  }
  if (!POST_RUN_WHEN.includes(when)) {
    io.fail(2, 'invalid args', `post-run-steps: --when ${when} must be post-run, post-merge or accept`)
    return
  }
  const doc = io.readInput(planPath)
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    io.fail(2, 'invalid args', `--plan ${planPath} could not be read or parsed as a plan`)
    return
  }
  const text = io.readText(filesPath)
  if (text == null) {
    io.fail(2, 'invalid args', `--files-from ${filesPath} could not be read`)
    return
  }
  const files = String(text).split('\n').map((l) => l.replace(/\r$/, '').trim()).filter((l) => l !== '')
  io.writeOut(JSON.stringify(selectPostRunSteps(doc, when, files)))
  io.exit(0)
}

export const EXEC_COMMANDS = {
  'post-run-steps': execPostRunSteps,
  report: execReport,
  'review-args': execReviewArgs,
  next: execNext,
  prompt: execPrompt,
  'stage-result': execStageResult,
  'scan-declarations': execScanDeclarations,
  verify: execVerify,
  'notes-audit': execNotesAudit,
  'dispatch-meta': execDispatchMeta,
  provenance: execProvenance,
  'session-meters': execSessionMeters,
  'review-prompt': execReviewPrompt,
  reseat: execReseat,
  'run-ops': execRunOps,
  'follow-ups': execFollowUps,
}
