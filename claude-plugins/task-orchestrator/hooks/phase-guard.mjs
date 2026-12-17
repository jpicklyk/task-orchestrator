#!/usr/bin/env node
// SubagentStop and PreToolUse:SubagentHandback — re-checks the phase gate for every item this
// subagent recorded via phase-guard-record.mjs (PostToolUse:advance|items_read) and, when required
// notes are still missing for a work/review-phase item, sends the subagent back with the missing
// keys named. This implements a harness-level backstop for a subagent that ends its turn with a
// progress report instead of finished work: treat the early stop as a report, check the external
// checklist (the item's gate status), and send a capped continuation naming what's still open.
//
// Hand-back: where the host gives a subagent the SubagentHandback tool, the report is delivered by
// that call, before SubagentStop fires, and a stop block then reaches nobody. So the same check
// answers the call itself: it is denied with the reason, which keeps the subagent running. Past the
// block cap the call goes through with the open notes appended to its `message`, so the caller
// learns them. The cap stays below the host's own limit of denied hand-backs, after which no report
// is delivered at all. A hand-back that goes through removes the marker, so the later stop is silent.
//
// Entered-role gating: phase-guard-record.mjs also records, per item, the ROLE this agent
// entered (`marker.enteredRoles[itemId]` — `newRole` on a successful `start`, or the role the
// seat owns when its first context read found the item already in it; `gate_blocked` is never
// recorded). When a role was recorded for an item, this hook blocks on
// it ONLY if the item's CURRENT gate role still equals that entered role — if a later seat has
// since advanced the item further, gate.role differs from the recorded entered role and the item
// is skipped entirely, so an earlier seat is never blocked on notes belonging to a phase it never
// owned. A marker with no recorded role for an item (e.g. one written before this field existed)
// falls back to the prior role-agnostic behavior (BLOCKING_ROLES + seat filtering only).
//
// Seat awareness: the hook-input `agent_type` (documented SubagentStop field, same as
// SubagentStart) identifies which seat is stopping, per item and from served facts only (decision
// 0024, `contextSeatOf` in phase-guard-record.mjs): the declared seat of the context view's `seats`
// (the current phase's seats) whose name is the agent type's last segment. An agent type naming a
// seat the item declares only for another phase (the view's `schema` entries' `seat`) never blocks
// on that item: it is still fetched, just never named as a blocker. When the item's served schema
// (`items_read` `select: "schema"`, read once per item beside the gate) is available, the declared
// seats of every phase decide this: a seat the agent type names blocks only in its own phase and
// only on the notes the schema says it owns (`owningSeat`), never on another seat's or the
// orchestrator's note. An agent type naming no seat of the item keeps the role-agnostic behaviour.
//
// Seat buckets: when the context view's `gateStatus.missingBySeat` is an object, the stopping seat is
// named among the view's current-phase `seats` (exact match) and its bucket is absent or an array, the hook blocks only
// on `missingBySeat[seat]` (an absent bucket is empty). The `unowned` bucket and other seats' buckets
// never block: the server's note owner decides which notes are this seat's (decision 0024). Otherwise
// the flat `missing` list applies, less each note whose served `owningSeat` (the context view's
// `schema`) is another declared seat. The DTO's `skillPointer`/`guidanceKey` describe only the
// FIRST raw missing key, so the block reason surfaces them only when that first raw key is also the
// first key left after the bucket filter.
//
// Decision-satisfied notes: a note whose served schema entry has `satisfiedBy` is filled by an answered decision,
// never by a body, so it is never asked of a seat. The schema is therefore read for a gate that could block even
// with no agent type (when it has a missing note), and those keys leave the missing list whichever filter built it.
// A failed or timed out schema read leaves the note named.
//
// Unresolved reads: an item phase-guard-record.mjs recorded from a context read after keeping reads
// the context view could not settle (its `conditional`, in the `unresolvedReadsPath` file) is
// settled here, only when that item's gate could block: each kept item's served schema is read, and
// when one declares a seat the agent type names, the conditional item was not the seat's first read
// and is dropped (a failed read or an overflowed list drops it too: fail-open). The file is removed
// once settled and wherever the marker is.
//
// Known limitation (non-goal, not addressed here): the guard only engages for subagents that
// either send `start` or, as a phase-owner seat, make an item-mode context read of an item
// already in their phase. A subagent dispatched under an orchestrator-owns-transitions contract
// that does neither has nothing recorded by phase-guard-record.mjs, so the guard stays inert for it.
//
// Fail-open everywhere: no REST API configured, no state file for this agent (also covers
// Claude Code's own internal agents — prompt suggestions, etc. — which fire SubagentStop too),
// the block cap already reached, any parse/fetch/timeout error, or a per-item non-2xx response
// (403 — token without READ, 404) all result in that item never blocking. A silent `{}` on
// stdout and exit 0 is always the floor.
//
// The gate is read with items_read select "context" over POST /api/v1/ops/items_read; with no API
// URL the hook says so once per session (a systemMessage) and then stays silent.
//
// Skill pointer: when a block's hint would name the DTO's `skillPointer`, the hook reads the root's
// served rule keys once (lib/served-rules.mjs, `config` op `rules`, rootId from the located config,
// shared session marker, after the gate reads). A pointer that is a served rule key is hinted as a
// rule to fetch; any other pointer keeps the "Invoke the <p> skill" hint. No hint, no block, no rootId
// or an unanswered read: no change to the output.
//
// A2 independence-attestation violations: `gate.gateStatus.violations` (present only when
// independence mode is not OFF and the resolved schema declares `independent_of` somewhere;
// absent otherwise, in which case this hook behaves exactly as before A2). This hook honours a
// REJECT-mode block the same way it honours missing required notes: it never re-derives
// the block decision itself, it trusts the context view's own `gateStatus.canAdvance` (already false when a
// non-waived violation blocks) and only ever names the stopping agent's OWN seat's non-waived
// violations, mirroring the seat-only note-missing filter above. A `warn`-mode item never trips
// this (its `canAdvance` stays true), and a waived violation never blocks in any mode.

import { unlinkSync, existsSync } from 'fs';
import { resolve } from 'path';
import { fileURLToPath } from 'url';
import { apiBaseUrl } from './lib/api-client.mjs';
import { makeDeadline } from './lib/deadline.mjs';
import { readHookInput } from './lib/stdin.mjs';
import { emitEmpty as writeEmpty, emitBlock as writeBlock, emitDeny, emitUpdatedInput, emitSystemMessage } from './lib/emit.mjs';
import { createMarkerOnce, sessionMarkerPath } from './lib/markers.mjs';
import { loadServedRuleKeys, RULES_TIMEOUT_MS } from './lib/served-rules.mjs';
import { locateConfig } from './config-locator.mjs';
import { phaseGuardMarkerPath, readPhaseGuardMarker, updatePhaseGuardMarker, contextSeatOf, unresolvedReadsPath, readUnresolvedReads } from './phase-guard-record.mjs';
import { isHeadlessIteration } from './execution-mode.mjs';
import { seatNameFor } from './lib/seat-skills.mjs';
import { noteOwner } from './lib/note-purpose.mjs';
import { isPlain } from './lib/plain.mjs';
import { REFUSAL_POINTS, REFUSAL_CHECKS, LOG_TIMEOUT_MS, refusalTag, reportRefusal } from './lib/refusal-log.mjs';

const MAX_BLOCKS_PER_AGENT = 2;
const GATE_TIMEOUT_MS = 2000;
// One deadline for every network round of a run, from the hook's start: the gate, schema and rule-key reads
// are sequential rounds, and separate timeouts would add up past the 5 s the hook is given (hooks-config.json).
// What is left after it covers process start, the marker write and the answer.
const HOOK_BUDGET_MS = 4000;
const LOCK_SLACK_MS = 250;
const MIN_REPORT_MS = 100; // under this much of the budget left, a refusal is not reported
const BLOCKING_ROLES = new Set(['work', 'review']);

function emitEmpty() {
  writeEmpty();
  process.exit(0);
}

function emitBlock(reason) {
  writeBlock(reason);
  process.exit(0);
}

function deleteMarker(path) {
  try {
    unlinkSync(path);
  } catch {
    // swallow — a missing/unremovable marker is not fatal, it just lingers until overwritten
  }
}

/** A1's GateStatusDto.missing is a list of key strings, but tolerate an object shape (`{key}`)
 * defensively in case a future server version normalizes differently. */
function missingKey(entry) {
  return typeof entry === 'string' ? entry : entry?.key;
}

/**
 * The gate for one marker item, read with `items_read` `select: "context"` over POST
 * /api/v1/ops/items_read. Keyed by the marker id it was requested for (not the compact id the view
 * returns). Any non-ok envelope (not_found, forbidden, unauthenticated, unavailable, client_error)
 * or null yields null, which never blocks that item.
 */
async function fetchGate(deadline, itemId) {
  try {
    const res = await deadline.call('items_read', { select: 'context', itemId });
    if (!res || res.ok !== true || !res.data || typeof res.data !== 'object') return null;
    const d = res.data;
    return {
      itemId,
      title: typeof d.item?.title === 'string' ? d.item.title : '',
      role: d.item?.role,
      gateStatus: d.gateStatus,
      seats: d.seats,
      schema: d.schema,
      guidanceKey: d.guidanceKey,
      skillPointer: d.skillPointer,
    };
  } catch {
    return null;
  }
}

/** The item's served schema (`items_read` `select: "schema"`) when it carries `notes`, or null. */
async function fetchSchema(deadline, itemId) {
  try {
    const res = await deadline.call('items_read', { select: 'schema', itemId });
    const d = res && res.ok === true ? res.data : null;
    return d && typeof d === 'object' && Array.isArray(d.notes) ? d : null;
  } catch {
    return null;
  }
}

/** The schema as a source of seat facts: only one that declares `seats`, else the context view's facts stand. */
function seatSchema(schema) {
  return schema && Array.isArray(schema.seats) && schema.seats.length > 0 ? schema : null;
}

/** The keys of the served notes an answered decision satisfies (`satisfiedBy`). */
function decisionNoteKeys(schema) {
  const notes = schema ? schema.notes : [];
  return new Set(notes.filter((n) => n && n.satisfiedBy && typeof n.satisfiedBy === 'object').map((n) => n.key));
}

/** The owner of the entry for `key` in a list of served note entries (noteOwner's rule), or null. The schema read serves
 * `owningSeat`; the context view's entries carry the declared `seat` only. */
function ownerOfKey(entries, key) {
  return noteOwner(Array.isArray(entries) ? entries.find((e) => isPlain(e) && e.key === key) : null);
}

export const INERT_MESSAGE =
  'task-orchestrator: phase-guard.mjs is inert: no REST API URL resolves (register the MCP server over http(s), set TASK_ORCHESTRATOR_API_URL, or write a client.json apiUrl); in 4.0 schema facts and gate state come from the server.';

/** Renders one A2 violation as `key (constraint)`, e.g. `test-manifest (same_actor)` — never an
 * actor id, proof, or claim (the context view's `violations` array is already actor-free). */
function formatViolation(v) {
  return `${v.key} (${v.constraint})`;
}

/** One sentence per blocked item: what is still open, and (when it applies) where its guidance is. */
function describeBlockers(blockers, served = null) {
  const parts = blockers.map(({ gate, missing, hintValid, violationBlockers }) => {
    const uuid8 = gate.itemId.slice(0, 8);
    const hint = !hintValid
      ? ''
      : gate.skillPointer
        ? served && served.keys.has(gate.skillPointer)
          ? ` Fetch rule "${gate.skillPointer}" with config op "rules" (rootId ${served.rootId}, key "${gate.skillPointer}") and follow it for guidance.`
          : ` Invoke the ${gate.skillPointer} skill for guidance.`
        : gate.guidanceKey
          ? ` See guidance: ${gate.guidanceKey}.`
          : '';
    const segments = [];
    if (missing.length > 0) segments.push(`required notes still missing: ${missing.join(', ')}`);
    if (violationBlockers.length > 0) {
      segments.push(`independence-attestation violations blocking this transition: ${violationBlockers.map(formatViolation).join(', ')}`);
    }
    return `Item ${uuid8} "${gate.title}" is in ${gate.role} with ${segments.join(' and ')}.${hint}`;
  });
  return parts.join(' ');
}

/** The refusal checks of one answer (each once, notes-missing first) and one log entry per (item, check). */
function refusalOf(blockers) {
  const entries = [];
  for (const b of blockers) {
    const base = { itemId: b.gate.itemId, seat: b.seat ?? undefined };
    if (b.missing.length > 0) entries.push({ check: REFUSAL_CHECKS.NOTES_MISSING, ...base });
    if (b.violationBlockers.length > 0) entries.push({ check: REFUSAL_CHECKS.INDEPENDENCE_VIOLATION, ...base });
  }
  const checks = [REFUSAL_CHECKS.NOTES_MISSING, REFUSAL_CHECKS.INDEPENDENCE_VIOLATION].filter((c) => entries.some((e) => e.check === c));
  return { checks, entries };
}

function stopReason(blockers, served) {
  return (
    `${describeBlockers(blockers, served)} Fill them via notes_write (op "upsert") before returning. ` +
    `If something blocks you, say what blocks you and stop.`
  );
}

function handbackReason(blockers, served) {
  return (
    `Your report is not delivered yet. ${describeBlockers(blockers, served)} ` +
    `Fill them via notes_write (op "upsert"), then hand back again. ` +
    `If something blocks you, say what blocks you in the report and hand back again.`
  );
}

/**
 * What one gate blocks the stopping agent on: `{ gate, missing, hintValid, violationBlockers, seat }`, or null when it
 * blocks nothing (a phase that never blocks, another seat's phase, nothing owed). Pure; it never catches, so a throw
 * reaches main's catch and the guard fails open for every gate. `schema` is the item's served schema (or null/undefined),
 * `agentType` the normalized string ('' when absent).
 */
export function blockerFor(gate, schema, agentType) {
  if (!BLOCKING_ROLES.has(gate.role)) return null; // queue/blocked/terminal — never blocks
  // A seat of the item only ever answers for the phase it is declared in: still fetched above, but
  // never named as a blocker outside it (e.g. a reviewer stopping on a work-phase item).
  // The stopping seat: with the item's served schema, the declared seat (any phase) the agent type names, which
  // blocks only in its own phase and only on the notes it owns; without it, the context view's facts.
  const seatFacts = agentType ? seatSchema(schema) : null;
  const declared = seatFacts ? seatNameFor({ agentType, seats: seatFacts.seats }) : null;
  if (declared && !seatFacts.seats.some((x) => x && x.name === declared && x.phase === gate.role)) return null;
  const identity = declared ? { seat: declared, declared: true } : contextSeatOf({ agentType, seats: gate.seats, schema: gate.schema });
  const seat = identity.seat;
  if (identity.declared && !seat) return null;
  const rawMissing = Array.isArray(gate.gateStatus?.missing) ? gate.gateStatus.missing : [];
  const normalizedMissing = rawMissing.map(missingKey).filter(Boolean);
  const stopSeat = seat;
  const buckets = gate.gateStatus?.missingBySeat;
  const bucketMode =
    buckets !== null && typeof buckets === 'object' && !Array.isArray(buckets) &&
    stopSeat !== null &&
    Array.isArray(gate.seats) && gate.seats.some((s) => s && s.name === stopSeat) &&
    (buckets[stopSeat] === undefined || Array.isArray(buckets[stopSeat]));
  // Without buckets, a missing note whose served owner (owningSeat) is another declared seat is that seat's to
  // write, never this one's (decision 0024: the server's owner decides, no key list by seat name).
  const declaredNames = Array.isArray(gate.seats) ? gate.seats.map((s) => s && s.name).filter((n) => typeof n === 'string') : [];
  const othersNote = (key) => {
    const owner = ownerOfKey(gate.schema, key);
    return stopSeat !== null && owner !== null && owner !== stopSeat && owner !== 'orchestrator' && declaredNames.includes(owner);
  };
  const owed = bucketMode
    ? (buckets[stopSeat] ?? []).map(missingKey).filter(Boolean)
    : declared
      ? normalizedMissing.filter((key) => ownerOfKey(seatFacts.notes, key) === declared)
      : normalizedMissing.filter((key) => !othersNote(key));
  const decided = decisionNoteKeys(schema);
  const missing = owed.filter((key) => !decided.has(key));

  // A2: only a REJECT-mode block can ever contribute a violation-based blocker. `canAdvance`
  // alone is not the signal — it is also false whenever the gate's raw `missing` list is
  // non-empty (warn mode with missing notes included), so gating on `canAdvance === false`
  // by itself would report warn-mode missing-note findings as independence blockers. Only
  // when the raw missing list is EMPTY does `canAdvance === false` imply a genuine
  // reject-mode independence block. Within that, only this agent's OWN seat's non-waived
  // violations are named (`!seat` keeps the pre-A1 role-agnostic fallback for an
  // unrecognised/legacy agent_type, same convention the seat-role filter above uses); a
  // waived entry, or one raised against a different seat, never blocks here either.
  const rawViolations = Array.isArray(gate.gateStatus?.violations) ? gate.gateStatus.violations : null;
  const violationBlockers =
    rawViolations && rawMissing.length === 0 && gate.gateStatus?.canAdvance === false
      ? rawViolations.filter((v) => v && v.waived !== true && (!seat || v.seat === seat))
      : [];

  if (missing.length === 0 && violationBlockers.length === 0) return null;
  // The DTO's skillPointer/guidanceKey describe only the FIRST raw missing key; only surface
  // them when that key survived the bucket filter above, and only when there IS a missing
  // note (a violations-only block has no note-fill hint to attach).
  const hintValid = missing.length > 0 && missing[0] === normalizedMissing[0];
  return { gate, missing, hintValid, violationBlockers, seat };
}

async function main() {
  const deadline = makeDeadline(HOOK_BUDGET_MS, Date.now(), { perRequestMs: GATE_TIMEOUT_MS });
  try {
    const hookInput = readHookInput();
    if (!hookInput) emitEmpty();

    const handback = hookInput.hook_event_name === 'PreToolUse';

    // Headless ralph iteration: emit empty before any fetch — a ralph iteration never dispatches
    // subagents, so this hook would find no recorded items anyway, but skip the network round
    // trip explicitly rather than relying on that always holding.
    if (isHeadlessIteration()) emitEmpty();

    // Workflow seats follow their own script-driven transition logic and are never blocked here.
    if (hookInput.agent_type === 'workflow-subagent') emitEmpty();

    const base = apiBaseUrl();
    if (!base) {
      // A located config with no API URL: say so once per session, then stay silent.
      const loc = locateConfig();
      if (loc && loc.scope !== 'none' && createMarkerOnce(sessionMarkerPath(hookInput.session_id, 'inert-phase-guard'))) {
        emitSystemMessage(INERT_MESSAGE);
        process.exit(0);
      }
      emitEmpty();
    }

    const path = phaseGuardMarkerPath(hookInput.session_id, hookInput.agent_id);
    const readsPath = unresolvedReadsPath(hookInput.session_id, hookInput.agent_id);
    const marker = readPhaseGuardMarker(path);
    if (!marker.items || marker.items.length === 0) emitEmpty();

    const capped = marker.blocks >= MAX_BLOCKS_PER_AGENT;
    // A capped stop needs no reads. A capped hand-back still reads the gates, to tell the caller what is open.
    if (capped && !handback) {
      deleteMarker(path);
      deleteMarker(readsPath);
      emitEmpty();
    }

    const gates = await Promise.all(marker.items.map((itemId) => fetchGate(deadline, itemId)));
    // The served schema (the declared seats of every phase, each note's owner and `satisfiedBy`), read once per item
    // and only for a gate that could block: a work or review gate with a missing note or a refused advance. With no
    // agent type there is no seat to name, so only a missing note (which may be a `satisfiedBy` one) needs the read.
    const agentType = typeof hookInput.agent_type === 'string' ? hookInput.agent_type : '';
    const mayBlock = (g) => g && BLOCKING_ROLES.has(g.role)
      && ((Array.isArray(g.gateStatus?.missing) && g.gateStatus.missing.length > 0) || g.gateStatus?.canAdvance === false);
    const schemaIds = gates.filter((g) => mayBlock(g) && (agentType || g.gateStatus?.missing?.length > 0)).map((g) => g.itemId);

    // A conditional read record is settled only when its gate could block (see the header). Its kept items' schemas
    // are read in the same round as the gates' schemas, so settling adds no sequential round to the hook's time.
    const reads = readUnresolvedReads(readsPath);
    const conditionalGate = reads.conditional && marker.items.includes(reads.conditional) ? gates.find((g) => g && g.itemId === reads.conditional) : null;
    const settle = Boolean(conditionalGate && mayBlock(conditionalGate));
    const keptIds = settle && !reads.overflow && agentType ? reads.items : [];
    const fetched = await Promise.all([...schemaIds, ...keptIds].map((itemId) => fetchSchema(deadline, itemId)));
    const schemaByItem = new Map(schemaIds.map((itemId, i) => [itemId, fetched[i]]));
    const kept = fetched.slice(schemaIds.length).map(seatSchema);
    let dropped = null;
    if (settle) {
      if (keptIds.length === 0 || kept.some((s) => s === null || seatNameFor({ agentType, seats: s.seats }) !== null)) dropped = reads.conditional;
      deleteMarker(readsPath);
    }

    const enteredRoles = marker.enteredRoles || {};

    const blockers = [];
    for (const gate of gates) {
      if (!gate) continue; // non-2xx / fetch error / timeout for this item — does not block
      if (gate.itemId === dropped) continue; // a read record that was not the seat's first read
      const enteredRole = enteredRoles[gate.itemId];
      // A recorded entered role takes precedence over the item's current role: only block when
      // the item is STILL in the role this agent entered. A later seat advancing the item past it
      // makes gate.role diverge from enteredRole, so this item is skipped rather than blocking on
      // a phase this agent never owned.
      if (enteredRole && gate.role !== enteredRole) continue;
      const b = blockerFor(gate, schemaByItem.get(gate.itemId), agentType);
      if (b) blockers.push(b);
    }

    if (blockers.length === 0) {
      deleteMarker(path);
      deleteMarker(readsPath);
      emitEmpty();
    }

    if (capped) {
      deleteMarker(path);
      deleteMarker(readsPath);
      const { message } = hookInput.tool_input ?? {};
      if (typeof message !== 'string') emitEmpty();
      const open = `[task-orchestrator phase guard] ${describeBlockers(blockers)}`;
      emitUpdatedInput({ ...hookInput.tool_input, message: [message, open].join('\n\n') });
      process.exit(0);
    }

    // The marker is re-read under its lock: an item the agent recorded while the reads above ran stays. A marker
    // that is gone (a concurrent delete) is written back from what this run read. The lock wait is bounded by the
    // deadline's time left, so the budget stays a bound.
    updatePhaseGuardMarker(path, (read) => {
      const current = existsSync(path) ? read : marker;
      const keptRoles = { ...current.enteredRoles };
      if (dropped) delete keptRoles[dropped];
      return { items: current.items.filter((id) => id !== dropped), blocks: Math.max(current.blocks, marker.blocks) + 1, enteredRoles: keptRoles,
        contextReadSeen: current.contextReadSeen || marker.contextReadSeen };
    }, { timeoutMs: Math.min(1000, Math.max(0, deadline.remaining()) + LOCK_SLACK_MS) });
    // Served rule keys, read lazily: only when a hint would name a skillPointer, and only with a rootId.
    let served = null;
    if (blockers.some((b) => b.hintValid && b.gate.skillPointer)) {
      const rootId = locateConfig().rootId;
      const keys = rootId && deadline.remaining() > 0 ? await loadServedRuleKeys(hookInput.session_id, rootId, { timeoutMs: Math.min(RULES_TIMEOUT_MS, deadline.remaining()) }) : null;
      if (keys) served = { rootId, keys };
    }
    const refusal = refusalOf(blockers);
    const tags = ` ${refusalTag(REFUSAL_POINTS.EXIT, refusal.checks)}`;
    const answer = handback ? handbackReason(blockers, served) + tags : stopReason(blockers, served) + tags;
    const logMs = Math.min(LOG_TIMEOUT_MS, deadline.remaining());
    if (logMs >= MIN_REPORT_MS) {
      await reportRefusal({
        sessionId: hookInput.session_id,
        agentType,
        point: REFUSAL_POINTS.EXIT,
        entries: refusal.entries,
        features: [...schemaByItem.values()].map((s) => s && s.features).find((f) => Array.isArray(f)),
        timeoutMs: logMs,
      });
    }
    if (handback) {
      emitDeny(answer);
      process.exit(0);
    }
    emitBlock(answer);
  } catch {
    emitEmpty();
  }
}

// Only auto-run when invoked directly as a hook (`node phase-guard.mjs`), not when imported.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
