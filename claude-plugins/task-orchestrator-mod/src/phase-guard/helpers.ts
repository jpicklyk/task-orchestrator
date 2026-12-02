// Pure helpers of the phase guard, copied as TS from the TO command hooks (decision D1: the mod cannot
// import the .mjs hooks, which pull in fs/os/path at module top). Each helper names its source; keep
// the constants and semantics equal to the originals. No `$`, no I/O.
import type { ToEnvelope } from '../shared/to-client.ts'

// ── lib/seat-skills.mjs ────────────────────────────────────────────────────────────────────

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A served seat entry (`seats` of a context view or a schema read). */
export interface ServedSeat {
  name: string
  phase?: string
  enters?: boolean
}

const namedSeats = (list: unknown): ServedSeat[] => (Array.isArray(list) ? list.filter((s): s is ServedSeat => isObj(s) && typeof s.name === 'string' && s.name !== '') : [])

/**
 * Source: lib/seat-skills.mjs `seatNameFor`, the subagent branch (decision 0024: served facts only, never a list of
 * known seat names): the served `callerSeat`, else the agent type's last segment when it names one of `seats`; null
 * otherwise.
 */
export function seatNameFor(opts: { callerSeat?: unknown; agentType?: unknown; seats?: unknown }): string | null {
  const { callerSeat, agentType, seats } = opts
  if (typeof callerSeat === 'string' && callerSeat.trim() !== '') return callerSeat
  if (typeof agentType === 'string' && agentType) {
    const last = agentType.split(':').pop()
    if (namedSeats(seats).some(s => s.name === last)) return last as string
  }

  return null
}

// ── phase-guard-record.mjs ─────────────────────────────────────────────────────────────────

/** Source: phase-guard-record.mjs MAX_ITEMS_PER_AGENT. */
export const MAX_ITEMS_PER_AGENT = 50
/** Source: phase-guard.mjs MAX_BLOCKS_PER_AGENT. */
export const MAX_BLOCKS_PER_AGENT = 2

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Source: phase-guard-record.mjs `isFullUuid`. */
export function isFullUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value)
}

/** Source: phase-guard-record.mjs MAX_UNRESOLVED_READS. */
export const MAX_UNRESOLVED_READS = 5

/**
 * Source: phase-guard-record.mjs `extractRecordableItemIds` / `extractEnteredRoles`. The items an `advance`
 * envelope entered, with the role entered, in result order: every element of `data.results` that is `ok: true`
 * with a full-UUID `itemId` and a string `newRole`. A batch that partly failed still counts; `gate_blocked` and
 * every other failure record nothing (a `gate_blocked` means a note is missing, and its `detail.role` is the role
 * before the transition, not one the seat entered).
 */
export function recordableEntries(env: ToEnvelope | null): { itemId: string; role: string }[] {
  const data = env !== null && isObj(env.data) ? env.data : {}
  const results = Array.isArray(data.results) ? data.results : []
  const out: { itemId: string; role: string }[] = []
  for (const r of results) {
    if (isObj(r) && r.ok === true && isFullUuid(r.itemId) && typeof r.newRole === 'string' && r.newRole) out.push({ itemId: r.itemId, role: r.newRole })
  }

  return out
}

/**
 * Source: phase-guard-record.mjs `contextSeatOf`. For one item-mode context view: `seat` is the caller's seat when
 * it is a seat of the item's current phase (`callerSeat`, else the view's current-phase `seats` named by the agent
 * type's last segment), else null; `declared` is true when the caller is a seat of the item at all (`seat` is set,
 * or a `schema` entry's `seat` other than the orchestrator equals that last segment).
 */
export function contextSeatOf(opts: { callerSeat?: unknown; agentType?: unknown; seats?: unknown; schema?: unknown }): { seat: string | null; declared: boolean } {
  const seat = seatNameFor(opts)
  if (seat) return { seat, declared: true }
  const last = typeof opts.agentType === 'string' && opts.agentType ? (opts.agentType.split(':').pop() as string) : ''
  const noteSeats = Array.isArray(opts.schema) ? opts.schema.map(e => (isObj(e) ? e.seat : undefined)).filter((n): n is string => typeof n === 'string' && n !== '' && n !== 'orchestrator') : []

  return { seat: null, declared: last !== '' && noteSeats.includes(last) }
}

/** Source: phase-guard-record.mjs `seatAwareView`: the view serves current-phase `seats`, or a `schema` entry carries `seat`. */
export function seatAwareView(data: unknown): boolean {
  if (!isObj(data)) return false
  if (Array.isArray(data.seats) && data.seats.length > 0) return true

  return Array.isArray(data.schema) && data.schema.some(e => isObj(e) && Object.prototype.hasOwnProperty.call(e, 'seat'))
}

// ── phase-guard.mjs ────────────────────────────────────────────────────────────────────────

export const BLOCKING_ROLES: ReadonlySet<string> = new Set(['work', 'review'])

/** The gate in the shape phase-guard.mjs reads; the mod builds it from `items_read` select `context`. */
export interface Gate {
  itemId: string
  title: string
  role: string
  gateStatus: { canAdvance?: boolean; missing?: unknown[]; missingBySeat?: unknown; violations?: any[] }
  /** The current phase's declared seats. */
  seats?: unknown
  /** Keys-only note entries, with their declared `seat` on a seat-aware schema. */
  schema?: unknown
  skillPointer?: string
  guidanceKey?: string
}

/** An item's served schema (`items_read` select `schema`): every phase's declared `seats` and the `notes` with their owners. */
export interface ServedSchema {
  seats: ServedSeat[]
  notes: { key?: string; owningSeat?: string | null; seat?: string | null }[]
}

/** Source: phase-guard.mjs `fetchSchema`'s shape check: kept only with non-empty `seats` and a `notes` array. */
export function servedSchemaOf(data: unknown): ServedSchema | null {
  return isObj(data) && Array.isArray(data.seats) && data.seats.length > 0 && Array.isArray(data.notes) ? (data as unknown as ServedSchema) : null
}

/** Source: phase-guard.mjs `servedOwnerOf`: a note's served owner (`owningSeat`, else its declared `seat`), or null. */
function servedOwnerOf(schema: ServedSchema, key: string): string | null {
  const n = schema.notes.find(e => isObj(e) && e.key === key)
  if (!n) return null
  if (typeof n.owningSeat === 'string') return n.owningSeat

  return typeof n.seat === 'string' ? n.seat : null
}

/** Source: phase-guard.mjs `mayBlock`: a work or review gate with a missing note or a refused advance. */
export function mayBlock(gate: Gate | null): boolean {
  if (!gate || !BLOCKING_ROLES.has(gate.role)) return false
  const missing = gate.gateStatus?.missing

  return (Array.isArray(missing) && missing.length > 0) || gate.gateStatus?.canAdvance === false
}

/**
 * Adapts an `items_read` `context` item-mode payload to the gate shape, KEYED BY `itemId` (the recorded
 * full id): the payload's `item.id` is an 8-hex short id and is never used as the key. Null when the
 * payload has no item.
 */
export function gateFromContext(ctx: any, itemId: string): Gate | null {
  const item = ctx?.item
  if (!item || typeof item !== 'object') return null
  const gs = ctx.gateStatus ?? {}

  return {
    itemId,
    title: String(item.title ?? ''),
    role: String(item.role ?? ''),
    gateStatus: { canAdvance: gs.canAdvance, missing: gs.missing, missingBySeat: gs.missingBySeat, violations: gs.violations },
    seats: ctx.seats,
    schema: ctx.schema,
    skillPointer: ctx.skillPointer ?? gs.skillPointer ?? undefined,
    guidanceKey: ctx.guidanceKey ?? gs.guidanceKey ?? undefined,
  }
}

/** Source: phase-guard.mjs `missingKey`. */
function missingKey(entry: any): string | undefined {
  return typeof entry === 'string' ? entry : entry?.key
}

export interface Blocker {
  gate: Gate
  missing: string[]
  hintValid: boolean
  violationBlockers: any[]
}

/** Source: phase-guard.mjs `formatViolation`. */
function formatViolation(v: any): string {
  return `${v.key} (${v.constraint})`
}

/** Source: phase-guard.mjs `buildReason`, with the 4.0 call shape in its closing instruction. */
export function buildReason(blockers: Blocker[]): string {
  const parts = blockers.map(({ gate, missing, hintValid, violationBlockers }) => {
    const uuid8 = gate.itemId.slice(0, 8)
    const hint = !hintValid ? '' : gate.skillPointer ? ` Invoke the ${gate.skillPointer} skill for guidance.` : gate.guidanceKey ? ` See guidance: ${gate.guidanceKey}.` : ''
    const segments: string[] = []
    if (missing.length > 0) segments.push(`required notes still missing: ${missing.join(', ')}`)
    if (violationBlockers.length > 0) {
      segments.push(`independence-attestation violations blocking this transition: ${violationBlockers.map(formatViolation).join(', ')}`)
    }

    return `Item ${uuid8} "${gate.title}" is in ${gate.role} with ${segments.join(' and ')}.${hint}`
  })

  return `${parts.join(' ')} Fill them via notes_write (op "upsert") before returning. If something blocks you, say what blocks you and stop.`
}

/**
 * Source: the per-gate loop of phase-guard.mjs `main`. The blocker for one gate, or null when the gate
 * does not block (a gate that could not be read is the caller's null and never reaches here).
 *
 * The stopping seat comes from served facts only (decision 0024). With the item's served schema, a declared seat the
 * agent type names (any phase) blocks only in its own phase and only on the notes the schema says it owns. Without
 * it, the context view decides: its current-phase `seats` name the seat, and a seat the view's `schema` declares only
 * for another phase never blocks. Then `missingBySeat[seat]` when the view serves buckets and names the seat, else the
 * flat `missing` list less each note another declared seat of the phase owns. An agent type naming no seat of the
 * item keeps the role-agnostic fallback.
 */
export function blockerFor(gate: Gate, enteredRoles: Record<string, string>, agentType: string | undefined, served: ServedSchema | null = null): Blocker | null {
  const enteredRole = enteredRoles[gate.itemId]
  if (enteredRole && gate.role !== enteredRole) return null
  if (!BLOCKING_ROLES.has(gate.role)) return null
  const declared = served ? seatNameFor({ agentType, seats: served.seats }) : null
  if (declared && served && !served.seats.some(x => x.name === declared && x.phase === gate.role)) return null
  const identity = declared ? { seat: declared, declared: true } : contextSeatOf({ agentType, seats: gate.seats, schema: gate.schema })
  const seat = identity.seat
  if (identity.declared && !seat) return null
  const rawMissing = Array.isArray(gate.gateStatus?.missing) ? gate.gateStatus.missing : []
  const normalizedMissing = rawMissing.map(missingKey).filter(Boolean) as string[]
  const buckets = gate.gateStatus?.missingBySeat
  const currentSeats = namedSeats(gate.seats)
  const bucketMode = isObj(buckets) && seat !== null && currentSeats.some(s => s.name === seat) && (buckets[seat] === undefined || Array.isArray(buckets[seat]))
  const declaredNames = currentSeats.map(s => s.name)
  const ownerOf = (key: string): string | null => {
    const n = Array.isArray(gate.schema) ? gate.schema.find(e => isObj(e) && e.key === key) : null
    if (!isObj(n)) return null
    if (typeof n.owningSeat === 'string') return n.owningSeat

    return typeof n.seat === 'string' ? n.seat : null
  }
  const othersNote = (key: string): boolean => {
    const owner = ownerOf(key)

    return seat !== null && owner !== null && owner !== seat && owner !== 'orchestrator' && declaredNames.includes(owner)
  }
  let missing: string[]
  if (bucketMode) missing = (((buckets as Obj)[seat as string] as unknown[] | undefined) ?? []).map(missingKey).filter((k): k is string => Boolean(k))
  else if (declared && served) missing = normalizedMissing.filter(key => servedOwnerOf(served, key) === declared)
  else missing = normalizedMissing.filter(key => !othersNote(key))

  const rawViolations = Array.isArray(gate.gateStatus?.violations) ? gate.gateStatus.violations : null
  const violationBlockers =
    rawViolations && rawMissing.length === 0 && gate.gateStatus?.canAdvance === false
      ? rawViolations.filter(v => v && v.waived !== true && (!seat || v.seat === seat))
      : []

  if (missing.length === 0 && violationBlockers.length === 0) return null
  const hintValid = missing.length > 0 && missing[0] === normalizedMissing[0]

  return { gate, missing, hintValid, violationBlockers }
}
