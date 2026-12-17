// Shared helpers for the retrospective hooks (retro-trigger.mjs, retro-backstop.mjs,
// retro-subagent-stop.mjs, retro-ack.mjs).
// Boundary `scope` (the default): a retrospective is owed per completed scope (the item a run is scoped
// to), covering every run of that scope; evaluateScopes groups the root's runs, decides when a group is
// due, triages low-signal groups away at zero model tokens and claims the dispatch with run marks.
// Boundary `run`: a retrospective is owed per closed run on the project root that is not marked
// `retro`, evaluated by evaluateRuns as before.
// Either way the server-side mark (runs_write mark, first write wins) is the cross-session dedupe, so no
// hook keeps a cross-session marker file. Per-session state (closes seen, runs already nudged, claims
// this session won) lives in lib/markers.mjs session markers. No side effects at import time, no
// top-level I/O. The state machine is described in hooks/README.md, "Retrospective firing".

import { isPlain } from './lib/plain.mjs';
import { writeFileSync, mkdirSync, openSync, readSync, closeSync } from 'fs';
import { join } from 'path';
import os from 'os';
import { parseRetrospectiveConfig } from './lib/config-reader.mjs';
import { sessionMarkerPath, readMarker, writeMarker, withMarkerLock } from './lib/markers.mjs';
import { callOp, apiBaseUrl } from './lib/api-client.mjs';
import { sessionTrackingClean } from './lib/parsed-formats.mjs';
import { resolveNotePurposes, purposeKey } from './lib/note-purpose.mjs';
import { buildNudge, buildDispatch } from './retro-directive.mjs';

const LIST_WINDOW_MS = 24 * 60 * 60 * 1000;
const LIST_LIMIT = 20;
const MAX_FRONTIER_RUNS = 5;
const CALL_TIMEOUT_MS = 1500;

// The retrospective config is read by lib/config-reader.mjs; re-exported for the retro hooks.
export { parseRetrospectiveConfig };

// The directive text lives in retro-directive.mjs; re-exported for the hooks that import it from here.
export { buildNudge, buildDispatch };

// ancestorId for a dispatch directive. A user-scope personal root anchors items but must not scope
// reads, so only a project-scope config contributes its rootId.
export function dispatchAncestorId(located) {
  return located && located.scope === 'project' ? (located.rootId || null) : null;
}

// ---- per-session state -------------------------------------------------------------------------

/**
 * Per-session retro state: { opened: runId[], closes: runId[], sawClose, nudged: runId[], backstopNudged,
 * claims: [{anchor, runs, key, at, failed}], lastDispatchAt }. `opened` and `closes` are the runs this
 * session (its main thread or one of its subagents) opened or closed through runs_write; only those runs
 * owe this session a retrospective (ownsRun). `claims` are the dispatches this session won (key
 * retro-claim or retro-retry on the anchor run); `at` and `lastDispatchAt` are ISO instants.
 */
export function readSessionState(sessionId) {
  const state = normalizeSessionState(readMarker(sessionMarkerPath(sessionId, 'retro'), {}));
  // The state as read, kept out of the serialized form: writeSessionState merges only what the caller changed.
  Object.defineProperty(state, BASE, { value: structuredClone(state), enumerable: false });
  return state;
}

const BASE = Symbol('retro-state-base');
const SET_FIELDS = ['opened', 'closes', 'nudged'];
const claimId = (c) => `${c.anchor} ${c.key}`;

function normalizeSessionState(raw) {
  const claims = Array.isArray(raw.claims)
    ? raw.claims
        .filter((c) => isPlain(c) && typeof c.anchor === 'string' && typeof c.key === 'string')
        .map((c) => ({
          anchor: c.anchor,
          runs: Array.isArray(c.runs) ? c.runs.filter((v) => typeof v === 'string') : [c.anchor],
          key: c.key,
          at: typeof c.at === 'string' ? c.at : '',
          failed: c.failed === true,
        }))
    : [];
  return {
    opened: Array.isArray(raw.opened) ? raw.opened.filter((v) => typeof v === 'string') : [],
    closes: Array.isArray(raw.closes) ? raw.closes.filter((v) => typeof v === 'string') : [],
    sawClose: raw.sawClose === true,
    nudged: Array.isArray(raw.nudged) ? raw.nudged.filter((v) => typeof v === 'string') : [],
    backstopNudged: raw.backstopNudged === true,
    claims,
    lastDispatchAt: typeof raw.lastDispatchAt === 'string' ? raw.lastDispatchAt : undefined,
  };
}

/**
 * The state file's current content with what `local` changed since `base` applied on top: a list entry added
 * or dropped, a claim added, changed or dropped, a flag set, a dispatch instant moved. Two hook runs that
 * each read, changed one thing and wrote therefore both keep their change.
 */
function mergeSessionState(fresh, local, base) {
  const out = { ...fresh };
  for (const f of SET_FIELDS) {
    const was = new Set(base[f]);
    const now = new Set(local[f]);
    const kept = fresh[f].filter((v) => !(was.has(v) && !now.has(v)));
    for (const v of local[f]) if (!was.has(v) && !kept.includes(v)) kept.push(v);
    out[f] = kept;
  }
  out.sawClose = fresh.sawClose || local.sawClose;
  out.backstopNudged = fresh.backstopNudged || local.backstopNudged;
  const baseClaims = new Map(base.claims.map((c) => [claimId(c), JSON.stringify(c)]));
  const localIds = new Set(local.claims.map(claimId));
  const claims = fresh.claims.filter((c) => !(baseClaims.has(claimId(c)) && !localIds.has(claimId(c))));
  for (const c of local.claims) {
    if (baseClaims.get(claimId(c)) === JSON.stringify(c)) continue; // unchanged here: the file's version stands
    const at = claims.findIndex((x) => claimId(x) === claimId(c));
    if (at >= 0) claims[at] = c;
    else claims.push(c);
  }
  out.claims = claims;
  if (local.lastDispatchAt !== base.lastDispatchAt) out.lastDispatchAt = local.lastDispatchAt;
  return out;
}

/**
 * Writes `state` back. The file is re-read under a lock and only what the caller changed since its
 * readSessionState is applied to it, so parallel hook runs (and the network waits between one run's read and
 * its write) never overwrite each other's entries. A state not obtained from readSessionState counts as having
 * read an empty file.
 */
export function writeSessionState(sessionId, state) {
  const path = sessionMarkerPath(sessionId, 'retro');
  const base = state[BASE] ?? normalizeSessionState({});
  const local = normalizeSessionState(state);
  withMarkerLock(path, () => {
    writeMarker(path, mergeSessionState(normalizeSessionState(readMarker(path, {})), local, base));
  });
}

/**
 * True when this session opened or closed `runId`. A run another session drove owes that session its
 * retrospective, not this one; a director session is no exception, since a run's orchestrator running in its
 * own session handles its own run.
 */
export function ownsRun(state, runId) {
  return Boolean(state) && typeof runId === 'string' && (
    (Array.isArray(state.opened) && state.opened.includes(runId)) ||
    (Array.isArray(state.closes) && state.closes.includes(runId)));
}

// ---- REST path ---------------------------------------------------------------------------------

/**
 * The project rootId when the REST path can run (an API URL resolves AND the located config is project
 * scope with a rootId), else null.
 */
export function restRootId(located) {
  if (!apiBaseUrl()) return null;
  return dispatchAncestorId(located);
}

/** fixCycleBaseRun('r-x-a2') -> 'r-x' (a fix-cycle run label's base run id); null for any other label. */
export function fixCycleBaseRun(label) {
  const m = /^(.+)-a[1-9][0-9]*$/.exec(typeof label === 'string' ? label : '');
  return m ? m[1] : null;
}

/**
 * The run-boundary evaluation (trigger and backstop, boundary `run`). Lists the root's closed runs not
 * yet marked `retro` (closed in the last 24 h), keeps the ones this session opened or closed (ownsRun;
 * any other run is left unmarked for the session that drove it), reads the terminal count of at most 5
 * of them, and for each:
 * dispatch mode and terminal >= threshold -> try to mark (first write wins); a run whose mark this call
 * wrote is won and dispatched; a lost race (marked false) is silent; a failed mark is nudged, never
 * dispatched unmarked. Everything else is nudged. A fix-cycle run (label '<runId>-a<n>') is marked in
 * dispatch mode whatever its terminal count. Adds the nudged runs to `state.nudged` (the caller
 * persists). Returns { won: runId[], nudge: runId[], fixCycle: {[runId]: baseRunLabel} }; fail-open.
 */
export async function evaluateRuns({ rootId, config, state }) {
  const out = { won: [], nudge: [], fixCycle: {} };
  try {
    const endedSince = new Date(Date.now() - LIST_WINDOW_MS).toISOString();
    const list = await callOp(
      'runs_read',
      { select: 'list', rootId, unmarked: 'retro', endedSince, limit: LIST_LIMIT },
      { timeoutMs: CALL_TIMEOUT_MS },
    );
    if (!list || list.ok !== true || !isPlain(list.data) || !Array.isArray(list.data.items)) return out;

    const candidates = [];
    for (const view of list.data.items) {
      if (!isPlain(view) || typeof view.runId !== 'string' || view.runId === '') continue;
      if (isPlain(view.marks) && Object.prototype.hasOwnProperty.call(view.marks, 'retro')) continue;
      if (!ownsRun(state, view.runId)) continue; // another session's run: that session owes it
      if (state.nudged.includes(view.runId)) continue;
      if (candidates.includes(view.runId)) continue;
      candidates.push(view.runId);
      const base = fixCycleBaseRun(view.label);
      if (base) out.fixCycle[view.runId] = base;
      if (candidates.length >= MAX_FRONTIER_RUNS) break;
    }
    if (candidates.length === 0) return out;

    const frontiers = await Promise.all(
      candidates.map((runId) => callOp('runs_read', { select: 'frontier', runId }, { timeoutMs: CALL_TIMEOUT_MS })),
    );
    const toMark = [];
    candidates.forEach((runId, i) => {
      const f = frontiers[i];
      const terminal = f && f.ok === true && isPlain(f.data) && isPlain(f.data.counts) ? f.data.counts.terminal : undefined;
      if (typeof terminal !== 'number') return; // failed frontier read: skip this run this time
      // A fix-cycle run ('<runId>-a<n>') always owes a retrospective: it often has one item, so the
      // terminal-count threshold would skip the only retrospective that sees the failure loop.
      if (config.mode === 'dispatch' && (terminal >= config.minItems || out.fixCycle[runId])) toMark.push(runId);
      else out.nudge.push(runId);
    });

    const marks = await Promise.all(
      toMark.map((runId) =>
        callOp('runs_write', { ops: [{ op: 'mark', runId, key: 'retro' }] }, { timeoutMs: CALL_TIMEOUT_MS }),
      ),
    );
    toMark.forEach((runId, i) => {
      const res = marks[i];
      const r = res && Array.isArray(res.results) ? res.results[0] : null;
      if (isPlain(r) && r.ok === true && r.marked === true) out.won.push(runId);
      else if (isPlain(r) && r.ok === true && r.marked === false) return; // another session marked first
      else out.nudge.push(runId); // failed mark: nudge, never dispatch unmarked
    });

    for (const id of out.nudge) if (!state.nudged.includes(id)) state.nudged.push(id);
  } catch {
    // fail-open
  }
  return out;
}

// ---- scope boundary ----------------------------------------------------------------------------

const MIN_MS = 60 * 1000;
const SCOPE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const ABANDONED_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const OWNER_HOLD_MS = 60 * MIN_MS;
const DISPATCH_GAP_MS = 60 * MIN_MS;
const CLAIM_DEAD_MS = 20 * MIN_MS;
const PASS_BUDGET_MS = 3500;
const WAVE_START_MS = 2000;
const MAX_GROUPS = 5;
const SCOPE_LIST_LIMIT = 200;
const TRIAGE_ITEM_CAP = 20;
// Items that are not implementation work: they never count toward the size or the closure-record triage.
const NON_IMPL_TYPES = new Set(['retrospective-trend', 'container', 'improvement-proposal', 'agent-observation']);

const instantMs = (v) => (typeof v === 'string' ? Date.parse(v) : NaN);
// Two ids name the same item iff one key (lowercase, no dashes) is a prefix of the other: a list answers
// 8-hex ids where a run view and a get answer full ones (the prefix rule of scripts/run-planner-lib.mjs).
const idKey = (v) => (typeof v === 'string' ? v.toLowerCase().replace(/-/g, '') : '');
const sameId = (a, b) => {
  const x = idKey(a);
  const y = idKey(b);
  return x !== '' && y !== '' && (x.startsWith(y) || y.startsWith(x));
};

// A hex mention is a UUID (8-4-4-4-12) or else a maximal run of hex characters; a dash beside a run is
// punctuation, so "bad-a1c0d3bf" and "a1c0d3bf-a1" both hold the mention a1c0d3bf.
const HEX_MENTION = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|[0-9a-fA-F]+/g;
const isWordCh = (c) => c !== undefined && /[A-Za-z0-9]/.test(c);

/**
 * True when an observation's title or summary names the group: a mention of one of groupIds (8-32 hex
 * characters or a UUID, no letter or digit glued on either side, compared by the sameId prefix rule) or a
 * whole-token, case-insensitive literal mention of a groupLabels entry of 8 or more characters.
 */
export function observationNamesGroup(observation, groupIds = [], groupLabels = []) {
  if (!isPlain(observation)) return false;
  const parts = [];
  if (typeof observation.title === 'string') parts.push(observation.title);
  if (typeof observation.summary === 'string') parts.push(observation.summary);
  const text = parts.join('\n');
  if (text === '') return false;
  const ids = (Array.isArray(groupIds) ? groupIds : []).filter((v) => typeof v === 'string' && idKey(v) !== '');
  if (ids.length > 0) {
    for (const m of text.matchAll(HEX_MENTION)) {
      const tok = m[0];
      const key = idKey(tok);
      if (key.length < 8 || key.length > 32) continue;
      if (isWordCh(text[m.index - 1]) || isWordCh(text[m.index + tok.length])) continue;
      if (ids.some((id) => sameId(id, key))) return true;
    }
  }
  const lower = text.toLowerCase();
  for (const label of Array.isArray(groupLabels) ? groupLabels : []) {
    if (typeof label !== 'string' || label.length < 8) continue;
    const needle = label.toLowerCase();
    let from = 0;
    for (;;) {
      const at = lower.indexOf(needle, from);
      if (at < 0) break;
      const before = lower[at - 1];
      const after = lower[at + needle.length];
      const bad = (c) => c !== undefined && /[a-z0-9_-]/.test(c);
      if (!bad(before) && !bad(after)) return true;
      from = at + 1;
    }
  }
  return false;
}

/** The anchor ordering of runs: earliest openedAt first, ties by runId ascending. */
function byOpened(a, b) {
  const d = (instantMs(a.openedAt) || 0) - (instantMs(b.openedAt) || 0);
  return d !== 0 ? d : a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0;
}

class Skip extends Error {}

const SESSION_START_READ_BYTES = 65536;

/**
 * The start of the session a transcript belongs to: the first timestamp, in epoch ms, that parses on a
 * complete line within the first 65536 bytes of the file. NaN when the path is not a string, the file
 * cannot be read or no such line carries a timestamp; NaN means "unknown", and an unknown start makes an
 * unowned group ineligible in evaluateScopes.
 */
export function sessionStartMs(transcriptPath) {
  if (typeof transcriptPath !== 'string' || transcriptPath === '') return NaN;
  let fd;
  try {
    fd = openSync(transcriptPath, 'r');
    const buf = Buffer.alloc(SESSION_START_READ_BYTES);
    const n = readSync(fd, buf, 0, SESSION_START_READ_BYTES, 0);
    const lines = buf.toString('utf8', 0, n).split('\n');
    // The last piece is a complete line only when the file ended inside the window.
    if (n === SESSION_START_READ_BYTES) lines.pop();
    for (const line of lines) {
      if (line.trim() === '') continue;
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isPlain(rec)) continue;
      const ms = instantMs(rec.timestamp);
      if (Number.isFinite(ms)) return ms;
    }
    return NaN;
  } catch {
    return NaN;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // swallow
      }
    }
  }
}

// ---- scope-boundary evaluation: one context object, module-level steps -------------------------------

/** The pass context: the inputs, the pass start (for the budget) and the two facts every step reads. */
function scopeContext({ rootId, config, state, now, configuredMode, sessionStartMs }) {
  const lastDispatchMs = instantMs(state.lastDispatchAt);
  return {
    rootId,
    config,
    state,
    now,
    configuredMode,
    sessionStartMs,
    t0: Date.now(),
    dispatch: config.mode === 'dispatch',
    hourlyOk: Number.isNaN(lastDispatchMs) || now - lastDispatchMs >= DISPATCH_GAP_MS,
  };
}

async function scopeCall(ctx, tool, body) {
  if (Date.now() - ctx.t0 > PASS_BUDGET_MS) throw new Skip('budget');
  const res = await callOp(tool, body, { timeoutMs: CALL_TIMEOUT_MS });
  if (!res) throw new Skip('no rest');
  return res;
}

async function scopeRead(ctx, tool, body) {
  const res = await scopeCall(ctx, tool, body);
  if (res.ok !== true || !isPlain(res.data)) throw new Skip(tool);
  return res.data;
}

// The items of a list read; a truncated page is a read error (a partial group would mislead).
async function scopeReadAll(ctx, tool, body) {
  const data = await scopeRead(ctx, tool, body);
  if (!Array.isArray(data.items) || (isPlain(data.page) && data.page.truncated === true)) throw new Skip('page');
  return data.items;
}

// 'won' | 'lost' | 'error'
async function markRun(ctx, runId, key) {
  try {
    const res = await scopeCall(ctx, 'runs_write', { ops: [{ op: 'mark', runId, key }] });
    const r = Array.isArray(res.results) ? res.results[0] : null;
    if (isPlain(r) && r.ok === true) return r.marked === false ? 'lost' : 'won';
  } catch {
    // error
  }
  return 'error';
}

// Marks `keys` in order on every run, the runs in parallel; the anchor's first-key outcome decides.
async function markGroup(ctx, g, keys) {
  const outcomes = await Promise.all(
    g.runs.map(async (r) => {
      let first = null;
      for (const key of keys) {
        const o = await markRun(ctx, r.runId, key);
        if (first === null) first = o;
      }
      return first;
    }),
  );
  return outcomes[g.runs.indexOf(g.anchor)];
}

async function getScopeItem(ctx, itemId, fields) {
  const data = await scopeRead(ctx, 'items_read', { select: 'get', itemId, ...(fields ? { fields } : {}) });
  return isPlain(data.item) ? data.item : data;
}

async function scopeSubtree(ctx, scopeId) {
  const items = await scopeReadAll(ctx, 'items_read', { select: 'list', ancestorId: scopeId, limit: SCOPE_LIST_LIMIT, fields: ['roleChangedAt'] });
  return items.filter((it) => isPlain(it) && !sameId(it.id, scopeId));
}

const isScoped = (r, rootId) => typeof r.scopeId === 'string' && r.scopeId !== '' && !sameId(r.scopeId, rootId);

// The group key of a run; null when the run joins no group: an unscoped fix-cycle run whose base run is
// not in this pass (it already has its retrospective mark, or lies outside the window) owes nothing.
function groupKeyOf(ix, r, depth = 0) {
  if (ix.memo.has(r.runId)) return ix.memo.get(r.runId);
  let key = r.runId;
  if (isScoped(r, ix.rootId)) key = r.scopeId.toLowerCase();
  else {
    const base = fixCycleBaseRun(r.label);
    if (base) {
      const target = ix.byLabel.get(base);
      if (!target) key = null;
      else if (target !== r && depth < 5) key = groupKeyOf(ix, target, depth + 1);
    }
  }
  ix.memo.set(r.runId, key);
  return key;
}

/**
 * Pure: the run lists of a pass to the groups that could owe a retrospective, ordered claims to retry first,
 * then the newest groups. Each group is { key, scopeId, runs, live, anchor, marks, newestClosedMs, dead }.
 */
function groupScopeRuns(closed, open, paused, rootId) {
  const valid = (v) => isPlain(v) && typeof v.runId === 'string' && v.runId !== '';
  // A run the lists answer twice is one run: first row wins, in merge order closed, open, paused.
  const seenRunIds = new Set();
  const distinct = (rows) => rows.filter(valid).filter((v) => !seenRunIds.has(v.runId) && seenRunIds.add(v.runId));
  const closedDistinct = distinct(closed);
  const liveRuns = [...distinct(open), ...distinct(paused)];
  const closedRuns = closedDistinct.filter((v) => !(isPlain(v.marks) && 'retro' in v.marks));
  const all = [...closedRuns, ...liveRuns].sort(byOpened);
  const byLabel = new Map();
  for (const r of all) if (typeof r.label === 'string' && !byLabel.has(r.label)) byLabel.set(r.label, r);
  const ix = { rootId, byLabel, memo: new Map() };
  const groups = new Map();
  for (const r of all) {
    const key = groupKeyOf(ix, r);
    if (key === null) continue;
    if (!groups.has(key)) groups.set(key, { key, scopeId: null, runs: [], live: 0 });
    const g = groups.get(key);
    if (isScoped(r, rootId)) g.scopeId = r.scopeId;
    if (liveRuns.includes(r)) g.live += 1;
    else g.runs.push(r);
  }
  const pending = [];
  for (const g of groups.values()) {
    if (g.runs.length === 0) continue;
    g.runs.sort(byOpened);
    g.anchor = g.runs[0];
    g.marks = isPlain(g.anchor.marks) ? g.anchor.marks : {};
    if ('retro-failed' in g.marks) continue;
    if (g.live > 0) continue; // a group with a run in flight is not due
    g.newestClosedMs = Math.max(...g.runs.map((r) => instantMs(r.closedAt) || 0));
    g.dead = 'retro-claim' in g.marks;
    pending.push(g);
  }
  // Claims to retry or give up first, then the newest groups.
  pending.sort((a, b) => Number(b.dead) - Number(a.dead) || b.newestClosedMs - a.newestClosedMs);
  return pending;
}

// The items of a group's scope, or of the items its runs' ended seats worked (null when there are too many to read).
async function triageItems(ctx, g) {
  if (g.scopeId) return scopeSubtree(ctx, g.scopeId);
  const seen = new Set();
  for (const r of g.runs) {
    const data = await scopeRead(ctx, 'runs_read', { select: 'seats', runId: r.runId, ended: true });
    for (const s of Array.isArray(data.seats) ? data.seats : []) if (isPlain(s) && typeof s.itemId === 'string') seen.add(s.itemId);
  }
  if (seen.size > TRIAGE_ITEM_CAP) return null;
  return Promise.all([...seen].map((id) => getScopeItem(ctx, id)));
}

// True when a row of the observations since the group opened names the group, or a full page says more exist.
async function observationSignal(ctx, g, items) {
  const openedMs = Math.min(...g.runs.map((r) => instantMs(r.openedAt)).filter((n) => !Number.isNaN(n)));
  if (!Number.isFinite(openedMs)) return false;
  const groupIds = [...g.runs.map((r) => r.runId), g.scopeId, ...items.map((it) => (isPlain(it) ? it.id : undefined))].filter((v) => typeof v === 'string');
  const groupLabels = g.runs.map((r) => r.label).filter((v) => typeof v === 'string');
  // A row naming the group (a run, its scope or one of its items, by title or summary) is the signal;
  // a full page that says more rows exist (truncated) is a signal too.
  const obs = await scopeRead(ctx, 'items_read', { select: 'list', type: 'agent-observation', createdAfter: new Date(openedMs).toISOString(), limit: SCOPE_LIST_LIMIT, fields: ['summary'], sort: 'createdAt', order: 'asc' });
  if (!Array.isArray(obs.items)) throw new Skip('page');
  if (obs.items.some((o) => observationNamesGroup(o, groupIds, groupLabels))) return true;
  return Boolean(obs.page && obs.page.truncated === true);
}

// True when every item's closure record is clean.
async function closureRecordsClean(ctx, items) {
  const clean = await Promise.all(
    items.map(async (it) => {
      // The closure record is found per item (a trait may declare it). A failed schema read keeps the legacy
      // key: a wrong key answers not_found, a signal, so an error never skips a retrospective.
      const schema = await scopeCall(ctx, 'items_read', { select: 'schema', itemId: it.id });
      const purposes = schema.ok === true && isPlain(schema.data) ? resolveNotePurposes(schema.data.notes).keys : undefined;
      const res = await scopeCall(ctx, 'notes_read', { select: 'get', itemId: it.id, key: purposeKey(purposes, 'closure-record') });
      if (res.ok !== true) {
        if (res.error && res.error.code === 'not_found') return false; // a missing note is a signal
        throw new Skip('notes_read');
      }
      return sessionTrackingClean(isPlain(res.data) ? res.data.body : undefined);
    }),
  );
  return clean.every(Boolean);
}

// 4. Triage: true when the group is low-signal (no reason to spend model tokens on it). Each test
// is a signal that ends the triage with false; reads stop at the first signal.
async function lowSignal(ctx, g) {
  if (g.runs.some((r) => fixCycleBaseRun(r.label))) return false;
  let items = await triageItems(ctx, g);
  if (items === null) return false;
  const named = items;
  items = items.filter((it) => isPlain(it) && !NON_IMPL_TYPES.has(it.type));
  if (items.filter((it) => it.role === 'terminal').length >= ctx.config.minItems) return false;
  if (await observationSignal(ctx, g, named)) return false;
  if (items.length > TRIAGE_ITEM_CAP) return false;
  return closureRecordsClean(ctx, items);
}

// 2. Due: { due, stale, since } (since: the instant the group completed, for the orphan rule).
async function dueOf(ctx, g) {
  if (!g.scopeId) return { due: true, stale: false, since: g.newestClosedMs };
  const scope = await getScopeItem(ctx, g.scopeId, ['roleChangedAt']);
  if (scope.role === 'terminal') {
    const items = await scopeSubtree(ctx, g.scopeId);
    if (items.some((it) => it.role === 'work' || it.role === 'review')) return { due: false };
    return { due: true, stale: false, since: instantMs(scope.roleChangedAt) };
  }
  if (g.live === 0 && g.newestClosedMs > 0 && ctx.now - g.newestClosedMs > ABANDONED_AFTER_MS) return { due: true, stale: true, since: NaN };
  return { due: false };
}

// 6 / 7. A claim exists: what to write next, or null. Only a dispatching session writes either mark. A
// session that holds the claim takes it over only on its own failure report; the 20 minute age test is for
// sessions that hold none (a Stop hook that never saw the retrospective's transcript leaves it unfailed).
function deadStep(ctx, g) {
  if (!ctx.dispatch) return null;
  const retried = 'retro-retry' in g.marks;
  const key = retried ? 'retro-retry' : 'retro-claim';
  const mine = ctx.state.claims.find((c) => c.anchor === g.anchor.runId && c.key === key);
  const takeOver = mine ? Boolean(mine.failed) : ctx.now - instantMs(g.marks[key]) > CLAIM_DEAD_MS;
  if (!takeOver) return null;
  return retried ? { kind: 'failed', mark: 'retro-failed' } : { kind: 'retry', mark: 'retro-retry' };
}

// A group this session does not own may act only in a project configured for dispatch, and only when it
// is due, not stale, and its due moment is at or after the session start (both finite). A first claim
// also waits out the owner hold; a retry or give-up does not (the claim already exists).
function bystanderEligible(ctx, due, firstClaim) {
  if (!ctx.dispatch || ctx.configuredMode !== 'dispatch') return false;
  if (!due.due || due.stale) return false;
  if (!Number.isFinite(due.since) || !Number.isFinite(ctx.sessionStartMs) || due.since < ctx.sessionStartMs) return false;
  return !firstClaim || ctx.now - due.since > OWNER_HOLD_MS;
}

// 2 / 3. A group that can act: a claim to retry or give up, or a due group this session owns (or a
// bystander's that became due after this session started). null otherwise, which takes no slot of the 5.
// Outside dispatch mode a group this session already nudged stays unmarked and can act no more, so it
// takes no slot either.
async function qualify(ctx, g) {
  try {
    if (!ctx.dispatch && g.runs.every((r) => ctx.state.nudged.includes(r.runId))) return null;
    // A group this session opened or closed a run of (ownsRun): main thread or subagent, open or close.
    const owned = g.runs.some((r) => ownsRun(ctx.state, r.runId));
    if (g.dead) {
      if (!deadStep(ctx, g)) return null;
      if (!owned && !bystanderEligible(ctx, await dueOf(ctx, g), false)) return null;
      return { g };
    }
    const due = await dueOf(ctx, g);
    if (!due.due) return null;
    // Not this session's scope: the CONFIGURED mode must be dispatch (a director's forced dispatch does
    // not count), and the group must have become due after this session started.
    if (!owned && !bystanderEligible(ctx, due, true)) return null;
    return { g, due };
  } catch (e) {
    if (e instanceof Skip) return null;
    throw e;
  }
}

async function handleGroup(ctx, { g, due }) {
  try {
    if (g.dead) {
      const step = deadStep(ctx, g);
      return step && (await markGroup(ctx, g, [step.mark])) === 'won' ? { kind: step.kind, g } : null;
    }
    // 4. Triage.
    if (await lowSignal(ctx, g)) {
      await markGroup(ctx, g, ['retro-skipped', 'retro']);
      return null;
    }
    // 9. Nudge mode.
    if (!ctx.dispatch) return { kind: 'nudge', g };
    // 5. Dispatch.
    if (!ctx.hourlyOk) return null;
    return (await markGroup(ctx, g, ['retro-claim'])) === 'won' ? { kind: 'claim', g, stale: due.stale } : null;
  } catch (e) {
    if (e instanceof Skip) return null;
    throw e;
  }
}

// Waves of 5 in today's order until 5 groups can act, the list ends, or no new wave could start within
// 2000 ms of the pass start.
async function actionableGroups(ctx, pending) {
  const actionable = [];
  for (let next = 0; next < pending.length && actionable.length < MAX_GROUPS; next += MAX_GROUPS) {
    if (Date.now() - ctx.t0 > WAVE_START_MS) break;
    const wave = await Promise.all(pending.slice(next, next + MAX_GROUPS).map((g) => qualify(ctx, g)));
    for (const q of wave) if (q && actionable.length < MAX_GROUPS) actionable.push(q);
  }
  return actionable;
}

// Records each action into `out` and the session state.
function applyActions(ctx, out, actions) {
  const { state } = ctx;
  const at = new Date(ctx.now).toISOString();
  const record = (g, key) => {
    state.claims = state.claims.filter((c) => !(c.anchor === g.anchor.runId && c.key === key));
    state.claims.push({ anchor: g.anchor.runId, runs: g.runs.map((r) => r.runId), key, at, failed: false });
  };
  for (const a of actions) {
    const ids = a.g.runs.map((r) => r.runId);
    for (const r of a.g.runs) {
      const base = fixCycleBaseRun(r.label);
      if (base) out.fixCycle[r.runId] = base;
    }
    if (a.kind === 'claim' || a.kind === 'retry') {
      out.won.push(...ids);
      if (a.stale && a.g.scopeId) out.stale.push(a.g.scopeId.slice(0, 8).toLowerCase());
      record(a.g, a.kind === 'claim' ? 'retro-claim' : 'retro-retry');
      if (a.kind === 'claim') state.lastDispatchAt = at;
    } else if (a.kind === 'failed') {
      out.failed.push(...ids);
      state.claims = state.claims.filter((c) => c.anchor !== a.g.anchor.runId);
    } else {
      out.nudge.push(...ids);
      for (const id of ids) if (!state.nudged.includes(id)) state.nudged.push(id);
    }
  }
}

/**
 * The scope-boundary evaluation (trigger and backstop, boundary `scope`): one retrospective per
 * completed scope. Groups the root's runs (closed unmarked `retro` in the last 30 days, plus open and
 * paused runs) by scope, and for each of at most 5 actionable groups (a group that is not due, that this
 * session may not act on yet or whose read failed takes no slot; the walk stops at 5, at the end of the list
 * or when no new wave of 5 reads could start within 2000 ms of the pass start). A group with a run in
 * flight is not due, and an unscoped fix-cycle run whose base run is not in the pass joins no group:
 *   - a claim from a dead session or a failed retrospective is retried (retro-retry), then given up
 *     (retro-failed, one nudge); a session holding the claim takes it over only on its own failure
 *     report, any other session after 20 minutes;
 *   - an unclaimed group that is due, owned by this session (or, in a project configured for dispatch, a
 *     bystander's group that became due after this session started and has been due for 60 minutes) and
 *     not low-signal is claimed (retro-claim, first write wins on the anchor run) and dispatched; a
 *     low-signal group is marked retro-skipped + retro with no output.
 * A group this session does not own acts only when it is due, not stale, and its due moment is at or after
 * `sessionStartMs` (NaN, an unknown start, is never eligible): a fresh session never inherits a group that
 * was due before it began. An abandoned (stale) group belongs to its owner alone.
 * First dispatch claims are limited to one per hour per session; retries are exempt. Returns
 * { won: runId[], nudge: runId[], failed: runId[], stale: scopeId[], fixCycle: {[runId]: baseRunLabel} }
 * and updates `state` (claims, lastDispatchAt, nudged) for the caller to persist. Fail-open: a read
 * error skips the group or the pass and writes nothing for it. No call starts 3500 ms after the pass began.
 */
export async function evaluateScopes({ rootId, config, state, now = Date.now(), configuredMode = config.mode, sessionStartMs = NaN }) {
  const out = { won: [], nudge: [], failed: [], stale: [], fixCycle: {} };
  const ctx = scopeContext({ rootId, config, state, now, configuredMode, sessionStartMs });
  try {
    // 1. Group.
    const endedSince = new Date(now - SCOPE_WINDOW_MS).toISOString();
    const [closed, open, paused] = await Promise.all([
      scopeReadAll(ctx, 'runs_read', { select: 'list', rootId, status: 'closed', unmarked: 'retro', endedSince, limit: SCOPE_LIST_LIMIT }),
      scopeReadAll(ctx, 'runs_read', { select: 'list', rootId, status: 'open', limit: SCOPE_LIST_LIMIT }),
      scopeReadAll(ctx, 'runs_read', { select: 'list', rootId, status: 'paused', limit: SCOPE_LIST_LIMIT }),
    ]);
    // At most 5 actionable groups a pass.
    const actionable = await actionableGroups(ctx, groupScopeRuns(closed, open, paused, rootId));
    const actions = (await Promise.all(actionable.map((a) => handleGroup(ctx, a)))).filter(Boolean);
    applyActions(ctx, out, actions);
  } catch {
    // fail-open: a read error skips the pass
  }
  return out;
}

/**
 * A director session never runs a retrospective in its own context (its altitude rule forbids note-body
 * reads), so it is always treated as dispatch mode. At the run boundary the threshold is 0 as well: every
 * closed run it sees is marked (first write wins) and dispatched. At the scope boundary `minItems` stays,
 * because it is the triage's size signal. `off` stays off.
 */
export function directorConfig(config) {
  if (config.mode === 'off') return config;
  return config.boundary === 'run' ? { ...config, mode: 'dispatch', minItems: 0 } : { ...config, mode: 'dispatch' };
}

/**
 * Directive text for an evaluateRuns result, or null when nothing is eligible. With `director`, every
 * eligible run (won or nudged) is named in one dispatch directive and nothing is nudged.
 */
export function directiveFor(result, located, { director = false, transcriptPath } = {}) {
  const stale = Array.isArray(result.stale) && result.stale.length > 0 ? result.stale : undefined;
  const failed = !director && Array.isArray(result.failed) ? result.failed : [];
  const parts = [];
  if (director) {
    const runs = [...result.won, ...result.nudge];
    if (runs.length > 0) parts.push(buildDispatch(runs, dispatchAncestorId(located), result.fixCycle, { transcriptPath, stale, director }));
  } else {
    if (result.won.length > 0) parts.push(buildDispatch(result.won, dispatchAncestorId(located), result.fixCycle, { transcriptPath, stale, director }));
    else if (result.nudge.length > 0) parts.push(buildNudge(result.nudge, { transcriptPath }));
  }
  if (failed.length > 0) parts.push(buildNudge(failed, { transcriptPath, failed: true }));
  return parts.length > 0 ? parts.join(' ') : null;
}

// Opt-in diagnostic: when RETRO_HOOK_DEBUG=1, persist the hook's raw stdin to
// os.tmpdir()/task-orchestrator/debug-last-invocation.json so a live firing records the true
// payload shape. Best-effort — never throws, never runs unless explicitly enabled.
export function debugCapture(raw) {
  if (process.env.RETRO_HOOK_DEBUG !== '1') return;
  try {
    const dir = join(os.tmpdir(), 'task-orchestrator');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'debug-last-invocation.json'), new Date().toISOString() + '\n' + raw);
  } catch {
    // swallow — diagnostics must never affect hook behavior
  }
}

