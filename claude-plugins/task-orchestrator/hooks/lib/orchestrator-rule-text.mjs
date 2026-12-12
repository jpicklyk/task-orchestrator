// The orchestrator's rule text: resolve which rules the binding names, read each body (served copy, bundled copy), fit
// them under the per-hook ceiling, render the one block a SessionStart or SubagentStart hook injects, and keep the
// resolved plan in a session marker so a SubagentStart hook needs no network. Pure at import; fail-open: every failure
// is a degraded answer, never a throw. Decisions 0017 and 0024; the item's specification D2-D8.
//
// The set is data: `orchestratorKeysFor` over the root binding (`readRootOrchestratorBinding`), the protocol key first.
// This module names no rule key. Served and bundled copies mirror config-sync's planBundledSync, because config-sync
// runs at the same SessionStart and may be replacing the served copy:
//   served hash == current bundled hash       -> served
//   served hash is an older manifest hash     -> bundled (config-sync is about to replace it)
//   any other served hash (customised)        -> served
//   served unusable, or not_found             -> bundled; a key with no bundled copy goes to the pointer line
//                                                (unusable) or to Skipped (not_found).
// A served answer is usable when it is ok, a string of at most MAX_RULE_BODY_BYTES, and sha256(normalized body)
// equals its rulesVersion.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { isPlain } from './plain.mjs';
import { makeDeadline } from './deadline.mjs';
import { loadSeatRules } from './seat-rules.mjs';
import { loadServedRuleKeys } from './served-rules.mjs';
import { normalizeForFingerprint, configFingerprint } from './config-fingerprint.mjs';
import { sessionMarkerPath, readMarker, writeMarker } from './markers.mjs';
import {
  readRootOrchestratorBinding,
  orchestratorKeysFor,
  ORCHESTRATOR_RULES_PREFIX,
  ORCHESTRATOR_SKILLS_PREFIX,
} from './orchestrator-binding.mjs';

/** The most characters one hook's additionalContext may hold: a host fact (the host cap is 10,000), not process. */
export const ORCHESTRATOR_TEXT_CEILING = 9000;
/** Mirrors RuleService.MAX_RULE_BODY_BYTES: no served body is larger. */
export const MAX_RULE_BODY_BYTES = 16384;
const BINDING_TIMEOUT_MS = 1000;
const DEFAULT_BUDGET_MS = 2500;
/** Name of the session marker that holds the resolved plan. */
export const ORCHESTRATOR_RULES_MARKER = 'orchestrator-rules';

export const BUNDLED_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bundled-rules');

export const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

// ---- bundled copies ---------------------------------------------------------------------------------------------

/** Map key -> {body, hash, shipped: [hashes]} for the manifest keys in `keys` that have a readable body. Never throws. */
export function loadBundled(dir, keys) {
  const out = new Map();
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  } catch {
    return out;
  }
  if (!isPlain(manifest)) return out;
  for (const key of keys) {
    if (!Array.isArray(manifest[key])) continue;
    try {
      const body = normalizeForFingerprint(readFileSync(join(dir, `${key}.md`))).toString('utf8');
      out.set(key, { body, hash: sha256(body), shipped: manifest[key].filter((h) => typeof h === 'string') });
    } catch {
      // body missing: no bundled copy for this key
    }
  }
  return out;
}

// ---- served copies ------------------------------------------------------------------------------------------------

// -> {kind: 'ok', body, hash} | {kind: 'not_found'} | {kind: 'unusable'}
export function classifyServed(r) {
  if (!isPlain(r)) return { kind: 'unusable' };
  if (r.ok === true) {
    if (typeof r.body !== 'string' || typeof r.rulesVersion !== 'string') return { kind: 'unusable' };
    if (Buffer.byteLength(r.body, 'utf8') > MAX_RULE_BODY_BYTES) return { kind: 'unusable' };
    const body = normalizeForFingerprint(Buffer.from(r.body, 'utf8')).toString('utf8');
    if (sha256(body) !== r.rulesVersion) return { kind: 'unusable' };
    return { kind: 'ok', body, hash: r.rulesVersion };
  }
  if (r.ok === false && isPlain(r.error) && r.error.code === 'not_found') return { kind: 'not_found' };
  return { kind: 'unusable' };
}

// One batched `config` read: one `rules` op per key; the answers come back aligned with the ops.
export async function readServed(deadline, rootId, keys) {
  if (keys.length === 0) return keys.map(() => ({ kind: 'unusable' }));
  const res = await deadline.call('config', { ops: keys.map((key) => ({ op: 'rules', rootId, key })) });
  const results = res && Array.isArray(res.results) ? res.results : [];
  return keys.map((_, i) => classifyServed(results[i]));
}

/**
 * pickRuleSource(served, bundled) -> {source, hash, body} | null: the copy a key's text comes from, by the rules in the
 * header. `served` is a classifyServed answer, `bundled` a loadBundled entry or null; null when neither gives text.
 */
export function pickRuleSource(served, bundled) {
  if (served.kind === 'ok') {
    const older = bundled !== null && served.hash !== bundled.hash && bundled.shipped.includes(served.hash);
    return older ? { source: 'bundled', hash: bundled.hash, body: bundled.body } : { source: 'served', hash: served.hash, body: served.body };
  }
  return bundled !== null ? { source: 'bundled', hash: bundled.hash, body: bundled.body } : null;
}

// ---- the plan -------------------------------------------------------------------------------------------------------

/**
 * resolveOrchestratorRuleText({rootId, table, startedAt, budgetMs, bundledDir}) -> Promise<plan>
 * plan = {rootId, state, items, skipped, skills}; state is the binding read state ('read', 'not-read', ...), items are
 * the set in order: {key, status: 'text', source: 'served'|'bundled', hash, body} | {key, status: 'pointer'} (read
 * failed, no bundled copy) | {key, status: 'skipped'} (not served, no bundled copy; named in `skipped`). One shared
 * deadline (budgetMs from startedAt) caps the binding read and the body read. Never rejects.
 */
export async function resolveOrchestratorRuleText({
  rootId,
  table = loadSeatRules(),
  startedAt = Date.now(),
  budgetMs = DEFAULT_BUDGET_MS,
  bundledDir = BUNDLED_DIR,
} = {}) {
  const plan = { rootId, state: 'unreachable', items: [], skipped: [], skills: [] };
  try {
    const deadline = makeDeadline(budgetMs, startedAt);
    const read = await readRootOrchestratorBinding({ rootId, timeoutMs: Math.max(1, Math.min(BINDING_TIMEOUT_MS, deadline.remaining())) });
    plan.state = read.state;
    // The served set is learned from the body read, not from a list: assume every key is served and let not_found speak.
    const row = isPlain(table?.roles) && isPlain(table.roles.orchestrator) ? table.roles.orchestrator : null;
    const own = row && typeof row.protocol === 'string' ? row.protocol : null;
    const declared = read.binding && Array.isArray(read.binding.rules) ? read.binding.rules.filter((k) => typeof k === 'string') : [];
    const keys = orchestratorKeysFor(table, { binding: read.binding, served: new Set(own ? [own, ...declared] : declared), state: read.state });
    plan.skills = keys.skills;
    plan.skipped = [...keys.degradations];

    const bundled = loadBundled(bundledDir, keys.rules);
    const served = await readServed(deadline, rootId, keys.rules);
    keys.rules.forEach((key, i) => {
      const s = served[i];
      const pick = pickRuleSource(s, bundled.get(key) ?? null);
      if (pick) plan.items.push({ key, status: 'text', ...pick });
      else if (s.kind === 'not_found') {
        plan.items.push({ key, status: 'skipped' });
        plan.skipped.push(`orchestrator rule ${key} not served`);
      } else plan.items.push({ key, status: 'pointer' });
    });
  } catch {
    // Fail-open: whatever was resolved so far stands.
  }
  return plan;
}

/**
 * resolveOrchestratorRuleTextOffline({rootId, sessionId, table, bundledDir}) -> Promise<plan>
 * The SubagentStart miss path: today's two reads only (the binding and the served-key list, together), no body read.
 * A bundled key gets its bundled copy; every other key is a pointer. Same plan shape as resolveOrchestratorRuleText.
 * Never rejects.
 */
export async function resolveOrchestratorRuleTextOffline({ rootId, sessionId, table = loadSeatRules(), bundledDir = BUNDLED_DIR } = {}) {
  const plan = { rootId, state: 'unreachable', items: [], skipped: [], skills: [] };
  try {
    const [read, servedKeys] = await Promise.all([
      readRootOrchestratorBinding({ rootId, timeoutMs: BINDING_TIMEOUT_MS }),
      loadServedRuleKeys(sessionId, rootId, { timeoutMs: BINDING_TIMEOUT_MS }),
    ]);
    plan.state = read.state;
    const row = isPlain(table?.roles) && isPlain(table.roles.orchestrator) ? table.roles.orchestrator : null;
    const own = row && typeof row.protocol === 'string' ? row.protocol : null;
    const declared = read.binding && Array.isArray(read.binding.rules) ? read.binding.rules.filter((k) => typeof k === 'string') : [];
    const served = new Set(servedKeys ?? declared);
    if (own) served.add(own);
    const keys = orchestratorKeysFor(table, { binding: read.binding, served, state: read.state });
    plan.skills = keys.skills;
    plan.skipped = [...keys.degradations];
    const bundled = loadBundled(bundledDir, keys.rules);
    for (const key of keys.rules) {
      const b = bundled.get(key);
      plan.items.push(b ? { key, status: 'text', source: 'bundled', hash: b.hash, body: b.body } : { key, status: 'pointer' });
    }
  } catch {
    // Fail-open: whatever was resolved so far stands.
  }
  return plan;
}

// ---- the block ------------------------------------------------------------------------------------------------------

const label = (it) => `${it.key} (${it.source} ${it.hash.slice(0, 8)})`;

function compose(plan, injected, pointer) {
  const where = typeof plan.rootId === 'string' && plan.rootId ? ` (rootId ${plan.rootId})` : '';
  const fetchPart = `fetch each of these rule keys with config op "rules"${where} and follow it, in this order: ${pointer.join(', ')}.`;
  let line;
  if (injected.length > 0) {
    line = `${ORCHESTRATOR_RULES_PREFIX} as this session's orchestrator, follow the rule text below, in this order: ${injected.map(label).join(', ')}.`;
    if (pointer.length > 0) line += ` ${fetchPart.charAt(0).toUpperCase()}${fetchPart.slice(1)}`;
  } else if (pointer.length > 0) {
    line = `${ORCHESTRATOR_RULES_PREFIX} as this session's orchestrator, ${fetchPart}`;
  } else {
    line = `${ORCHESTRATOR_RULES_PREFIX} no rule keys are bound to this session's orchestrator.`;
  }
  if (plan.skills.length > 0) {
    line += ` ${ORCHESTRATOR_SKILLS_PREFIX} invoke each of these skills with the Skill tool before you act on any event, plan or dispatch work, in this order: ${plan.skills.join(', ')}.`;
  }
  if (plan.skipped.length > 0) line += ` Skipped: ${plan.skipped.join('; ')}.`;
  if (plan.state !== 'read') {
    line += " The root's orchestrator binding was not read (no REST API, no answer, or a server without orchestratorBinding): only the protocol key is named, no project rule.";
  }
  return [line, ...injected.map((it) => it.body.trimEnd())].join('\n\n');
}

/**
 * fitPrefix(items, render, {reserve, ceiling}) -> the longest prefix of `items` whose render(prefix) plus `reserve`
 * characters stays at or under the ceiling. It stops at the first item that would cross: a later one never goes in.
 */
export function fitPrefix(items, render, { reserve = 0, ceiling = ORCHESTRATOR_TEXT_CEILING } = {}) {
  let injected = [];
  for (const it of items) {
    const next = [...injected, it];
    if (render(next).length + reserve > ceiling) break;
    injected = next;
  }
  return injected;
}

/**
 * renderOrchestratorBlock(plan, {reserve, ceiling}) -> {text, injected: [keys], pointer: [keys]}
 * Prefix fit in set order: a body goes in whole while the rendered block plus `reserve` (characters the caller adds
 * after it, the SubagentStart `Run helper:` line) stays at or under the ceiling; the first body that would cross it, and
 * every later one, goes on the pointer line, with the keys whose read failed. A protocol body over the ceiling gives
 * no text: every key is a pointer. Never throws.
 */
export function renderOrchestratorBlock(plan, { reserve = 0, ceiling = ORCHESTRATOR_TEXT_CEILING } = {}) {
  try {
    const items = Array.isArray(plan?.items) ? plan.items : [];
    const texts = items.filter((it) => it.status === 'text');
    const pointerFor = (injected) => items.filter((it) => it.status !== 'skipped' && !injected.includes(it)).map((it) => it.key);
    const injected = fitPrefix(texts, (next) => compose(plan, next, pointerFor(next)), { reserve, ceiling });
    const pointer = pointerFor(injected);
    return { text: compose(plan, injected, pointer), injected: injected.map((it) => it.key), pointer };
  } catch {
    return { text: '', injected: [], pointer: [] };
  }
}

// ---- the session cache ---------------------------------------------------------------------------------------------

/** The config fingerprint of a located config (`locateConfig` result), or null when it carries no text. */
export function locationFingerprint(loc) {
  try {
    return typeof loc?.text === 'string' && loc.text !== '' ? configFingerprint(Buffer.from(loc.text, 'utf8')) : null;
  } catch {
    return null;
  }
}

/** Writes the plan as the session marker. False when it cannot (no session id, no fingerprint, unwritable). */
export function writeRulesCache(sessionId, plan, fingerprint) {
  try {
    if (typeof sessionId !== 'string' || sessionId === '' || typeof fingerprint !== 'string' || !fingerprint) return false;
    const items = plan.items.filter((it) => it.status !== 'skipped');
    return writeMarker(sessionMarkerPath(sessionId, ORCHESTRATOR_RULES_MARKER), {
      v: 1,
      rootId: plan.rootId,
      configFingerprint: fingerprint,
      bindingState: plan.state,
      order: items.map((it) => it.key),
      rules: items.filter((it) => it.status === 'text').map(({ key, source, hash, body }) => ({ key, source, hash, body })),
      pointer: items.filter((it) => it.status === 'pointer').map((it) => it.key),
      skipped: plan.skipped,
      skills: plan.skills,
      writtenAt: new Date().toISOString(),
    });
  } catch {
    return false;
  }
}

/** The cached plan when its rootId and fingerprint match, else null. Never throws. */
export function readRulesCache(sessionId, rootId, fingerprint) {
  try {
    if (typeof sessionId !== 'string' || sessionId === '' || typeof fingerprint !== 'string' || !fingerprint) return null;
    const c = readMarker(sessionMarkerPath(sessionId, ORCHESTRATOR_RULES_MARKER), null);
    if (!c || c.v !== 1 || c.rootId !== rootId || c.configFingerprint !== fingerprint) return null;
    if (!Array.isArray(c.order) || !Array.isArray(c.rules) || !Array.isArray(c.pointer)) return null;
    const text = new Map(c.rules.filter((e) => isPlain(e) && typeof e.key === 'string' && typeof e.body === 'string' && typeof e.hash === 'string').map((e) => [e.key, e]));
    const items = [];
    for (const key of c.order) {
      const e = text.get(key);
      if (e) items.push({ key, status: 'text', source: e.source === 'served' ? 'served' : 'bundled', hash: e.hash, body: e.body });
      else if (c.pointer.includes(key)) items.push({ key, status: 'pointer' });
    }
    const strings = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string') : []);
    return { rootId, state: typeof c.bindingState === 'string' ? c.bindingState : 'unreachable', items, skipped: strings(c.skipped), skills: strings(c.skills) };
  } catch {
    return null;
  }
}
