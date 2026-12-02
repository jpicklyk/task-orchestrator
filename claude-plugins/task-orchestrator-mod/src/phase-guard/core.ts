// The phase guard's logic over a `GuardIo`, so it runs in the test's own realm without `$`.
// index.ts is the only file here that touches `$` (the validator follows `$` only into functions of
// the same file); it builds a GuardIo from `$` and calls these.
import type { PhaseGuardEntry } from '../../types'
import { envelopeOf } from '../shared/to-client.ts'
import {
  MAX_BLOCKS_PER_AGENT,
  MAX_ITEMS_PER_AGENT,
  MAX_UNRESOLVED_READS,
  blockerFor,
  buildReason,
  contextSeatOf,
  gateFromContext,
  isFullUuid,
  mayBlock,
  recordableEntries,
  seatAwareView,
  seatNameFor,
  servedSchemaOf,
} from './helpers.ts'
import type { Blocker, ServedSchema } from './helpers.ts'

export interface GuardIo {
  getEntry(agentId: string): Promise<PhaseGuardEntry>
  setEntry(agentId: string, entry: PhaseGuardEntry): Promise<void>
  /** A TO read tool's envelope `data`; throws on an error envelope or none. */
  callTo(tool: string, args: Record<string, unknown>): Promise<unknown>
  /** True in a headless ralph iteration (TASK_ORCHESTRATOR_MODE=headless-iteration). */
  isHeadless(): Promise<boolean>
}

export const EMPTY_ENTRY: PhaseGuardEntry = { items: [], blocks: 0, enteredRoles: {} }

/**
 * Normalizes whatever state held into a PhaseGuardEntry (an old or malformed value degrades to empty). The optional
 * fields are kept only when valid: `contextReadSeen` only when `true`, `unresolvedReads` as full UUIDs,
 * `unresolvedOverflow` only when `true`, `conditionalItem` only as a full UUID.
 */
export function normalizeEntry(value: unknown): PhaseGuardEntry {
  const v = value as Partial<PhaseGuardEntry> | null | undefined
  if (!v || typeof v !== 'object') return { items: [], blocks: 0, enteredRoles: {} }
  const roles = v.enteredRoles && typeof v.enteredRoles === 'object' && !Array.isArray(v.enteredRoles) ? v.enteredRoles : {}
  const entry: PhaseGuardEntry = { items: Array.isArray(v.items) ? v.items : [], blocks: Number.isInteger(v.blocks) ? (v.blocks as number) : 0, enteredRoles: roles }
  if (v.contextReadSeen === true) entry.contextReadSeen = true
  const reads = Array.isArray(v.unresolvedReads) ? v.unresolvedReads.filter(isFullUuid) : []
  if (reads.length > 0) entry.unresolvedReads = reads
  if (v.unresolvedOverflow === true) entry.unresolvedOverflow = true
  if (isFullUuid(v.conditionalItem)) entry.conditionalItem = v.conditionalItem

  return entry
}

export interface PostToolUseLike {
  agent_id?: string
  agent_type?: string
  tool_input?: unknown
  tool_response?: unknown
}

/** A non-empty top-level `seatToken`: a run seat's call, which the run itself supervises. */
function hasSeatToken(toolInput: unknown): boolean {
  const token = toolInput !== null && typeof toolInput === 'object' ? (toolInput as { seatToken?: unknown }).seatToken : undefined

  return typeof token === 'string' && token.length > 0
}

/**
 * Port of phase-guard-record.mjs `main` for an `advance` call: records, for a subagent, the items whose
 * transition entered a phase, with the role entered. A call made under a seat token records nothing, nor
 * does a 3.x payload. An advance that enters the conditional item makes its record certain. Returns true
 * when something was written.
 * Edge (accepted, D3): if this throws, the caller forwards without the flag and the command hook may
 * write a marker file that the mod's SubagentStop never reads, so phase-guard.mjs is suppressed for
 * that agent - a rare fail-open.
 */
export async function recordAdvance(io: GuardIo, e: PostToolUseLike): Promise<boolean> {
  if (await io.isHeadless()) return false
  if (!e.agent_id) return false
  if (hasSeatToken(e.tool_input)) return false

  const recorded = recordableEntries(envelopeOf(e.tool_response))
  if (recorded.length === 0) return false
  const newItems = recorded.map(r => r.itemId)
  const newRoles: Record<string, string> = {}
  for (const r of recorded) if (r.role) newRoles[r.itemId] = r.role

  const entry = await io.getEntry(e.agent_id)
  const merged = [...new Set([...entry.items, ...newItems])]
  const items = merged.length > MAX_ITEMS_PER_AGENT ? merged.slice(merged.length - MAX_ITEMS_PER_AGENT) : merged
  const mergedRoles = { ...entry.enteredRoles, ...newRoles }
  const enteredRoles: Record<string, string> = {}
  for (const id of items) {
    if (mergedRoles[id]) enteredRoles[id] = mergedRoles[id] as string
  }
  const next: PhaseGuardEntry = { ...entry, items, enteredRoles }
  if (next.conditionalItem && newItems.includes(next.conditionalItem)) delete next.conditionalItem
  await io.setEntry(e.agent_id, next)

  return true
}

/**
 * Port of phase-guard-record.mjs `recordContextRead`: a seat already in its phase sends no `start`, so its first ok
 * item-mode context read (`items_read` select `context`, full-UUID `itemId`) is recorded instead, when the view names
 * the caller a seat of the item's current phase (`contextSeatOf`) and nothing is recorded yet; the key is the
 * requested id. Only the first read of an item the caller is a seat of counts (`contextReadSeen`).
 *
 * A read the view cannot settle (the caller is no seat it names, the view is seat-aware, the agent type is non-empty,
 * nothing is recorded and the first read is unspent) is kept in `unresolvedReads` (deduped, capped at
 * MAX_UNRESOLVED_READS, then `unresolvedOverflow`); an item a later read records while reads are kept becomes the
 * `conditionalItem`, which checkStop settles. Returns true when something was written.
 */
export async function recordContextRead(io: GuardIo, e: PostToolUseLike): Promise<boolean> {
  if (await io.isHeadless()) return false
  if (!e.agent_id) return false
  if (hasSeatToken(e.tool_input)) return false
  const input = e.tool_input !== null && typeof e.tool_input === 'object' ? (e.tool_input as { select?: unknown; itemId?: unknown }) : {}
  if (input.select !== 'context' || !isFullUuid(input.itemId)) return false
  const env = envelopeOf(e.tool_response)
  if (env === null || env.ok !== true) return false
  const data = (env.data !== null && typeof env.data === 'object' ? env.data : {}) as { callerSeat?: unknown; seats?: unknown; schema?: unknown; item?: { role?: unknown } }
  const identity = contextSeatOf({ callerSeat: data.callerSeat, agentType: e.agent_type, seats: data.seats, schema: data.schema })
  const entry = await io.getEntry(e.agent_id)
  if (entry.contextReadSeen) return false

  if (!identity.declared) {
    if (typeof e.agent_type !== 'string' || e.agent_type === '' || !seatAwareView(data) || entry.items.length > 0) return false
    const reads = entry.unresolvedReads ?? []
    if (reads.includes(input.itemId)) return false
    if (reads.length >= MAX_UNRESOLVED_READS) {
      if (entry.unresolvedOverflow) return false
      await io.setEntry(e.agent_id, { ...entry, unresolvedOverflow: true })

      return true
    }
    await io.setEntry(e.agent_id, { ...entry, unresolvedReads: [...reads, input.itemId] })

    return true
  }

  const role = data.item?.role
  // The view's `seats` are the current phase's: a seat named among them owns the role the item is in.
  const record = entry.items.length === 0 && typeof role === 'string' && identity.seat !== null
  const next: PhaseGuardEntry = { ...entry, contextReadSeen: true }
  if (record) {
    next.items = [input.itemId]
    next.enteredRoles = { ...entry.enteredRoles, [input.itemId]: role as string }
    if ((entry.unresolvedReads ?? []).length > 0 || entry.unresolvedOverflow) next.conditionalItem = input.itemId
  }
  await io.setEntry(e.agent_id, next)

  return true
}

export interface SubagentStopLike {
  agent_id?: string
  agent_type?: string
}

/**
 * Port of phase-guard.mjs `main`: the block reason for a stopping subagent, or null to let it stop.
 * The gate of each recorded item comes from `items_read` select `context` (D2), keyed by the recorded
 * id; an item whose read fails does not block. A workflow subagent is supervised by its workflow and
 * never blocked. For a gate that could block a named agent type, the item's served schema (`items_read`
 * select `schema`) decides which seat is stopping and which notes it owns (blockerFor).
 *
 * A `conditionalItem` whose gate could block is settled first: the served schema of each unresolved read is
 * read, and when one declares a seat the agent type names (or a read fails, or the list overflowed) that item
 * was not the seat's first read and never blocks.
 */
export async function checkStop(io: GuardIo, e: SubagentStopLike): Promise<string | null> {
  if (e.agent_type === 'workflow-subagent') return null
  if (await io.isHeadless()) return null
  if (!e.agent_id) return null

  const entry = await io.getEntry(e.agent_id)
  if (entry.items.length === 0) return null

  if (entry.blocks >= MAX_BLOCKS_PER_AGENT) {
    await io.setEntry(e.agent_id, { items: [], blocks: 0, enteredRoles: {} })

    return null
  }

  const gates = await Promise.all(
    entry.items.map(async itemId => {
      try {
        return gateFromContext(await io.callTo('items_read', { select: 'context', itemId }), itemId)
      } catch {
        return null
      }
    }),
  )

  const schemaOf = async (itemId: string): Promise<ServedSchema | null> => {
    try {
      return servedSchemaOf(await io.callTo('items_read', { select: 'schema', itemId }))
    } catch {
      return null
    }
  }
  const agentType = typeof e.agent_type === 'string' ? e.agent_type : ''
  const schemaIds = agentType ? gates.filter(mayBlock).map(g => (g as NonNullable<typeof g>).itemId) : []

  // Settle a conditional read record, only when its gate could block; its kept items' schemas are read in the same
  // round as the gates' schemas.
  const conditional = entry.conditionalItem && entry.items.includes(entry.conditionalItem) ? entry.conditionalItem : null
  const conditionalGate = conditional ? (gates.find(g => g && g.itemId === conditional) ?? null) : null
  const settled = conditional !== null && mayBlock(conditionalGate)
  const keptIds = settled && !entry.unresolvedOverflow && agentType ? (entry.unresolvedReads ?? []) : []
  const fetched = await Promise.all([...schemaIds, ...keptIds].map(schemaOf))
  const schemaByItem = new Map(schemaIds.map((itemId, i) => [itemId, fetched[i] ?? null]))
  const kept = fetched.slice(schemaIds.length)
  let dropped: string | null = null
  if (settled && (keptIds.length === 0 || kept.some(s => s === null || seatNameFor({ agentType, seats: s.seats }) !== null))) dropped = conditional

  const blockers: Blocker[] = []
  for (const gate of gates) {
    if (!gate || gate.itemId === dropped) continue
    const blocker = blockerFor(gate, entry.enteredRoles, e.agent_type, schemaByItem.get(gate.itemId) ?? null)
    if (blocker) blockers.push(blocker)
  }

  if (blockers.length === 0) {
    await io.setEntry(e.agent_id, { items: [], blocks: 0, enteredRoles: {} })

    return null
  }

  const next: PhaseGuardEntry = { ...entry, items: entry.items.filter(id => id !== dropped), blocks: entry.blocks + 1, enteredRoles: { ...entry.enteredRoles } }
  if (dropped) delete next.enteredRoles[dropped]
  if (settled) {
    delete next.unresolvedReads
    delete next.unresolvedOverflow
    delete next.conditionalItem
  }
  await io.setEntry(e.agent_id, next)

  return buildReason(blockers)
}
