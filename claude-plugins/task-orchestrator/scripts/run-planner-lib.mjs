// run-planner-lib.mjs — planner core for the run-wave front door.
//
// No wall-clock reads, no non-deterministic randomness, no process access of its own, and no CommonJS-style module
// loading of Node builtins. Its only file reads are default lookups: the plugin's bundled data files
// (hooks/lib/seat-rules.json through seat-rules.mjs, workflows/implement-wave.js through lib/wave-core.mjs, and
// dispatch-policy.json with the project dispatch overlay, .taskorchestrator/dispatch-policy.json, through
// lib/dispatch-overlay.mjs, read only for the run-inserted declarations extractor's class). A caller may replace each
// by passing its own, except planOrchestratorLine's read of seat-rules.json, which takes no parameter.
// A seat's dispatch, rules and skills come only from what the config declares (decision 0024): no default is chosen
// by a seat's name or phase.
// Every other function is a pure function of its arguments — the CLI (run-planner.mjs) supplies
// the clock (`--now`), reads files, and writes stdout/stderr. This module never branches on
// an item-type string; it only reads declared seats, dispatch tables and note schemas from
// the snapshot it is given.
//
// Contract: run-wave/snapshot-v1 in, implement-wave/args-v1 + run-wave/plan-doc-v1 out.

import { isOrchestratorServerKey } from '../hooks/registration.mjs';
import { projectForClass } from './lib/dispatch-overlay.mjs';
import { SEAT_SKILLS_FEATURE, seatSkillsFor, resolveSeatDispatch } from '../hooks/lib/seat-skills.mjs';
import { loadSeatRules, seatRoleOf, seatRulesFor, seatProtocolFor, insertedBindingFor, grammarRulesFor } from '../hooks/lib/seat-rules.mjs';
import { loadWaveCore } from './lib/wave-core.mjs';
import { carryInRecordKeys, fallbackLine, resolveNotePurposes } from '../hooks/lib/note-purpose.mjs';
import { ORCHESTRATOR_BINDING_FEATURE, orchestratorKeysFor, orchestratorLineText } from '../hooks/lib/orchestrator-binding.mjs';

/** The server features the served path reads: per-seat writes and transitions, and the served note owner. */
export const SEAT_WRITES_FEATURE = 'seatWrites';
export const ORCHESTRATOR_NOTES_FEATURE = 'orchestratorNotes';
/** The server feature that serves a seat's own agent, model and effort and a seat-less item's defaultSeats (0024). */
export const SEAT_DISPATCH_FEATURE = 'seatDispatch';
/** The server feature whose `config` `effective` answer carries `runSteps`, the steps declared in config. */
export const RUN_STEPS_FEATURE = 'runSteps';
/** The server features a Method A run requires. */
export const REQUIRED_FEATURES = Object.freeze(['seats', 'dispatchBySeat', 'rules', SEAT_DISPATCH_FEATURE]);
/** The exclusion reason of an item whose type declares no seats: the orchestrator works it inline, never in a run. */
export const NO_DECLARED_SEATS = 'no declared seats';
/** The output contract of a seat that authors independently of another seat (a note it owns declares independent_of). */
export const INDEPENDENT_AUTHOR_OUTPUT = 'independent-author-v1';

/**
 * The triggers (other than start) a seat may send when its declaration lists none. The server serves a seat's
 * transitions only when declared; this mirrors SeatDefinition.kt DEFAULT_TRANSITIONS (a parity test reads that line).
 */
export const SERVER_DEFAULT_TRANSITIONS = Object.freeze(['block', 'hold']);

/** The seat that owns a note: the served owner (owningSeat) when served, else the note's own seat. */
function noteOwnerOf(n, served) {
  const v = served ? n.owningSeat : n.seat;
  return v === undefined ? null : v;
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

export const SNAPSHOT_CONTRACT = 'run-wave/snapshot-v1';
export const PLAN_DOC_CONTRACT = 'run-wave/plan-doc-v1';
export const ARGS_CONTRACT = 'implement-wave/args-v1';
export const PLAN_DOC_MAX_BYTES = 61440;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Reference fields (blocked[].itemId, blockedBy[].itemId, candidates[].parentId) accept what the
// server accepts: a UUID or 8-32 hex characters of one (compact views answer 8-hex ids).
const HEX_REF_RE = /^[0-9a-f]{8,32}$/i;
const isIdRef = (v) => UUID_RE.test(String(v || '')) || HEX_REF_RE.test(String(v || ''));
const idKey = (v) => String(v || '').toLowerCase().replace(/-/g, '');
// Prefix rule: two ids name the same item iff one key is a prefix of the other.
const sameRef = (a, b) => {
  if (a == null || b == null) return false;
  const x = idKey(a);
  const y = idKey(b);
  return x !== '' && y !== '' && (x.startsWith(y) || y.startsWith(x));
};
const candidateMatches = (snap, ref) => {
  const key = idKey(ref);
  const ids = new Set();
  for (const c of (snap && snap.candidates) || []) {
    if (c && typeof c.id === 'string' && idKey(c.id).startsWith(key)) ids.add(c.id);
  }
  return [...ids];
};
// Resolve every reference to the unique matching candidate's full id; no match keeps it as given.
function resolveSnapshotRefs(snap) {
  const resolve = (ref) => {
    const m = candidateMatches(snap, ref);
    return m.length === 1 ? m[0] : ref;
  };
  return {
    ...snap,
    blocked: (Array.isArray(snap.blocked) ? snap.blocked : []).map((b) => ({
      ...b,
      itemId: resolve(b.itemId),
      ...(Array.isArray(b.blockedBy) ? { blockedBy: b.blockedBy.map((bb) => ({ ...bb, itemId: resolve(bb.itemId) })) } : {})
    }))
  };
}
const ROLE_ENUM = new Set(['queue', 'work', 'review', 'blocked', 'terminal']);

const CARRY_IN_PREFIX = 'carry-in-';

/**
 * carryInKeys(keys, recordKeys) -> string[]
 * The carry-in key set: note keys starting 'carry-in-', minus the record notes themselves (`recordKeys`, the item's
 * carry-in-dispositions keys; default the legacy record key), de-duplicated, input order kept.
 */
export function carryInKeys(keys, recordKeys = carryInRecordKeys([])) {
  const out = [];
  for (const k of Array.isArray(keys) ? keys : []) {
    if (typeof k !== 'string' || !k.startsWith(CARRY_IN_PREFIX) || recordKeys.includes(k)) continue;
    if (!out.includes(k)) out.push(k);
  }
  return out;
}

/**
 * isCarryInDisposed(record, key) -> boolean
 * A key is disposed iff some line of the record, after leading whitespace, an optional list marker
 * (-, *, + or N.) and optional backticks around the key, starts with exactly '<key>:'
 * (case-sensitive). A null or non-string record disposes nothing.
 */
export function isCarryInDisposed(record, key) {
  if (typeof record !== 'string') return false;
  for (const line of record.split(/\r?\n/)) {
    let rest = line.replace(/^\s+/, '');
    rest = rest.replace(/^(?:[-*+]|\d+\.)\s+/, '');
    if (rest.startsWith('`')) rest = rest.slice(1);
    if (rest.startsWith(key + ':') || rest.startsWith(key + '`:')) return true;
  }
  return false;
}

// Canonicalises exactly as appendOnlyMatch in workflows/implement-wave.js does (backslash to '/',
// leading './' removed, repeated '/' collapsed), so the planner and the core agree on each entry.
function canonAppendOnly(raw) {
  return String(raw).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/{2,}/g, '/');
}

// Rule-key format (the config rule-key shape): lowercase letters, digits, dot, underscore, hyphen;
// starts alphanumeric; 1-100 characters.
const RULE_KEY_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/;
/** When a declared step runs: at the run's end, after the merge, or on acceptance before the merge. */
export const POST_RUN_WHEN = Object.freeze(['post-run', 'post-merge', 'accept']);
const REVIEW_MODES = ['handoff', 'generic'];
const REVIEW_ON_FAIL = ['stop', 'fix-cycle'];
const isNonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';
// The one predicate for a repo-relative appliesTo pattern list (profile.verify[] and the declared steps).
function badAppliesTo(ap) {
  let bad = !Array.isArray(ap) || ap.length === 0 || ap.some((e) => typeof e !== 'string' || e === '');
  if (!bad) {
    bad = ap.some((raw) => {
      const c = canonAppendOnly(raw);
      const segs = c.split('/');
      return c === '' || c === '.' || /^\//.test(c) || /^[a-zA-Z]:/.test(c) || segs.includes('..');
    });
  }
  return bad;
}
// The one check of a declared step list: profile.postRun, where an entry may carry a command, and the served
// runSteps, where it may not (config is shared by every client of a root; a command stays in the checkout).
function stepListErrors(list, label, { commandAllowed }) {
  if (!Array.isArray(list)) return [`${label} must be an array`];
  const errors = [];
  const seen = new Set();
  list.forEach((e, i) => {
    const at = `${label}[${i}]`;
    const isObj = e && typeof e === 'object' && !Array.isArray(e);
    const stepOk = isObj && typeof e.step === 'string' && RULE_KEY_RE.test(e.step);
    if (!isObj || !stepOk || !POST_RUN_WHEN.includes(e.when)) {
      errors.push(`${at} must have step and when (post-run, post-merge or accept)`);
    }
    if (!isObj) return;
    // A step names a skill for its procedure, a rule for its must-dos, or both. A skill may be
    // plugin-qualified (`plugin:skill`), so it is not held to the rule-key format.
    if (e.skill === undefined && e.rule === undefined) errors.push(`${at} must name a skill, a rule or both`);
    if (e.rule !== undefined && !(typeof e.rule === 'string' && RULE_KEY_RE.test(e.rule))) {
      errors.push(`${at}.rule must be a rule key`);
    }
    if (e.skill !== undefined && !isNonEmptyString(e.skill)) errors.push(`${at}.skill must be a non-empty string`);
    if ('command' in e) {
      if (!commandAllowed) errors.push(`${at}.command is refused: a step's command stays in the checkout`);
      else if (!isNonEmptyString(e.command)) errors.push(`${at}.command must be a non-empty string`);
    }
    if ('appliesTo' in e && badAppliesTo(e.appliesTo)) {
      errors.push(`${at}.appliesTo must be an array of repo-relative patterns`);
    }
    if (typeof e.step === 'string') {
      if (seen.has(e.step)) errors.push(`${at}.step "${e.step}" repeats an earlier step`);
      seen.add(e.step);
    }
  });
  return errors;
}
const genericReview = () => ({ mode: 'generic', onFail: 'fix-cycle' });

/**
 * normalizeReview(review) -> {mode, onFail, skill?, step?}
 * The plan doc's meta.review for a validated profile.review: absent or "generic" is generic with
 * onFail fix-cycle; "handoff" is handoff with onFail fix-cycle; an object keeps its mode, its
 * declared onFail (default fix-cycle) and, for mode handoff only, its declared skill and step.
 */
function normalizeReview(review) {
  if (review === undefined || review === 'generic') return genericReview();
  if (review === 'handoff') return { mode: 'handoff', onFail: 'fix-cycle' };
  const out = { mode: review.mode, onFail: review.onFail === undefined ? 'fix-cycle' : review.onFail };
  if (review.mode === 'handoff') {
    if (review.skill !== undefined) out.skill = review.skill;
    if (review.step !== undefined) out.step = review.step;
  }
  return out;
}

/** normalizePostRun(postRun) -> declared entries in order, {step, when} plus rule/skill/command/appliesTo when declared. */
function normalizePostRun(postRun) {
  if (!Array.isArray(postRun)) return [];
  return postRun.map((e) => {
    const out = { step: e.step, when: e.when };
    if (e.rule !== undefined) out.rule = e.rule;
    if (e.skill !== undefined) out.skill = e.skill;
    if (e.command !== undefined) out.command = e.command;
    if (e.appliesTo !== undefined) out.appliesTo = e.appliesTo;
    return out;
  });
}

/** servedRunSteps(runSteps) -> {errors, steps}: a config answer's runSteps (absent is none), checked and normalized. */
export function servedRunSteps(runSteps) {
  const errors = runSteps === undefined ? [] : stepListErrors(runSteps, 'runSteps', { commandAllowed: false });
  return { errors, steps: errors.length > 0 ? [] : normalizePostRun(runSteps) };
}

/**
 * selectRunSteps(snap) -> {steps, warning?}: the list meta.postRun is built from. The served runSteps when the
 * server advertises the feature and config declares the key (an empty list included), else profile.postRun, which
 * is deprecated and warned about when it holds entries.
 */
function selectRunSteps(snap) {
  const served = Array.isArray(snap.features) && snap.features.includes(RUN_STEPS_FEATURE);
  if (served && snap.runSteps !== undefined) return { steps: snap.runSteps };
  const steps = snap.profile && snap.profile.postRun;
  if (!Array.isArray(steps) || steps.length === 0) return { steps };
  return {
    steps,
    warning: served
      ? 'run-profile.json postRun is deprecated, honoured this release only; declare run_steps in config.yaml'
      : 'the server does not serve run_steps; using run-profile.json postRun'
  };
}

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

/**
 * validateSnapshot(snap) -> {ok:true} | {ok:false, errors:string[]}
 * Structural check: contract id, UUID-shaped ids, role enum membership (case-sensitive),
 * every candidate has a `schemas` entry. Duplicate ids across sources are never an error.
 */
// Exclusion reason for an explicitly blocked candidate: names the pending decision, the answered-but-
// unresumed decision, or the block reason when the snapshot entry carries them (S12).
function explicitBlockReason(entry) {
  const reason = entry && typeof entry.reason === 'string' ? entry.reason : null;
  const dec = entry && typeof entry.decisionId === 'string' ? entry.decisionId.slice(0, 8) : null;
  if (reason === 'awaiting_decision' && dec) {
    return entry.resumable === true
      ? `decision ${dec} answered: resume first`
      : `awaiting decision ${dec}`;
  }
  if (reason) return `explicitly blocked (${reason})`;
  return 'explicitly blocked';
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStringArray = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string');

// The errors of one schemas entry's served `orchestrator` member (an absent member is no error).
function orchestratorMemberErrors(id, o) {
  if (!isPlainObject(o)) return [`item ${id}: orchestrator must be an object`];
  const errors = [];
  for (const k of ['rules', 'skills']) {
    if (o[k] !== undefined && !isStringArray(o[k])) errors.push(`item ${id}: orchestrator.${k} must be an array of strings`);
  }
  if (o.traits !== undefined) {
    if (!Array.isArray(o.traits) || !o.traits.every((t) => isPlainObject(t) && typeof t.name === 'string')) {
      errors.push(`item ${id}: orchestrator.traits must be an array of objects with a string name`);
    } else {
      o.traits.forEach((t, i) => {
        for (const k of ['rules', 'skills']) {
          if (t[k] !== undefined && !isStringArray(t[k])) {
            errors.push(`item ${id}: orchestrator.traits[${i}].${k} must be an array of strings`);
          }
        }
      });
    }
  }
  return errors;
}

export function validateSnapshot(snap) {
  const errors = [];
  if (!snap || typeof snap !== 'object' || Array.isArray(snap)) {
    return { ok: false, errors: ['snapshot must be an object'] };
  }
  if (snap.contract !== SNAPSHOT_CONTRACT) {
    errors.push(`contract must be ${SNAPSHOT_CONTRACT}`);
  }
  const candidates = Array.isArray(snap.candidates) ? snap.candidates : [];
  const schemas = snap.schemas && typeof snap.schemas === 'object' ? snap.schemas : {};
  for (const c of candidates) {
    if (!c || !UUID_RE.test(String(c.id || ''))) {
      errors.push(`candidate id not a UUID: ${c && c.id}`);
    }
    if (c && c.parentId != null && !isIdRef(c.parentId)) {
      errors.push(`candidate ${c.id}: parentId not a UUID or 8-32 hex id: ${c.parentId}`);
    }
    if (!c || !ROLE_ENUM.has(c.role)) {
      errors.push(`candidate ${c && c.id}: invalid role ${c && c.role}`);
    }
    if (c && !(c.id in schemas)) {
      errors.push(`candidate ${c.id}: missing schemas entry`);
    }
  }
  const blocked = Array.isArray(snap.blocked) ? snap.blocked : [];
  for (const b of blocked) {
    if (!b || !isIdRef(b.itemId)) {
      errors.push(`blocked itemId not a UUID or 8-32 hex id: ${b && b.itemId}`);
    } else if (candidateMatches(snap, b.itemId).length > 1) {
      errors.push(`blocked itemId ambiguous: ${b.itemId} matches more than one candidate`);
    }
    if (!b || !ROLE_ENUM.has(b.role)) {
      errors.push(`blocked ${b && b.itemId}: invalid role ${b && b.role}`);
    }
    if (b && b.resumable != null && typeof b.resumable !== 'boolean') {
      errors.push(`blocked ${b.itemId}: resumable must be boolean`);
    }
    if (b && b.reason != null && typeof b.reason !== 'string') {
      errors.push(`blocked ${b.itemId}: reason must be a string`);
    }
    if (b && b.decisionId != null && typeof b.decisionId !== 'string') {
      errors.push(`blocked ${b.itemId}: decisionId must be a string`);
    }
    for (const bb of (b && b.blockedBy) || []) {
      if (!bb || !isIdRef(bb.itemId)) {
        errors.push(`blocker itemId not a UUID or 8-32 hex id: ${bb && bb.itemId}`);
      } else if (candidateMatches(snap, bb.itemId).length > 1) {
        errors.push(`blocker itemId ambiguous: ${bb.itemId} matches more than one candidate`);
      }
      if (bb && bb.role != null && !ROLE_ENUM.has(bb.role)) {
        errors.push(`blocker ${bb.itemId}: invalid role ${bb.role}`);
      }
      if (bb && bb.effectiveUnblockRole != null && !ROLE_ENUM.has(bb.effectiveUnblockRole)) {
        errors.push(`blocker ${bb.itemId}: invalid effectiveUnblockRole ${bb.effectiveUnblockRole}`);
      }
    }
  }
  for (const [id, schema] of Object.entries(schemas)) {
    for (const note of (schema && schema.notes) || []) {
      if (note.seat !== undefined && note.seat !== null && typeof note.seat !== 'string') {
        errors.push(`item ${id}: note ${note.key} has a non-string seat`);
      }
    }
  }
  for (const [id, schema] of Object.entries(schemas)) {
    if (schema && schema.orchestrator !== undefined) errors.push(...orchestratorMemberErrors(id, schema.orchestrator));
  }
  if (snap.scopes !== undefined) {
    const sc = snap.scopes;
    if (sc === null || typeof sc !== 'object' || Array.isArray(sc)) {
      errors.push('scopes must be an object');
    } else {
      const candidateIds = new Set(candidates.map((c) => c && c.id));
      for (const [id, entry] of Object.entries(sc)) {
        if (!candidateIds.has(id)) {
          errors.push(`scopes ${id}: not a candidate`);
          continue;
        }
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          errors.push(`scopes ${id}: entry must be an object`);
          continue;
        }
        if (!Array.isArray(entry.files) || entry.files.some((k) => typeof k !== 'string')) {
          errors.push(`scopes ${id}: files must be an array of strings`);
        }
        if (entry.dependsOn !== undefined && (!Array.isArray(entry.dependsOn) || entry.dependsOn.some((k) => typeof k !== 'string'))) {
          errors.push(`scopes ${id}: dependsOn must be an array of strings`);
        }
      }
    }
  }
  if (snap.missingNotes !== undefined) {
    const mn = snap.missingNotes;
    if (mn === null || typeof mn !== 'object' || Array.isArray(mn)) {
      errors.push('missingNotes must be an object');
    } else {
      for (const [id, keys] of Object.entries(mn)) {
        if (!Array.isArray(keys) || keys.some((k) => typeof k !== 'string')) errors.push(`missingNotes ${id}: keys must be an array of strings`);
      }
    }
  }
  if (snap.carryIns !== undefined) {
    const ci = snap.carryIns;
    if (ci === null || typeof ci !== 'object' || Array.isArray(ci)) {
      errors.push('carryIns must be an object');
    } else {
      const candidateIds = new Set(candidates.map((c) => c && c.id));
      for (const [id, entry] of Object.entries(ci)) {
        if (!candidateIds.has(id)) {
          errors.push(`carryIns ${id}: not a candidate`);
          continue;
        }
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          errors.push(`carryIns ${id}: entry must be an object`);
          continue;
        }
        if (!Array.isArray(entry.keys) || entry.keys.some((k) => typeof k !== 'string')) {
          errors.push(`carryIns ${id}: keys must be an array of strings`);
        }
        if (entry.dispositions !== undefined && entry.dispositions !== null && typeof entry.dispositions !== 'string') {
          errors.push(`carryIns ${id}: dispositions must be a string or null`);
        }
      }
    }
  }
  if (snap.otherRuns !== undefined) {
    if (!Array.isArray(snap.otherRuns)) {
      errors.push('otherRuns must be an array');
    } else {
      const strOrNull = (v) => v === null || v === undefined || typeof v === 'string';
      snap.otherRuns.forEach((r, i) => {
        if (!r || typeof r !== 'object' || Array.isArray(r)) {
          errors.push(`otherRuns[${i}] must be an object`);
          return;
        }
        if (!isNonEmptyString(r.runId)) errors.push(`otherRuns[${i}].runId must be a non-empty string`);
        if (!strOrNull(r.label) || !strOrNull(r.scopeId) || !strOrNull(r.worktree) || !strOrNull(r.branch)) {
          errors.push(`otherRuns[${i}]: label, scopeId, worktree and branch must be strings or null`);
        }
        if (!Array.isArray(r.members) || r.members.some((m) => typeof m !== 'string' || m === '')) {
          errors.push(`otherRuns[${i}].members must be an array of ids`);
        }
        if (r.claims !== undefined) {
          const c = r.claims;
          if (!c || typeof c !== 'object' || Array.isArray(c)
            || Object.values(c).some((f) => !Array.isArray(f) || f.some((x) => typeof x !== 'string'))) {
            errors.push(`otherRuns[${i}].claims must map member ids to arrays of strings`);
          }
        }
      });
    }
  }
  // E1 (blocker B1): git.repoRoot and profile are load-bearing for assembleArgs (worktree paths,
  // <scratchpad>/<worktree> substitution) but were never validated, so a snapshot missing either
  // passed silently and produced broken paths downstream.
  const repoRoot = snap.git && snap.git.repoRoot;
  if (typeof repoRoot !== 'string' || repoRoot.trim() === '') {
    errors.push('git.repoRoot must be a non-empty string');
  }
  if (snap.profile !== undefined && (typeof snap.profile !== 'object' || snap.profile === null || Array.isArray(snap.profile))) {
    errors.push('profile must be an object');
  }
  if (snap.profile && typeof snap.profile === 'object' && !Array.isArray(snap.profile) && 'appendOnlyFiles' in snap.profile) {
    const aof = snap.profile.appendOnlyFiles;
    if (!Array.isArray(aof) || aof.some((e) => typeof e !== 'string' || e === '')) {
      errors.push('profile.appendOnlyFiles must be an array of strings');
    } else {
      for (const raw of aof) {
        const c = canonAppendOnly(raw);
        const segs = c.split('/');
        if (c === '' || c === '.' || /^\//.test(c) || /^[a-zA-Z]:/.test(c) || segs.includes('..') || segs.every((g) => g === '*' || g === '**')) {
          errors.push(`profile.appendOnlyFiles entry "${raw}" is not a repo-relative file pattern`);
        }
      }
    }
  }
  if (snap.profile && typeof snap.profile === 'object' && !Array.isArray(snap.profile)) {
    if (Array.isArray(snap.profile.verify)) {
      snap.profile.verify.forEach((entry, i) => {
        if (!entry || typeof entry !== 'object' || !('appliesTo' in entry)) return;
        if (badAppliesTo(entry.appliesTo)) errors.push(`profile.verify[${i}].appliesTo must be an array of repo-relative patterns`);
      });
    }
    if ('postRun' in snap.profile) {
      errors.push(...stepListErrors(snap.profile.postRun, 'profile.postRun', { commandAllowed: true }));
    }
    if ('review' in snap.profile) {
      const rv = snap.profile.review;
      if (typeof rv === 'string') {
        if (!REVIEW_MODES.includes(rv)) errors.push('profile.review must be "handoff", "generic" or an object');
      } else if (!rv || typeof rv !== 'object' || Array.isArray(rv)) {
        errors.push('profile.review must be "handoff", "generic" or an object');
      } else {
        if (!REVIEW_MODES.includes(rv.mode)) errors.push('profile.review.mode must be handoff or generic');
        if ('skill' in rv ? !isNonEmptyString(rv.skill) : rv.mode === 'handoff') {
          errors.push('profile.review.skill must be a non-empty string');
        }
        if ('step' in rv && !isNonEmptyString(rv.step)) errors.push('profile.review.step must be a non-empty string');
        if ('onFail' in rv && !REVIEW_ON_FAIL.includes(rv.onFail)) errors.push('profile.review.onFail must be stop or fix-cycle');
      }
    }
    if ('knownRed' in snap.profile) {
      const kr = snap.profile.knownRed;
      if (!Array.isArray(kr)) {
        errors.push('profile.knownRed must be an array');
      } else {
        const nonEmpty = (x) => typeof x === 'string' && x.trim() !== '';
        // Strict YYYY-MM-DD: the fields must round-trip through a local Date, so 2026-02-31 is refused
        // (Date.parse would roll it over to March 3).
        const realDate = (s) => {
          const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
          if (!m) return false;
          const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
          const dt = new Date(y, mo - 1, d);
          return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d;
        };
        kr.forEach((e, i) => {
          const isObj = e && typeof e === 'object' && !Array.isArray(e);
          const okDate = isObj && typeof e.expires === 'string' && realDate(e.expires);
          const ok = isObj && nonEmpty(e.test) && nonEmpty(e.reason)
            && (okDate || (e.expires === undefined && nonEmpty(e.tracking)))
            && (e.tracking === undefined || nonEmpty(e.tracking))
            && (e.expires === undefined || okDate);
          if (!ok) errors.push(`profile.knownRed[${i}] must have test, reason and expires (YYYY-MM-DD) or tracking`);
        });
      }
    }
    if ('redProofShapesWithoutOrchestrator' in snap.profile) {
      const rs = snap.profile.redProofShapesWithoutOrchestrator;
      if (!Array.isArray(rs) || !rs.every(isNonEmptyString)) {
        errors.push('profile.redProofShapesWithoutOrchestrator must be an array of non-empty strings');
      }
    }
  }
  if ('runSteps' in snap) errors.push(...stepListErrors(snap.runSteps, 'runSteps', { commandAllowed: false }));
  // probe is load-bearing for chooseEntry (entry mode) and assembleArgs' capabilities
  // (pluginVersion, phase0Hooks) — a snapshot silently missing it planned pre-entered
  // without any signal (observation a0d31e5b). Required, unlike profile.
  if (typeof snap.probe !== 'object' || snap.probe === null || Array.isArray(snap.probe)) {
    errors.push('probe must be an object');
  }
  return errors.length ? { ok: false, errors } : { ok: true };
}

/**
 * compareVersions(a, b) -> -1 | 0 | 1 | null
 * Compares two 'x.y.z' strings. Returns null when either is not that shape.
 */
export function compareVersions(a, b) {
  const re = /^\d+\.\d+\.\d+$/;
  if (typeof a !== 'string' || typeof b !== 'string' || !re.test(a) || !re.test(b)) return null;
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

/**
 * probeFrom({pluginRoot, pluginJsonText, subagentStartText, phaseGuardText, settings, serverCompat, mcpServerKey})
 * -> {pluginRoot, pluginVersion|null, phase0Hooks, hookMarkers:{subagentSkip, seatTokenFilter},
 *     workflowSizeGuideline|null, allow:{workflow, mcp, bashGit, bashNode}, serverCompat:null|string,
 *     mcpServerKey:null|string}
 * mcpServerKey is passed through (the CLI resolves it with hooks/lib/mcp-registrations.mjs
 * resolveOrchestratorEntryKey): the registered orchestration entry key, null when none.
 * phase0Hooks needs plugin >= 3.8.0, the subagent-start workflow-subagent skip and the 4.0
 * phase-guard-record seat filter (it skips any call that carries a top-level seatToken). serverCompat
 * is passed through: null when compatible or no API URL resolved, else the server-compat warning line
 * (the CLI computes it with hooks/lib/server-compat.mjs checkServer; this function stays pure).
 */
export function probeFrom({ pluginRoot, pluginJsonText, subagentStartText, phaseGuardText, settings, serverCompat, mcpServerKey } = {}) {
  let pluginVersion = null;
  if (typeof pluginJsonText === 'string' && pluginJsonText.trim() !== '') {
    try {
      const pkg = JSON.parse(pluginJsonText);
      pluginVersion = typeof pkg.version === 'string' ? pkg.version : null;
    } catch {
      pluginVersion = null;
    }
  }

  const subagentSkip = typeof subagentStartText === 'string' && subagentStartText.includes('workflow-subagent');
  const seatTokenFilter = typeof phaseGuardText === 'string' && phaseGuardText.includes('seatToken');
  const versionCmp = pluginVersion != null ? compareVersions(pluginVersion, '3.8.0') : null;
  const phase0Hooks = !!(versionCmp !== null && versionCmp >= 0 && subagentSkip && seatTokenFilter);

  const settingsList = Array.isArray(settings) ? settings : [];
  let workflowSizeGuideline = null;
  const allow = { workflow: false, mcp: false, bashGit: false, bashNode: false };
  for (const text of settingsList) {
    if (typeof text !== 'string' || text.trim() === '') continue;
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      continue;
    }
    if (workflowSizeGuideline == null && typeof parsed.workflowSizeGuideline === 'string') {
      workflowSizeGuideline = parsed.workflowSizeGuideline;
    }
    const list = parsed && parsed.permissions && parsed.permissions.allow;
    if (Array.isArray(list)) {
      for (const entry of list) {
        if (entry === 'Workflow' || entry === 'Workflow(task-orchestrator:implement-wave)') allow.workflow = true;
        const mcpWildcard = /^mcp__(.+)__\*$/.exec(entry);
        if (mcpWildcard && isOrchestratorServerKey(mcpWildcard[1])) allow.mcp = true;
        if (entry === 'Bash(git:*)') allow.bashGit = true;
        if (entry === 'Bash(node:*)') allow.bashNode = true;
      }
    }
  }

  return {
    pluginRoot: pluginRoot ?? null,
    pluginVersion,
    phase0Hooks,
    hookMarkers: { subagentSkip, seatTokenFilter },
    workflowSizeGuideline,
    allow,
    serverCompat: typeof serverCompat === 'string' && serverCompat !== '' ? serverCompat : null,
    mcpServerKey: typeof mcpServerKey === 'string' && mcpServerKey !== '' ? mcpServerKey : null
  };
}

/**
 * chooseMode(snap, requested='auto') -> 'shared' | 'per-item'
 * auto = shared iff every non-container candidate shares one non-null parentId.
 */
export function chooseMode(snap, requested = 'auto') {
  if (requested === 'shared' || requested === 'per-item') return requested;
  const items = ((snap && snap.candidates) || []).filter((c) => !c.hasChildren);
  if (items.length === 0) return 'per-item';
  const parents = items.map((c) => c.parentId ?? null);
  if (parents.some((p) => p == null)) return 'per-item';
  // Prefix rule: a compact 8-hex parentId and its full UUID name one parent.
  const longest = parents.reduce((a, b) => (idKey(b).length > idKey(a).length ? b : a));
  return parents.every((p) => sameRef(p, longest)) ? 'shared' : 'per-item';
}

/**
 * chooseEntry(probe, requested='auto') -> 'seat' | 'pre-entered'
 * auto = seat iff probe.phase0Hooks.
 */
export function chooseEntry(probe, requested = 'auto') {
  if (requested === 'seat' || requested === 'pre-entered') return requested;
  return probe && probe.phase0Hooks ? 'seat' : 'pre-entered';
}

/** Keys of `keys` whose schema entry is explicitly optional (`required === false`), in `keys` order. A note with no `required` field stays audited as before. */
function optionalOf(keys, notes) {
  return keys.filter((k) => {
    const n = notes.find((x) => x.key === k);
    return !!n && n.required === false;
  });
}

/**
 * noteLimitsOf(keys, notes) -> {<key>: <maxLength>} over the owned keys whose schema entry has an
 * integer maxLength >= 1, in key order; null when none has one (the stage then carries no field).
 */
function noteLimitsOf(keys, notes) {
  const out = {};
  for (const k of keys) {
    const n = notes.find((x) => x.key === k);
    if (n && Number.isInteger(n.maxLength) && n.maxLength >= 1) out[k] = n.maxLength;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * testPlanInputsOf(notes, seatName) -> the keys of the schema's queue-role notes whose skill equals the
 * skill of a note the seat `seatName` owns, in schema order. Computed from the schema, so a resumed item
 * whose queue stages are skipped still names them.
 */
function testPlanInputsOf(notes, seatName, served) {
  const skills = new Set(notes.filter((n) => noteOwnerOf(n, served) === seatName).flatMap(noteSkills));
  return notes.filter((n) => n.role === 'queue' && noteSkills(n).some((s) => skills.has(s))).map((n) => n.key);
}

/** Every skill a schema note names, in order: its `skills` array when non-empty, else `[skill]`, else []. */
function noteSkills(n) {
  if (!n) return [];
  if (Array.isArray(n.skills) && n.skills.length > 0) return n.skills.filter((s) => typeof s === 'string' && s);
  return typeof n.skill === 'string' && n.skill ? [n.skill] : [];
}

/**
 * ownership(schema, phases) -> {unowned:string[], orchestratorNotes:string[]}
 * In schema note order (notes scoped to `phases`); `unowned` lists only REQUIRED notes whose
 * seat is null, names an undeclared seat, or names a seat declared for a different phase.
 * served (the server advertises orchestratorNotes): ownership reads each note's served owningSeat instead.
 */
export function ownership(schema, phases, served = false) {
  const declaredSeatsByPhase = {};
  for (const s of (schema && schema.seats) || []) {
    if (!declaredSeatsByPhase[s.phase]) declaredSeatsByPhase[s.phase] = new Set();
    declaredSeatsByPhase[s.phase].add(s.name);
  }
  const orchestratorDeclared = Object.values(declaredSeatsByPhase).some((set) => set.has('orchestrator'));
  const unowned = [];
  const orchestratorNotes = [];
  for (const note of (schema && schema.notes) || []) {
    if (!phases.includes(note.role)) continue;
    if (served) {
      // served owner: the server resolved each note's owning seat (orchestrator in any phase, null when unowned)
      if (note.owningSeat === 'orchestrator') orchestratorNotes.push(note.key);
      else if (typeof note.owningSeat !== 'string' && note.required) unowned.push(note.key);
      continue;
    }
    // old path: remove one release after orchestratorNotes
    // A note with seat `orchestrator` is orchestrator-owned whenever the schema declares that seat in
    // ANY phase (it is commonly declared for work only while its notes sit in review).
    if (note.seat === 'orchestrator' && orchestratorDeclared) {
      orchestratorNotes.push(note.key);
      continue;
    }
    const declaredForPhase = declaredSeatsByPhase[note.role] || new Set();
    const owned = note.seat != null && declaredForPhase.has(note.seat);
    if (!owned && note.required) {
      unowned.push(note.key);
    }
  }
  return { unowned, orchestratorNotes };
}

/** The inserted extractor stage's seat name: the seat rule role of a declarations-v1 stage. */
const EXTRACTOR_SEAT = seatRoleOf({ output: 'declarations-v1' });
/** The dispatch-policy class of the run-inserted extractor, which no config declares (plugin mechanics). */
export const EXTRACTOR_CLASS = 'extraction';

/**
 * resolveDispatch(schema, seat, phase, {enters, implicitOwner, base}): the seat dispatch resolver, shared with the hooks
 * (`resolveSeatDispatch` in hooks/lib/seat-skills.mjs, which states the precedence).
 */
export const resolveDispatch = resolveSeatDispatch;

/**
 * featureReviewDispatchErrors(snap) -> string[]: the plan error for the scope parent's review seat when the snapshot
 * carries its schema (ancestorSchema), the schema has a review phase, and the seat's dispatch (its entry, then the review
 * phase's, then its override; the first declared review seat, else 'reviewer') resolves with no model or effort.
 */
export function featureReviewDispatchErrors(snap) {
  const schema = snap && isPlainObject(snap.ancestorSchema) ? snap.ancestorSchema : null;
  if (!schema || !(schema.notes || []).some((n) => n && n.role === 'review')) return [];
  const declared = (schema.seats || []).find((x) => x && x.phase === 'review' && x.name !== 'orchestrator');
  const seat = declared ? declared.name : 'reviewer';
  const err = dispatchErrorOf(resolveDispatch(schema, seat, 'review', { implicitOwner: true }), seat, { id: snap.ancestorId });
  return err ? [err.replace(`of item`, `of feature`)] : [];
}

/** The plan error for a seat whose dispatch resolves with no model or no effort, or null when both are set. */
function dispatchErrorOf(dispatch, seat, candidate) {
  const missing = ['model', 'effort'].filter((f) => !(dispatch && typeof dispatch[f] === 'string' && dispatch[f]));
  if (!missing.length) return null;
  const short = (candidate && candidate.short) || shortFromId(candidate && candidate.id);
  return `plan: seat ${seat} of item ${short} has no ${missing.join(' or ')}: declare model and effort on the seat (or in a trait's dispatch)`;
}

function orderByAfter(seats) {
  const byName = new Map(seats.map((s) => [s.name, s]));
  const visited = new Set();
  const result = [];
  function visit(s) {
    if (visited.has(s.name)) return;
    visited.add(s.name);
    for (const dep of s.after || []) {
      const d = byName.get(dep);
      if (d) visit(d);
    }
    result.push(s);
  }
  for (const s of seats) visit(s);
  return result;
}

function deriveRulesSkills(ownedKeys, allNotes, servedKeys, table) {
  const rules = [];
  const skills = [];
  const owned = ownedKeys.map((k) => allNotes.find((n) => n.key === k));
  for (const note of owned) {
    for (const skill of noteSkills(note)) {
      if (servedKeys.has(skill)) {
        if (!rules.includes(skill)) rules.push(skill);
      } else if (!skills.includes(skill)) {
        skills.push(skill);
      }
    }
  }
  return { rules, skills, grammar: grammarRulesFor(table, owned) };
}

/*
 * A stage's rules come from the seat rule table (hooks/lib/seat-rules.mjs seatRulesFor): the grammar of the seat's
 * parsed-format notes, the note-derived rules, then the seat's declared `rules` list (none when it declares none), filtered by the served keys. A declared key that is
 * not served, and another role's protocol key, are reported as degradations. The protocol key is added at prompt time
 * (promptKeysFor); the commit protocol of a writing seat is resolved here (seatRulesFor writes).
 */

/**
 * reviewSeatSkillsOf(schema, skillsServed, served) -> {<lane seat>: [skills]} | null
 * Over the same lane seats as reviewRulesOf; a seat with no skills is omitted, null when none has any.
 */
function reviewSeatSkillsOf(schema, skillsServed, served) {
  const out = {};
  const declaredSeats = schema.seats || [];
  const seen = new Set();
  for (const n of schema.notes || []) {
    if (!n || n.role !== 'review' || noteOwnerOf(n, served) === 'orchestrator') continue;
    const seat = laneSeatOf(n, schema, served);
    if (seen.has(seat)) continue;
    seen.add(seat);
    const decl = declaredSeats.find((x) => x.name === seat && x.phase === 'review');
    const sk = seatSkillsFor(skillsServed && decl ? decl.skills : undefined);
    if (sk.length) out[seat] = sk;
  }
  return Object.keys(out).length ? out : null;
}

/** The lane seats of the schema's review-role notes in first-seen order (orchestrator-owned notes excluded). */
function reviewSeatsOf(schema, served) {
  const out = [];
  for (const n of schema.notes || []) {
    if (!n || n.role !== 'review' || noteOwnerOf(n, served) === 'orchestrator') continue;
    const seat = laneSeatOf(n, schema, served);
    if (!out.includes(seat)) out.push(seat);
  }
  return out;
}

/**
 * reviewRulesOf(schema, servedKeys) -> {reviewRules, degradations}
 * reviewRules is {<lane seat>: [keys]} over the seats of the schema's review-role notes (the lane seat expression
 * reviewWaveArgs uses), omitted keys with no rule; the grammar of the lane seat's review notes, then its declared
 * `rules`. null when no lane has one.
 */
function reviewRulesOf(schema, servedKeys, table, served, seatsServed) {
  const out = {};
  const degradations = [];
  const declaredSeats = schema.seats || [];
  const reviewNotes = (schema.notes || []).filter((n) => n && n.role === 'review' && noteOwnerOf(n, served) !== 'orchestrator');
  const seen = new Set();
  for (const n of reviewNotes) {
    const seat = laneSeatOf(n, schema, served);
    if (seen.has(seat)) continue;
    seen.add(seat);
    // served path (seatWrites): the protocol is the read-only one (a review lane never writes); old path: the
    // 'reviewer' role row's protocol (remove one release after seatWrites).
    const laneRole = seatsServed ? null : 'reviewer';
    const laneProtocol = seatsServed ? seatProtocolFor(table, { enters: false, writes: false }) : undefined;
    // The lane's review-note skills that name a served rule, read here only to report another role's protocol key:
    // review-wave args deliver a lane's note rules to it themselves.
    const laneNoteRules = [];
    for (const m of reviewNotes) {
      if (laneSeatOf(m, schema, served) !== seat) continue;
      for (const sk of noteSkills(m)) if (servedKeys.has(sk) && !laneNoteRules.includes(sk)) laneNoteRules.push(sk);
    }
    const fromNotes = seatRulesFor(table, { role: laneRole, seat, noteRules: laneNoteRules, declared: [], served: servedKeys, protocol: laneProtocol });
    degradations.push(...fromNotes.degradations);
    const decl = declaredSeats.find((x) => x.name === seat && x.phase === 'review');
    const grammar = grammarRulesFor(table, reviewNotes.filter((m) => laneSeatOf(m, schema, served) === seat));
    const r = seatRulesFor(table, { role: laneRole, seat, grammar, declared: decl ? decl.rules : undefined, served: servedKeys, protocol: laneProtocol });
    degradations.push(...r.degradations);
    if (r.rules.length) out[seat] = r.rules;
  }
  return { reviewRules: Object.keys(out).length ? out : null, degradations };
}

/**
 * deriveStages(candidate, schemaEntry, ctx) -> {stages, orchestratorNotes, unownedRequired,
 *   schemaFree, hasReviewPhase, warnings, degradations, exclude:null|string}
 * ctx = {rulesServed:[{key,rulesVersion}], noteOwners:[{key, seat}], features:[string], seatRules}
 * seatRules is the seat rule table (default: loadSeatRules()); it names each stage's protocol key.
 * An item whose type declares no seats (a schema-free item, or a schema whose `seats` is empty or absent, which a
 * server serves `defaultSeats` for) is excluded with NO_DECLARED_SEATS: the orchestrator works it inline (0024).
 * Seat skills (stage `seatSkills`, result `reviewSeatSkills`) are the seat's declared list, honoured only when
 * features lists `seatSkills`; a seat that declares none gets none. Each is emitted only when non-empty.
 * A stage's dispatch is resolveDispatch's; a seat whose model or effort resolves to nothing is named in
 * `dispatchErrors`, which the run planner raises for admitted items only.
 * noteOwners are this item's notes whose owner seat notes_read list reported (owner.seat, shown only
 * when the caller may see attribution); a resumed work seat whose every owned note is owned by that
 * seat is skipped. A note with no owner row never skips a seat.
 * A stage owning notes with an integer maxLength >= 1 carries noteLimits {<key>: <maxLength>}. A seat that owns a
 * note whose served `independentOf` names another seat authors independently of it: its stage takes the
 * independent-author-v1 contract, carries inputNotes (the schema's queue-role notes sharing its notes' skills) and,
 * in work with reads_exclude, gets the declarations extractor inserted before it. Each is emitted only when non-empty.
 */
export function deriveStages(candidate, schemaEntry, ctx = {}) {
  const rulesServed = ctx.rulesServed || [];
  const noteOwners = ctx.noteOwners || [];
  const skillsServed = Array.isArray(ctx.features) && ctx.features.includes(SEAT_SKILLS_FEATURE);
  const servedKeys = new Set(rulesServed.map((r) => r.key));
  const seatRules = ctx.seatRules || loadSeatRules();
  const features = Array.isArray(ctx.features) ? ctx.features : [];
  // served path: the server advertises seatWrites and the table carries capabilities; the owner is served with
  // orchestratorNotes. Old path (neither): remove one release after seatWrites/orchestratorNotes.
  const seatsServed = features.includes(SEAT_WRITES_FEATURE) && !!seatRules.capabilities;
  const ownerServed = features.includes(ORCHESTRATOR_NOTES_FEATURE);
  const ownerSeatByKey = new Map(noteOwners.map((n) => [n.key, n.seat]));
  const warnings = [];
  const degradations = [];
  const dispatchErrors = [];

  const schemaFree = !schemaEntry || schemaEntry.status === 'not-found';
  const declaredSeats = schemaFree ? [] : (schemaEntry.seats || []);
  if (declaredSeats.length === 0) {
    // Decision 0024: a type that runs agents in a run declares its seats; one that declares none (a schema-free item
    // included) is worked by the orchestrator directly, never dispatched with seats it cannot bind or route.
    if (schemaFree) warnings.push('/manage-schemas suggestion');
    return {
      stages: [],
      orchestratorNotes: [],
      unownedRequired: [],
      schemaFree,
      hasReviewPhase: !schemaFree && (schemaEntry.notes || []).some((n) => n && n.role === 'review'),
      warnings,
      degradations,
      dispatchErrors,
      exclude: NO_DECLARED_SEATS
    };
  }

  const schema = schemaEntry;
  const notes = schema.notes || [];
  const hasReviewPhase = notes.some((n) => n.role === 'review');
  const isResumed = candidate.role === 'work';
  const phases = isResumed ? ['work'] : ['queue', 'work'];

  const own = ownership(schema, ['queue', 'work', 'review'], ownerServed);
  if (own.unowned.length) {
    return {
      stages: [],
      orchestratorNotes: own.orchestratorNotes,
      unownedRequired: own.unowned,
      schemaFree: false,
      hasReviewPhase,
      warnings,
      degradations,
      dispatchErrors,
      exclude: `unowned required note(s) ${own.unowned.join(', ')}`
    };
  }
  const orchestratorNotes = own.orchestratorNotes;
  // The seats that author independently of another seat: each owner of a note whose served independentOf names one.
  const independentSeats = new Set(
    notes
      .filter((n) => n && Array.isArray(n.independentOf) && n.independentOf.some((x) => typeof x === 'string' && x))
      .map((n) => noteOwnerOf(n, ownerServed))
      .filter((x) => typeof x === 'string' && x)
  );

  const stages = [];
  // The type itself declares no seat that can plan (the planner-v1 rule below), so no run declares files for the
  // item. A resumed item of a type that has one only lacks the stage in this plan.
  const noPlannerSeat = !declaredSeats.some(
    (s) => s.phase === 'queue' && s.name !== 'orchestrator' && !(s.after && s.after.length)
  );

  {
    const queueSeats = orderByAfter(declaredSeats.filter((s) => s.phase === 'queue'));
    const workSeats = orderByAfter(declaredSeats.filter((s) => s.phase === 'work'));
    const orderedSeats = phases.includes('queue') ? [...queueSeats, ...workSeats] : workSeats;

    let firstQueueAssigned = false;
    for (const s of orderedSeats) {
      if (s.name === 'orchestrator') continue; // never a stage - its notes are in orchestratorNotes
      if (!phases.includes(s.phase)) continue;
      if (isResumed && s.phase === 'queue') continue;

      const seatNotes = notes.filter((n) => n.role === s.phase && noteOwnerOf(n, ownerServed) === s.name).map((n) => n.key);

      // Resume skip: every note this seat owns already exists and is owned by this seat (the server
      // enforces the lane, so another seat could not have written it).
      if (isResumed && seatNotes.length
        && seatNotes.every((k) => ownerSeatByKey.get(k) === s.name)) {
        continue;
      }

      const isFirstQueue = s.phase === 'queue' && !(s.after && s.after.length) && !firstQueueAssigned;
      if (isFirstQueue) firstQueueAssigned = true;
      const enters = !!s.enters;
      const writes = seatsServed ? s.writes === true : s.phase === 'work';
      const isIndependentAuthor = independentSeats.has(s.name);

      let output;
      if (isFirstQueue) output = 'planner-v1';
      else if (s.phase === 'work' && enters) output = 'implementer-v1';
      else if (isIndependentAuthor) output = INDEPENDENT_AUTHOR_OUTPUT;
      else output = 'generic-v1';

      if (s.phase === 'work' && (s.readsExclude || []).length && isIndependentAuthor) {
        // The run-inserted extractor: its rules are the plugin's own binding for the stage it inserts, and its
        // dispatch the `extraction` class unless a trait overrides it (no config declares this stage).
        const extractorRules = seatRulesFor(seatRules, {
          role: EXTRACTOR_SEAT, seat: EXTRACTOR_SEAT, declared: insertedBindingFor(seatRules, EXTRACTOR_SEAT), served: servedKeys
        }).rules;
        if (!extractorRules.length) degradations.push('extractor without accuracy rule');
        const extractorDispatch = resolveDispatch(schema, EXTRACTOR_SEAT, 'work', { base: projectForClass(EXTRACTOR_CLASS) });
        const extractorError = dispatchErrorOf(extractorDispatch, EXTRACTOR_SEAT, candidate);
        if (extractorError) dispatchErrors.push(extractorError);
        stages.push({
          seat: EXTRACTOR_SEAT,
          phase: 'work',
          inserted: true,
          writes: false,
          notes: [],
          rules: extractorRules,
          skills: [],
          dispatch: extractorDispatch,
          output: 'declarations-v1'
        });
        if (seatsServed) stages[stages.length - 1].protocol = seatProtocolFor(seatRules, { enters: false, writes: false });
      }

      const rulesSkills = deriveRulesSkills(seatNotes, notes, servedKeys, seatRules);
      // Served path: the protocol comes from enters and writes; old path: the protocol of seatRoleOf's role.
      const protocol = seatsServed ? seatProtocolFor(seatRules, { enters, writes }) : undefined;
      const role = seatsServed ? null : seatRoleOf({ seat: s.name, phase: s.phase, output, enters, writes, notes: seatNotes });
      const stageRules = seatRulesFor(seatRules, {
        role, seat: s.name, enters, writes, declared: s.rules, noteRules: rulesSkills.rules, grammar: rulesSkills.grammar,
        served: servedKeys, protocol
      });
      degradations.push(...stageRules.degradations);
      const dispatch = resolveDispatch(schema, s.name, s.phase, { enters, implicitOwner: false });
      const dispatchError = dispatchErrorOf(dispatch, s.name, candidate);
      if (dispatchError) dispatchErrors.push(dispatchError);
      const stage = {
        seat: s.name,
        phase: s.phase,
        notes: seatNotes,
        rules: stageRules.rules,
        skills: rulesSkills.skills,
        writes,
        dispatch,
        output
      };
      if (seatsServed) {
        stage.protocol = protocol;
        const declaredTriggers = Array.isArray(s.transitions) ? s.transitions : SERVER_DEFAULT_TRANSITIONS;
        stage.transitions = [...new Set([...(enters ? ['start'] : []), ...declaredTriggers])];
      }
      const seatSkills = seatSkillsFor(skillsServed ? s.skills : undefined);
      if (seatSkills.length) stage.seatSkills = seatSkills;
      const seatOptional = optionalOf(seatNotes, notes);
      if (seatOptional.length) stage.optionalNotes = seatOptional;
      const seatLimits = noteLimitsOf(seatNotes, notes);
      if (seatLimits) stage.noteLimits = seatLimits;
      if (output === INDEPENDENT_AUTHOR_OUTPUT) {
        const inputs = testPlanInputsOf(notes, s.name, ownerServed);
        if (inputs.length) stage.inputNotes = inputs;
      }
      if (enters) stage.enters = true;
      if (s.readsExclude) stage.readsExclude = s.readsExclude;
      if (s.extraLockKeys) stage.extraLockKeys = s.extraLockKeys;
      stages.push(stage);
    }
  }

  // A resumed item whose seats are all already done derives zero stages. It must be EXCLUDED
  // (never admitted with an empty stages array) - args-v1 items[].stages has minItems 1, and an
  // admitted item with no stage would violate that and make normalizeArgs refuse the whole run.
  let exclude = null;
  if (stages.length === 0) {
    warnings.push('nothing to run');
    exclude = 'nothing to run';
  }

  const review = hasReviewPhase
    ? reviewRulesOf(schema, servedKeys, seatRules, ownerServed, seatsServed)
    : { reviewRules: null, degradations: [] };
  degradations.push(...review.degradations);
  const reviewSeatSkills = hasReviewPhase ? reviewSeatSkillsOf(schema, skillsServed, ownerServed) : null;
  const reviewSeats = hasReviewPhase ? reviewSeatsOf(schema, ownerServed) : null;
  // A review lane seat runs too: its dispatch (its entry, then the review phase's, then its override) must resolve.
  for (const seat of reviewSeats || []) {
    const err = dispatchErrorOf(resolveDispatch(schema, seat, 'review', { implicitOwner: true }), seat, candidate);
    if (err) dispatchErrors.push(err);
  }

  return {
    stages,
    noPlannerSeat,
    orchestratorNotes,
    unownedRequired: [],
    schemaFree: false,
    hasReviewPhase,
    reviewRules: review.reviewRules,
    reviewSeatSkills,
    reviewSeats,
    warnings,
    degradations,
    dispatchErrors,
    exclude
  };
}

/**
 * lastWritingWorkSeat(stages) -> string | null
 * The seat name of the last stage with phase 'work' and writes true, or null.
 */
export function lastWritingWorkSeat(stages) {
  let last = null;
  for (const s of stages || []) {
    if (s.phase === 'work' && s.writes) last = s.seat;
  }
  return last;
}

/**
 * classifyEdge(edge, {runIds, mode, milestone}) ->
 *   {class:'none'} | {class:'in-run', item, milestone} | {class:'cross-run', reason}
 */
export function classifyEdge(edge, { runIds, mode, milestone } = {}) {
  const { itemId, effectiveUnblockRole, satisfied } = edge || {};
  const short = shortFromId(itemId);
  if (satisfied) return { class: 'none' };
  if (mode === 'per-item') {
    return { class: 'cross-run', reason: `blocked by ${short} until ${effectiveUnblockRole} (cross-run)` };
  }
  if (!runIds || !runIds.has(itemId)) {
    return { class: 'cross-run', reason: `blocked by ${short} until ${effectiveUnblockRole} (cross-run)` };
  }
  if (effectiveUnblockRole === 'review' || effectiveUnblockRole === 'terminal') {
    return { class: 'cross-run', reason: `blocked by ${short} until ${effectiveUnblockRole} (cross-run)` };
  }
  return { class: 'in-run', item: itemId, milestone: milestone ?? null };
}

function priorityRank(p) {
  return p === 'high' ? 0 : p === 'medium' ? 1 : p === 'low' ? 2 : 3;
}

function compareNextOrder(a, b) {
  const pr = priorityRank(a && a.priority) - priorityRank(b && b.priority);
  if (pr !== 0) return pr;
  const ra = (a && Number.isFinite(a.rank)) ? a.rank : Infinity;
  const rb = (b && Number.isFinite(b.rank)) ? b.rank : Infinity;
  if (ra !== rb) return ra - rb;
  const ca = (a && a.complexity != null) ? a.complexity : Infinity;
  const cb = (b && b.complexity != null) ? b.complexity : Infinity;
  if (ca !== cb) return ca - cb;
  // createdAt is Instant.toString(), whose fraction digits vary: parse it, never compare strings.
  const ta = Date.parse(a && a.createdAt);
  const tb = Date.parse(b && b.createdAt);
  const xa = Number.isNaN(ta) ? Infinity : ta;
  const xb = Number.isNaN(tb) ? Infinity : tb;
  if (xa !== xb) return xa - xb;
  return String((a && a.id) || '').localeCompare(String((b && b.id) || ''));
}

/**
 * frontier(snap, derivedById, {mode, entryMode}) ->
 *   {admitted:string[], waitsFor:{[id]:[{item,milestone}]}, inRunEdges:[{from,to,milestone}],
 *    deferred:[{id,reason}], excluded:[{id,reason}]}
 */
export function frontier(snap, derivedById, { mode, entryMode } = {}) {
  const candById = new Map();
  for (const c of (snap.candidates || [])) {
    if (!candById.has(c.id) || c.source === 'work') candById.set(c.id, c);
  }
  const shortOf = (id) => (candById.get(id) && candById.get(id).short) || String(id).slice(0, 8);

  const excluded = [];
  const R0 = new Map();
  for (const c of candById.values()) {
    if (c.hasChildren) {
      excluded.push({ id: c.id, reason: 'container' });
      continue;
    }
    const schema = snap.schemas && snap.schemas[c.id];
    if (schema && schema.status === 'unavailable') {
      excluded.push({ id: c.id, reason: 'config-unavailable' });
      continue;
    }
    const derived = derivedById[c.id];
    if (derived && derived.exclude) {
      excluded.push({ id: c.id, reason: derived.exclude });
      continue;
    }
    R0.set(c.id, c);
  }

  const deferred = [];
  const explicitIds = new Set();
  const explicitEntry = new Map();
  for (const b of snap.blocked || []) {
    if (b.blockType === 'explicit') {
      explicitIds.add(b.itemId);
      explicitEntry.set(b.itemId, b);
    }
  }
  for (const id of explicitIds) {
    if (R0.has(id)) {
      R0.delete(id);
      excluded.push({ id, reason: explicitBlockReason(explicitEntry.get(id)) });
    }
  }

  const runIds = new Set(R0.keys());
  const inRunBlockersOf = new Map();
  const crossRunReasonOf = new Map();

  for (const b of snap.blocked || []) {
    if (b.blockType !== 'dependency') continue;
    if (!R0.has(b.itemId)) {
      if (!candById.has(b.itemId) && !explicitIds.has(b.itemId)) {
        deferred.push({ id: b.itemId, reason: 'not projected' });
      }
      continue;
    }
    const unsatisfied = (b.blockedBy || []).filter((bb) => !bb.satisfied);
    const inRun = [];
    let crossReason = null;
    for (const blocker of unsatisfied) {
      const cls = classifyEdge(
        { itemId: blocker.itemId, role: blocker.role, effectiveUnblockRole: blocker.effectiveUnblockRole, satisfied: blocker.satisfied },
        { runIds, mode, milestone: null }
      );
      if (entryMode === 'pre-entered' && cls.class === 'in-run') {
        crossReason = crossReason || `blocked by ${shortOf(blocker.itemId)} until ${blocker.effectiveUnblockRole} (cross-run)`;
        continue;
      }
      if (cls.class === 'cross-run') {
        crossReason = crossReason || `blocked by ${shortOf(blocker.itemId)} until ${blocker.effectiveUnblockRole} (cross-run)`;
      } else if (cls.class === 'in-run') {
        const milestone = lastWritingWorkSeat((derivedById[blocker.itemId] || {}).stages || []);
        if (!milestone) {
          crossReason = crossReason || `blocked by ${shortOf(blocker.itemId)} until ${blocker.effectiveUnblockRole} (cross-run)`;
        } else {
          inRun.push({ blockerId: blocker.itemId, milestone });
        }
      }
    }
    if (crossReason) crossRunReasonOf.set(b.itemId, crossReason);
    else inRunBlockersOf.set(b.itemId, inRun);
  }

  const pending = new Set(R0.keys());
  for (const [id, reason] of crossRunReasonOf) {
    if (pending.has(id)) {
      pending.delete(id);
      deferred.push({ id, reason });
    }
  }

  const admitted = new Set();
  const waitsForMap = new Map();
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...pending]) {
      const blockers = inRunBlockersOf.get(id) || [];
      if (blockers.every((bl) => admitted.has(bl.blockerId))) {
        admitted.add(id);
        pending.delete(id);
        if (blockers.length) waitsForMap.set(id, blockers.map((bl) => ({ item: bl.blockerId, milestone: bl.milestone })));
        changed = true;
      }
    }
  }
  for (const id of pending) {
    const blockers = inRunBlockersOf.get(id) || [];
    const unresolved = blockers.find((bl) => !admitted.has(bl.blockerId));
    const blockerShort = unresolved ? shortOf(unresolved.blockerId) : '?';
    const blockerCand = unresolved ? candById.get(unresolved.blockerId) : null;
    const blockerRole = (blockerCand && blockerCand.role) || 'work';
    deferred.push({ id, reason: `blocked by ${blockerShort} until ${blockerRole} (cross-run)` });
  }
  for (const id of R0.keys()) {
    if (!admitted.has(id) && !crossRunReasonOf.has(id) && !pending.has(id) && !waitsForMap.has(id) && !inRunBlockersOf.has(id)) {
      admitted.add(id);
    }
  }

  const inRunEdges = [];
  const waitsFor = {};
  for (const [id, waits] of waitsForMap) {
    waitsFor[id] = waits;
    for (const w of waits) inRunEdges.push({ from: w.item, to: id, milestone: w.milestone });
  }

  // Excluded in id order, so the plan does not depend on the order the snapshot lists its candidates in.
  excluded.sort((x, y) => String(x.id).localeCompare(String(y.id)));
  return { admitted: [...admitted], waitsFor, inRunEdges, deferred, excluded };
}

/**
 * orderItems(ids, byId, waitsFor) -> string[]
 * Topological (blockers first), then next's default order: priority, rank (unranked last), complexity (null last), createdAt, id.
 */
export function orderItems(ids, byId, waitsFor) {
  const idSet = new Set(ids);
  const inDegree = new Map();
  const adj = new Map();
  for (const id of ids) {
    inDegree.set(id, 0);
    adj.set(id, []);
  }
  for (const id of ids) {
    for (const w of (waitsFor && waitsFor[id]) || []) {
      if (idSet.has(w.item)) {
        inDegree.set(id, inDegree.get(id) + 1);
        adj.get(w.item).push(id);
      }
    }
  }
  const cmp = (a, b) => compareNextOrder(byId[a], byId[b]);
  const remaining = new Map(inDegree);
  let readyQueue = ids.filter((id) => remaining.get(id) === 0);
  const result = [];
  while (readyQueue.length) {
    readyQueue.sort(cmp);
    const id = readyQueue.shift();
    result.push(id);
    for (const dep of adj.get(id)) {
      remaining.set(dep, remaining.get(dep) - 1);
      if (remaining.get(dep) === 0) readyQueue.push(dep);
    }
  }
  for (const id of ids) if (!result.includes(id)) result.push(id);
  return result;
}

/**
 * applyCap(orderedIds, maxItems, waitsFor) -> {kept:string[], dropped:[{id,reason:'run size cap'}]}
 * Dropping an item cascades to anything that waitsFor it.
 */
export function applyCap(orderedIds, maxItems, waitsFor) {
  if (!maxItems || orderedIds.length <= maxItems) return { kept: [...orderedIds], dropped: [] };
  const kept = new Set(orderedIds.slice(0, maxItems));
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of orderedIds) {
      if (!kept.has(id)) continue;
      const waits = (waitsFor && waitsFor[id]) || [];
      if (waits.some((w) => !kept.has(w.item))) {
        kept.delete(id);
        changed = true;
      }
    }
  }
  const dropped = orderedIds.filter((id) => !kept.has(id)).map((id) => ({ id, reason: 'run size cap' }));
  return { kept: orderedIds.filter((id) => kept.has(id)), dropped };
}

/**
 * resourceDeferrals(orderedIds, schemas) -> {kept, deferred:[{id,reason:'resource <key>'}], advisory:[{id,key}]}
 * First occurrence (in the given order) wins each exclusive key; advisory keys never defer.
 */
export function resourceDeferrals(orderedIds, schemas) {
  const heldExclusive = new Map();
  const kept = [];
  const deferred = [];
  const advisory = [];
  for (const id of orderedIds) {
    const resources = (schemas && schemas[id] && schemas[id].resources) || [];
    let blockedKey = null;
    for (const r of resources) {
      if (r.mode === 'advisory') {
        advisory.push({ id, key: r.key });
        continue;
      }
      if (r.mode === 'exclusive' && heldExclusive.has(r.key)) {
        blockedKey = r.key;
        break;
      }
    }
    if (blockedKey) {
      deferred.push({ id, reason: `resource ${blockedKey}` });
      continue;
    }
    for (const r of resources) {
      if (r.mode === 'exclusive') heldExclusive.set(r.key, id);
    }
    kept.push(id);
  }
  return { kept, deferred, advisory };
}

/**
 * lockSourceDeferrals(ids, derivedById, mode) -> {kept, deferred:[{id,reason:'no planning stage for lock keys'}]}
 * Shared mode only: a writing item with no planner-v1 stage defers unless it is the only writer.
 */
export function lockSourceDeferrals(ids, derivedById, mode) {
  if (mode !== 'shared') return { kept: [...ids], deferred: [] };
  const writingIds = ids.filter((id) => ((derivedById[id] || {}).stages || []).some((s) => s.writes));
  const kept = [];
  const deferred = [];
  for (const id of ids) {
    const stages = (derivedById[id] || {}).stages || [];
    const isWriting = stages.some((s) => s.writes);
    const hasPlanner = stages.some((s) => s.output === 'planner-v1');
    if (isWriting && !hasPlanner && writingIds.length > 1) {
      deferred.push({ id, reason: 'no planning stage for lock keys' });
    } else {
      kept.push(id);
    }
  }
  return { kept, deferred };
}

function shortFromId(id) {
  return String(id || '').replace(/-/g, '').slice(0, 8);
}

const otherRunLabel = (run) => (isNonEmptyString(run.label) ? run.label : shortFromId(run.runId));

/**
 * crossRunDeferrals(snap, loadCore = loadWaveCore) -> {snap, deferred:[{id, reason}]}
 * Another open or paused run (snap.otherRuns) already holds its members and their files, so a candidate
 * yields to it: a candidate that is a member defers `member of run <label>`; a remaining candidate (`next`
 * order) whose scopes files overlap a member's claims, by the in-run per-item overlap rule (overlapDeferral,
 * appendOnlyFiles exempt), defers `overlap <memberShort> on <files> (run <label>)`. The returned snap leaves out
 * each deferred candidate and its own blocked[] entries, so a dependent defers cross-run by classifyEdge.
 * No otherRuns: the snap as given and no deferrals (the core is never loaded).
 */
export function crossRunDeferrals(snap, loadCore = loadWaveCore) {
  const runs = Array.isArray(snap && snap.otherRuns) ? snap.otherRuns : [];
  if (runs.length === 0) return { snap, deferred: [] };
  const ordered = [...(snap.candidates || [])].sort(compareNextOrder);
  const removed = new Set();
  const deferred = [];
  for (const c of ordered) {
    if (removed.has(c.id)) continue;
    const holder = runs.find((r) => (r.members || []).some((m) => sameRef(m, c.id)));
    if (holder) {
      removed.add(c.id);
      deferred.push({ id: c.id, reason: `member of run ${otherRunLabel(holder)}` });
    }
  }
  const repoRoot = (snap.git && snap.git.repoRoot) || '';
  const patterns = Array.isArray(snap.profile && snap.profile.appendOnlyFiles) ? snap.profile.appendOnlyFiles.map(canonAppendOnly) : [];
  let core = null;
  for (const c of ordered) {
    if (removed.has(c.id)) continue;
    const scope = snap.scopes && snap.scopes[c.id];
    if (!scope || !Array.isArray(scope.files) || scope.files.length === 0) continue;
    const mine = { short: c.short || shortFromId(c.id), output: { mainFiles: scope.files }, roots: [repoRoot].filter(Boolean) };
    for (const run of runs) {
      const claims = run.claims && typeof run.claims === 'object' ? run.claims : {};
      const higher = Object.entries(claims)
        .filter(([, files]) => Array.isArray(files) && files.length > 0)
        .map(([short, files]) => ({ short, output: { mainFiles: files }, roots: [run.worktree, repoRoot].filter(Boolean) }));
      if (higher.length === 0) continue;
      core = core || loadCore();
      // per-item always: two runs never share a worktree, so no lock spans them
      const overlap = core.overlapDeferral(mine, higher, 'per-item', patterns);
      if (overlap) {
        removed.add(c.id);
        deferred.push({ id: c.id, reason: `${overlap.reason} (run ${otherRunLabel(run)})` });
        break;
      }
    }
  }
  if (removed.size === 0) return { snap, deferred };
  return {
    snap: {
      ...snap,
      candidates: (snap.candidates || []).filter((c) => !removed.has(c.id)),
      blocked: (snap.blocked || []).filter((b) => !removed.has(b.itemId))
    },
    deferred
  };
}

/**
 * missingNoteDeferrals(snap) -> {snap, deferred:[{id, reason:'missing note <keys>'}]}
 * A queue candidate whose required queue note is owned by the orchestrator and not yet written
 * (snap.missingNotes) would be refused at queue->work, so it is deferred before any seat runs. The returned snap
 * leaves out each deferred candidate and its own blocked[] entries, as crossRunDeferrals does.
 */
export function missingNoteDeferrals(snap) {
  const missing = (snap && snap.missingNotes) || {};
  const removed = new Set();
  const deferred = [];
  for (const c of snap.candidates || []) {
    const keys = missing[c.id];
    if (c.role !== 'queue' || !Array.isArray(keys) || keys.length === 0) continue;
    removed.add(c.id);
    deferred.push({ id: c.id, reason: `missing note ${keys.join(', ')}` });
  }
  if (removed.size === 0) return { snap, deferred };
  return {
    snap: {
      ...snap,
      candidates: snap.candidates.filter((c) => !removed.has(c.id)),
      blocked: (snap.blocked || []).filter((b) => !removed.has(b.itemId))
    },
    deferred
  };
}

export const worktreeKey = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/**
 * worktreeConflicts(items, otherRuns) -> string[]: one refusal per planned worktree path (normalized,
 * case-insensitive) or branch (case-insensitive) that another open run records in its hints.
 */
export function worktreeConflicts(items, otherRuns) {
  const errors = [];
  const seen = new Set();
  for (const it of items || []) {
    for (const run of otherRuns || []) {
      const samePath = typeof it.worktree === 'string' && typeof run.worktree === 'string' && worktreeKey(it.worktree) === worktreeKey(run.worktree);
      const sameBranch = typeof it.branch === 'string' && typeof run.branch === 'string' && it.branch.toLowerCase() === run.branch.toLowerCase();
      if (!samePath && !sameBranch) continue;
      const msg = `plan: worktree ${it.worktree} (branch ${it.branch}) is in use by open run ${otherRunLabel(run)}; pass --worktree and --branch with a distinct pair, or --mode per-item`;
      if (!seen.has(msg)) {
        seen.add(msg);
        errors.push(msg);
      }
    }
  }
  return errors;
}

// Canonical form of a scope file for exact-equality comparison; '' means "not a plain file path".
function canonicalScopeFile(p, repoRoot) {
  if (typeof p !== 'string') return '';
  let out = p.trim().replace(/\\/g, '/');
  if (/[*?]/.test(out)) return '';
  const drive = /^([A-Za-z]):\//.test(out);
  const segs = out.split('/').filter((x) => x !== '' && x !== '.');
  const lead = out.startsWith('/') ? '/' : '';
  out = lead + segs.join('/');
  if (drive) out = out[0].toLowerCase() + out.slice(1);
  if (typeof repoRoot === 'string' && repoRoot.trim() !== '') {
    let root = repoRoot.trim().replace(/\\/g, '/').replace(/\/+$/, '');
    if (/^[A-Za-z]:/.test(root)) root = root[0].toLowerCase() + root.slice(1);
    const cmp = drive || /^[a-z]:/.test(root);
    const a = cmp ? out.toLowerCase() : out;
    const b = cmp ? root.toLowerCase() : root;
    if (a.startsWith(b + '/')) out = out.slice(root.length + 1);
  }
  return out;
}

/**
 * sharedFileEdgeWarnings(snap, mode) -> string[]
 * Advisory only. In shared mode, per-file locks already serialize two items that declare one file,
 * so a dependency edge between same-parent candidates whose scopes share a file, and whose
 * dependent states no dependency on the blocker, may be redundant. Warns on every unsatisfied
 * dependency edge regardless of the role at which it unblocks.
 */
export function sharedFileEdgeWarnings(snap, mode) {
  if (mode !== 'shared') return [];
  const scopes = (snap && snap.scopes) || {};
  const candById = new Map(((snap && snap.candidates) || []).map((c) => [c.id, c]));
  const repoRoot = snap && snap.git && snap.git.repoRoot;
  const canon = (id) => new Set(((scopes[id] && scopes[id].files) || []).map((f) => canonicalScopeFile(f, repoRoot)).filter((f) => f !== ''));
  const out = [];
  for (const b of (snap && snap.blocked) || []) {
    if (b.blockType !== 'dependency') continue;
    const dep = candById.get(b.itemId);
    if (!dep || dep.hasChildren || !scopes[b.itemId]) continue;
    for (const bb of b.blockedBy || []) {
      if (bb.satisfied) continue;
      const blk = candById.get(bb.itemId);
      if (!blk || blk.hasChildren || !scopes[bb.itemId]) continue;
      if (dep.parentId == null || !sameRef(dep.parentId, blk.parentId)) continue;
      const declared = ((scopes[b.itemId].dependsOn) || []).map((d) => String(d).toLowerCase());
      if (declared.includes(String(bb.itemId).toLowerCase()) || declared.includes(shortFromId(bb.itemId).toLowerCase())) continue;
      const a = canon(b.itemId);
      const shared = [...canon(bb.itemId)].filter((f) => a.has(f));
      if (!shared.length) continue;
      const files = [...new Set(shared)].sort().join(', ');
      const bs = shortFromId(bb.itemId);
      const ds = shortFromId(b.itemId);
      out.push(`shared-file edge ${bs} -> ${ds}: same feature, both scopes name ${files}, and ${ds} states no dependency on ${bs} - per-file locks already serialize a shared file in one run; drop the edge unless it is a semantic dependency (record it as "Depends on ${bs}: <reason>")`);
    }
  }
  return out;
}

function normalizePath(p) {
  if (typeof p !== 'string') return p;
  let out = p.replace(/\\/g, '/');
  out = out.replace(/^\.\//, '');
  return out;
}

/**
 * liveKnownRed(profile, now) -> {live, expired}: knownRed entries split by their optional `expires`
 * date against the date of `now` (pure: never the clock). An entry is live through its expires day.
 */
export function liveKnownRed(profile, now) {
  const list = profile && Array.isArray(profile.knownRed) ? profile.knownRed : null;
  if (!list) return { live: null, expired: [] };
  const d = new Date(now);
  const today = Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  const live = [];
  const expired = [];
  for (const e of list) {
    if (today && typeof e.expires === 'string' && e.expires < today) expired.push(e);
    else live.push(e);
  }
  return { live, expired };
}

/**
 * assembleArgs(snap, planned, opts) -> implement-wave/args-v1 object
 * planned = {ids, waitsFor, derivedById, deferred}
 * opts = {now, runId, mode, entryMode, probe, profile, scratchpad, worktree, branch}
 * opts.worktree/opts.branch (E3): shared-mode only override of the derived feature worktree path
 * and branch (e.g. a project workflow reusing its own already-created worktree instead of the
 * planner deriving a second one). Both are set together by the caller (the CLI enforces "both or
 * neither" and "shared mode only" before calling in); this function trusts that precondition and
 * simply substitutes the pair, normalized, in place of the derived sharedPath/sharedBranch.
 */
/**
 * planOrchestratorLine(snap, ids) -> string
 * The orchestrator's resolved line for the planned ids (in args.items order): the root lists come from the first
 * planned member whose schema was read, the traits from every planned member in member order (first occurrence of a
 * name kept), the served set from snap.rulesServed (absent = unknown). The grammar keys are those of every planned
 * schema's orchestrator-owned notes (owningSeat with the orchestratorNotes feature, else seat), in planned order.
 * The key resolution and the text are hooks/lib/orchestrator-binding.mjs's.
 */
export function planOrchestratorLine(snap, ids) {
  const schemas = snap && isPlainObject(snap.schemas) ? snap.schemas : {};
  const planned = Array.isArray(ids) ? ids : [];
  const binding = {};
  const first = planned.map((id) => schemas[id]).find((s) => isPlainObject(s) && s.status !== 'unavailable');
  const rootMember = first && isPlainObject(first.orchestrator) ? first.orchestrator : null;
  if (rootMember) {
    if (Array.isArray(rootMember.rules)) binding.rules = rootMember.rules;
    if (Array.isArray(rootMember.skills)) binding.skills = rootMember.skills;
  }
  const traits = [];
  for (const id of planned) {
    const member = schemas[id] && schemas[id].orchestrator;
    if (!isPlainObject(member) || !Array.isArray(member.traits)) continue;
    for (const t of member.traits) {
      if (isPlainObject(t) && typeof t.name === 'string' && !traits.some((x) => x.name === t.name)) traits.push(t);
    }
  }
  binding.traits = traits;
  const served = Array.isArray(snap && snap.rulesServed)
    ? new Set(snap.rulesServed.filter(isPlainObject).map((e) => e.key).filter((k) => typeof k === 'string'))
    : null;
  const features = Array.isArray(snap && snap.features) ? snap.features : [];
  const state = features.includes(ORCHESTRATOR_BINDING_FEATURE) ? 'read' : 'not-advertised';
  const ownerServed = features.includes(ORCHESTRATOR_NOTES_FEATURE);
  const owned = planned
    .flatMap((id) => (schemas[id] && Array.isArray(schemas[id].notes) ? schemas[id].notes : []))
    .filter((n) => isPlainObject(n) && noteOwnerOf(n, ownerServed) === 'orchestrator');
  const table = loadSeatRules();
  return orchestratorLineText({
    ...orchestratorKeysFor(table, { binding, served, state, grammar: grammarRulesFor(table, owned) }),
    rootId: snap && snap.rootId,
    state
  });
}

export function assembleArgs(snap, planned, opts) {
  const { now, runId, mode, entryMode, probe = {}, profile = {}, scratchpad, worktree, branch } = opts || {};
  const candidatesById = new Map((snap.candidates || []).map((c) => [c.id, c]));
  const repoRoot = (snap.git && snap.git.repoRoot) || '';
  const worktreeRoot = profile.worktreeRoot || '.claude/worktrees';
  const branchPrefixShared = (profile.branchPrefix && profile.branchPrefix.shared) || 'feat/';
  const branchPrefixPerItem = (profile.branchPrefix && profile.branchPrefix.perItem) || 'fix/';

  let sharedPath = null;
  let sharedBranch = null;
  if (mode === 'shared' && planned.ids.length) {
    if (worktree != null || branch != null) {
      sharedPath = normalizePath(worktree);
      sharedBranch = branch;
    } else {
      const firstCand = candidatesById.get(planned.ids[0]);
      const parentShort = shortFromId((firstCand && firstCand.parentId) || (firstCand && firstCand.id) || '');
      sharedPath = normalizePath(`${repoRoot}/${worktreeRoot}/feat-${parentShort}`);
      sharedBranch = `${branchPrefixShared}${parentShort}`;
    }
  }

  const items = planned.ids.map((id) => {
    const cand = candidatesById.get(id);
    const derived = planned.derivedById[id] || {};
    let worktree;
    let branch;
    if (mode === 'shared') {
      worktree = sharedPath;
      branch = sharedBranch;
    } else {
      worktree = normalizePath(`${repoRoot}/${worktreeRoot}/${cand.type}-${cand.short}`);
      branch = `${branchPrefixPerItem}${cand.short}`;
    }
    const schema = (snap.schemas && snap.schemas[id]) || {};
    const ciEntry = (snap.carryIns && snap.carryIns[id]) || null;
    const resolved = resolveNotePurposes(schema.notes);
    const ciKeys = carryInKeys(ciEntry && ciEntry.keys, carryInRecordKeys(schema.notes));
    const hasPlannerStage = (derived.stages || []).some((s) => s.output === 'planner-v1');
    const lateKeys = hasPlannerStage ? [] : ciKeys.filter((k) => !isCarryInDisposed(ciEntry && ciEntry.dispositions, k));
    return {
      id,
      short: cand.short,
      title: cand.title,
      priority: cand.priority,
      type: cand.type,
      schemaFree: !!derived.schemaFree,
      configFingerprint: derived.schemaFree ? null : (schema.configFingerprint ?? null),
      configSource: derived.schemaFree ? null : (schema.configSource ?? null),
      traits: cand.traits || [],
      itemTraits: cand.traits || [],
      worktree,
      branch,
      stages: derived.stages || [],
      ...(derived.noPlannerSeat ? { noPlannerSeat: true } : {}),
      ...(derived.reviewRules ? { reviewRules: derived.reviewRules } : {}),
      ...(derived.reviewSeatSkills ? { reviewSeatSkills: derived.reviewSeatSkills } : {}),
      ...(derived.reviewSeats && derived.reviewSeats.length ? { reviewSeats: derived.reviewSeats } : {}),
      orchestratorNotes: derived.orchestratorNotes || [],
      unownedRequired: derived.unownedRequired || [],
      notePurposes: resolved.keys,
      lateCarryInRecord: resolved.lateCarryInRecord,
      carryIns: ciKeys,
      lateCarryIns: lateKeys,
      waitsFor: entryMode === 'pre-entered' ? [] : ((planned.waitsFor && planned.waitsFor[id]) || [])
    };
  });

  let baseSha = (snap.git && snap.git.originMain) || '';
  if (mode === 'shared' && sharedPath) {
    const existing = snap.git && snap.git.worktrees && snap.git.worktrees[sharedPath];
    if (existing && existing.head) baseSha = existing.head;
  }

  // Substitute the <worktree> and <scratchpad> placeholders (design §3.4). <worktree> is
  // substituted ONLY in shared mode, where there is exactly one feature worktree for the whole
  // run; per-item mode leaves the literal placeholder in project.verify[].command and
  // project.searchScope - each seat substitutes its OWN item.worktree at prompt time, and
  // items[0]'s worktree must never stand in for the run. <scratchpad> is always the session
  // scratchpad ROOT passed in opts.scratchpad (the same root project.scratchDir is derived
  // from), never the per-run scratchDir.
  const scratchpadRoot = scratchpad ? normalizePath(scratchpad) : null;
  const scratchDirValue = scratchpad ? normalizePath(`${scratchpad}/run-wave/${runId}`) : null;
  const substitute = (str, worktreeValue) => {
    if (typeof str !== 'string') return str;
    let out = str;
    if (worktreeValue) out = out.split('<worktree>').join(worktreeValue);
    if (scratchpadRoot) out = out.split('<scratchpad>').join(scratchpadRoot);
    return out;
  };

  let searchScope;
  let verify;
  if (mode === 'shared') {
    const wt = sharedPath || '';
    searchScope = (profile.searchScope || []).map((s) => normalizePath(substitute(s, wt)));
    verify = (profile.verify || []).map((v) => ({ ...v, command: substitute(v.command, wt) }));
  } else {
    searchScope = (profile.searchScope || []).map((s) => normalizePath(substitute(s, null)));
    verify = (profile.verify || []).map((v) => ({ ...v, command: substitute(v.command, null) }));
  }

  const project = {
    shell: profile.shell || 'bash',
    verify,
    searchScope
  };
  if (scratchDirValue) project.scratchDir = scratchDirValue;
  const knownRedLive = liveKnownRed(profile, now).live;
  if (knownRedLive) project.knownRed = knownRedLive.map((e) => ({ ...e }));
  if (Array.isArray(profile.redProofShapesWithoutOrchestrator)) {
    project.redProofShapesWithoutOrchestrator = profile.redProofShapesWithoutOrchestrator.map((s) => String(s).trim());
  }
  if (Array.isArray(profile.appendOnlyFiles)) project.appendOnlyFiles = profile.appendOnlyFiles.map(canonAppendOnly);

  const capabilities = { features: snap.features || [], phase0Hooks: !!probe.phase0Hooks };
  if (probe.pluginVersion) capabilities.pluginVersion = probe.pluginVersion;
  if (typeof probe.mcpServerKey === 'string' && probe.mcpServerKey !== '') capabilities.mcpServerKey = probe.mcpServerKey;

  return {
    contract: ARGS_CONTRACT,
    runId,
    startedAt: now,
    rootId: snap.rootId,
    baseSha,
    worktreeMode: mode,
    entryMode,
    // Main checkout root: the second root (after each item worktree) declared paths are relativized
    // against for lock keys, overlap deferral, owned-test paths and review pathspecs. Optional, additive.
    ...(repoRoot ? { repoRoot: normalizePath(repoRoot) } : {}),
    capabilities,
    project,
    orchestratorLine: planOrchestratorLine(snap, planned.ids),
    items,
    deferred: planned.deferred || []
  };
}

function buildRunId(now, firstCandidate) {
  const d = new Date(now);
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;
  return `r-${stamp}-${(firstCandidate && firstCandidate.short) || 'unknown'}`;
}

function buildWorktreesToCreate(snap, args, mode) {
  const existing = new Set(Object.keys((snap.git && snap.git.worktrees) || {}));
  const base = (snap.git && snap.git.originMain) || null;
  if (mode === 'shared') {
    const wt = args.items[0] && args.items[0].worktree;
    const branch = args.items[0] && args.items[0].branch;
    if (wt && !existing.has(wt)) return [{ path: wt, branch, base }];
    return [];
  }
  const list = [];
  for (const item of args.items) {
    if (!existing.has(item.worktree)) list.push({ path: item.worktree, branch: item.branch, base });
  }
  return list;
}

/**
 * buildPlanDoc(snap, opts) -> {ok:true, doc} | {ok:false, refused:boolean, errors, doc?}
 * opts = {now, maxItems=5, mode='auto', entry='auto', method?, scratchpad, altitudeSafe?}
 * opts.altitudeSafe === true sets args.altitudeSafe true (implement-wave then returns the scrubbed
 * altitude-safe result); otherwise args carries no altitudeSafe key.
 * Runs the whole pipeline: validateSnapshot -> crossRunDeferrals -> chooseMode/chooseEntry ->
 * deriveStages -> frontier -> resourceDeferrals -> orderItems -> applyCap -> lockSourceDeferrals ->
 * assembleArgs -> worktreeConflicts -> size check.
 */
export function buildPlanDoc(snap, opts = {}) {
  const { now, maxItems = 5, mode: modeReq = 'auto', entry: entryReq = 'auto', method: methodReq, scratchpad, worktree, branch, altitudeSafe } = opts;

  const snapCheck = validateSnapshot(snap);
  if (!snapCheck.ok) {
    return { ok: false, refused: false, errors: snapCheck.errors };
  }

  snap = resolveSnapshotRefs(snap);
  // Cross-run: a candidate another open run holds, or whose files a member of one claims, leaves the pipeline.
  const crossRun = crossRunDeferrals(snap);
  snap = crossRun.snap;
  // Missing orchestrator note: a queue candidate lacking a required note only the orchestrator writes waits for it.
  const missingNote = missingNoteDeferrals(snap);
  snap = missingNote.snap;
  const probe = snap.probe || {};
  const profile = snap.profile || {};
  const candidatesById = new Map((snap.candidates || []).map((c) => [c.id, c]));

  const derivedById = {};
  for (const c of snap.candidates || []) {
    const schemaEntry = (snap.schemas || {})[c.id];
    derivedById[c.id] = deriveStages(c, schemaEntry, {
      rulesServed: snap.rulesServed || [],
      noteOwners: (snap.noteOwners || {})[c.id] || [],
      features: snap.features || []
    });
  }

  const mode = chooseMode(snap, modeReq);
  const entryMode = chooseEntry(probe, entryReq);
  const sharedFileWarnings = sharedFileEdgeWarnings(snap, mode);

  const guardErrors = [];
  // D8: a server the plugin cannot drive (not 4.x, or without seats) stops the run in both methods.
  if (typeof probe.serverCompat === 'string' && probe.serverCompat !== '') {
    guardErrors.push(`server incompatible: ${probe.serverCompat}`);
  }
  if (entryReq === 'seat' && !probe.phase0Hooks) {
    guardErrors.push('seat entry requires phase0Hooks');
  }
  const feats = new Set(snap.features || []);
  const requiredFeats = REQUIRED_FEATURES;
  const missingFeats = requiredFeats.filter((f) => !feats.has(f));
  if (methodReq === 'A' && missingFeats.length) {
    guardErrors.push(`server lacks ${missingFeats[0]}; front door must use its fallback`);
  }

  // E1 (blocker B1): the project profile's verify commands / searchScope may carry a literal
  // '<scratchpad>' placeholder (design §3.4) that only --scratchpad substitutes; refuse rather
  // than silently shipping the un-substituted literal into args.
  const verifyList = Array.isArray(profile.verify) ? profile.verify : [];
  const searchScopeList = Array.isArray(profile.searchScope) ? profile.searchScope : [];
  const usesScratchpadPlaceholder = verifyList.some((v) => typeof (v && v.command) === 'string' && v.command.includes('<scratchpad>'))
    || searchScopeList.some((s) => typeof s === 'string' && s.includes('<scratchpad>'));
  if (!scratchpad && usesScratchpadPlaceholder) {
    guardErrors.push('plan: --scratchpad is required because the profile uses <scratchpad>');
  }

  // E3 (blocker B3): --worktree/--branch (opts.worktree/opts.branch) apply to shared mode only
  // and travel as a pair; both checks are guard-level refusals (exit 3), not CLI-level exit-2
  // argument errors, matching how the CLI already reports buildPlanDoc's other refusals.
  if ((worktree !== undefined) !== (branch !== undefined)) {
    guardErrors.push('plan: --worktree and --branch must be passed together');
  } else if ((worktree !== undefined || branch !== undefined) && mode !== 'shared') {
    guardErrors.push('plan: --worktree/--branch apply to --mode shared only');
  }

  if (guardErrors.length) {
    return { ok: false, refused: true, errors: guardErrors };
  }

  const degradations = [];
  let method = methodReq;
  if (!method) {
    method = missingFeats.length === 0 ? 'A' : 'B';
    if (method === 'B') degradations.push(`method B: server lacks ${missingFeats.join(', ')}`);
  }

  const fr = frontier(snap, derivedById, { mode, entryMode });

  const priorityOrdered = [...fr.admitted].sort((a, b) => compareNextOrder(candidatesById.get(a), candidatesById.get(b)));

  const schemasForResources = {};
  for (const id of priorityOrdered) schemasForResources[id] = (snap.schemas || {})[id] || {};
  const resourceResult = resourceDeferrals(priorityOrdered, schemasForResources);

  const byIdForOrder = {};
  for (const id of resourceResult.kept) byIdForOrder[id] = candidatesById.get(id);
  const topoOrdered = orderItems(resourceResult.kept, byIdForOrder, fr.waitsFor);

  const capResult = applyCap(topoOrdered, maxItems, fr.waitsFor);
  const lockResult = lockSourceDeferrals(capResult.kept, derivedById, mode);

  // Cascade: an item waitsFor-ing something lockSourceDeferrals dropped can no longer be
  // scheduled either (a dangling waitsFor target is refused by the B1 core), so it defers too.
  const lockKeptSet = new Set(lockResult.kept);
  const cascadeDropped = [];
  let cascadeChanged = true;
  while (cascadeChanged) {
    cascadeChanged = false;
    for (const id of [...lockKeptSet]) {
      const waits = fr.waitsFor[id] || [];
      if (waits.some((w) => !lockKeptSet.has(w.item))) {
        lockKeptSet.delete(id);
        cascadeDropped.push({ id, reason: 'no planning stage for lock keys' });
        cascadeChanged = true;
      }
    }
  }
  const finalIds = capResult.kept.filter((id) => lockKeptSet.has(id));

  // Decision 0024: a seat that will run must resolve a model and an effort; only admitted items are checked, and the
  // scope parent's review seat too when the run can end in its feature review (snapshot ancestorSchema).
  const dispatchErrors = finalIds.flatMap((id) => (derivedById[id] && derivedById[id].dispatchErrors) || []);
  if (finalIds.length) dispatchErrors.push(...featureReviewDispatchErrors(snap));
  if (dispatchErrors.length) {
    return { ok: false, refused: true, errors: dispatchErrors };
  }

  const allDeferred = [
    ...crossRun.deferred,
    ...missingNote.deferred,
    ...fr.deferred,
    ...resourceResult.deferred,
    ...capResult.dropped,
    ...lockResult.deferred,
    ...cascadeDropped
  ];
  const excluded = fr.excluded;

  if (finalIds.length === 0) {
    // args is null (no items admitted), so this is the only place the deferral reasons survive -
    // meta carries them here even though the non-empty-run meta shape leaves `deferred` to args.
    const zeroRunWarnings = [];
    for (const ex of excluded) {
      const w = (derivedById[ex.id] && derivedById[ex.id].warnings) || [];
      zeroRunWarnings.push(...w);
    }
    const doc = {
      contract: PLAN_DOC_CONTRACT,
      args: null,
      meta: {
        method,
        featureBaseSha: (snap.git && snap.git.originMain) || null,
        worktreesToCreate: [],
        excluded,
        deferred: allDeferred,
        warnings: [...zeroRunWarnings, ...sharedFileWarnings],
        estAgents: 0,
        sizeGuideline: probe.workflowSizeGuideline ?? null,
        degradations,
        inRunEdges: [],
        advisoryResources: resourceResult.advisory
      }
    };
    return { ok: false, refused: true, errors: ['no items admitted'], doc };
  }

  // Method A pre-assigns every non-inserted seat of the admitted items in one call, so the run's
  // maxActiveSeats (honoured only when a number > 0, like the open op) must cover them all.
  if (method === 'A') {
    const seatCount = finalIds.reduce(
      (sum, id) => sum + ((derivedById[id].stages || []).filter((s) => !(s && s.inserted === true)).length),
      0
    );
    const rb = profile && profile.runBudget;
    const maxSeats = rb && typeof rb === 'object' && typeof rb.maxActiveSeats === 'number' ? rb.maxActiveSeats : undefined;
    if (maxSeats !== undefined && maxSeats > 0 && maxSeats < seatCount) {
      const text = `runBudget.maxActiveSeats ${maxSeats} < ${seatCount} schema seats`;
      if (methodReq === 'A') {
        return { ok: false, refused: true, errors: [`${text}: Method A pre-assigns every seat; use --method B`] };
      }
      method = 'B';
      degradations.push(`method B: ${text}`);
    }
  }

  const filteredWaitsFor = {};
  for (const id of finalIds) filteredWaitsFor[id] = fr.waitsFor[id] || [];

  const planned = { ids: finalIds, waitsFor: filteredWaitsFor, derivedById, deferred: allDeferred };
  const args = assembleArgs(snap, planned, {
    now,
    runId: buildRunId(now, candidatesById.get(finalIds[0])),
    mode,
    entryMode,
    probe,
    profile,
    scratchpad,
    worktree,
    branch
  });
  if (altitudeSafe === true) args.altitudeSafe = true;
  const inUse = worktreeConflicts(args.items, snap.otherRuns);
  if (inUse.length) return { ok: false, refused: true, errors: inUse };

  const warnings = [];
  for (const id of finalIds) {
    warnings.push(...(derivedById[id].warnings || []));
    degradations.push(...(derivedById[id].degradations || []));
  }
  // Excluded items (e.g. a resumed item with zero derived stages) still carry a warning worth
  // surfacing even though they never reach items[].
  for (const ex of excluded) {
    const w = (derivedById[ex.id] && derivedById[ex.id].warnings) || [];
    warnings.push(...w);
  }

  warnings.push(...sharedFileWarnings);
  if (profile && typeof profile === 'object' && 'defaultModels' in profile) {
    warnings.push("profile.defaultModels is ignored: stage model and effort come from the seat's declared dispatch");
  }
  if (profile && profile.runBudget && typeof profile.runBudget === 'object' && !Array.isArray(profile.runBudget)) {
    for (const k of ['tokens', 'costUsd']) {
      if (k in profile.runBudget) {
        warnings.push(`profile.runBudget.${k} is ignored: run token and cost budgets were removed in 4.0.1`);
      }
    }
  }
  for (const e of liveKnownRed(profile, now).expired) warnings.push(`knownRed ${e.test} expired ${e.expires}`);
  const runSteps = selectRunSteps(snap);
  if (runSteps.warning) warnings.push(runSteps.warning);

  const estAgents = finalIds.reduce((sum, id) => sum + ((derivedById[id].stages || []).length), 0);
  const worktreesToCreate = buildWorktreesToCreate(snap, args, mode);

  const inRunEdges = [];
  for (const id of finalIds) {
    for (const w of filteredWaitsFor[id] || []) inRunEdges.push({ from: w.item, to: id, milestone: w.milestone });
  }

  const scopeSchema = snap.ancestorSchema && snap.ancestorSchema.status === 'ok' ? snap.ancestorSchema : null;
  const purposeFallbacks = [];
  const fallbackSeen = new Set();
  const noteFallbacks = (type, notes) => {
    const line = fallbackLine(type, resolveNotePurposes(notes).fallbacks);
    if (line && !fallbackSeen.has(line)) { fallbackSeen.add(line); purposeFallbacks.push(line); }
  };
  for (const it of args.items) {
    const sch = (snap.schemas && snap.schemas[it.id]) || {};
    noteFallbacks(it.type, sch.notes);
  }
  if (scopeSchema) noteFallbacks(scopeSchema.type || 'scope', scopeSchema.notes);

  const doc = {
    contract: PLAN_DOC_CONTRACT,
    args,
    meta: {
      method,
      featureBaseSha: (snap.git && snap.git.originMain) || null,
      worktreesToCreate,
      excluded,
      warnings,
      estAgents,
      sizeGuideline: probe.workflowSizeGuideline ?? null,
      degradations,
      inRunEdges,
      advisoryResources: resourceResult.advisory,
      lateCarryIns: args.items.flatMap((it) => (it.lateCarryIns || []).map((key) => ({ id: it.id, short: it.short, key }))),
      // The profile's review handoff target and Fail policy, and the declared steps, frozen here for the run.
      review: normalizeReview(profile.review),
      postRun: normalizePostRun(runSteps.steps),
      // runs_write open inputs: the snapshot's target scope and the profile's opt-in run budget.
      scopeId: snap.ancestorId || null,
      // Note purposes (0015) of the scope parent, and one fallback line per type read under its legacy keys.
      ...(scopeSchema ? { scopeNotePurposes: resolveNotePurposes(scopeSchema.notes).keys } : {}),
      purposeFallbacks,
      runBudget: profile && profile.runBudget && typeof profile.runBudget === 'object' && !Array.isArray(profile.runBudget)
        ? profile.runBudget
        : null,
      // The probe's allow-rule findings, read by the planned launch report's needs line.
      ...(probe.allow && typeof probe.allow === 'object' && !Array.isArray(probe.allow) ? { allow: { ...probe.allow } } : {})
    }
  };

  const size = Buffer.byteLength(JSON.stringify(doc), 'utf8');
  if (size > PLAN_DOC_MAX_BYTES) {
    return {
      ok: false,
      refused: true,
      errors: [`plan exceeds size cap (${size} > ${PLAN_DOC_MAX_BYTES}); use a smaller --max-items`],
      doc
    };
  }

  return { ok: true, doc };
}

/**
 * planSeatSkills(doc) -> string[]
 * Every distinct non-empty string of items[].stages[].seatSkills and items[].reviewSeatSkills.<seat>[],
 * first-seen order: items in plan order, per item its stages in order, then its reviewSeatSkills values
 * in sorted seat-name order.
 */
function planSeatSkills(doc) {
  const seen = [];
  const take = (list) => {
    if (!Array.isArray(list)) return;
    for (const n of list) if (typeof n === 'string' && n !== '' && !seen.includes(n)) seen.push(n);
  };
  const items = (doc && doc.args && Array.isArray(doc.args.items)) ? doc.args.items : [];
  for (const item of items) {
    for (const s of Array.isArray(item.stages) ? item.stages : []) take(s && s.seatSkills);
    const rev = item.reviewSeatSkills;
    if (rev && typeof rev === 'object') for (const k of Object.keys(rev).sort()) take(rev[k]);
  }
  return seen;
}

/**
 * explainPlan(doc) -> string
 * Renders a plan-doc-v1 as a text table: stages, edges, deferrals, refusals, agent estimate.
 */
export function explainPlan(doc) {
  const lines = [];
  const meta = (doc && doc.meta) || {};
  if (!doc || !doc.args) {
    lines.push('No admitted items.');
  } else {
    lines.push(`Run ${doc.args.runId} (${meta.method || '?'}) - ${doc.args.items.length} item(s)`);
    for (const item of doc.args.items) {
      lines.push(`- ${item.short} ${item.title || ''}`.trim());
      for (const s of item.stages) {
        const agent = (s.dispatch && s.dispatch.agent) ?? 'none';
        const model = (s.dispatch && s.dispatch.model) ?? '?';
        lines.push(`    ${s.seat} . ${s.phase} . notes=[${(s.notes || []).join(',')}] . ${agent}/${model}`);
      }
    }
  }
  lines.push('');
  lines.push(`In-run edges: ${(meta.inRunEdges || []).map((e) => `${e.from}->${e.to}`).join(', ') || 'none'}`);
  const deferredList = (doc && doc.args && doc.args.deferred) || meta.deferred || [];
  lines.push(`Deferrals: ${deferredList.map((d) => `${d.id}: ${d.reason}`).join('; ') || 'none'}`);
  lines.push(`Refusals/excluded: ${(meta.excluded || []).map((e) => `${e.id}: ${e.reason}`).join('; ') || 'none'}`);
  lines.push(`Estimated agents: ${meta.estAgents ?? '?'} vs size guideline ${meta.sizeGuideline ?? 'unset'}`);
  lines.push(`Degradations: ${(meta.degradations || []).join('; ') || 'none'}`);
  lines.push(`Seat skills: ${planSeatSkills(doc).join(', ') || 'none'}`);
  if (doc && doc.args && typeof doc.args.orchestratorLine === 'string' && doc.args.orchestratorLine !== '') {
    lines.push(doc.args.orchestratorLine);
  }
  if ((meta.lateCarryIns || []).length) {
    lines.push(`Late carry-ins: ${meta.lateCarryIns.map((l) => `${l.short}:${l.key}`).join(', ')}`);
  }
  if ((meta.warnings || []).length) {
    lines.push(`Warnings: ${meta.warnings.join('; ')}`);
  }
  return lines.join('\n');
}

function matchesType(value, type) {
  switch (type) {
    case 'object':
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    case 'array':
      return Array.isArray(value);
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number';
    case 'integer':
      return Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
    default:
      return true;
  }
}

function validateAgainstSchema(value, schema, path) {
  const errors = [];
  if (!schema) return errors;
  if (schema.const !== undefined && value !== schema.const) errors.push(`${path}: expected const ${schema.const}`);
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${path}: expected one of ${schema.enum.join('|')}`);
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => matchesType(value, t))) {
      errors.push(`${path}: expected type ${types.join('|')}`);
      return errors;
    }
  }
  if (schema.pattern && typeof value === 'string' && !new RegExp(schema.pattern).test(value)) {
    errors.push(`${path}: does not match pattern ${schema.pattern}`);
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const req of schema.required || []) {
      if (value == null || !(req in value)) errors.push(`${path}.${req}: required`);
    }
    for (const [k, subschema] of Object.entries(schema.properties || {})) {
      if (value[k] !== undefined) errors.push(...validateAgainstSchema(value[k], subschema, `${path}.${k}`));
    }
  }
  if (Array.isArray(value)) {
    if (schema.minItems && value.length < schema.minItems) errors.push(`${path}: minItems ${schema.minItems}`);
    if (schema.items) value.forEach((v, i) => errors.push(...validateAgainstSchema(v, schema.items, `${path}[${i}]`)));
  }
  return errors;
}

/**
 * bindRun(doc, serverRunId) -> a NEW plan document whose args.serverRunId is the server run UUID
 * (runs_write open's runId). Throws 'invalid args: ...' for a non-UUID id (an 8-hex prefix included:
 * the full UUID is required), a document without args, or args without project.scratchDir (seat
 * tokens are written under it). Rebinding to the same id is a no-op copy; rebinding to another id is
 * allowed (a Resume re-plan opens a new run). The input is not mutated.
 */
export function bindRun(doc, serverRunId) {
  if (!doc || typeof doc !== 'object' || !doc.args || typeof doc.args !== 'object') {
    throw new Error('invalid args: not a plan document');
  }
  if (typeof serverRunId !== 'string' || !UUID_RE.test(serverRunId)) {
    throw new Error(`invalid args: --server-run must be a full run UUID, got ${JSON.stringify(serverRunId)}`);
  }
  const project = doc.args.project;
  if (!project || typeof project.scratchDir !== 'string' || project.scratchDir === '') {
    throw new Error('invalid args: the plan has no project.scratchDir (re-plan with --scratchpad)');
  }
  const out = JSON.parse(JSON.stringify(doc));
  out.args.serverRunId = serverRunId.toLowerCase();
  return out;
}

/**
 * validatePlanDoc(doc, argsSchema, snapshot?) -> {ok:boolean, errors:string[]}
 * Structural check against argsSchema plus the four run-level guard strings; with a snapshot
 * also flags staleness ("stale <short>: configFingerprint|traits|not a candidate").
 */
export function validatePlanDoc(doc, argsSchema, snapshot) {
  const errors = [];
  if (!doc || doc.contract !== PLAN_DOC_CONTRACT) errors.push(`doc contract must be ${PLAN_DOC_CONTRACT}`);

  if (doc && doc.args) {
    errors.push(...validateAgainstSchema(doc.args, argsSchema, 'args'));

    if (doc.args.entryMode === 'seat' && !(doc.args.capabilities && doc.args.capabilities.phase0Hooks)) {
      errors.push('seat entry requires phase0Hooks');
    }
    if (doc.args.entryMode === 'pre-entered') {
      for (const item of doc.args.items || []) {
        if ((item.waitsFor || []).length) errors.push('pre-entered mode forbids waitsFor');
      }
    }
    if (doc.args.worktreeMode === 'per-item') {
      for (const item of doc.args.items || []) {
        if ((item.waitsFor || []).length) errors.push('per-item mode forbids waitsFor');
      }
    }
    if (doc.args.altitudeSafe !== undefined && typeof doc.args.altitudeSafe !== 'boolean') {
      errors.push('bad altitudeSafe: must be a boolean');
    }
    if (doc.args.serverRunId !== undefined && !(doc.args.project && typeof doc.args.project.scratchDir === 'string' && doc.args.project.scratchDir)) {
      errors.push('serverRunId requires project.scratchDir');
    }
    const feats = new Set((doc.args.capabilities && doc.args.capabilities.features) || []);
    for (const f of REQUIRED_FEATURES) {
      if (!feats.has(f)) {
        errors.push(`server lacks ${f}; front door must use its fallback`);
        break;
      }
    }
  }

  if (snapshot) {
    const byId = new Map((snapshot.candidates || []).map((c) => [c.id, c]));
    for (const item of (doc && doc.args && doc.args.items) || []) {
      const cand = byId.get(item.id);
      if (!cand) {
        errors.push(`stale ${item.short}: not a candidate`);
        continue;
      }
      const schema = snapshot.schemas && snapshot.schemas[item.id];
      if (!item.schemaFree && schema && schema.configFingerprint !== item.configFingerprint) {
        errors.push(`stale ${item.short}: configFingerprint`);
      }
      const snapTraits = JSON.stringify([...(cand.traits || [])].sort());
      const itemTraits = JSON.stringify([...(item.traits || [])].sort());
      if (snapTraits !== itemTraits) errors.push(`stale ${item.short}: traits`);
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * artifactWriteGuard({targetExists, existingText, stateText, force}) -> {ok:true} | {ok:false, runId, error}
 * Pure decision for run-planner's `--out`: refuse to overwrite an existing file that belongs to a
 * launched run. Launched means the sibling state.json parses to an object whose phase is a string
 * other than 'planned', or the existing file parses to a plan doc with a truthy args.serverRunId.
 * A missing target, `force`, and unparseable text (treated as absent) are always allowed.
 */
export function artifactWriteGuard({ targetExists, existingText, stateText, force } = {}) {
  if (!targetExists || force) return { ok: true };
  const parse = (t) => {
    if (typeof t !== 'string' || t === '') return null;
    try {
      const v = JSON.parse(t);
      return v && typeof v === 'object' ? v : null;
    } catch {
      return null;
    }
  };
  const state = parse(stateText);
  const plan = parse(existingText);
  const planArgs = plan && plan.args && typeof plan.args === 'object' ? plan.args : null;
  const stateLaunched = Boolean(state) && typeof state.phase === 'string' && state.phase !== 'planned';
  const planBound = Boolean(planArgs) && Boolean(planArgs.serverRunId);
  if (!stateLaunched && !planBound) return { ok: true };
  const runId = (state && state.runId) || (planArgs && (planArgs.runId || planArgs.serverRunId)) || null;
  return {
    ok: false,
    runId,
    error: `target belongs to launched run ${runId === null ? '(unknown)' : runId}; pass --force to overwrite`
  };
}
