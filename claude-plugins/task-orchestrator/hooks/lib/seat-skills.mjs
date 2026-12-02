// Seat skills and seat identity: one resolver for the skills a seat invokes and for which seat a caller plays,
// shared by the run planner and the hooks. Pure; never throws.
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
