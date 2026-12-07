#!/usr/bin/env node
// PostToolUse (advance|items_read): names the skills a seat must load and the rule keys it must fetch, on its
// first own-item read.
//
// Trigger: an ok item-mode `items_read` `context` read (tool_input.itemId a UUID or 8-32 hex; the phase is
// `data.item.role`, the seat `data.callerSeat`), or each ok `advance` element with a `newRole` (the phase is
// `newRole`, the seat the element's `callerSeat`).
//
// Facts come from one REST `items_read` `schema` read of the item (1.5 s): `seats` of every phase (or, for a
// seat-less or schema-free item, the server's `defaultSeats`), `notes` and `features`; a failed read writes nothing.
// Seat identity (lib/seat-skills.mjs seatNameFor, decision 0024) reads only those served facts, never a list of
// known seat names: `callerSeat`; else the seat whose name is the agent type's last segment; else (main session
// only) the seat that enters the phase, else the phase's one seat. A fix-cycle seat `<seat>-a<n>` reads its base
// seat's entry.
//
// Subagent (`agent_id` set): one required record per agent (lib/seat-skill-state.mjs), written when none exists,
// or when this read carries `callerSeat` and the record did not. A subagent no seat names gets nothing, and a
// marker spares later reads of the same item. enforce = the server lists the seatSkills feature, so an older server
// gets the hint only and seat-skill-gate.mjs never refuses there. Required = the seat's declared skills minus the
// agent file's preloaded `skills:`. The gate point follows the seat's phase: work -> file edits and shell writes,
// queue or review -> the first note upsert of that phase role.
//
// Main session (no `agent_id`): an ok advance element of a call without a top-level seatToken; once per
// (session, item, role); no record, never a refusal.
//
// Output: additionalContext beginning `SEAT SKILLS:` when a skill is required, naming the binding source
// (`Binding source: schema.`, the only one: every binding is the schema's) and telling an agent whose skill cannot
// load to stop and report; then, whenever a protocol key resolves (lib/seat-rules.mjs, hooks/lib/seat-rules.json),
// a `SEAT RULES:` line naming its rule keys in order: the seat's protocol key, the commit protocol for a writing
// seat, the grammar of its parsed-format notes (by `purpose`), then the seat's own rules (note-derived, then its declared list; a seat that declares none adds none). Served
// keys come from one `config` op `rules` read (lib/served-rules.mjs) for the located config's project.rootId,
// in the same time budget; when that read does not answer, the keys are not filtered and the line says to skip
// another key that answers not_found. Rule keys are hint only: nothing is recorded or refused for a rule.
// Else `{}`. Fail-open: any error emits `{}`.

import { apiBaseUrl, callOp } from './lib/api-client.mjs';
import { readHookInput } from './lib/stdin.mjs';
import { emit, emitEmpty, contextOutput } from './lib/emit.mjs';
import { parseToolResult } from './lib/envelope.mjs';
import { existsSync } from 'node:fs';
import { sessionMarkerPath, createMarkerOnce } from './lib/markers.mjs';
import { identitySeats, seatEntryFor, seatNameFor, seatSkillsFor, SEAT_SKILLS_FEATURE } from './lib/seat-skills.mjs';
import { loadSeatRules, seatRoleOf, seatRulesFor, promptKeysFor, seatProtocolFor, grammarRulesFor, SEAT_RULES_PREFIX } from './lib/seat-rules.mjs';
import { loadServedRuleKeys, RULES_TIMEOUT_MS } from './lib/served-rules.mjs';
import { locateConfig } from './config-locator.mjs';
import {
  SEAT_SKILLS_PREFIX,
  UNKNOWN_SKILL_TEXT,
  BINDING_SOURCE,
  bindingSourceText,
  gateForPhase,
  hash16,
  quoteList,
  readRequired,
  writeRequired,
  preloadedSkills,
} from './lib/seat-skill-state.mjs';

const SCHEMA_TIMEOUT_MS = 1500;
const DEADLINE_MS = 4000;
const ITEM_ID_RE = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{8,32})$/i;
const deadline = Date.now() + (DEADLINE_MS - process.uptime() * 1000);

function isPlain(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function nonEmpty(v) {
  return typeof v === 'string' && v.trim() !== '' ? v : null;
}

/** The read triggers of this call: [{itemId, phase, callerSeat}]. */
function triggersOf(input) {
  const ti = isPlain(input.tool_input) ? input.tool_input : {};
  const parsed = parseToolResult(input.tool_response);
  if (!parsed || parsed.legacy) return { kind: null, list: [] };
  if (typeof ti.select === 'string') {
    if (ti.select !== 'context' || typeof ti.itemId !== 'string' || !ITEM_ID_RE.test(ti.itemId)) return { kind: null, list: [] };
    if (parsed.ok !== true || !isPlain(parsed.data)) return { kind: null, list: [] };
    const role = isPlain(parsed.data.item) ? nonEmpty(parsed.data.item.role) : null;
    if (!role) return { kind: null, list: [] };
    return { kind: 'context', list: [{ itemId: ti.itemId, phase: role, callerSeat: nonEmpty(parsed.data.callerSeat) }] };
  }
  const list = [];
  for (const r of parsed.results) {
    if (!isPlain(r) || r.ok !== true) continue;
    if (typeof r.itemId !== 'string' || !ITEM_ID_RE.test(r.itemId) || !nonEmpty(r.newRole)) continue;
    list.push({ itemId: r.itemId, phase: r.newRole, callerSeat: nonEmpty(r.callerSeat) });
  }
  return { kind: 'advance', list };
}

/** {seats, defaultSeats, notes, supported, features} from one items_read schema read, or null when it fails or the time budget is spent. */
async function schemaFacts(itemId) {
  const t = Math.min(SCHEMA_TIMEOUT_MS, deadline - Date.now() - 250);
  if (t < 100) return null;
  const res = await callOp('items_read', { select: 'schema', itemId }, { timeoutMs: t });
  if (!res || res.ok !== true || !isPlain(res.data)) return null;
  const seats = Array.isArray(res.data.seats) ? res.data.seats.filter(isPlain) : [];
  const defaultSeats = Array.isArray(res.data.defaultSeats) ? res.data.defaultSeats.filter(isPlain) : [];
  const notes = Array.isArray(res.data.notes) ? res.data.notes.filter(isPlain) : [];
  const supported = Array.isArray(res.data.features) && res.data.features.includes(SEAT_SKILLS_FEATURE);
  const features = Array.isArray(res.data.features) ? res.data.features.filter((f) => typeof f === 'string') : [];
  return { seats, defaultSeats, notes, supported, features };
}

/** {rootId, served} for the rule hint: the located project.rootId and its served keys (a Set), or nulls. Read once per call. */
let ruleContext;
async function ruleContextFor(sessionId) {
  if (ruleContext !== undefined) return ruleContext;
  let rootId = null;
  let served = null;
  try {
    rootId = locateConfig().rootId || null;
    const t = Math.min(RULES_TIMEOUT_MS, deadline - Date.now() - 250);
    if (rootId && t >= 100) served = await loadServedRuleKeys(sessionId, rootId, { timeoutMs: t });
  } catch {
    served = null;
  }
  ruleContext = { rootId, served };
  return ruleContext;
}

function noteSkillNames(n) {
  if (Array.isArray(n.skills) && n.skills.length > 0) return n.skills.filter((x) => typeof x === 'string' && x);
  return typeof n.skill === 'string' && n.skill ? [n.skill] : [];
}

/**
 * The SEAT RULES line for a seat on an item, or null when no protocol key resolves. The seat's entry (its declared
 * entry, or its default seat entry on a seat-less item; a fix-cycle seat reads its base seat's) gives its phase,
 * enters, writes and declared rules; a seat with no entry takes the item's phase, does not enter, writes in work and
 * declares nothing. The seat's notes in that phase (every one on a schema without seats) give the note-derived rules
 * and the grammar rules.
 */
async function rulesText(input, facts, seat, phase, itemId) {
  const table = loadSeatRules();
  const entry = seatEntryFor(identitySeats(facts), seat, phase);
  const seatPhase = (entry && nonEmpty(entry.phase)) || phase;
  const enters = entry ? entry.enters === true : false;
  // served path (seatWrites advertised): the protocol comes from enters and writes; old path (remove one release
  // after seatWrites): the role of seatRoleOf.
  const feats = Array.isArray(facts.features) ? facts.features : [];
  const seatsServed = feats.includes('seatWrites') && !!table.capabilities;
  const ownerOf = (n) => (feats.includes('orchestratorNotes') ? n.owningSeat : n.seat);
  const ownerName = entry ? entry.name : seat;
  const owned = facts.notes.filter((n) => n.role === seatPhase && (facts.seats.length === 0 || ownerOf(n) === ownerName));
  const writes = seatsServed ? (entry && typeof entry.writes === 'boolean' ? entry.writes : seatPhase === 'work') : seatPhase === 'work';
  const stage = { seat, phase: seatPhase, enters, writes, notes: owned.map((n) => n.key) };
  let role = null;
  let protocol;
  if (seatsServed) {
    if (seat === 'orchestrator') return null;
    protocol = seatProtocolFor(table, { enters, writes });
    stage.protocol = protocol;
  } else {
    role = seatRoleOf(stage);
    if (!role || !table.roles[role]) return null;
  }
  const { rootId, served } = await ruleContextFor(input.session_id);
  const noteRules = [];
  if (served) {
    for (const n of owned) for (const k of noteSkillNames(n)) if (served.has(k) && !noteRules.includes(k)) noteRules.push(k);
  }
  const grammar = grammarRulesFor(table, owned);
  const { rules } = seatRulesFor(table, { role, seat, enters, writes, declared: entry ? entry.rules : undefined, noteRules, grammar, served, protocol });
  const keys = promptKeysFor(table, { ...stage, rules });
  if (keys.length === 0) return null;
  const protocolKey = keys[0];
  const where = rootId ? `(rootId ${rootId})` : '(rootId: your project root)';
  let text =
    `${SEAT_RULES_PREFIX} you are the ${seat} seat on item ${itemId}. Fetch each of these rule keys with config op "rules" ` +
    `${where} and follow it, in this order: ${keys.join(', ')}. A not_found answer for ${protocolKey} is fatal: stop and report it.`;
  if (!served) text += ' A not_found answer for any other key: skip that key.';
  return text;
}

/**
 * {seat, phase, gate, skills, source, enforce} for a seat on an item, or null when no gate point applies. The seat's
 * entry gives its phase (else the item's) and its declared skills (none without an entry, on a default seat, or from a
 * server without seatSkills).
 */
function resolveFor(facts, seat, itemPhase) {
  const entry = seatEntryFor(identitySeats(facts), seat, itemPhase);
  const phase = (entry && nonEmpty(entry.phase)) || itemPhase;
  const gate = gateForPhase(phase);
  if (!gate) return null;
  // A server without seatSkills serves no skills list, so the seat is bound to none (no plugin default stands in).
  const skills = facts.supported ? seatSkillsFor(entry ? entry.skills : undefined) : [];
  return { seat, phase, gate, skills, source: BINDING_SOURCE, enforce: facts.supported };
}

function hintText({ seat, itemId, phase, gate, required, source, enforce }) {
  const point = gate === 'edit' ? 'your first file edit or shell write' : `your first ${phase} note write`;
  let text =
    `${SEAT_SKILLS_PREFIX} you are the ${seat} seat on item ${itemId}. Invoke each of these skills with the Skill tool ` +
    `before ${point}, in this order: ${quoteList(required)}. ${bindingSourceText(source)} ${UNKNOWN_SKILL_TEXT}`;
  if (!enforce) text += ' (advisory: nothing is refused)';
  return text;
}

async function subagent(input, triggers) {
  const agentId = input.agent_id;
  const existing = readRequired(input.session_id, agentId);
  for (const t of triggers) {
    if (existing && !(t.callerSeat && !existing.callerSeat)) continue;
    // A subagent no served seat names on this item: its schema is read once, never again for that item.
    const noSeatPath = sessionMarkerPath(input.session_id, `seat-skill-noseat-${hash16(t.itemId)}`, agentId);
    if (!t.callerSeat && existsSync(noSeatPath)) continue;
    const facts = await schemaFacts(t.itemId);
    if (!facts) return null;
    const seat = seatNameFor({ callerSeat: t.callerSeat, agentType: input.agent_type, seats: facts.seats, defaultSeats: facts.defaultSeats });
    if (!seat) {
      createMarkerOnce(noSeatPath);
      continue;
    }
    const resolved = resolveFor(facts, seat, t.phase);
    if (!resolved) return null;
    const preloaded = preloadedSkills(input.agent_type);
    const record = { itemId: t.itemId, ...resolved, preloaded, callerSeat: Boolean(t.callerSeat) };
    if (!writeRequired(input.session_id, agentId, record)) return null;
    const required = resolved.skills.filter((s) => !preloaded.includes(s));
    // A rebind (callerSeat over an agent-type record) hints skills again only when the list changed, and rule
    // keys again only when the seat changed.
    let skillsChanged = true;
    let seatChanged = true;
    if (existing) {
      const before = existing.skills.filter((s) => !existing.preloaded.includes(s));
      seatChanged = existing.seat !== resolved.seat;
      skillsChanged = before.join('\n') !== required.join('\n') || seatChanged;
    }
    const parts = [];
    if (required.length > 0 && skillsChanged) parts.push(hintText({ ...resolved, itemId: t.itemId, required }));
    if (seatChanged) {
      const rules = await rulesText(input, facts, seat, t.phase, t.itemId);
      if (rules) parts.push(rules);
    }
    return parts.length ? parts.join('\n') : null;
  }
  return null;
}

async function mainSession(input, triggers) {
  const token = isPlain(input.tool_input) ? input.tool_input.seatToken : undefined;
  if (typeof token === 'string' && token.length > 0) return null;
  const lines = [];
  for (const t of triggers) {
    const facts = await schemaFacts(t.itemId);
    if (!facts) continue;
    const seat = seatNameFor({ phase: t.phase, seats: facts.seats, defaultSeats: facts.defaultSeats, mainSession: true });
    if (!seat) continue;
    const resolved = resolveFor(facts, seat, t.phase);
    if (!resolved) continue;
    const rules = await rulesText(input, facts, seat, t.phase, t.itemId);
    if (resolved.skills.length === 0 && !rules) continue;
    if (!createMarkerOnce(sessionMarkerPath(input.session_id, `seat-skill-hint-${hash16(`${t.itemId}::${t.phase}`)}`))) continue;
    if (resolved.skills.length > 0) lines.push(hintText({ ...resolved, itemId: t.itemId, required: resolved.skills }));
    if (rules) lines.push(rules);
  }
  return lines.length ? lines.join('\n') : null;
}

async function main() {
  const input = readHookInput();
  if (!input) return null;
  if (!apiBaseUrl()) return null;
  const { kind, list } = triggersOf(input);
  if (!kind || list.length === 0) return null;
  const agentId = input.agent_id;
  if (typeof agentId === 'string' && agentId !== '') return subagent(input, list);
  if (kind !== 'advance') return null;
  return mainSession(input, list);
}

let text = null;
try {
  text = await main();
} catch {
  text = null;
}
if (text) emit(contextOutput('PostToolUse', text));
else emitEmpty();
