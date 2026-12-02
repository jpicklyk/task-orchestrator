// Seat skills, seat identity and seat dispatch: one resolver each for the skills a seat invokes, for which seat a
// caller plays and for a seat's agent, model and effort, shared by the run planner and the hooks. Pure; never throws.
//
// Skills: a seat's declared `skills` list (a plain array) is used as is; a seat that declares none is bound to none.
// The plugin keeps no defaults by seat name (decision 0024).
//
// Identity (decision 0024), from served facts only, never from a list of known seat names:
//   1. the caller's served `callerSeat`;
//   2. else the seat whose name equals the agent type's last segment, among the item's declared seat names (its
//      served `seats`), or the server's `defaultSeats` names for a seat-less item;
//   3. else, in the main session only, the seat that enters the item's phase, else that phase's one seat.
// A fix-cycle seat `<seat>-a<n>` resolves to its base seat's entry (seatEntryFor).

export const SEAT_SKILLS_FEATURE = 'seatSkills';

const FIX_CYCLE_RE = /-a[1-9][0-9]*$/;

function isPlain(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function cleanList(list) {
  const out = [];
  for (const s of Array.isArray(list) ? list : []) {
    if (typeof s === 'string' && s.trim() !== '' && !out.includes(s)) out.push(s);
  }
  return out;
}

/** seatSkillsFor(declared) -> string[]: the declared list, cleaned and deduped with order kept; [] when not an array. */
export function seatSkillsFor(declared) {
  return cleanList(declared);
}

/** baseSeatName(seat) -> the seat name with a fix-cycle `-a<n>` suffix removed. */
export function baseSeatName(seat) {
  return typeof seat === 'string' ? seat.replace(FIX_CYCLE_RE, '') : seat;
}

const namedSeats = (list) => (Array.isArray(list) ? list.filter((s) => isPlain(s) && typeof s.name === 'string' && s.name) : []);

/**
 * identitySeats({seats, defaultSeats}) -> the seats identity reads: the served `seats` when any is declared, else the
 * served `defaultSeats` (a seat-less or schema-free item).
 */
export function identitySeats({ seats, defaultSeats } = {}) {
  const declared = namedSeats(seats);
  return declared.length > 0 ? declared : namedSeats(defaultSeats);
}

/**
 * seatEntryFor(seatList, seat, phase) -> the entry for a seat name (a fix-cycle name reads its base seat's entry when
 * no entry carries the full name), preferring the one of `phase`; null when none.
 */
export function seatEntryFor(seatList, seat, phase) {
  if (typeof seat !== 'string' || !seat) return null;
  const list = namedSeats(seatList);
  let named = list.filter((s) => s.name === seat);
  if (named.length === 0) named = list.filter((s) => s.name === baseSeatName(seat));
  return named.find((s) => s.phase === phase) || named[0] || null;
}

/**
 * phaseEntrySeat(seatList, phase) -> the name of the seat that enters `phase` (enters: true), else the phase's only
 * seat (the orchestrator excluded) when exactly one is listed for it, else null.
 */
export function phaseEntrySeat(seatList, phase) {
  const inPhase = namedSeats(seatList).filter((s) => s.phase === phase && s.name !== 'orchestrator');
  const entering = inPhase.find((s) => s.enters === true);
  if (entering) return entering.name;
  return inPhase.length === 1 ? inPhase[0].name : null;
}

/**
 * seatNameFor({callerSeat, agentType, phase, seats, defaultSeats, mainSession}) -> the seat a caller plays, or null.
 * callerSeat first; else the agent type's last segment when it names a seat of identitySeats; else, with
 * mainSession true, phaseEntrySeat over identitySeats. Null options act as {}.
 */
export function seatNameFor(opts) {
  const { callerSeat, agentType, phase, seats, defaultSeats, mainSession } = opts ?? {};
  if (typeof callerSeat === 'string' && callerSeat.trim() !== '') return callerSeat;
  const list = identitySeats({ seats, defaultSeats });
  if (typeof agentType === 'string' && agentType) {
    const last = agentType.split(':').pop();
    if (list.some((s) => s.name === last)) return last;
  }
  if (mainSession === true) return phaseEntrySeat(list, phase);
  return null;
}

/**
 * resolveSeatSkills({seats, defaultSeats, callerSeat, agentType, phase, mainSession}) -> {seat, entry, skills}
 * The seat (seatNameFor), its entry (seatEntryFor over identitySeats) and the entry's declared skills ([] for a
 * default seat, which carries none, or for a seat with no entry).
 */
export function resolveSeatSkills(input) {
  const { seats, defaultSeats, callerSeat, agentType, phase, mainSession } = input ?? {};
  const seat = seatNameFor({ callerSeat, agentType, phase, seats, defaultSeats, mainSession });
  if (!seat) return { seat: null, entry: null, skills: [] };
  const entry = seatEntryFor(identitySeats({ seats, defaultSeats }), seat, phase);
  return { seat, entry, skills: seatSkillsFor(entry ? entry.skills : undefined) };
}

const DISPATCH_FIELDS = ['agent', 'model', 'effort'];

/**
 * resolveSeatDispatch(schema, seat, phase, {enters, implicitOwner, base}) -> {agent|null, model|null, effort|null}
 * Field by field (decision 0024): the seat's own entry (`schema.seats`, the entry of that name and phase, a fix-cycle
 * name reading its base seat's) is the base, else `base` when given (the inserted extractor's class); then the
 * trait's phase dispatch (`dispatch[phase]`, for the seat that enters the phase or an implicit owner) overrides it;
 * then the served per-seat override (`dispatchBySeat[phase][seat]`, else its base seat's for `<seat>-a<n>`). An override field that is null or absent
 * leaves the value below it in place. Nothing falls back to a class chosen by the seat's name or phase: a field no
 * layer sets is null, and the run planner refuses a seat whose model or effort is null.
 */
export function resolveSeatDispatch(schema, seat, phase, entryInfo = {}) {
  const { enters, implicitOwner, base } = entryInfo || {};
  const seats = (schema && Array.isArray(schema.seats) ? schema.seats : []).filter((x) => x && typeof x === 'object');
  const entry = seats.find((x) => x.name === seat && x.phase === phase)
    || seats.find((x) => x.name === baseSeatName(seat) && x.phase === phase)
    || null;
  const phaseBySeat = (schema && schema.dispatchBySeat && schema.dispatchBySeat[phase]) || {};
  // A fix-cycle seat `<seat>-a<n>` takes its base seat's per-seat override when it has none of its own.
  const bySeat = phaseBySeat[seat] || phaseBySeat[baseSeatName(seat)] || {};
  const eligibleForPhase = !!(enters || implicitOwner);
  const byPhase = eligibleForPhase ? ((schema && schema.dispatch && schema.dispatch[phase]) || {}) : {};
  const layers = [entry || (base && typeof base === 'object' ? base : {}), byPhase, bySeat];
  const result = {};
  for (const f of DISPATCH_FIELDS) {
    let v = null;
    for (const layer of layers) if (layer && layer[f] != null) v = layer[f];
    result[f] = v;
  }
  return result;
}
