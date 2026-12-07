// Note purpose (0015): which note key does a mechanism's job. A schema note entry may declare `purpose`; a
// consumer finds the note by it. For one release a consumer falls back to today's key when no note carries the
// purpose, and reports that it did (fallbackLine). Pure, imports nothing, never throws.

/** The closed vocabulary, in the server's NotePurpose order. */
export const NOTE_PURPOSES = Object.freeze([
  'closure-record',
  'dispatch-provenance',
  'findings-register',
  'finding-dispositions',
  'fix-cycle-rulings',
  'test-plan',
  'carry-in-dispositions',
  'run-pointer',
  'ship-record',
  'goal',
  'finding',
  'ruling'
]);

/** The key each mechanism purpose was read under before purposes existed (the one-release fallback). */
export const LEGACY_PURPOSE_KEYS = Object.freeze({
  'closure-record': 'session-tracking',
  'dispatch-provenance': 'delegation-metadata',
  'findings-register': 'review-checklist',
  'finding-dispositions': 'orchestrator-confirmation',
  'fix-cycle-rulings': 'amendments',
  'test-plan': 'test-plan',
  'carry-in-dispositions': 'carry-in-dispositions',
  'run-pointer': 'run-pointers'
});

/** The orchestrator's late carry-in record, declared in no schema until the config change lands. */
export const LEGACY_LATE_CARRY_IN_RECORD = 'orchestrator-carry-in-dispositions';

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const noteList = (notes) => (Array.isArray(notes) ? notes.filter((n) => isPlain(n) && typeof n.key === 'string') : []);

/** The seat that owns a served note entry: `owningSeat` when a string, else `seat`, else null. */
export function noteOwner(n) {
  if (!isPlain(n)) return null;
  if (typeof n.owningSeat === 'string') return n.owningSeat;
  if (typeof n.seat === 'string') return n.seat;
  return null;
}

/**
 * Resolve every mechanism purpose over a schema's note entries (served order). Per purpose, the first note with
 * that `purpose` (for carry-in-dispositions, one not owned by the orchestrator); else the legacy key when a note
 * of that key is declared with no `purpose`, listed in `fallbacks`; else absent. `lateCarryInRecord` is the first
 * carry-in-dispositions note the orchestrator owns, else the legacy late key (unreported).
 * Returns {keys, lateCarryInRecord, fallbacks: [{purpose, key}]}.
 */
export function resolveNotePurposes(notes) {
  const list = noteList(notes);
  const keys = {};
  const fallbacks = [];
  for (const purpose of Object.keys(LEGACY_PURPOSE_KEYS)) {
    const marked = list.find((n) => n.purpose === purpose && (purpose !== 'carry-in-dispositions' || noteOwner(n) !== 'orchestrator'));
    if (marked) { keys[purpose] = marked.key; continue; }
    const legacy = LEGACY_PURPOSE_KEYS[purpose];
    if (list.some((n) => n.key === legacy && (n.purpose === undefined || n.purpose === null || n.purpose === ''))) {
      keys[purpose] = legacy;
      fallbacks.push({ purpose, key: legacy });
    }
  }
  const late = list.find((n) => n.purpose === 'carry-in-dispositions' && noteOwner(n) === 'orchestrator');
  return { keys, lateCarryInRecord: late ? late.key : LEGACY_LATE_CARRY_IN_RECORD, fallbacks };
}

/** The key for a purpose from a resolved map; without an entry (a hand-built or older plan) today's key; else null. */
export function purposeKey(map, purpose) {
  if (isPlain(map) && typeof map[purpose] === 'string') return map[purpose];
  return LEGACY_PURPOSE_KEYS[purpose] || null;
}

/** Every carry-in-dispositions note key (any owner) plus the legacy record key, distinct. */
export function carryInRecordKeys(notes) {
  const out = [];
  for (const n of noteList(notes)) if (n.purpose === 'carry-in-dispositions' && !out.includes(n.key)) out.push(n.key);
  const legacy = LEGACY_PURPOSE_KEYS['carry-in-dispositions'];
  if (!out.includes(legacy)) out.push(legacy);
  return out;
}

/** The one report line for a type's fallbacks (the type only; run friction is size-bound), '' without any. */
export function fallbackLine(type, fallbacks) {
  return Array.isArray(fallbacks) && fallbacks.length > 0 ? `note purpose fallback: ${type}` : '';
}
