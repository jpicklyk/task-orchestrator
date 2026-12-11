// Refusal codes and the report of a refusal to the server's refusal log. Pure at import: no I/O, no side effects.
//
// Each guard refusal ends its reason text with a stable code `REFUSED[<point>/<check>]` (refusalTag). The same
// hook then reports the refusal as one `runs_write` op `log` (event `guard.refused`) so the server counts it.
// The point values are the server's wire values.
//
// A report is sent only when an API URL resolves, the server serves the `refusalLog` feature and an anchor (an item
// id or a root id) exists; otherwise nothing is sent and nothing is shown. The hook's token needs the `runs`
// capability for `log`; a token without it is answered `forbidden` on every call and the report is dropped silently.
// Fire and forget: the result is ignored, `dropped` included, there is no retry and no spool, and the one call is
// bounded by LOG_TIMEOUT_MS. No function here ever throws or rejects.
//
// `reportRuleDigest` sends the other event, `rule.digest`: one op per seat resolution, with the number of rule keys
// delivered to the seat as text. It never probes: it needs the caller's served `features`.

import { callOp, wellKnown, apiBaseUrl } from './api-client.mjs';
import { sessionMarkerPath, readMarker, writeMarker } from './markers.mjs';
import { isPlain } from './plain.mjs';

export const REFUSAL_LOG_FEATURE = 'refusalLog';
export const LOG_TIMEOUT_MS = 750;
export const PROBE_TIMEOUT_MS = 500;

export const REFUSAL_POINTS = Object.freeze({ DISPATCH: 'dispatch', SEAT_ENTRY: 'seat_entry', EXIT: 'exit' });

export const REFUSAL_CHECKS = Object.freeze({
  MODEL_MISSING: 'model-missing',
  EFFORT_MISSING: 'effort-missing',
  FOREGROUND_DISPATCH: 'foreground-dispatch',
  SKILLS_MISSING: 'skills-missing',
  NOTE_SKILLS_MISSING: 'note-skills-missing',
  NOTES_MISSING: 'notes-missing',
  INDEPENDENCE_VIOLATION: 'independence-violation',
});

// The server's field patterns (RunsLogOp.kt): agentType and sessionId share one, a seat has its own.
const ID_LIKE = /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,127}$/;
const SEAT_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const FEATURE_MARKER = 'refusal-log-feature';

/** `REFUSED[<point>/<check>]` once per check, separated by one space. */
export function refusalTag(point, checks) {
  const list = Array.isArray(checks) ? checks : [checks];
  return list.map((c) => `REFUSED[${point}/${c}]`).join(' ');
}

function markerPath(sessionId) {
  return typeof sessionId === 'string' && sessionId !== '' ? sessionMarkerPath(sessionId, FEATURE_MARKER) : null;
}

/** Records, for the session, whether the server serves refusalLog. A non-array `features` writes nothing. Never throws. */
export function noteServedFeatures(sessionId, features) {
  try {
    if (!Array.isArray(features)) return false;
    const path = markerPath(sessionId);
    return path === null ? false : writeMarker(path, { served: features.includes(REFUSAL_LOG_FEATURE) });
  } catch {
    return false;
  }
}

function markedServed(sessionId) {
  const path = markerPath(sessionId);
  if (path === null) return null;
  const m = readMarker(path, null);
  return isPlain(m) && typeof m.served === 'boolean' ? m.served : null;
}

/** Whether refusalLog is served: the caller's `features`, else the session marker, else (probe only) one well-known read. */
async function isServed(sessionId, features, probe) {
  if (Array.isArray(features)) {
    noteServedFeatures(sessionId, features);
    return features.includes(REFUSAL_LOG_FEATURE);
  }
  const marked = markedServed(sessionId);
  if (marked !== null) return marked;
  if (probe !== true) return false;
  const doc = await wellKnown({ timeoutMs: PROBE_TIMEOUT_MS });
  if (doc === null) return false;
  const served = Array.isArray(doc.features) && doc.features.includes(REFUSAL_LOG_FEATURE);
  noteServedFeatures(sessionId, Array.isArray(doc.features) ? doc.features : []);
  return served;
}

function opFor(entry, { agentType, sessionId, rootId, point }) {
  const itemId = typeof entry.itemId === 'string' && entry.itemId !== '' ? entry.itemId : null;
  const root = typeof rootId === 'string' && rootId !== '' ? rootId : null;
  if (itemId === null && root === null) return null; // no anchor: the server would refuse the op
  const op = { op: 'log', event: 'guard.refused', point, check: entry.check, agentType };
  if (sessionId !== null) op.sessionId = sessionId;
  if (itemId !== null) op.itemId = itemId;
  else op.rootId = root;
  if (typeof entry.seat === 'string' && SEAT_RE.test(entry.seat)) op.seat = entry.seat;
  return op;
}

/**
 * Reports refusals of one hook answer: one `runs_write` call, one `log` op per entry `{check, itemId?, seat?}`.
 * `features`: the served features the caller already holds. `probe`: allow one well-known read when neither
 * `features` nor the session marker says. Never rejects; the result of the call is ignored.
 */
export async function reportRefusal({ sessionId, agentType, point, entries, rootId, features, probe = false, timeoutMs = LOG_TIMEOUT_MS } = {}) {
  try {
    if (!Object.values(REFUSAL_POINTS).includes(point)) return;
    if (!Array.isArray(entries) || entries.length === 0) return;
    if (!apiBaseUrl()) return;
    if (!(await isServed(sessionId, features, probe))) return;
    const ctx = {
      point,
      agentType: typeof agentType === 'string' && ID_LIKE.test(agentType) ? agentType : 'unknown',
      sessionId: typeof sessionId === 'string' && ID_LIKE.test(sessionId) ? sessionId : null,
      rootId,
    };
    const ops = entries.map((e) => (isPlain(e) ? opFor(e, ctx) : null)).filter((o) => o !== null);
    if (ops.length === 0) return;
    await callOp('runs_write', { ops }, { timeoutMs });
  } catch {
    // fail-open: a refusal report never changes the hook's answer
  }
}

const MAX_DIGEST_COUNT = 10000;

/**
 * Reports one `rule.digest` row: the number of rule keys delivered as text to one seat, one `runs_write` `log` op
 * `{event, seat, count, sessionId, itemId}`. Sent only when `features` (the served features the caller holds) lists
 * refusalLog, the seat and session id match the server's patterns, an anchor (item or root id) exists and count is 1
 * to 10000 (the server refuses 0). Fire and forget: no retry, no spool, the result is ignored. Never rejects.
 */
export async function reportRuleDigest(opts) {
  try {
    const { sessionId, itemId, rootId, seat, count, features, timeoutMs = LOG_TIMEOUT_MS } = opts ?? {};
    if (!Array.isArray(features) || !features.includes(REFUSAL_LOG_FEATURE)) return;
    if (!Number.isInteger(count) || count < 1 || count > MAX_DIGEST_COUNT) return;
    if (typeof seat !== 'string' || !SEAT_RE.test(seat)) return;
    if (typeof sessionId !== 'string' || !ID_LIKE.test(sessionId)) return;
    const item = typeof itemId === 'string' && itemId !== '' ? itemId : null;
    const root = typeof rootId === 'string' && rootId !== '' ? rootId : null;
    if (item === null && root === null) return;
    if (!apiBaseUrl()) return;
    const op = { op: 'log', event: 'rule.digest', seat, count, sessionId };
    if (item !== null) op.itemId = item;
    else op.rootId = root;
    await callOp('runs_write', { ops: [op] }, { timeoutMs });
  } catch {
    // fail-open: a digest never changes the hook's answer
  }
}
