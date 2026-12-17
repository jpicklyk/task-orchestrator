// run-kernel.mjs - the definitions both sides of a run share: the planner (run-planner-lib.mjs) and the
// run side (run-exec-lib.mjs, lib/run-verify.mjs, run-exec.mjs and the run helper's step command). Each reads
// a plan or a served schema the same way here: a note's served owner and its review lane seat, which declared
// run steps apply, the worktree path key, and the resolved plan with its items, stages and roots.
//
// Pure: no imports, no I/O, no clock.

/** The server feature that serves each note's computed owner (owningSeat). */
export const ORCHESTRATOR_NOTES_FEATURE = 'orchestratorNotes';

/** The seat that owns a note: the served owner (owningSeat) when served, else the note's own seat. */
export function noteOwnerOf(n, served) {
  const v = served ? n.owningSeat : n.seat;
  return v === undefined ? null : v;
}

/**
 * laneReviewNotes(schema, served, orchestratorOwned) -> the review-role notes a review lane can hold: those whose owner is
 * not the orchestrator and whose key is not in `orchestratorOwned` (a planned item's orchestratorNotes). Empty means the
 * item has no review lane.
 */
export function laneReviewNotes(schema, served, orchestratorOwned) {
  const owned = orchestratorOwned instanceof Set ? orchestratorOwned : new Set(orchestratorOwned || []);
  return ((schema && schema.notes) || []).filter(
    (n) => n && n.role === 'review' && noteOwnerOf(n, served) !== 'orchestrator' && !owned.has(n.key)
  );
}

/**
 * laneSeatOf(note, schema, served) -> the review lane seat of a review-role note: its owner (served: owningSeat,
 * else seat), else its reviewer, else the schema's one declared review-phase seat when exactly one, else
 * 'reviewer' (the server default seat).
 */
export function laneSeatOf(note, schema, served) {
  const n = note && typeof note === 'object' ? note : {};
  const owner = noteOwnerOf(n, served);
  if (typeof owner === 'string' && owner) return owner;
  if (n.reviewer) return n.reviewer;
  const reviewSeats = ((schema && schema.seats) || []).filter((x) => x && x.phase === 'review' && x.name !== 'orchestrator');
  if (reviewSeats.length === 1) return reviewSeats[0].name;
  return 'reviewer';
}

/** When a declared step runs: at the run's end, after the merge, or on acceptance before the merge. */
export const POST_RUN_WHEN = Object.freeze(['post-run', 'post-merge', 'accept']);

/** The plan doc's meta.review when the profile declares none: generic, with a fix cycle on a Fail. */
export const genericReview = () => ({ mode: 'generic', onFail: 'fix-cycle' });

// Segment glob match for appliesTo: the appendOnlyFiles semantics (backslash to '/', leading './'
// dropped, case-insensitive, '*' and '?' inside a segment, '**' any number of whole segments).
export function appliesToMatch(claim, patterns) {
  const canon = (x) => String(x).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/{2,}/g, '/');
  const segs = canon(claim).toLowerCase().split('/');
  const segMatch = (pat, text) => {
    let re = '';
    for (const ch of pat) re += ch === '*' ? '[^/]*' : ch === '?' ? '[^/]' : ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    return new RegExp('^' + re + '$').test(text);
  };
  const walk = (ps, pi, ti) => {
    if (pi === ps.length) return ti === segs.length;
    if (ps[pi] === '**') {
      for (let k = ti; k <= segs.length; k++) if (walk(ps, pi + 1, k)) return true;
      return false;
    }
    return ti < segs.length && segMatch(ps[pi], segs[ti]) && walk(ps, pi + 1, ti + 1);
  };
  return (patterns || []).some((pat) => walk(canon(pat).toLowerCase().split('/'), 0, 0));
}

/**
 * selectPostRunSteps(doc, when, files) -> {when, review, steps, skipped}
 * review is doc.meta.review (the generic default when absent). steps are the doc.meta.postRun
 * entries of this `when`, in declared order, kept when they declare no appliesTo or some changed
 * file matches some pattern. skipped lists the same-`when` entries dropped by appliesTo.
 */
export function selectPostRunSteps(doc, when, files) {
  const meta = (doc && doc.meta) || {};
  const review = meta.review && typeof meta.review === 'object' ? meta.review : genericReview();
  const list = Array.isArray(files) ? files : [];
  const steps = [];
  const skipped = [];
  for (const e of Array.isArray(meta.postRun) ? meta.postRun : []) {
    if (!e || e.when !== when) continue;
    if (Array.isArray(e.appliesTo) && e.appliesTo.length > 0 && !list.some((f) => appliesToMatch(f, e.appliesTo))) {
      skipped.push({ step: e.step, reason: 'appliesTo matched no changed file' });
      continue;
    }
    steps.push(e);
  }
  return { when, review, steps, skipped };
}

// ---------------------------------------------------------------------------------------
// The run plan as the run side reads it: the state contract, the resolved plan, an item and its stages and roots.
// ---------------------------------------------------------------------------------------
export const STATE_CONTRACT = 'run-wave/state-v1'

/** The roots an item's declared paths are relativized against: its worktree, then args.repoRoot. */
export function itemRootsOf(plan, item) {
  return [item && item.worktree, plan && plan.repoRoot].filter((r) => typeof r === 'string' && r)
}

/**
 * resolvePlan(core, doc) -> {plan, preflight}.
 * plan = core.normalizeArgs(doc.args).plan; throws 'invalid args: <reason>' on failure - the
 * schema-level reasons normalizeArgs returns already carry that prefix, and the run-level
 * guard reasons (e.g. 'server lacks seats; ...', 'seat entry requires phase0Hooks') do not, so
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
  if (!found) throw new Error(`invalid args: unknown item ${idOrShort}`)
  return found
}

export function findStage(item, seat) {
  const stage = item.stages.find((s) => s.seat === seat)
  if (!stage) throw new Error(`invalid args: unknown seat ${seat} for ${item.short}`)
  return stage
}

/** The key two spellings of one worktree path share: forward slashes, no trailing slash, lower case. */
export const worktreeKey = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
