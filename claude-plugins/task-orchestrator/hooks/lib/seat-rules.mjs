// Seat rules: one resolver for the rule keys a seat is told to fetch, shared by the run planner, the
// Method B helpers, both workflow scripts (through a generated region) and the seat hint hook.
// Pure at import (the table is read on each loadSeatRules call); fail-open: a read or parse failure
// yields an empty table, never a throw.
//
// The table (hooks/lib/seat-rules.json) holds protocol rules (decisions 0018, 0024): tool and platform mechanics the
// plugin chooses from a seat's declared facts. A seat's protocol comes from its enters and writes (capabilities),
// plus the commit protocol (capabilities.commit) for a writing seat, listed right after it. Every other key a seat
// fetches is its notes' rule skills and its own declared `rules` list (a plain array): a seat that declares no list
// is bound to nothing, and the plugin keeps no defaults by seat name (decision 0024).
//
// `grammar` maps a note purpose to the grammar rule of its parsed format (decision 0021): the owner of a note with that
// purpose is given the key whatever its declared lists say.
//
// The `roles` rows name the protocol of each role of the old path (seatRoleOf, a server without seatWrites) and the
// `orchestrator` protocol key; the orchestrator is not a seat and its line is resolved by
// hooks/lib/orchestrator-binding.mjs. `inserted` holds the binding of a stage the run inserts itself and no config
// declares: the declarations extractor (plugin mechanics, read by the run planner through insertedBindingFor).
//
// The block between the shared markers below is copied, without `export`, into the generated
// seat-rules region of workflows/implement-wave.js and workflows/review-wave.js by
// scripts/gen-seat-rules.mjs, because a workflow script cannot import. Keep it import-free.
import { readFileSync } from 'node:fs';

/** The prefix of the hint text that names a seat's rule keys. */
export const SEAT_RULES_PREFIX = 'SEAT RULES:';

function cleanKeys(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const k of list) {
    if (typeof k === 'string' && k.trim() !== '' && !out.includes(k)) out.push(k);
  }
  return out;
}

function cleanCapabilities(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const str = (v) => (typeof v === 'string' && v.trim() !== '' ? v : null);
  const entry = str(raw.entry);
  const inPhase = str(raw.inPhase);
  const readOnly = str(raw.readOnly);
  if (!entry || !inPhase || !readOnly) return null;
  return { entry, inPhase, readOnly, commit: str(raw.commit) };
}

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The table {roles: {<role>: {protocol}}, capabilities, inserted: {<stage seat>: {rules}}, grammar: {<purpose>: key}};
 * {roles: {}, capabilities: null, inserted: {}, grammar: {}} on a read or parse failure. capabilities is null when
 * absent or malformed (the planner then takes the old path).
 */
export function loadSeatRules() {
  const roles = {};
  const inserted = {};
  const grammar = {};
  let capabilities = null;
  try {
    const raw = JSON.parse(readFileSync(new URL('./seat-rules.json', import.meta.url), 'utf8'));
    const src = raw && isMap(raw.roles) ? raw.roles : {};
    for (const [role, row] of Object.entries(src)) {
      if (!isMap(row)) continue;
      roles[role] = { protocol: typeof row.protocol === 'string' && row.protocol ? row.protocol : null };
    }
    for (const [seat, row] of Object.entries(raw && isMap(raw.inserted) ? raw.inserted : {})) {
      if (isMap(row)) inserted[seat] = { rules: cleanKeys(row.rules) };
    }
    for (const [purpose, key] of Object.entries(raw && isMap(raw.grammar) ? raw.grammar : {})) {
      if (typeof key === 'string' && key.trim() !== '') grammar[purpose] = key;
    }
    capabilities = cleanCapabilities(raw && raw.capabilities);
  } catch {
    // fail-open: an empty table
  }
  return { roles, capabilities, inserted, grammar };
}

/**
 * insertedBindingFor(table, seat) -> string[]: the rules the run binds to a stage it inserts itself (the declarations
 * extractor); [] for any other seat. Plugin mechanics, never a default for a declared seat.
 */
export function insertedBindingFor(table, seat) {
  const ins = table && isMap(table.inserted) ? table.inserted : {};
  return ins[seat] && Array.isArray(ins[seat].rules) ? ins[seat].rules.slice() : [];
}

// @seat-rules-shared-begin
/**
 * seatRoleOf(stage) -> role | null (old path: a server without seatWrites; remove one release after seatWrites). stage = {seat, phase, output, enters, writes, notes}.
 * The role only picks a protocol key. orchestrator: null; review phase: reviewer; a known output contract: its role;
 * a planner or implementer name (an `-a<n>` suffix read as its base): that role; writes false with no notes: read-only;
 * work phase: implementer when it enters, else work-seat; otherwise queue-seat.
 */
export function seatRoleOf(stage) {
  const s = stage && typeof stage === 'object' ? stage : {};
  const seat = typeof s.seat === 'string' ? s.seat : '';
  if (seat === 'orchestrator') return null;
  if (s.phase === 'review') return 'reviewer';
  const byOutput = {
    'planner-v1': 'planner',
    'implementer-v1': 'implementer',
    'independent-author-v1': 'work-seat',
    'declarations-v1': 'declarations-extractor',
  };
  if (typeof s.output === 'string' && Object.prototype.hasOwnProperty.call(byOutput, s.output)) return byOutput[s.output];
  // Old path only: a server without seatWrites serves no writes fact to choose a protocol from.
  const base = seat.replace(/-a[1-9][0-9]*$/, '');
  if (base === 'planner' || base === 'implementer') return base;
  if (!s.writes && (!Array.isArray(s.notes) || s.notes.length === 0)) return 'read-only';
  if (s.phase === 'work') return s.enters ? 'implementer' : 'work-seat';
  return 'queue-seat';
}

/**
 * The role's own protocol key: its row's protocol, except that a stage that does not enter (enters === false)
 * on a row whose protocol is the implementer row's takes the work-seat row's protocol. null without a row.
 */
function seatRulesOwnProtocol(table, role, enters) {
  const roles = (table && table.roles) || {};
  const row = role ? roles[role] : null;
  if (!row) return null;
  const entryKey = roles.implementer ? roles.implementer.protocol : null;
  if (enters === false && entryKey && row.protocol === entryKey) {
    return roles['work-seat'] ? roles['work-seat'].protocol : null;
  }
  return row.protocol || null;
}

/**
 * seatProtocolFor(table, {enters, writes}) -> the protocol key a seat gets from its served facts: the entry
 * protocol when it enters, else the in-phase protocol when it writes, else the read-only one. null without
 * capabilities.
 */
export function seatProtocolFor(table, facts) {
  const c = table && table.capabilities;
  if (!c) return null;
  const f = facts && typeof facts === 'object' ? facts : {};
  if (f.enters) return c.entry;
  return f.writes ? c.inPhase : c.readOnly;
}

function seatRulesIsProtocol(k) {
  return typeof k === 'string' && k.indexOf('protocol.') === 0;
}

/**
 * grammarRulesFor(table, notes) -> string[]: the grammar rule keys of the notes whose `purpose` the table's `grammar`
 * map names, in note order, distinct. The caller passes the notes one agent owns. [] without a map.
 */
export function grammarRulesFor(table, notes) {
  const map = table && table.grammar ? table.grammar : {};
  const keys = [];
  for (const n of Array.isArray(notes) ? notes : []) {
    const purpose = n && typeof n.purpose === 'string' ? n.purpose : null;
    if (purpose === null || !Object.prototype.hasOwnProperty.call(map, purpose)) continue;
    if (!keys.includes(map[purpose])) keys.push(map[purpose]);
  }
  return keys;
}

/**
 * seatRulesFor(table, {role, seat, enters, writes, declared, noteRules, grammar, served, protocol}) -> {rules, degradations}
 * With writes true and capabilities.commit set, the commit protocol rule comes first (a writing seat that also
 * declares it lists it once; a non-writing seat that declares it gets the another-role drop below; an unserved
 * one is dropped and reported as `seat rule <k> not served (<seat>)`). Then grammar (grammarRulesFor over the seat's
 * notes; an unserved one is reported the same way), then the note-derived rules, then the seat's
 * declared list (a plain array; anything else, absent included, binds nothing), deduped with order kept. A protocol
 * key other than the seat's own is dropped and reported as `seat rule <k> dropped: protocol rule of another role
 * (<seat>)`. served (a Set) filters: an unserved declared key is reported as `seat rule <k> not served (<seat>)`, an
 * unserved note rule is dropped silently; served null filters nothing. protocol, when a string, is the seat's own
 * protocol key (the served path) in place of the role row's.
 */
export function seatRulesFor(table, opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const own = typeof o.protocol === 'string' ? o.protocol : seatRulesOwnProtocol(table, o.role, o.enters);
  const served = o.served instanceof Set ? o.served : null;
  const seat = o.seat || o.role || 'seat';
  const commitKey = o.writes === true && table && table.capabilities ? table.capabilities.commit : null;
  const wanted = [];
  if (commitKey) wanted.push({ k: commitKey, from: 'declared' });
  for (const k of Array.isArray(o.grammar) ? o.grammar : []) wanted.push({ k, from: 'grammar' });
  for (const k of Array.isArray(o.noteRules) ? o.noteRules : []) wanted.push({ k, from: 'note' });
  for (const k of Array.isArray(o.declared) ? o.declared : []) wanted.push({ k, from: 'declared' });
  const rules = [];
  const degradations = [];
  const seen = [];
  for (const w of wanted) {
    const k = w.k;
    if (typeof k !== 'string' || k === '' || seen.includes(k)) continue;
    seen.push(k);
    if (seatRulesIsProtocol(k) && k !== own && k !== commitKey) {
      degradations.push(`seat rule ${k} dropped: protocol rule of another role (${seat})`);
      continue;
    }
    if (served && !served.has(k)) {
      if (w.from !== 'note') degradations.push(`seat rule ${k} not served (${seat})`);
      continue;
    }
    rules.push(k);
  }
  return { rules, degradations };
}

/**
 * promptKeysFor(table, stage) -> string[]: the stage's own protocol key, then stage.rules without any other
 * protocol key (the commit protocol, capabilities.commit, is kept for a writing stage), deduped with order kept.
 * It adds no key: the commit protocol is resolved into stage.rules by seatRulesFor.
 */
export function promptKeysFor(table, stage) {
  const s = stage && typeof stage === 'object' ? stage : {};
  if (typeof s.protocol === 'string') {
    // served path: the planner recorded the protocol key on the stage
    const c = (table && table.capabilities) || null;
    const commitKey = s.writes && c ? c.commit : null;
    const keys = [];
    const add = (k) => {
      if (typeof k === 'string' && k !== '' && !keys.includes(k)) keys.push(k);
    };
    add(s.protocol);
    for (const k of Array.isArray(s.rules) ? s.rules : []) {
      if (seatRulesIsProtocol(k) && k !== s.protocol && k !== commitKey) continue;
      add(k);
    }
    return keys;
  }
  const role = seatRoleOf(s);
  const own = seatRulesOwnProtocol(table, role, s.enters);
  const oldCommit = s.writes && table && table.capabilities ? table.capabilities.commit : null;
  const keys = [];
  const add = (k) => {
    if (typeof k === 'string' && k !== '' && !keys.includes(k)) keys.push(k);
  };
  add(own);
  for (const k of Array.isArray(s.rules) ? s.rules : []) {
    if (seatRulesIsProtocol(k) && k !== own && k !== oldCommit) continue;
    add(k);
  }
  return keys;
}
// @seat-rules-shared-end
