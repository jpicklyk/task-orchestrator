// run-snapshot.mjs - the run-wave/snapshot-v1 contract: the shape check of a snapshot, the carry-in key set and the
// served run steps. The planner (run-planner-lib.mjs) and the snapshot builder (lib/snapshot-builder.mjs) both read it.
//
// Pure: no wall-clock reads, no randomness, no I/O, and no item-type string.

import { isPlain as isPlainObject } from '../../hooks/lib/plain.mjs';
import { carryInRecordKeys } from '../../hooks/lib/note-purpose.mjs';
import { POST_RUN_WHEN } from './run-kernel.mjs';

/** The server feature whose `config` `effective` answer carries `runSteps`, the steps declared in config. */
export const RUN_STEPS_FEATURE = 'runSteps';

export const SNAPSHOT_CONTRACT = 'run-wave/snapshot-v1';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Reference fields (blocked[].itemId, blockedBy[].itemId, candidates[].parentId) accept what the
// server accepts: a UUID or 8-32 hex characters of one (compact views answer 8-hex ids).
const HEX_REF_RE = /^[0-9a-f]{8,32}$/i;
const isIdRef = (v) => UUID_RE.test(String(v || '')) || HEX_REF_RE.test(String(v || ''));
export const idKey = (v) => String(v || '').toLowerCase().replace(/-/g, '');
export const candidateMatches = (snap, ref) => {
  const key = idKey(ref);
  const ids = new Set();
  for (const c of (snap && snap.candidates) || []) {
    if (c && typeof c.id === 'string' && idKey(c.id).startsWith(key)) ids.add(c.id);
  }
  return [...ids];
};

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

// Canonicalises exactly as appendOnlyMatch in workflows/implement-wave.js does (backslash to '/',
// leading './' removed, repeated '/' collapsed), so the planner and the core agree on each entry.
export function canonAppendOnly(raw) {
  return String(raw).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/{2,}/g, '/');
}

// Rule-key format (the config rule-key shape): lowercase letters, digits, dot, underscore, hyphen;
// starts alphanumeric; 1-100 characters.
const RULE_KEY_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/;
const REVIEW_MODES = ['handoff', 'generic'];
const REVIEW_ON_FAIL = ['stop', 'fix-cycle'];
export const isNonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';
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
// The one check of a declared step list, the served runSteps. An entry carries no command: config is shared by
// every client of a root, so a command stays in the checkout.
function stepListErrors(list, label) {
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
    if ('command' in e) errors.push(`${at}.command is refused: a step's command stays in the checkout`);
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
/** normalizePostRun(postRun) -> declared entries in order, {step, when} plus rule/skill/appliesTo when declared. */
export function normalizePostRun(postRun) {
  if (!Array.isArray(postRun)) return [];
  return postRun.map((e) => {
    const out = { step: e.step, when: e.when };
    if (e.rule !== undefined) out.rule = e.rule;
    if (e.skill !== undefined) out.skill = e.skill;
    if (e.appliesTo !== undefined) out.appliesTo = e.appliesTo;
    return out;
  });
}

/** servedRunSteps(runSteps) -> {errors, steps}: a config answer's runSteps (absent is none), checked and normalized. */
export function servedRunSteps(runSteps) {
  const errors = runSteps === undefined ? [] : stepListErrors(runSteps, 'runSteps');
  return { errors, steps: errors.length > 0 ? [] : normalizePostRun(runSteps) };
}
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

/**
 * validateSnapshot(snap) -> {ok:true} | {ok:false, errors:string[]}
 * Structural check: contract id, UUID-shaped ids, role enum membership (case-sensitive),
 * every candidate has a `schemas` entry. Duplicate ids across sources are never an error.
 */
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
  if ('runSteps' in snap) errors.push(...stepListErrors(snap.runSteps, 'runSteps'));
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
