// A seat's rule text: the cross-session seat cache (which seat gets which protocol, and the served hashes), the source
// per key read from that cache with no network, and the two blocks a hook renders: the SubagentStart block and the
// first-read block. Pure at import; fail-open: every failure is a degraded answer, never a throw. Decision 0024; the
// item's specification D2-D4. This module names no rule key: keys arrive as arguments from the served schema and the
// seat rules table. Source per key mirrors orchestrator-rule-text.mjs (same helpers):
//   served hash == bundled hash   -> the bundled body, labelled served (it is the served text)
//   served hash is an older hash  -> the bundled body, labelled bundled
//   any other hash (customised)   -> the cached body, labelled served, when its sha256 matches the hash
//   anything else                 -> a pointer
import { isPlain } from './plain.mjs';
import { sharedMarkerPath, readMarker, writeMarker, withMarkerLock } from './markers.mjs';
import { SEAT_RULES_PREFIX } from './seat-rules.mjs';
import { normalizeForFingerprint } from './config-fingerprint.mjs';
import {
  BUNDLED_DIR,
  MAX_RULE_BODY_BYTES,
  ORCHESTRATOR_TEXT_CEILING,
  loadBundled,
  fitPrefix,
  sha256,
} from './orchestrator-rule-text.mjs';

/** Name of the cross-session marker; the root id follows. */
export const SEAT_RULE_SETS_MARKER = 'seat-rule-sets';

const nonEmpty = (v) => typeof v === 'string' && v !== '';
const label = (it) => `${it.key} (${it.source} ${it.hash.slice(0, 8)})`;

// ---- the cache ------------------------------------------------------------------------------------------------------

/** The loose shared file that holds a root's seat cache. */
export function seatRuleSetsPath(rootId) {
  return sharedMarkerPath(`${SEAT_RULE_SETS_MARKER}-${rootId}`);
}

function cleanSeats(seats) {
  const out = [];
  for (const s of Array.isArray(seats) ? seats : []) {
    if (!isPlain(s) || !nonEmpty(s.name) || !nonEmpty(s.protocol)) continue;
    out.push({ name: s.name, protocol: s.protocol, commit: s.commit === true, agent: nonEmpty(s.agent) ? s.agent : undefined });
  }
  return out;
}

function cleanServed(served) {
  const out = {};
  if (!isPlain(served)) return out;
  for (const [key, e] of Object.entries(served)) {
    if (!isPlain(e) || !nonEmpty(e.hash)) continue;
    out[key] = typeof e.body === 'string' ? { hash: e.hash, body: e.body } : { hash: e.hash };
  }
  return out;
}

/**
 * mergeSeatCache(existing, {rootId, fingerprint, seats, served}) -> the new cache. Pure. `existing` counts only when it
 * is a v1 cache for the same root and fingerprint; otherwise the result starts over. A seat already cached with a
 * different protocol or commit becomes (and stays) ambiguous; a later served entry replaces an earlier one of its key.
 * seats: [{name, protocol, commit, agent?}]; served: {key: {hash, body?}}.
 */
export function mergeSeatCache(existing, { rootId, fingerprint, seats, served } = {}) {
  const same = isPlain(existing) && existing.v === 1 && existing.rootId === rootId && existing.configFingerprint === fingerprint;
  const out = { v: 1, rootId, configFingerprint: fingerprint, seats: {}, served: {} };
  if (same) {
    if (isPlain(existing.seats)) {
      for (const [name, s] of Object.entries(existing.seats)) if (isPlain(s) && nonEmpty(s.protocol)) out.seats[name] = { ...s };
    }
    out.served = cleanServed(existing.served);
  }
  for (const s of cleanSeats(seats)) {
    const prior = out.seats[s.name];
    if (!prior) {
      out.seats[s.name] = { protocol: s.protocol, commit: s.commit, ...(s.agent ? { agent: s.agent } : {}), ambiguous: false };
      continue;
    }
    const differs = prior.protocol !== s.protocol || prior.commit !== s.commit;
    prior.ambiguous = prior.ambiguous === true || differs;
    if (!prior.agent && s.agent) prior.agent = s.agent;
  }
  Object.assign(out.served, cleanServed(served));
  return out;
}

/** Merges into the root's cache under a lock (parallel hooks take turns). False when it cannot write. Never throws. */
export function writeSeatCache({ rootId, fingerprint, seats, served } = {}) {
  try {
    if (!nonEmpty(rootId) || !nonEmpty(fingerprint)) return false;
    const path = seatRuleSetsPath(rootId);
    return withMarkerLock(path, () => writeMarker(path, mergeSeatCache(readMarker(path, null), { rootId, fingerprint, seats, served })));
  } catch {
    return false;
  }
}

/** The cache when it is a v1 cache for this root and fingerprint, else null. Never throws. */
export function readSeatCache(rootId, fingerprint) {
  try {
    if (!nonEmpty(rootId) || !nonEmpty(fingerprint)) return null;
    const c = readMarker(seatRuleSetsPath(rootId), null);
    if (!c || c.v !== 1 || c.rootId !== rootId || c.configFingerprint !== fingerprint) return null;
    if (!isPlain(c.seats) || !isPlain(c.served)) return null;
    return c;
  } catch {
    return null;
  }
}

/**
 * seatFromCache(cache, agentType) -> {name, protocol, commit, agent?} | null. The identity rule of decision 0024: the
 * last segment of the agent type names a cached seat, else a cached seat whose declared agent equals that segment.
 * An ambiguous seat, no match or a bad cache is null.
 */
export function seatFromCache(cache, agentType) {
  try {
    if (!isPlain(cache) || !isPlain(cache.seats) || !nonEmpty(agentType)) return null;
    const last = agentType.split(':').pop();
    let name = Object.prototype.hasOwnProperty.call(cache.seats, last) ? last : null;
    if (name === null) name = Object.keys(cache.seats).find((n) => cache.seats[n]?.agent === last) ?? null;
    const s = name === null ? null : cache.seats[name];
    if (!isPlain(s) || s.ambiguous === true || !nonEmpty(s.protocol)) return null;
    return { name, protocol: s.protocol, commit: s.commit === true, ...(nonEmpty(s.agent) ? { agent: s.agent } : {}) };
  } catch {
    return null;
  }
}

/**
 * cacheEntriesFor(keys, served, bundled) -> {key: {hash, body?}}: what the cache stores after a body read. `served` is
 * the readServed answers aligned with keys, `bundled` a loadBundled map. A key that is not ok is not stored; a hash equal
 * to the bundled one or an older manifest hash stores the hash alone; any other (customised) stores the body too.
 */
export function cacheEntriesFor(keys, served, bundled) {
  const out = {};
  (Array.isArray(keys) ? keys : []).forEach((key, i) => {
    const s = served?.[i];
    if (!s || s.kind !== 'ok') return;
    const b = bundled instanceof Map ? bundled.get(key) : null;
    const known = b && (s.hash === b.hash || b.shipped.includes(s.hash));
    out[key] = known ? { hash: s.hash } : { hash: s.hash, body: s.body };
  });
  return out;
}

/**
 * resolveCachedRuleItems({keys, cache, bundledDir}) -> items in key order, no network:
 * {key, status: 'text', source, hash, body} | {key, status: 'pointer'}. See the header for the source per key.
 */
export function resolveCachedRuleItems({ keys, cache, bundledDir = BUNDLED_DIR } = {}) {
  const list = Array.isArray(keys) ? keys.filter(nonEmpty) : [];
  let bundled = new Map();
  try {
    bundled = loadBundled(bundledDir, list);
  } catch {
    // no bundled copies
  }
  const served = isPlain(cache) && isPlain(cache.served) ? cache.served : {};
  return list.map((key) => {
    const c = isPlain(served[key]) && nonEmpty(served[key].hash) ? served[key] : null;
    const b = bundled.get(key) ?? null;
    if (c === null) return { key, status: 'pointer' };
    if (typeof c.body === 'string') {
      try {
        const body = normalizeForFingerprint(Buffer.from(c.body, 'utf8')).toString('utf8');
        if (Buffer.byteLength(c.body, 'utf8') <= MAX_RULE_BODY_BYTES && sha256(body) === c.hash) {
          return { key, status: 'text', source: 'served', hash: c.hash, body };
        }
      } catch {
        // fall through to the bundled copy
      }
    }
    if (b !== null) {
      if (c.hash === b.hash && typeof c.body !== 'string') return { key, status: 'text', source: 'served', hash: b.hash, body: b.body };
      if (c.hash === b.hash || b.shipped.includes(c.hash)) {
        return { key, status: 'text', source: 'bundled', hash: b.hash, body: b.body };
      }
    }
    return { key, status: 'pointer' };
  });
}

// ---- the blocks -----------------------------------------------------------------------------------------------------

const bodies = (items) => items.map((it) => it.body.trimEnd());

function startHeader(seat, injected, deferred) {
  let line =
    `${SEAT_RULES_PREFIX} as the ${seat} seat, follow the rule text below, in this order: ${injected.map(label).join(', ')}. ` +
    "Your first read of your item names the rest of your seat's rules.";
  if (deferred.length > 0) line += ` Given on that first read, not here: ${deferred.join(', ')}.`;
  return line;
}

/**
 * renderStartBlock({seat, items, reserve, ceiling}) -> {text, injected: [keys], deferred: [keys]}
 * The SubagentStart block: the header and then the bodies whole, separated by blank lines. Prefix fit in item order: a
 * body goes in while the whole block plus `reserve` (characters the caller adds after it) stays within the ceiling;
 * the first that would cross it, every later one and every pointer item are `deferred` (named for the first read).
 * Nothing injected gives an empty text. Never throws.
 */
export function renderStartBlock(opts) {
  try {
    const { seat, items, reserve = 0, ceiling = ORCHESTRATOR_TEXT_CEILING } = opts ?? {};
    const all = Array.isArray(items) ? items : [];
    const texts = all.filter((it) => it.status === 'text');
    const deferredFor = (inj) => all.filter((it) => !inj.includes(it)).map((it) => it.key);
    const render = (inj) => [startHeader(seat, inj, deferredFor(inj)), ...bodies(inj)].join('\n\n');
    const injected = fitPrefix(texts, render, { reserve, ceiling });
    if (injected.length === 0) return { text: '', injected: [], deferred: all.map((it) => it.key) };
    return { text: render(injected), injected: injected.map((it) => it.key), deferred: deferredFor(injected) };
  } catch {
    return { text: '', injected: [], deferred: [] };
  }
}

/**
 * renderFirstReadBlock({seat, itemId, rootId, items, protocolKey, servedKnown, startHeld, reserve, ceiling})
 *   -> {text, injected, pointer, held}
 * The first-read block (specification D3). `items` are the resolved keys in order ({key, status: 'text'|'pointer'|
 * 'skipped'}, as resolveCachedRuleItems or a body read gives them; a skipped key is left out). `startHeld` is the
 * start record [{key, hash, source}]: a key held with the same hash is named and its body is not repeated; a held key
 * with another hash, or one the items do not hold, gets the does-not-apply sentence. Prefix fit in order over the
 * bodies still owed, whole block plus `reserve` within the ceiling; the pointer clause holds exactly the keys neither
 * held nor injected. Never throws.
 */
export function renderFirstReadBlock(opts) {
  const empty = { text: '', injected: [], pointer: [], held: [] };
  try {
    const { seat, itemId, rootId, items, protocolKey, servedKnown = false, startHeld, reserve = 0, ceiling = ORCHESTRATOR_TEXT_CEILING } = opts ?? {};
    const all = (Array.isArray(items) ? items : []).filter((it) => it.status !== 'skipped');
    if (all.length === 0) return empty;
    const start = (Array.isArray(startHeld) ? startHeld : []).filter((h) => isPlain(h) && nonEmpty(h.key) && nonEmpty(h.hash));
    const heldItems = [];
    for (const it of all) {
      const h = start.find((s) => s.key === it.key);
      if (it.status === 'text' && h && h.hash === it.hash) heldItems.push({ it, h });
    }
    const heldKeys = heldItems.map((x) => x.it.key);
    const owed = all.filter((it) => it.status === 'text' && !heldKeys.includes(it.key));
    const pointerFor = (inj) => all.filter((it) => !heldKeys.includes(it.key) && !inj.includes(it)).map((it) => it.key);
    const ignored = start.filter((h) => !heldKeys.includes(h.key)).map((h) => h.key);
    const where = nonEmpty(rootId) ? `(rootId ${rootId})` : '(rootId: your project root)';

    const compose = (inj) => {
      let line =
        `${SEAT_RULES_PREFIX} you are the ${seat} seat on item ${itemId}. Follow each of these rules, in this order: ${all.map((it) => it.key).join(', ')}. ` +
        `A not_found answer for ${protocolKey} is fatal: stop and report it.`;
      if (!servedKnown) line += ' A not_found answer for any other key: skip that key.';
      const clauses = [];
      if (heldItems.length > 0) clauses.push(`in your start context, ${heldItems.map(({ it, h }) => `${it.key} (${h.source} ${it.hash.slice(0, 8)})`).join(', ')}`);
      if (inj.length > 0) clauses.push(`below, ${inj.map(label).join(', ')}`);
      const pointer = pointerFor(inj);
      if (pointer.length > 0) clauses.push(`fetch each with config op "rules" ${where}: ${pointer.join(', ')}`);
      if (clauses.length > 0) line += ` Rule text: ${clauses.join('; ')}.`;
      for (const k of ignored) line += ` Your start context also held ${k}, which does not apply to this item: ignore it.`;
      return [line, ...bodies(inj)].join('\n\n');
    };
    const injected = fitPrefix(owed, compose, { reserve, ceiling });
    return { text: compose(injected), injected: injected.map((it) => it.key), pointer: pointerFor(injected), held: heldKeys };
  } catch {
    return empty;
  }
}
