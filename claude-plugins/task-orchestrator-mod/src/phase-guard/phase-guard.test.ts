// Phase guard on the 4.0 tool surface (item 5dbd8275, scenarios S5 and S6; AC3 of the frozen task-scope).
//
// The 3.x tests of this file are kept for the behaviour that survives (record on a subagent's advance,
// the two-block cap, the seat filter, the independence violations), with
// their fixtures moved to the 4.0 shapes: an advance answer is an envelope in `structuredContent`
// (`{ok, data: {results}}`, current/docs/api-reference.md "Response envelope" and "advance"), a gate read is
// `items_read` select `context` whose `item.id` is the 8-hex compact id (api-reference.md "items_read").
// Tests of the deleted behaviour (actor attribution, skill enforcement) are gone with it.
//
// Decision 0024 (port of PRs #870 and #872): the stopping seat is named from served facts (the context view's
// current-phase `seats`, the item's served schema), never from fixed implementer / reviewer / test-author names; a
// seat's first context read of an item already in its phase records it; reads the view cannot settle are kept and
// settled at stop.
import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import type { PhaseGuardEntry } from '../../types'
import { checkStop, normalizeEntry, recordAdvance, recordContextRead } from './core.ts'
import type { GuardIo } from './core.ts'
import { buildReason, seatNameFor } from './helpers.ts'

const ID = '26246238-681f-497d-ae4c-6dbafd2c1e12'
const ID2 = '11111111-2222-4333-8444-555555555555'
const TO = 'mcp__mcp-task-orchestrator__'

type World = {
  entries: Map<string, PhaseGuardEntry>
  contexts: Record<string, unknown>
  /** `items_read` select `schema` answers by item id; an absent id fails like not_found. */
  schemas: Record<string, unknown>
  headless: boolean
  calls: { tool: string; args: Record<string, unknown> }[]
}

function world(over: Partial<World> = {}): World {
  return { entries: new Map(), contexts: {}, schemas: {}, headless: false, calls: [], ...over }
}

function fakeIo(w: World): GuardIo {
  return {
    getEntry: async id => normalizeEntry(w.entries.get(id)),
    setEntry: async (id, entry) => void w.entries.set(id, entry),
    callTo: async (tool, args) => {
      w.calls.push({ tool, args })
      if (tool === 'items_read' && args.select === 'context') {
        const c = w.contexts[args.itemId as string]
        if (c === undefined || c instanceof Error) throw c ?? new Error('no such item')

        return c
      }
      if (tool === 'items_read' && args.select === 'schema') {
        const c = w.schemas[args.itemId as string]
        if (c === undefined) throw new Error('no such item')

        return c
      }
      throw new Error(`unexpected ${tool}`)
    },
    isHeadless: async () => w.headless,
  }
}

/** The data of `items_read` select `context` for one item; `item.id` is the 8-hex compact id. */
const ctx = (id: string, role: string, missing: unknown[], extra: Record<string, unknown> = {}) => ({
  item: { id: id.slice(0, 8), title: 'Phase guard', role },
  gateStatus: { canAdvance: missing.length === 0, missing, ...((extra.gateStatus as object) ?? {}) },
  ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'gateStatus')),
})

// Served seat facts of a typical seat-aware type: the context view's `seats` are the current phase's, its `schema`
// entries carry each note's declared `seat`; the schema read serves every phase's seats and each note's `owningSeat`.
const SEATS = [
  { name: 'planner', phase: 'queue' },
  { name: 'implementer', phase: 'work', enters: true },
  { name: 'test-author', phase: 'work' },
  { name: 'reviewer', phase: 'review' },
]
const NOTES = [
  { key: 'task-scope', role: 'queue', seat: 'planner' },
  { key: 'implementation-notes', role: 'work', seat: 'implementer' },
  { key: 'test-manifest', role: 'work', seat: 'test-author' },
  { key: 'session-tracking', role: 'work', seat: 'orchestrator' },
  { key: 'review-checklist', role: 'review', seat: 'reviewer' },
]
const seatsIn = (role: string) => SEATS.filter(x => x.phase === role)
const viewSchema = NOTES.map(n => ({ key: n.key, role: n.role, required: true, seat: n.seat }))
const servedSchema = { seats: SEATS, notes: NOTES.map(n => ({ key: n.key, role: n.role, owningSeat: n.seat })) }
/** A seat-aware context view: `ctx` plus the current phase's seats and the keys-only schema. */
const seatCtx = (id: string, role: string, missing: unknown[], extra: Record<string, unknown> = {}) => ctx(id, role, missing, { seats: seatsIn(role), schema: viewSchema, ...extra })

const entered$ = (itemId: string, newRole: string) => ({ ok: true, itemId, previousRole: 'queue', newRole, trigger: 'start' })
const gateBlocked$ = (itemId: string, role: string) => ({
  ok: false,
  error: { code: 'gate_blocked', kind: 'permanent', message: 'required notes missing', detail: { itemId, role, missing: [{ key: 'k', role }] } },
})
const failed$ = (code: string) => ({ ok: false, error: { code, kind: 'permanent', message: code } })

/** The tool_response of an `advance` call: the envelope in structuredContent. */
const advanceResponse = (results: unknown[]) => {
  const bad = results.filter(r => (r as { ok: boolean }).ok === false).length
  const summary = { ok: results.length - bad, failed: bad }
  if (bad === 0) return { structuredContent: { ok: true, data: { results, summary }, meta: { reqId: 'k7f3q9ab' } } }

  return {
    structuredContent: {
      ok: false,
      error: { code: 'partial_failure', kind: 'permanent', message: `${bad} of ${results.length} failed` },
      data: { results, summary },
      meta: { reqId: 'k7f3q9ab' },
    },
  }
}
const startOps = (...ids: string[]) => ({ ops: ids.map(itemId => ({ op: 'transition', itemId, trigger: 'start' })) })

// --- record ---------------------------------------------------------------------------

test('record: a subagent start is remembered with the entered role', async () => {
  const w = world()
  const wrote = await recordAdvance(fakeIo(w), {
    agent_id: 'a1',
    tool_input: startOps(ID),
    tool_response: advanceResponse([entered$(ID, 'work')]),
  })
  expect(wrote).toBe(true)
  expect(w.entries.get('a1')).toEqual({ items: [ID], blocks: 0, enteredRoles: { [ID]: 'work' } })
})

test('record: gate_blocked and every other failure record nothing', async () => {
  const w = world()
  const io = fakeIo(w)
  expect(await recordAdvance(io, { agent_id: 'a1', tool_input: startOps(ID), tool_response: advanceResponse([gateBlocked$(ID, 'work')]) })).toBe(false)
  expect(w.entries.size).toBe(0)
  // a partly failed batch still records its ok element
  await recordAdvance(io, { agent_id: 'a1', tool_input: startOps(ID, ID2), tool_response: advanceResponse([gateBlocked$(ID, 'work'), entered$(ID2, 'work')]) })
  expect(w.entries.get('a1')).toEqual({ items: [ID2], blocks: 0, enteredRoles: { [ID2]: 'work' } })
  const w2 = world()
  for (const code of ['not_claim_holder', 'resource_unavailable', 'dependency_unmet', 'not_found', 'invalid_transition']) {
    expect(
      await recordAdvance(fakeIo(w2), {
        agent_id: 'a1',
        tool_input: {},
        tool_response: advanceResponse([{ ok: false, error: { code, kind: 'permanent', message: code, detail: { itemId: ID, role: 'work' } } }]),
      }),
    ).toBe(false)
  }
  expect(w2.entries.size).toBe(0)
})

test('record: ignores the main loop, headless runs and a call made under a seat token', async () => {
  const w = world()
  const resp = advanceResponse([entered$(ID, 'work')])
  expect(await recordAdvance(fakeIo(w), { tool_input: startOps(ID), tool_response: resp })).toBe(false)
  expect(await recordAdvance(fakeIo(world({ headless: true })), { agent_id: 'a', tool_input: startOps(ID), tool_response: resp })).toBe(false)
  expect(await recordAdvance(fakeIo(w), { agent_id: 'a', tool_input: { ...startOps(ID), seatToken: 'seat-token-1' }, tool_response: resp })).toBe(false)
  expect(w.entries.size).toBe(0)
  // an empty seatToken is not a seat
  expect(await recordAdvance(fakeIo(w), { agent_id: 'a', tool_input: { ...startOps(ID), seatToken: '' }, tool_response: resp })).toBe(true)
  expect(w.entries.get('a')?.items).toEqual([ID])
})

test('record: caps items at 50 and prunes roles of dropped items', async () => {
  const w = world()
  const io = fakeIo(w)
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  for (let i = 0; i < 55; i++) {
    await recordAdvance(io, { agent_id: 'a', tool_input: {}, tool_response: advanceResponse([entered$(uuid(i), 'work')]) })
  }
  const entry = w.entries.get('a') as PhaseGuardEntry
  expect(entry.items).toHaveLength(50)
  expect(entry.items[0]).toBe(uuid(5))
  expect(Object.keys(entry.enteredRoles)).toHaveLength(50)
  expect(entry.enteredRoles[uuid(0)]).toBeUndefined()
})

// --- stop -----------------------------------------------------------------------------

const entered = (id = ID, role = 'work'): PhaseGuardEntry => ({ items: [id], blocks: 0, enteredRoles: { [id]: role } })
const STOP_TAIL = 'Fill them via notes_write (op "upsert") before returning. If something blocks you, say what blocks you and stop.'

test('stop: names uuid8, title, role, missing keys and the hint of the first key', async () => {
  const w = world({ contexts: { [ID]: { ...ctx(ID, 'work', ['implementation-notes', 'session-tracking']), skillPointer: 'spec-quality' } } })
  w.entries.set('a', entered())
  const reason = await checkStop(fakeIo(w), { agent_id: 'a', agent_type: 'task-orchestrator:implementer' })
  expect(reason).toBe(
    'Item 26246238 "Phase guard" is in work with required notes still missing: implementation-notes, session-tracking. ' +
      `Invoke the spec-quality skill for guidance. ${STOP_TAIL}`,
  )
  expect(w.entries.get('a')?.blocks).toBe(1)
  // the gate could block a named agent type, so the item's served schema is read once beside it
  expect(w.calls).toEqual([
    { tool: 'items_read', args: { select: 'context', itemId: ID } },
    { tool: 'items_read', args: { select: 'schema', itemId: ID } },
  ])
})

test('stop: blocks at most twice, then the entry is cleared', async () => {
  const w = world({ contexts: { [ID]: ctx(ID, 'work', ['implementation-notes']) } })
  w.entries.set('a', entered())
  const io = fakeIo(w)
  expect(await checkStop(io, { agent_id: 'a', agent_type: 'x:implementer' })).not.toBeNull()
  expect(await checkStop(io, { agent_id: 'a', agent_type: 'x:implementer' })).not.toBeNull()
  expect(await checkStop(io, { agent_id: 'a', agent_type: 'x:implementer' })).toBeNull()
  expect(w.entries.get('a')).toEqual({ items: [], blocks: 0, enteredRoles: {} })
})

test('stop: passing gate, unread item and unknown agent never block; a pass clears the entry', async () => {
  const w = world({ contexts: { [ID]: ctx(ID, 'work', []), [ID2]: new Error('boom') } })
  w.entries.set('a', { items: [ID, ID2], blocks: 1, enteredRoles: {} })
  expect(await checkStop(fakeIo(w), { agent_id: 'a', agent_type: 'x:implementer' })).toBeNull()
  expect(w.entries.get('a')?.items).toEqual([])
  expect(await checkStop(fakeIo(w), { agent_id: 'nobody' })).toBeNull()
  expect(await checkStop(fakeIo(w), {})).toBeNull()
})

test('stop: skips an item a later seat advanced past the entered role', async () => {
  const w = world({ contexts: { [ID]: ctx(ID, 'review', ['review-checklist']) } })
  w.entries.set('a', entered(ID, 'work'))
  expect(await checkStop(fakeIo(w), { agent_id: 'a', agent_type: 'x:implementer' })).toBeNull()
})

test('stop: the entered role is compared per full item id, so a context answering in short ids still decides', async () => {
  // The same agent entered ID in work and ID2 in review; each context names its item by the 8-hex id.
  const w = world({ contexts: { [ID]: ctx(ID, 'work', ['k1']), [ID2]: ctx(ID2, 'work', ['k2']) } })
  w.entries.set('a', { items: [ID, ID2], blocks: 0, enteredRoles: { [ID]: 'work', [ID2]: 'review' } })
  const reason = await checkStop(fakeIo(w), { agent_id: 'a', agent_type: 'x:implementer' })
  expect(reason).toContain('26246238')
  expect(reason).toContain('k1')
  expect(reason).not.toContain('k2')
})

test('stop: seat filter from served facts - a declared seat blocks only in its own phase; an undeclared type is role-agnostic', async () => {
  const mk = (role: string, { served = true, view = true } = {}) => {
    const w = world({ contexts: { [ID]: view ? seatCtx(ID, role, ['k']) : ctx(ID, role, ['k']) }, schemas: served ? { [ID]: servedSchema } : {} })
    w.entries.set('a', { items: [ID], blocks: 0, enteredRoles: {} })

    return w
  }
  expect(await checkStop(fakeIo(mk('review')), { agent_id: 'a', agent_type: 'task-orchestrator:implementer' })).toBeNull()
  expect(await checkStop(fakeIo(mk('work')), { agent_id: 'a', agent_type: 'reviewer' })).toBeNull()
  expect(await checkStop(fakeIo(mk('review')), { agent_id: 'a', agent_type: 'general-purpose' })).not.toBeNull()
  expect(await checkStop(fakeIo(mk('queue')), { agent_id: 'a' })).toBeNull()
  expect(await checkStop(fakeIo(mk('terminal')), { agent_id: 'a' })).toBeNull()
  // without the served schema the context view decides: a seat its schema declares for another phase never blocks
  expect(await checkStop(fakeIo(mk('work', { served: false })), { agent_id: 'a', agent_type: 'reviewer' })).toBeNull()
  // an agent type the item declares nowhere keeps the role-agnostic fallback, whatever its name
  expect(await checkStop(fakeIo(mk('review', { view: false, served: false })), { agent_id: 'a', agent_type: 'task-orchestrator:implementer' })).not.toBeNull()
})

test('stop: a declared seat is blocked only on the notes its served schema says it owns; hint only when the first key survives', async () => {
  const mk = (missing: string[]) => {
    const w = world({ contexts: { [ID]: seatCtx(ID, 'work', missing, { guidanceKey: missing[0] }) }, schemas: { [ID]: servedSchema } })
    w.entries.set('a', { items: [ID], blocks: 0, enteredRoles: {} })

    return w
  }
  const impl = await checkStop(fakeIo(mk(['test-manifest', 'session-tracking', 'implementation-notes'])), { agent_id: 'a', agent_type: 'x:implementer' })
  expect(impl).toContain('required notes still missing: implementation-notes.')
  expect(impl).not.toContain('See guidance')
  const author = await checkStop(fakeIo(mk(['test-manifest', 'implementation-notes'])), { agent_id: 'a', agent_type: 'x:test-author' })
  expect(author).toContain('missing: test-manifest.')
  expect(author).toContain('See guidance: test-manifest.')
  // the orchestrator's note and another seat's note name nothing for an implementer
  expect(await checkStop(fakeIo(mk(['test-manifest', 'session-tracking'])), { agent_id: 'a', agent_type: 'x:implementer' })).toBeNull()
  // a project seat with another name is guarded the same way
  const custom = { seats: [{ name: 'builder', phase: 'work', enters: true }], notes: [{ key: 'build-notes', role: 'work', owningSeat: 'builder' }] }
  const w = world({ contexts: { [ID]: ctx(ID, 'work', ['build-notes'], { seats: custom.seats, schema: [{ key: 'build-notes', role: 'work', seat: 'builder' }] }) }, schemas: { [ID]: custom } })
  w.entries.set('a', { items: [ID], blocks: 0, enteredRoles: {} })
  expect(await checkStop(fakeIo(w), { agent_id: 'a', agent_type: 'my-plugin:builder' })).toContain('missing: build-notes.')
})

test('stop: with missingBySeat the stopping seat blocks only on its own bucket', async () => {
  const w = world({
    contexts: { [ID]: seatCtx(ID, 'work', ['implementation-notes', 'test-manifest'], { gateStatus: { missingBySeat: { implementer: ['implementation-notes'], 'test-author': ['test-manifest'] } } }) },
  })
  w.entries.set('a', { items: [ID], blocks: 0, enteredRoles: {} })
  const reason = await checkStop(fakeIo(w), { agent_id: 'a', agent_type: 'x:implementer' })
  expect(reason).toContain('missing: implementation-notes.')
  expect(reason).not.toContain('test-manifest')
})

test('stop: A2 violations block only in reject mode, own seat, not waived', async () => {
  const violations = [
    { key: 'test-manifest', constraint: 'same_actor', seat: 'implementer', waived: false },
    { key: 'review-checklist', constraint: 'same_actor', seat: 'reviewer', waived: false },
    { key: 'x', constraint: 'same_actor', seat: 'implementer', waived: true },
  ]
  const mk = (canAdvance: boolean, missing: string[]) => {
    const w = world({ contexts: { [ID]: { item: { id: ID.slice(0, 8), title: 'T', role: 'work' }, gateStatus: { canAdvance, missing, violations }, seats: seatsIn('work') } } })
    w.entries.set('a', { items: [ID], blocks: 0, enteredRoles: {} })

    return w
  }
  const reject = await checkStop(fakeIo(mk(false, [])), { agent_id: 'a', agent_type: 'x:implementer' })
  expect(reject).toContain('independence-attestation violations blocking this transition: test-manifest (same_actor).')
  expect(reject).not.toContain('review-checklist')
  expect(await checkStop(fakeIo(mk(true, [])), { agent_id: 'a', agent_type: 'x:implementer' })).toBeNull()
  const mixed = await checkStop(fakeIo(mk(false, ['k'])), { agent_id: 'a', agent_type: 'x:implementer' })
  expect(mixed).toContain('missing: k.')
  expect(mixed).not.toContain('independence')
  const reasonWithBoth = buildReason([
    { gate: { itemId: ID, title: 'T', role: 'work', gateStatus: {} }, missing: ['a'], hintValid: false, violationBlockers: [violations[0]] },
  ])
  expect(reasonWithBoth).toContain('required notes still missing: a and independence-attestation')
})

test('stop: headless runs never block', async () => {
  const w = world({ headless: true, contexts: { [ID]: ctx(ID, 'work', ['k']) } })
  w.entries.set('a', entered())
  expect(await checkStop(fakeIo(w), { agent_id: 'a' })).toBeNull()
})

test('stop: a workflow-subagent never blocks, whatever it entered', async () => {
  const w = world({ contexts: { [ID]: ctx(ID, 'work', ['implementation-notes']) } })
  w.entries.set('a', entered())
  expect(await checkStop(fakeIo(w), { agent_id: 'a', agent_type: 'workflow-subagent' })).toBeNull()
  // the same entry blocks for an ordinary implementer, so the null above is the agent type's doing
  expect(await checkStop(fakeIo(w), { agent_id: 'a', agent_type: 'task-orchestrator:implementer' })).not.toBeNull()
})

test('seat matching is segment-exact and only against the declared names', () => {
  expect(seatNameFor({ agentType: 'task-orchestrator:implementer-helper', seats: SEATS })).toBeNull()
  expect(seatNameFor({ agentType: 'task-orchestrator:reviewer', seats: SEATS })).toBe('reviewer')
  expect(seatNameFor({ agentType: 'task-orchestrator:reviewer', seats: [{ name: 'builder', phase: 'work' }] })).toBeNull()
  expect(seatNameFor({ callerSeat: 'implementer-a1', agentType: 'general-purpose', seats: [] })).toBe('implementer-a1')
})

// --- record a context read ------------------------------------------------------------

const A = '22222222-3333-4444-8555-666666666666'
/** The tool_response of an `items_read` select `context` call. */
const readResponse = (data: unknown) => ({ structuredContent: { ok: true, data, meta: { reqId: 'k7f3q9ab' } } })
const readCall = (itemId: string, data: unknown, agentType = 'task-orchestrator:implementer', agentId = 'a1') => ({
  agent_id: agentId,
  agent_type: agentType,
  tool_input: { select: 'context', itemId },
  tool_response: readResponse(data),
})

test('record: a seat first reading an item already in its phase records it with that role; only the first read counts', async () => {
  const w = world()
  const io = fakeIo(w)
  expect(await recordContextRead(io, readCall(ID, seatCtx(ID, 'work', ['implementation-notes'])))).toBe(true)
  expect(w.entries.get('a1')).toEqual({ items: [ID], blocks: 0, enteredRoles: { [ID]: 'work' }, contextReadSeen: true })
  await recordContextRead(io, readCall(ID2, seatCtx(ID2, 'work', ['implementation-notes'])))
  expect(w.entries.get('a1')?.items).toEqual([ID])
  // a seat of the item reading it outside its phase spends the first read and records nothing
  const w2 = world()
  await recordContextRead(fakeIo(w2), readCall(ID, seatCtx(ID, 'queue', ['task-scope'])))
  expect(w2.entries.get('a1')).toEqual({ items: [], blocks: 0, enteredRoles: {}, contextReadSeen: true })
  await recordContextRead(fakeIo(w2), readCall(ID2, seatCtx(ID2, 'work', ['implementation-notes'])))
  expect(w2.entries.get('a1')?.items).toEqual([])
})

test('record: a context read records nothing for a non-seat, a seat-token call, another select, a short id or a failed read', async () => {
  const w = world()
  const io = fakeIo(w)
  // a seat-less view: nothing to settle, nothing kept
  expect(await recordContextRead(io, readCall(ID, ctx(ID, 'work', ['k'])))).toBe(false)
  expect(await recordContextRead(io, { ...readCall(ID, seatCtx(ID, 'work', ['k'])), tool_input: { select: 'context', itemId: ID, seatToken: 't' } })).toBe(false)
  expect(await recordContextRead(io, { ...readCall(ID, seatCtx(ID, 'work', ['k'])), tool_input: { select: 'schema', itemId: ID } })).toBe(false)
  expect(await recordContextRead(io, readCall(ID.slice(0, 8), seatCtx(ID, 'work', ['k'])))).toBe(false)
  expect(await recordContextRead(io, { ...readCall(ID, {}), tool_response: { structuredContent: { ok: false, error: { code: 'not_found' } } } })).toBe(false)
  expect(await recordContextRead(io, { ...readCall(ID, seatCtx(ID, 'work', ['k'])), agent_id: undefined })).toBe(false)
  expect(w.entries.size).toBe(0)
})

// A type that declares the auditor seat in review owning no note: its context view in work names the auditor nowhere.
const AUDIT_NONE = { seats: [{ name: 'implementer', phase: 'work', enters: true }, { name: 'auditor', phase: 'review' }], notes: [{ key: 'implementation-notes', role: 'work', owningSeat: 'implementer' }] }
const auditNoneView = ctx(A, 'work', ['implementation-notes'], { seats: [AUDIT_NONE.seats[0]], schema: [{ key: 'implementation-notes', role: 'work', required: true, seat: 'implementer' }] })
// A type whose auditor owns audit-notes in review.
const AUDIT_OWNS = { seats: AUDIT_NONE.seats, notes: [{ key: 'audit-notes', role: 'review', owningSeat: 'auditor' }] }
const auditOwnsView = ctx(ID, 'review', ['audit-notes'], { seats: [AUDIT_NONE.seats[1]], schema: [{ key: 'audit-notes', role: 'review', required: true, seat: 'auditor' }] })
const AUDITOR = 'my-plugin:auditor'

test('unresolved reads: a seat owning no note reads an item outside its phase first, so its later in-phase read never blocks', async () => {
  const w = world({ contexts: { [ID]: auditOwnsView }, schemas: { [A]: AUDIT_NONE, [ID]: AUDIT_OWNS } })
  const io = fakeIo(w)
  await recordContextRead(io, readCall(A, auditNoneView, AUDITOR))
  expect(w.entries.get('a1')).toEqual({ items: [], blocks: 0, enteredRoles: {}, unresolvedReads: [A] })
  await recordContextRead(io, readCall(ID, auditOwnsView, AUDITOR))
  expect(w.entries.get('a1')?.conditionalItem).toBe(ID)
  expect(await checkStop(io, { agent_id: 'a1', agent_type: AUDITOR })).toBeNull()
  expect(w.calls.some(c => c.args.select === 'schema' && c.args.itemId === A)).toBe(true)

  // control: the in-phase read first blocks on the note the seat owns
  const w2 = world({ contexts: { [ID]: auditOwnsView }, schemas: { [A]: AUDIT_NONE, [ID]: AUDIT_OWNS } })
  await recordContextRead(fakeIo(w2), readCall(ID, auditOwnsView, AUDITOR))
  await recordContextRead(fakeIo(w2), readCall(A, auditNoneView, AUDITOR))
  expect(await checkStop(fakeIo(w2), { agent_id: 'a1', agent_type: AUDITOR })).toContain('missing: audit-notes.')
})

test('unresolved reads: an item that declares no such seat, a failed schema read and an advance each settle as specified', async () => {
  const setup = (schemas: Record<string, unknown>) => {
    const w = world({ contexts: { [ID]: auditOwnsView }, schemas })
    return { w, io: fakeIo(w) }
  }
  // the kept item declares no auditor: the later record stands and blocks
  const notSeat = { seats: [{ name: 'implementer', phase: 'work', enters: true }], notes: AUDIT_NONE.notes }
  const a = setup({ [A]: notSeat, [ID]: AUDIT_OWNS })
  await recordContextRead(a.io, readCall(A, auditNoneView, AUDITOR))
  await recordContextRead(a.io, readCall(ID, auditOwnsView, AUDITOR))
  expect(await checkStop(a.io, { agent_id: 'a1', agent_type: AUDITOR })).toContain('missing: audit-notes.')
  expect(a.w.entries.get('a1')?.conditionalItem).toBeUndefined()
  // the kept item's schema read fails: fail-open, no block
  const b = setup({ [ID]: AUDIT_OWNS })
  await recordContextRead(b.io, readCall(A, auditNoneView, AUDITOR))
  await recordContextRead(b.io, readCall(ID, auditOwnsView, AUDITOR))
  expect(await checkStop(b.io, { agent_id: 'a1', agent_type: AUDITOR })).toBeNull()
  // an advance that enters the conditional item makes it certain: it blocks without reading the kept item's schema
  const c = setup({ [A]: AUDIT_NONE, [ID]: AUDIT_OWNS })
  await recordContextRead(c.io, readCall(A, auditNoneView, AUDITOR))
  await recordContextRead(c.io, readCall(ID, auditOwnsView, AUDITOR))
  await recordAdvance(c.io, { agent_id: 'a1', tool_input: startOps(ID), tool_response: advanceResponse([entered$(ID, 'review')]) })
  expect(c.w.entries.get('a1')?.conditionalItem).toBeUndefined()
  expect(await checkStop(c.io, { agent_id: 'a1', agent_type: AUDITOR })).toContain('missing: audit-notes.')
  expect(c.w.calls.some(x => x.args.select === 'schema' && x.args.itemId === A)).toBe(false)
})

test('unresolved reads: kept only for a named agent type, deduped and capped; an overflowed list drops the conditional record', async () => {
  const w = world({ contexts: { [ID]: auditOwnsView }, schemas: { [ID]: AUDIT_OWNS } })
  const io = fakeIo(w)
  expect(await recordContextRead(io, readCall(A, auditNoneView, ''))).toBe(false)
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  await recordContextRead(io, readCall(uuid(0), auditNoneView, AUDITOR))
  await recordContextRead(io, readCall(uuid(0), auditNoneView, AUDITOR))
  expect(w.entries.get('a1')?.unresolvedReads).toEqual([uuid(0)])
  for (let i = 1; i <= 5; i++) await recordContextRead(io, readCall(uuid(i), auditNoneView, AUDITOR))
  expect(w.entries.get('a1')?.unresolvedReads).toHaveLength(5)
  expect(w.entries.get('a1')?.unresolvedOverflow).toBe(true)
  await recordContextRead(io, readCall(ID, auditOwnsView, AUDITOR))
  expect(await checkStop(io, { agent_id: 'a1', agent_type: AUDITOR })).toBeNull()
  expect(w.calls.filter(c => c.args.select === 'schema' && c.args.itemId !== ID)).toEqual([])
})

// --- hooks through the engine ---------------------------------------------------------

/** In-memory `$.state`, `$.env` and `$.mcp` for the loaded plugin, answered on the test's `on`. */
function serve(on: On, w: World, env: Record<string, string> = {}): void {
  const store = new Map<string, { value: unknown; version: number }>()
  const slot = (e: { plugin: string; key: string; id?: string }) => `${e.plugin}/${e.key}/${e.id ?? ''}`
  on('state.get', async (_$, e) => ({ value: store.get(slot(e as never)) ?? { value: undefined, version: 0 } }) as never)
  on('state.set', async (_$, e) => {
    const k = slot(e as never)
    const version = (store.get(k)?.version ?? 0) + 1
    store.set(k, { value: (e as { value: unknown }).value, version })

    return { value: { isSet: true, version } } as never
  })
  on('env.get', async (_$, e) => ({ value: env[e.name] }) as never)
  on('mcp.call', async (_$, e) => {
    const io = fakeIo(w)
    try {
      const data = await io.callTo(e.tool, e.args)

      return { value: { content: [{ type: 'text', text: 'ok' }], structuredContent: { ok: true, data }, isError: false } } as never
    } catch (err) {
      const message = String(err)

      return {
        value: { content: [{ type: 'text', text: `not_found: ${message}` }], structuredContent: { ok: false, error: { code: 'not_found', kind: 'permanent', message } }, isError: true },
      } as never
    }
  })
}

test('integration: a recorded subagent is blocked on stop with the keys named, and the flag is forwarded', async ($, on) => {
  const w = world({ contexts: { [ID]: ctx(ID, 'work', ['implementation-notes']) } })
  serve(on, w)
  const seen: Record<string, unknown>[] = []
  on('classic.PostToolUse', async (_$, e) => {
    seen.push(e as unknown as Record<string, unknown>)

    return {} as never
  })
  await $.classic.PostToolUse({
    tool_name: `${TO}advance`,
    tool_input: startOps(ID),
    tool_response: advanceResponse([entered$(ID, 'work')]),
    tool_use_id: 't1',
    agent_id: 'a1',
    agent_type: 'task-orchestrator:implementer',
  } as never)
  expect(seen[0]?.to_mod_active).toBe(true)

  const stop = await $.classic.SubagentStop({
    stop_hook_active: false,
    agent_id: 'a1',
    agent_type: 'task-orchestrator:implementer',
    agent_transcript_path: '',
  } as never)
  expect(stop.block).toContain('Item 26246238 "Phase guard" is in work with required notes still missing: implementation-notes.')
  expect(stop.block).toContain(STOP_TAIL)
})

test('integration: a seat\'s first context read is recorded and the flag is forwarded', async ($, on) => {
  const w = world({ contexts: { [ID]: seatCtx(ID, 'work', ['implementation-notes']) }, schemas: { [ID]: servedSchema } })
  serve(on, w)
  const seen: Record<string, unknown>[] = []
  on('classic.PostToolUse', async (_$, e) => {
    seen.push(e as unknown as Record<string, unknown>)

    return {} as never
  })
  await $.classic.PostToolUse({
    tool_name: `${TO}items_read`,
    tool_input: { select: 'context', itemId: ID },
    tool_response: readResponse(seatCtx(ID, 'work', ['implementation-notes'])),
    tool_use_id: 't4',
    agent_id: 'a1',
    agent_type: 'task-orchestrator:implementer',
  } as never)
  expect(seen[0]?.to_mod_active).toBe(true)
  const stop = await $.classic.SubagentStop({ stop_hook_active: false, agent_id: 'a1', agent_type: 'task-orchestrator:implementer', agent_transcript_path: '' } as never)
  expect(stop.block).toContain('required notes still missing: implementation-notes.')
})

test('integration: events the guard does not own pass through without the flag', async ($, on) => {
  serve(on, world())
  const seen: Record<string, unknown>[] = []
  on('classic.PostToolUse', async (_$, e) => {
    seen.push(e as unknown as Record<string, unknown>)

    return {} as never
  })
  await $.classic.PostToolUse({ tool_name: `${TO}notes_read`, tool_input: {}, tool_response: {}, tool_use_id: 't2', agent_id: 'a1' } as never)
  await $.classic.PostToolUse({ tool_name: 'Bash', tool_input: {}, tool_response: {}, tool_use_id: 't3' } as never)
  expect(seen).toHaveLength(2)
  for (const s of seen) expect(s.to_mod_active).toBeUndefined()
})

test('integration: a subagent with nothing recorded stops freely and the flag is forwarded', async ($, on) => {
  serve(on, world())
  const seen: Record<string, unknown>[] = []
  on('classic.SubagentStop', async (_$, e) => {
    seen.push(e as unknown as Record<string, unknown>)

    return {} as never
  })
  const r = await $.classic.SubagentStop({ stop_hook_active: false, agent_id: 'zzz', agent_type: 'general-purpose', agent_transcript_path: '' } as never)
  expect(r.block).toBeUndefined()
  expect(seen[0]?.to_mod_active).toBe(true)
})
