#!/usr/bin/env node
// PreToolUse (Edit|Write|NotebookEdit|Bash|PowerShell, and notes_write): refuses a subagent's gated calls until the
// skills its seat requires are on record.
//
// Acts only with a non-empty `agent_id` and a required record (written by seat-skill-hint.mjs) with
// `enforce` whose gate matches this call: 'edit' for Edit, Write and NotebookEdit, and for a Bash or PowerShell
// command that counts as a write (lib/shell-writes.mjs: an allowlist of reads, everything else a write); 'note' for a notes_write
// call with an `upsert` op whose role, lower-cased, equals the record's phase. Missing = the record's
// skills minus those on record (skill-record.mjs) minus the agent file's preloaded skills.
//   none missing           -> {}
//   missing, probe written -> deny, every attempt, reason beginning `SEAT SKILLS REQUIRED:` and naming the
//                             binding source; it tells an agent whose skill cannot load to stop and report
//   probe unwritable       -> {} (the marker root could not record the fix)
// There is no release: an uninstalled skill fires no hook, so the agent ends the loop by reporting.
// A main session (no agent_id) and a subagent no seat names have no record, so they are never refused.
// One REST call on a denial (the refusal log, lib/refusal-log.mjs); none otherwise. Fail-open: any error emits `{}`.
//
// Besides, a call that is not denied may carry a digest of the seat's rules (`SEAT RULES DIGEST:`, PreToolUse
// additionalContext, no network, nothing refused): on every note write of the seat's phase, and on the first edit or
// shell write and every DIGEST_EVERY-th after it. It needs the per-agent `seat-rules` marker (seat-skill-hint.mjs
// writes it on the seat's first read of its item); the call count lives there.

import { readHookInput } from './lib/stdin.mjs';
import { denyOutput, contextOutput } from './lib/emit.mjs';
import { sessionMarkerPath, readMarker, writeMarker } from './lib/markers.mjs';
import { runHook } from './lib/hook-main.mjs';
import { REFUSAL_POINTS, REFUSAL_CHECKS, refusalTag, reportRefusal } from './lib/refusal-log.mjs';
import { locateConfig } from './config-locator.mjs';
import { opsOf } from './lib/ops.mjs';
import { isShellWrite } from './lib/shell-writes.mjs';
import {
  SEAT_SKILLS_REQUIRED_PREFIX,
  UNKNOWN_SKILL_TEXT,
  bindingSourceText,
  readRequired,
  missingSkills,
  armDenial,
  quoteList,
} from './lib/seat-skill-state.mjs';

const EDIT_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit']);
const SHELL_TOOLS = { Bash: 'bash', PowerShell: 'powershell' };
export const DIGEST_EVERY = 25;
const DIGEST_PREFIX = 'SEAT RULES DIGEST:';

function nonEmptyString(v) {
  return typeof v === 'string' && v !== '';
}

/** The digest line for a seat's `seat-rules` marker, or null when the marker does not bind a seat to an item. */
function digestText(marker) {
  if (!marker || !nonEmptyString(marker.seat) || !nonEmptyString(marker.itemId)) return null;
  const order = Array.isArray(marker.order) ? marker.order.filter(nonEmptyString) : [];
  if (order.length === 0) return null;
  const hashes = new Map();
  for (const list of [marker.start, marker.read]) {
    for (const h of Array.isArray(list) ? list : []) {
      if (h && nonEmptyString(h.key) && nonEmptyString(h.hash)) hashes.set(h.key, h.hash.slice(0, 8));
    }
  }
  const keys = order.map((k) => (hashes.has(k) ? `${k} (${hashes.get(k)})` : k)).join(', ');
  const root = nonEmptyString(marker.rootId) ? ` (rootId ${marker.rootId})` : '';
  return (
    `${DIGEST_PREFIX} you are the ${marker.seat} seat on item ${marker.itemId}, bound to these rules in this order: ${keys}. ` +
    `Their text reached you at your start and on your first read of this item; fetch any whose text is no longer in your context with config op "rules"${root} before you continue.`
  );
}

/** The digest output for a call of kind 'note' or 'edit' that is not denied, else null. Counts edit calls. */
function digestOutput(input, agentId, kind) {
  const path = sessionMarkerPath(input.session_id, 'seat-rules', agentId);
  const marker = readMarker(path, null);
  const text = digestText(marker);
  if (!text) return null;
  if (kind === 'edit') {
    const n = (Number.isInteger(marker.gated) && marker.gated >= 0 ? marker.gated : 0) + 1;
    writeMarker(path, { ...marker, gated: n });
    if ((n - 1) % DIGEST_EVERY !== 0) return null;
  }
  return contextOutput('PreToolUse', text);
}

function gateOfCall(input, record) {
  if (EDIT_TOOLS.has(input.tool_name)) return 'edit';
  if (Object.prototype.hasOwnProperty.call(SHELL_TOOLS, input.tool_name)) {
    const command = input.tool_input && typeof input.tool_input.command === 'string' ? input.tool_input.command : '';
    return isShellWrite(command, SHELL_TOOLS[input.tool_name]) ? 'edit' : null;
  }
  const ops = opsOf(input.tool_input);
  if (ops.length === 0) return null;
  const hit = ops.some((o) => o.op === 'upsert' && typeof o.role === 'string' && o.role.toLowerCase() === record.phase);
  return hit ? 'note' : null;
}

async function main() {
  const input = readHookInput();
  if (!input) return {};
  const agentId = input.agent_id;
  if (typeof agentId !== 'string' || agentId === '') return {};
  const record = readRequired(input.session_id, agentId);
  if (!record) return {};
  const kind = gateOfCall(input, record);
  if (!kind) return {};
  const refusable = record.enforce && record.gate === kind;
  const missing = refusable ? missingSkills(input.session_id, agentId, record.skills, record.preloaded) : [];
  if (missing.length === 0 || !armDenial(input.session_id, agentId)) return digestOutput(input, agentId, kind) ?? {};
  const point = record.gate !== 'edit' ? `a ${record.phase} note write` : SHELL_TOOLS[input.tool_name] ? 'a shell write' : 'a file edit';
  const out = denyOutput(
    `${SEAT_SKILLS_REQUIRED_PREFIX} the ${record.seat} seat on item ${record.itemId} must load ${quoteList(missing)} before ${point}. ` +
      `Invoke each with the Skill tool, then retry this call. ${bindingSourceText(record.source)} ${UNKNOWN_SKILL_TEXT} ` +
      refusalTag(REFUSAL_POINTS.SEAT_ENTRY, [REFUSAL_CHECKS.SKILLS_MISSING]),
  );
  await reportRefusal({
    sessionId: input.session_id,
    agentType: input.agent_type,
    point: REFUSAL_POINTS.SEAT_ENTRY,
    entries: [{ check: REFUSAL_CHECKS.SKILLS_MISSING, itemId: record.itemId, seat: record.seat }],
    rootId: record.itemId ? undefined : locateConfig().rootId,
    probe: true,
  });
  return out;
}

await runHook(main);
