#!/usr/bin/env node
// Dispatch Hint Hook — PostToolUse on advance. For each transition that landed in `work` or
// `review`, injects one line telling the dispatcher the dispatch profile (agent / model / effort)
// of the seat that owns the phase entered, and that `model` and `effort` must be passed explicitly
// on the Agent dispatch.
//
// The profile is the seat's (decision 0024): the item's schema is read once per item (`items_read`
// `schema` over the REST API) and, when it declares seats, the hinted seat is the one that enters
// the phase, else the phase's first declared seat (the orchestrator excluded). Its profile is
// `resolveSeatDispatch` (lib/seat-skills.mjs): the seat entry's own agent, model and effort, then
// the trait's phase dispatch, then the per-seat override, field by field; a field no layer sets
// reads `unset`, a config gap, never a class. With no API URL, a failed or timed-out schema read,
// or a schema that declares no seat for the phase, the line falls back to the trait-level profile
// already in the advance response (`results[i].dispatch`), where a value it does not set reads
// `class default` (the work's dispatch-policy class, see task-orchestrator:model-effort) in
// workflow mode and `unset` in schema mode. The result is read through lib/envelope.mjs; a
// 3.x-shaped (`legacy`) result hints nothing and emits the one-time legacy-shape warning as a
// systemMessage.
//
// Gates, in order (each emits `{}`): unreadable/non-JSON stdin -> tool_name not advance ->
// headless iteration -> no located config -> steering off -> subagent/seat (agent_id set;
// only the dispatcher needs the hint) -> no qualifying results.
// Fail-open: any throw yields `{}` and exit 0.

import { readHookInput } from './lib/stdin.mjs';
import { emit } from './lib/emit.mjs';
import { isHeadlessIteration } from './execution-mode.mjs';
import { locateConfig } from './config-locator.mjs';
import { parseOrchestrationConfig } from './orchestration-lib.mjs';
import { parseToolResult } from './lib/envelope.mjs';
import { legacyShapeWarningOnce } from './lib/server-compat.mjs';
import { apiBaseUrl, callOp } from './lib/api-client.mjs';
import { resolveSeatDispatch } from './lib/seat-skills.mjs';

const SCHEMA_TIMEOUT_MS = 2000;

function str(v) {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;
}

/** The trait-level line: the phase profile the advance response carries. */
function profileLine(entry, mode) {
  const d = entry.dispatch && typeof entry.dispatch === 'object' ? entry.dispatch : {};
  const agent = str(d.agent) ?? 'none';
  const fallback = mode === 'schema' ? 'unset' : 'class default';
  const model = str(d.model) ?? fallback;
  const effort = str(d.effort) ?? fallback;
  return `\u21b3 ${entry.itemId} now in ${entry.newRole}; dispatch profile: agent=${agent} model=${model} effort=${effort} - pass model and effort explicitly`;
}

/**
 * The declared seat entry that owns `phase`: the one that enters it, else the phase's first declared seat (the
 * orchestrator excluded); null when the schema declares none for the phase.
 */
function phaseOwnerOf(schema, phase) {
  const seats = (schema && Array.isArray(schema.seats) ? schema.seats : [])
    .filter((s) => s && typeof s === 'object' && typeof s.name === 'string' && s.name && s.name !== 'orchestrator' && s.phase === phase);
  return seats.find((s) => s.enters === true) || seats[0] || null;
}

/** The seat line, or null when the schema names no seat for the phase. */
function seatLine(entry, schema) {
  const owner = phaseOwnerOf(schema, entry.newRole);
  if (!owner) return null;
  // As the run planner does: the trait's phase dispatch reaches the seat that enters the phase, and every review seat.
  const d = resolveSeatDispatch(schema, owner.name, entry.newRole, { enters: owner.enters === true, implicitOwner: entry.newRole === 'review' });
  const agent = str(d.agent) ?? 'none';
  const model = str(d.model) ?? 'unset';
  const effort = str(d.effort) ?? 'unset';
  return `\u21b3 ${entry.itemId} now in ${entry.newRole}; seat ${owner.name} dispatch: agent=${agent} model=${model} effort=${effort} - pass model and effort explicitly`;
}

/** The served schema of one item, or null on any failure (an error envelope, a timeout). */
async function readSchema(itemId) {
  try {
    const res = await callOp('items_read', { select: 'schema', itemId }, { timeoutMs: SCHEMA_TIMEOUT_MS });
    if (!res || res.ok !== true || !res.data || typeof res.data !== 'object') return null;
    return res.data;
  } catch {
    return null;
  }
}

async function main() {
  const input = readHookInput();
  if (!input) return {};
  if (typeof input.tool_name !== 'string' || !/__advance$/.test(input.tool_name)) return {};
  if (isHeadlessIteration(process.env)) return {};
  const loc = locateConfig({ cwd: process.cwd(), env: process.env });
  if (!loc || loc.scope === 'none' || typeof loc.text !== 'string' || !loc.text) return {};
  const mode = parseOrchestrationConfig(loc.text).mode;
  if (mode === 'off') return {};
  if (input.agent_id) return {};
  const parsed = parseToolResult(input.tool_response);
  if (!parsed) return {};
  if (parsed.legacy) {
    const warning = legacyShapeWarningOnce(input.session_id);
    return warning ? { systemMessage: warning } : {};
  }
  const entries = [];
  for (const r of parsed.results) {
    if (!r || r.ok !== true) continue;
    if (r.newRole !== 'work' && r.newRole !== 'review') continue;
    if (typeof r.itemId !== 'string' || !r.itemId) continue;
    entries.push(r);
  }
  if (entries.length === 0) return {};
  // One schema read per item, in parallel; with no API URL nothing is read and every line is the trait-level one.
  const schemas = new Map();
  if (apiBaseUrl()) {
    const ids = [...new Set(entries.map((e) => e.itemId))];
    const read = await Promise.all(ids.map((id) => readSchema(id)));
    ids.forEach((id, i) => schemas.set(id, read[i]));
  }
  const lines = entries.map((e) => {
    const schema = schemas.get(e.itemId);
    return (schema && seatLine(e, schema)) || profileLine(e, mode);
  });
  return {
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      additionalContext: lines.join('\n'),
    },
  };
}

let out = {};
try {
  out = await main();
} catch {
  out = {};
}
emit(out);
process.exit(0);
