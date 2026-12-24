#!/usr/bin/env node
// PreToolUse notes_write — suggests skill invocation for notes with skill requirements.
// Acts on `tool_input.ops[]` elements with `op === 'upsert'` (fields itemId, key, role, body,
// bodyFromFile) and checks whether the note body being upserted is substantive enough to reflect
// skill-framework output.
//
// Schema facts come from the server, never from config.yaml: once per session the hook reads
// `config` op `effective` (rootId from the located config's `project.rootId` when valid, else
// omitted) and caches the derived `{rootId, skillMap, maxLengthMap}` in a session marker; per op it
// reads `items_read` select `schema` for that op's itemId (once per distinct id per invocation) and
// prefers that item's own notes when the item has a schema. With no API URL it says so once per
// session (a systemMessage) and then stays silent; a failed or absent `effective` result writes no
// marker and the hook is silent.
//
// A note's skill pointer that is a served rule key (one `config` op `rules` list read per session,
// lib/served-rules.mjs, made only when advice would name a pointer) is advised as a rule to fetch,
// not a skill to invoke; any other pointer keeps the SKILL SUGGESTED text. A failed or unanswered
// rules read leaves today's text.
//
// In the main session it is advisory only: it never blocks the call (additionalContext is
// non-blocking). It warns at most once per (session, itemId, key) — see the marker
// discipline below — so a concise-by-design note that keeps getting re-upserted does not
// re-trigger the same suggestion forever.
//
// In a subagent (`agent_id` set) a note's skill pointers (never its served-rule pointers) must be on
// record (skill-record.mjs) or preloaded by the agent file's frontmatter `skills:` before the upsert:
// every upsert of an (agent, item, key) with a skill missing is denied (`NOTE SKILL REQUIRED:`, binding
// source schema), and the text tells an agent whose skill cannot load to stop and report; there is no
// release. A denial rests only on the op's own item view: an ok `items_read` `schema` read of a valid
// itemId, not schemaFree, with a notes[] list and `features` listing seatSkills. A failed, timed-out,
// skipped, non-ok or schema-free view, an invalid itemId, or a server without seatSkills never denies:
// that op gets today's advice (from the session maps when the view is unusable). A denial also needs the
// writability probe (lib/seat-skill-state.mjs armDenial): when it cannot be written the call is allowed
// with today's advice. With no served-rule answer (servedKeys null) it keeps the advice and never denies.
// Skill advice is withheld only for an (item, key) the check covered. Rule advice is as in the main session.
//
// Time budget: one deadline, 4000 ms minus process.uptime(); each REST call gets min(its own timeout,
// remaining - 250 ms), and under 100 ms left it is skipped as failed.

import { isPlain } from './lib/plain.mjs';
import { locateConfig } from './config-locator.mjs';
import { parseRootId } from './lib/config-reader.mjs';
import { apiBaseUrl, callOp } from './lib/api-client.mjs';
import { readHookInput } from './lib/stdin.mjs';
import { emit, emitEmpty, emitDeny, emitSystemMessage } from './lib/emit.mjs';
import { opsOf } from './lib/ops.mjs';
import { sessionMarkerPath, readMarker, writeMarker, createMarkerOnce } from './lib/markers.mjs';
import { loadServedRuleKeys, splitPointers, RULES_TIMEOUT_MS } from './lib/served-rules.mjs';
import {
  NOTE_SKILL_REQUIRED_PREFIX,
  UNKNOWN_SKILL_TEXT,
  bindingSourceText,
  missingSkills,
  armDenial,
  quoteList,
  preloadedSkills,
} from './lib/seat-skill-state.mjs';
import { SEAT_SKILLS_FEATURE } from './lib/seat-skills.mjs';
import { configFingerprint } from './lib/config-fingerprint.mjs';
import { REFUSAL_POINTS, REFUSAL_CHECKS, refusalTag, reportRefusal } from './lib/refusal-log.mjs';
import { makeDeadline } from './lib/deadline.mjs';

const FACTS_TIMEOUT_MS = 1500;
const DEADLINE_MS = 4000;
const deadline = makeDeadline(DEADLINE_MS - process.uptime() * 1000, Date.now());

/** The timeout a REST call may use now, or null when under 100 ms of the budget is left. */
function budgetFor(ownTimeoutMs) {
  const t = Math.min(ownTimeoutMs, deadline.remaining() - 250);
  return t < 100 ? null : t;
}
const ITEM_ID_RE = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{8,32})$/i;
export const INERT_MESSAGE =
  'task-orchestrator: skill-enforcement.mjs is inert: no REST API URL resolves (register the MCP server over http(s), set TASK_ORCHESTRATOR_API_URL, or write a client.json apiUrl); in 4.0 schema facts and gate state come from the server.';

/** A note entry's skills: its `skills` array when non-empty, else `[skill]` when a non-empty string, else []. */
function skillsOf(n) {
  if (Array.isArray(n.skills) && n.skills.length > 0) return n.skills.filter((s) => typeof s === 'string' && s);
  return typeof n.skill === 'string' && n.skill ? [n.skill] : [];
}

/**
 * {skillMap, maxLengthMap} (plain objects) over note entries; a later entry wins on a duplicate key. A skillMap value
 * is the note's list of skills in invocation order (`skills` when 2+, else `[skill]`).
 */
function mapsFromNotes(lists) {
  const skillMap = {};
  const maxLengthMap = {};
  for (const notes of lists) {
    if (!Array.isArray(notes)) continue;
    for (const n of notes) {
      if (!isPlain(n) || typeof n.key !== 'string' || !n.key || n.key === '__proto__') continue;
      const list = skillsOf(n);
      if (list.length > 0) skillMap[n.key] = list;
      if (Number.isInteger(n.maxLength) && n.maxLength >= 0) maxLengthMap[n.key] = n.maxLength;
    }
  }
  return { skillMap, maxLengthMap };
}

/**
 * The session's schema facts: the cached marker, else one `config` `effective` read. Null when unavailable. The
 * marker is keyed on the root id and the config fingerprint, so a mid-session edit or push of the config reads the
 * facts again instead of serving the old ones.
 */
async function loadFacts(sessionId, rootId, fingerprint) {
  const path = sessionMarkerPath(sessionId, 'schema-facts');
  const cached = readMarker(path, null);
  if (cached && isPlain(cached.skillMap) && isPlain(cached.maxLengthMap) && (cached.rootId ?? null) === rootId && (cached.configFingerprint ?? null) === fingerprint) {
    return { skillMap: cached.skillMap, maxLengthMap: cached.maxLengthMap };
  }
  const op = rootId ? { op: 'effective', rootId } : { op: 'effective' };
  const timeoutMs = budgetFor(FACTS_TIMEOUT_MS);
  if (timeoutMs === null) return null;
  const res = await callOp('config', { ops: [op] }, { timeoutMs });
  const r = res && Array.isArray(res.results) ? res.results[0] : null;
  if (!r || r.ok !== true || !Array.isArray(r.schemas)) return null;
  const lists = r.schemas.filter(isPlain).map((sc) => sc.notes);
  if (isPlain(r.defaultSchema)) lists.push(r.defaultSchema.notes);
  const facts = mapsFromNotes(lists);
  writeMarker(path, { rootId, configFingerprint: fingerprint, ...facts });
  return facts;
}

/**
 * The schema view of one item's notes, once per distinct itemId per invocation (`itemMaps` is the cache). A usable view
 * (not schemaFree) replaces the session maps for that item's ops. `enforceable` is true only for a usable view whose
 * `features` lists seatSkills: the subagent denial rests on that view alone, never on the session maps.
 */
async function mapsFor(itemId, sessionFacts, itemMaps) {
  if (typeof itemId !== 'string' || !ITEM_ID_RE.test(itemId)) return { ...sessionFacts, enforceable: false };
  if (!itemMaps.has(itemId)) {
    let view = { ...sessionFacts, enforceable: false };
    try {
      const timeoutMs = budgetFor(FACTS_TIMEOUT_MS);
      const res = timeoutMs === null ? null : await callOp('items_read', { select: 'schema', itemId }, { timeoutMs });
      if (res && res.ok === true && isPlain(res.data) && res.data.schemaFree !== true && Array.isArray(res.data.notes)) {
        const features = res.data.features;
        view = {
          ...mapsFromNotes([res.data.notes]),
          enforceable: Array.isArray(features) && features.includes(SEAT_SKILLS_FEATURE),
          features,
        };
      }
    } catch {
      // keep the session maps, never enforceable
    }
    itemMaps.set(itemId, view);
  }
  return itemMaps.get(itemId);
}

// Placeholder patterns that indicate the skill framework was NOT followed.
const PLACEHOLDER_PATTERNS = [
  /^n\/?a$/i,
  /^looks?\s+(fine|good|ok)/i,
  /^no\s+issues?\s*(found)?/i,
  /^todo$/i,
  /^placeholder$/i,
  /^tbd$/i,
  /^pending$/i,
  /^will\s+fill\s+(later|soon)/i
];

// Default minimum character count for a note body to be considered substantive.
const DEFAULT_SUBSTANTIVE_LENGTH = 200;

// Effective substantive floor for a key: when the key's configured maxLength is small
// (< 800), a flat 200-char floor would be unreachable for a compliant note, so the floor
// scales down with maxLength instead. Otherwise the default 200-char floor applies.
function substantiveFloor(maxLengthMap, key) {
  const maxLength = Object.prototype.hasOwnProperty.call(maxLengthMap, key) ? maxLengthMap[key] : undefined;
  if (Number.isInteger(maxLength) && maxLength < 800) {
    return Math.min(DEFAULT_SUBSTANTIVE_LENGTH, Math.floor(maxLength / 4));
  }
  return DEFAULT_SUBSTANTIVE_LENGTH;
}

/** A note's skill names from the session or item maps, as a list of non-empty strings. */
function pointerNames(raw) {
  return (Array.isArray(raw) ? raw : [raw]).filter((s) => typeof s === 'string' && s);
}

/**
 * Checks each upsert op against its note's skill pointers. Returns {candidates, pointerOps}: candidates are the notes whose
 * body is not substantive (advice, once per item+key per session), pointerOps (subagent only) every op whose note has
 * pointers in an enforceable item view, whatever its body (the loaded-skill check).
 */
async function collectChecks(ops, sessionFacts, warnedPairs, agentId) {
  const itemMaps = new Map();
  const candidates = [];
  const pointerOps = [];
  for (const note of ops) {
    const { key, body, bodyFromFile, itemId } = note;
    if (!key) continue;
    const { skillMap, maxLengthMap, enforceable, features } = await mapsFor(itemId, sessionFacts, itemMaps);
    if (!Object.prototype.hasOwnProperty.call(skillMap, key)) continue;
    if (agentId && enforceable) {
      const names = pointerNames(skillMap[key]);
      if (names.length > 0) pointerOps.push({ itemId, key, names, features });
    }

    // bodyFromFile notes are resolved and size-checked server-side (the server validates
    // existence and the 65536-byte cap); the hook has no access to that file's content, so
    // it cannot apply the length/placeholder heuristic. Skip it rather than misjudging a
    // substantive file-backed note as length 0. A short literal `body` is unaffected.
    if (typeof bodyFromFile === 'string' && bodyFromFile.length > 0) continue;

    const dedupKey = `${itemId}::${key}`;
    if (warnedPairs[dedupKey]) continue; // already suggested once this session for this item+key

    const skills = pointerNames(skillMap[key]);
    if (skills.length === 0) continue;
    const trimmedBody = (body || '').trim();
    const bodyLen = trimmedBody.length;
    const floor = substantiveFloor(maxLengthMap, key);

    // Only check placeholders on short bodies — long notes that happen to start
    // with "Looks fine..." followed by substantive analysis should not be flagged.
    const isPlaceholder = bodyLen < floor &&
      PLACEHOLDER_PATTERNS.some(p => p.test(trimmedBody));

    if (!body || bodyLen < floor || isPlaceholder) {
      candidates.push({ key, skills, pair: dedupKey });
    }
  }
  return { candidates, pointerOps };
}

/**
 * Subagent loaded-skill check: never without a served-rules answer (a rule pointer is never required). An unwritable
 * probe (the marker root cannot record the fix) turns the check off for this call: no denial, and the skill advice comes
 * back. Returns {checked, denials, deniedItems}: `checked` holds the (item, key) pairs the check covered (only those lose
 * their skill advice), deniedItems maps itemId to the features its schema view served.
 */
function checkLoadedSkills(hookInput, agentId, servedKeys, pointerOps) {
  const checked = new Set();
  const denials = [];
  const deniedItems = new Map();
  if (agentId === null || servedKeys === null || pointerOps.length === 0) return { checked, denials, deniedItems };
  const preloaded = preloadedSkills(hookInput.agent_type);
  let armed = null;
  for (const { itemId, key, names, features } of pointerOps) {
    const pair = `${itemId}::${key}`;
    if (checked.has(pair)) continue;
    checked.add(pair);
    const { skills } = splitPointers(names, servedKeys);
    const missing = missingSkills(hookInput.session_id, agentId, skills, preloaded);
    if (missing.length === 0) continue;
    if (armed === null) armed = armDenial(hookInput.session_id, agentId);
    if (!armed) {
      checked.clear();
      denials.length = 0;
      deniedItems.clear();
      break;
    }
    deniedItems.set(itemId, features);
    denials.push(
      `${NOTE_SKILL_REQUIRED_PREFIX} the note "${key}" on item ${itemId} needs ${quoteList(missing)} loaded first. ` +
        `Invoke each with the Skill tool, then retry this write. ${bindingSourceText('schema')} ${UNKNOWN_SKILL_TEXT}`,
    );
  }
  return { checked, denials, deniedItems };
}

/** Logs the refusal and emits the deny output for the skill-check denials. */
async function denyMissingSkills(hookInput, denials, deniedItems) {
  const point = REFUSAL_POINTS.SEAT_ENTRY;
  const check = REFUSAL_CHECKS.NOTE_SKILLS_MISSING;
  const features = [...deniedItems.values()].find((f) => Array.isArray(f));
  await reportRefusal({
    sessionId: hookInput.session_id,
    agentType: hookInput.agent_type,
    point,
    entries: [...deniedItems.keys()].map((itemId) => ({ check, itemId })),
    features,
  });
  emitDeny(`${denials.join('\n\n')} ${refusalTag(point, [check])}`);
}

/** The advice text of one candidate: a rule paragraph and/or a skill paragraph, or [] when it has none. */
function adviceParagraphs({ key, skills: names }, servedKeys, rootId, skillAdviceWithheld) {
  const { rules, skills } = splitPointers(names, servedKeys);
  const paragraphs = [];
  if (rules.length > 0) {
    paragraphs.push(
      `⊘ RULE SUGGESTED — the note "${key}" is schema-bound to served rule(s) ${rules.map((r) => `"${r}"`).join(', ')}. ` +
      `If you have not already, fetch ${rules.map((r) => `rule "${r}"`).join(', then ')} with config op "rules" (rootId ${rootId}) ` +
      `and follow it before finalizing this note. (Shown once per item+key per session.)`
    );
  }
  if (skills.length > 0 && !skillAdviceWithheld) {
    paragraphs.push(
      `⊘ SKILL SUGGESTED — the note "${key}" is schema-bound to the ${skills.map((s) => `/${s}`).join(', ')} framework${skills.length > 1 ? 's' : ''}. ` +
      `If you have not already, invoke the Skill tool with ${skills.map((s) => `skill="${s}"`).join(', then ')} and incorporate ` +
      `its structured evaluation before finalizing this note. If the Skill tool reports ` +
      `'Unknown skill', do not retry: report the skill name. If its plugin is installed but no longer has it, ` +
      `the user can remove it with the /task-orchestrator:manage-schemas upgrade and then repin open items. ` +
      `(Shown once per item+key per session.)`
    );
  }
  return paragraphs;
}

/** Builds the advice for the candidates and records each advised pair in the marker; returns the warning texts. */
function adviseCandidates(candidates, servedKeys, rootId, checked, marker, warnedPairs) {
  const warnings = [];
  const newlyWarnedPairs = [];
  for (const candidate of candidates) {
    // A pair the loaded-skill check covered is denied or already on record: no skill advice for it.
    const paragraphs = adviceParagraphs(candidate, servedKeys, rootId, checked.has(candidate.pair));
    if (paragraphs.length === 0) continue;
    warnings.push(paragraphs.join('\n'));
    newlyWarnedPairs.push(candidate.pair);
  }
  for (const pair of newlyWarnedPairs) {
    warnedPairs[pair] = true;
  }
  if (newlyWarnedPairs.length > 0) writeMarker(marker, warnedPairs);
  return warnings;
}

/** One hook call. A throw out of it is caught below: the hook fails open like its siblings. */
async function main() {
  const hookInput = readHookInput();
  if (!hookInput) process.exit(0);

  const ops = opsOf(hookInput.tool_input).filter((o) => o.op === 'upsert');
  if (ops.length === 0) process.exit(0);

  const located = locateConfig();
  const configContent = located.text;
  if (!configContent) {
    // No config file found — no skill requirements to enforce
    process.exit(0);
  }

  if (!apiBaseUrl()) {
    if (createMarkerOnce(sessionMarkerPath(hookInput.session_id, 'inert-skill-enforcement'))) {
      emitSystemMessage(INERT_MESSAGE);
    } else {
      emitEmpty();
    }
    process.exit(0);
  }

  const sessionFacts = await loadFacts(hookInput.session_id, parseRootId(configContent), configFingerprint(located.bytes));
  if (!sessionFacts) process.exit(0);

  // Once-per-(session, item, key) marker. Fail-open discipline lives in lib/markers.mjs: any I/O error is treated as
  // "no marker" / "write silently dropped"; a marker failure must never crash the hook.
  const marker = sessionMarkerPath(hookInput.session_id, 'skill-enforce');
  const warnedPairs = readMarker(marker);
  const agentId = typeof hookInput.agent_id === 'string' && hookInput.agent_id !== '' ? hookInput.agent_id : null;

  const { candidates, pointerOps } = await collectChecks(ops, sessionFacts, warnedPairs, agentId);
  if (candidates.length === 0 && pointerOps.length === 0) {
    process.exit(0);
  }

  // Served rule keys, read once and only now that advice or the loaded-skill check would name a pointer.
  const rootId = parseRootId(configContent);
  const rulesTimeoutMs = budgetFor(RULES_TIMEOUT_MS);
  const servedKeys =
    rootId && rulesTimeoutMs !== null ? await loadServedRuleKeys(hookInput.session_id, rootId, { timeoutMs: rulesTimeoutMs }) : null;

  const { checked, denials, deniedItems } = checkLoadedSkills(hookInput, agentId, servedKeys, pointerOps);
  if (denials.length > 0) {
    await denyMissingSkills(hookInput, denials, deniedItems);
    process.exit(0);
  }

  const warnings = adviseCandidates(candidates, servedKeys, rootId, checked, marker, warnedPairs);
  if (warnings.length === 0) {
    process.exit(0);
  }

  emit({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      additionalContext: warnings.join('\n\n')
    }
  });
}

try {
  await main();
} catch {
  emitEmpty();
}
