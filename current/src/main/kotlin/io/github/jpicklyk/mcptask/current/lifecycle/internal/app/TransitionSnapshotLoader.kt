package io.github.jpicklyk.mcptask.current.lifecycle.internal.app

import io.github.jpicklyk.mcptask.current.claim.LeaseStore
import io.github.jpicklyk.mcptask.current.dependency.DependencyEdges
import io.github.jpicklyk.mcptask.current.dependency.DependencyStore
import io.github.jpicklyk.mcptask.current.item.WorkItemRepository
import io.github.jpicklyk.mcptask.current.lifecycle.BlockerState
import io.github.jpicklyk.mcptask.current.lifecycle.ChildFacts
import io.github.jpicklyk.mcptask.current.lifecycle.IndependenceFacts
import io.github.jpicklyk.mcptask.current.lifecycle.ItemFacts
import io.github.jpicklyk.mcptask.current.lifecycle.LeaseFacts
import io.github.jpicklyk.mcptask.current.lifecycle.LifecycleStoreProvider
import io.github.jpicklyk.mcptask.current.lifecycle.OwnershipFacts
import io.github.jpicklyk.mcptask.current.lifecycle.PendingDecision
import io.github.jpicklyk.mcptask.current.lifecycle.RequiredNote
import io.github.jpicklyk.mcptask.current.lifecycle.TransitionSnapshot
import io.github.jpicklyk.mcptask.current.lifecycle.finishesItem
import io.github.jpicklyk.mcptask.current.lifecycle.internal.domain.AcceptanceFacts
import io.github.jpicklyk.mcptask.current.lifecycle.internal.domain.GatePredicate
import io.github.jpicklyk.mcptask.current.lifecycle.internal.domain.NoteScope
import io.github.jpicklyk.mcptask.current.lifecycle.internal.domain.SeatFacts
import io.github.jpicklyk.mcptask.current.lifecycle.internal.domain.TransitionTable
import io.github.jpicklyk.mcptask.current.lifecycle.internal.domain.acceptanceClasses
import io.github.jpicklyk.mcptask.current.lifecycle.internal.domain.noteScopeOf
import io.github.jpicklyk.mcptask.current.model.claim.ClaimState
import io.github.jpicklyk.mcptask.current.model.dependency.BlockingEdge
import io.github.jpicklyk.mcptask.current.model.item.BlockedReason
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.Trigger
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.model.lease.ResourceMode
import io.github.jpicklyk.mcptask.current.model.lease.ResourceRequirement
import io.github.jpicklyk.mcptask.current.model.note.Note
import io.github.jpicklyk.mcptask.current.model.note.requiredEntries
import io.github.jpicklyk.mcptask.current.model.schema.IndependencePolicy
import io.github.jpicklyk.mcptask.current.model.schema.IndependenceViolation
import io.github.jpicklyk.mcptask.current.model.schema.SchemaFacts
import io.github.jpicklyk.mcptask.current.model.schema.SeatCaller
import io.github.jpicklyk.mcptask.current.model.schema.WorkItemSchema
import io.github.jpicklyk.mcptask.current.note.NoteStore
import io.github.jpicklyk.mcptask.current.platform.port.ReadScope
import java.time.Duration
import java.util.UUID

/**
 * Claim-ownership input to [TransitionSnapshotLoader.load]: whether the ownership gate is enforced
 * and the caller's trusted identity, the holder pair ([callerId], [callerAssignmentId]). The loader derives the live
 * claim holder pair itself.
 */
data class OwnershipInput(
    val enforced: Boolean,
    val callerId: String?,
    val callerAssignmentId: UUID? = null
) {
    companion object {
        /** Ownership not enforced (system cascades, REST, previews). */
        val NONE: OwnershipInput = OwnershipInput(enforced = false, callerId = null)
    }
}

/**
 * Seat-enforcement input to [TransitionSnapshotLoader.load] (R23): whether the SEAT gate is enforced for this evaluation
 * and who the [caller] is. [NONE] (not enforced) for every evaluation without a caller: previews. Cascades carry the
 * write's caller so a cascade into a seat-enforced member is checked.
 */
data class SeatInput(
    val enforced: Boolean,
    val caller: SeatCaller
) {
    companion object {
        /** Seats not enforced (system cascades, previews). */
        val NONE: SeatInput = SeatInput(enforced = false, caller = SeatCaller.NONE)
    }
}

/**
 * Resource-lease input to [TransitionSnapshotLoader.load]: [enforced] is the caller's lease switch
 * ANDed with the deployment kill switch. When false the loader reads no requirements and no leases.
 */
data class LeaseInput(
    val enforced: Boolean
) {
    companion object {
        val OFF: LeaseInput = LeaseInput(enforced = false)
        val ON: LeaseInput = LeaseInput(enforced = true)
    }
}

/**
 * A loaded snapshot plus the inputs the apply step reuses: the resolved [schema] and, when the lease
 * facts were loaded, the item's declared resource [requirements] (empty otherwise). [notes] are the
 * item's notes when the note gate's facts were loaded (null when they were not read). [target] is the role the table
 * resolves for the trigger, and [acceptance] the facts of a `satisfied_by` entry, read only when it is terminal.
 */
internal data class LoadedSnapshot(
    val snapshot: TransitionSnapshot,
    val schema: WorkItemSchema?,
    val requirements: List<ResourceRequirement>,
    val notes: List<Note>? = null,
    val target: Role? = null,
    val acceptance: AcceptanceFacts? = null
)

/**
 * Loads the [TransitionSnapshot] that [io.github.jpicklyk.mcptask.current.lifecycle.TransitionPolicy]
 * evaluates, inside the caller's unit ([scope] supplies the unit instant). Shared by the advance pipeline
 * ([AdvanceService]) and the read-only [GateStatusQuery], so a preview and an advance on the
 * same state see the same facts.
 *
 * Config (schema, independence policy, resource requirements) is resolved here too, inside the unit, so it
 * is read in the same unit as the facts it gates. A unit's config session has no last-known-good fallback:
 * a per-root read fault propagates as a `PerRootConfigUnavailableException`.
 *
 * Reads only what the trigger can need: notes and independence only when the trigger's note gate applies,
 * a schema matched and the table resolves a target; the [AcceptanceFacts] only when that target is terminal and a required
 * entry is satisfied by a decision (a cancel-origin cascade reads the notes only for such a type, and no independence
 * facts); child counts only for a complete cascade and a user trigger that finishes an item of such a type; blockers only when the table target is
 * WORK, REVIEW or TERMINAL (and the trigger is not `cancel`); requirements and leases only when the lease
 * input is enforced and the target is WORK (zero lease-store reads when no exclusive key is declared); the item's open
 * run ([openRunResolver]) only when the seat input is enforced for a non-human caller, the trigger is a user trigger and
 * the resolved (pin-aware) schema is seat-aware; the decision an `awaiting_decision` block names only for a `resume`
 * whose table resolves a target.
 */
class TransitionSnapshotLoader(
    private val workItemRepository: WorkItemRepository,
    private val dependencyRepository: DependencyStore,
    private val noteRepository: NoteStore,
    private val resourceLeaseRepository: LeaseStore?,
    private val schemaResolver: suspend (WorkItem) -> WorkItemSchema?,
    private val resourceRequirementsResolver: suspend (WorkItem) -> List<ResourceRequirement> = { emptyList() },
    private val independencePolicyResolver: suspend (WorkItem) -> IndependencePolicy = { IndependencePolicy.DEFAULT },
    /** The not-closed run the item is a member of, or null (a provider that serves no runs resolves none). */
    private val openRunResolver: suspend (UUID) -> UUID? = { null }
) {
    /** The snapshot for [item] under [trigger]. */
    suspend fun load(
        scope: ReadScope<LifecycleStoreProvider>,
        item: WorkItem,
        trigger: Trigger,
        ownership: OwnershipInput,
        leases: LeaseInput,
        seat: SeatInput = SeatInput.NONE
    ): TransitionSnapshot = loadDetailed(scope, item, trigger, ownership, leases, seat).snapshot

    internal suspend fun loadDetailed(
        scope: ReadScope<LifecycleStoreProvider>,
        item: WorkItem,
        trigger: Trigger,
        ownership: OwnershipInput,
        leases: LeaseInput,
        seat: SeatInput = SeatInput.NONE
    ): LoadedSnapshot {
        val schema = schemaResolver(item)
        val schemaFacts = SchemaFacts.of(schema)
        val target = (TransitionTable.resolve(item.role, trigger, schemaFacts, item.previousRole) as? TransitionTable.Resolution.To)?.role

        var filledKeys: Set<String> = emptySet()
        var independence: IndependenceFacts? = null
        var notes: List<Note>? = null
        var acceptance: AcceptanceFacts? = null
        val gated = schema != null && acceptanceClasses(schema.notes).isNotEmpty()
        val noteScope = noteScopeOf(trigger, target)
        val acceptanceOnly = noteScope == NoteScope.ACCEPTANCE_ONLY
        // No table target means the policy stops at TABLE: the note facts are never read, so skip them.
        if (schema != null && target != null && noteScope != null && (!acceptanceOnly || gated)) {
            val itemNotes: List<Note> = noteRepository.findByItemId(item.id)
            notes = itemNotes
            if (AcceptanceFactsReader.needs(schema.notes, target)) {
                acceptance = AcceptanceFactsReader.read(scope.stores, item, schema.notes)
            }
            filledKeys = GatePredicate.filledNoteKeys(schema.notes, itemNotes, acceptance)
        }
        val gateNotes = notes
        if (schema != null && gateNotes != null && !acceptanceOnly) {
            val policy = independencePolicyResolver(item)
            // A table target implies a lifecycle role: a lifecycle-free item never reaches here.
            val current = item.role?.let { GatePredicate.violationsForStart(schema, it, gateNotes, policy) }
            val all = GatePredicate.violationsForComplete(schema, gateNotes, policy)
            val throughWork =
                if (noteScope == NoteScope.THROUGH_WORK) {
                    item.role?.let { GatePredicate.violationsThroughWork(schema, it, gateNotes, policy) }
                } else {
                    null
                }
            if (current != null || all != null) independence = IndependenceFacts(policy.mode, current, all, throughWork)
        }

        val children =
            if (trigger is Trigger.Cascade.Complete || (gated && finishesItem(trigger, target))) {
                val counts = workItemRepository.countChildrenByRole(item.id)
                ChildFacts(total = counts.values.sum(), terminal = counts[Role.TERMINAL] ?: 0)
            } else {
                ChildFacts.NONE
            }

        val blockers =
            if (target != null && target in DEPENDENCY_TARGETS && trigger != Trigger.User.CANCEL) {
                loadBlockers(item.id)
            } else {
                emptyList()
            }

        val ownershipFacts =
            if (ClaimState.isActive(item, scope.now)) {
                OwnershipFacts(
                    enforced = ownership.enforced,
                    activeHolder = item.claimedBy,
                    callerId = ownership.callerId,
                    activeHolderAssignment = item.claimAssignmentId,
                    callerAssignment = ownership.callerAssignmentId
                )
            } else {
                OwnershipFacts(
                    enforced = ownership.enforced,
                    activeHolder = null,
                    callerId = ownership.callerId,
                    callerAssignment = ownership.callerAssignmentId
                )
            }

        var requirements: List<ResourceRequirement> = emptyList()
        var leaseFacts = LeaseFacts.NONE
        if (leases.enforced && target == Role.WORK) {
            requirements = resourceRequirementsResolver(item)
            val exclusiveKeys = requirements.filter { it.mode == ResourceMode.EXCLUSIVE }.map { it.key }.distinct()
            val leaseRepo = resourceLeaseRepository
            if (exclusiveKeys.isNotEmpty() && leaseRepo != null) {
                val heldElsewhere = leaseRepo.findActiveByKeys(exclusiveKeys).filter { it.holderItemId != item.id }
                val retryAfterMs =
                    heldElsewhere.minOfOrNull { it.expiresAt }?.let { soonest ->
                        Duration.between(scope.now, soonest).toMillis().coerceAtLeast(1L)
                    }
                leaseFacts =
                    LeaseFacts(
                        enforced = true,
                        exclusiveKeys = exclusiveKeys,
                        heldElsewhere = heldElsewhere.map { it.resourceKey }.distinct(),
                        retryAfterMs = retryAfterMs,
                        heldModes = requirements.filter { it.key in exclusiveKeys }.associate { it.key to it.mode }
                    )
            }
        }

        // The open run is read only when the SEAT gate can act: an enforced non-human caller, a user trigger and a
        // seat-aware schema. Every other evaluation reads nothing more.
        val seatFacts =
            if (seat.enforced &&
                !seat.caller.human &&
                (trigger is Trigger.User || trigger is Trigger.Cascade) &&
                schema != null &&
                schema.isSeatAware()
            ) {
                SeatFacts(enforced = true, openRunId = openRunResolver(item.id), seats = schema.seats, caller = seat.caller)
            } else {
                SeatFacts.NONE
            }

        // A resume is gated on the decision its awaiting_decision block names: read it only then. A settled or missing
        // decision leaves the snapshot without one, so the resume is allowed.
        val blockedRef = item.blockedRef
        val pendingDecision =
            if (trigger == Trigger.User.RESUME &&
                target != null &&
                item.effectiveBlockedReason == BlockedReason.AWAITING_DECISION &&
                blockedRef != null
            ) {
                scope.stores
                    .decisionReads()
                    .getById(blockedRef)
                    ?.takeIf { it.status.isPending }
                    ?.let { PendingDecision(it.id, it.status) }
            } else {
                null
            }

        val snapshot =
            TransitionSnapshot(
                item = ItemFacts(item.id, item.role, item.previousRole, item.parentId),
                schema = schemaFacts,
                requiredNotes =
                    schema?.notes?.requiredEntries()?.map {
                        RequiredNote(it.key, it.role, it.seat, satisfiedByDecision = it.satisfiedBy != null)
                    },
                filledKeys = filledKeys,
                independence = independence,
                children = children,
                blockers = blockers,
                ownership = ownershipFacts,
                lease = leaseFacts,
                seat = seatFacts,
                pendingDecision = pendingDecision
            )
        return LoadedSnapshot(snapshot, schema, requirements, notes, target, acceptance)
    }

    /** All notes of [itemId] (read in the caller's unit). */
    internal suspend fun notesOf(itemId: UUID): List<Note> = noteRepository.findByItemId(itemId)

    /**
     * Independence-attestation violations for [item]'s current phase under [schema] and its root's policy; null
     * for a lifecycle-free item, which has no phase.
     */
    internal suspend fun currentPhaseViolations(
        schema: WorkItemSchema,
        item: WorkItem,
        notes: List<Note>
    ): List<IndependenceViolation>? {
        val role = item.role ?: return null
        return GatePredicate.violationsForStart(schema, role, notes, independencePolicyResolver(item))
    }

    /** The normalized edges blocking [itemId], each with its blocker's current role (null = unreadable). */
    internal suspend fun loadBlockers(itemId: UUID): List<BlockerState> {
        val edges = blockingEdgesOf(itemId)
        if (edges.isEmpty()) return emptyList()
        val roles = rolesOf(edges.map { it.blocker }.toSet())
        return edges.map { BlockerState(it, roles[it.blocker]) }
    }

    /** Normalized blocking edges whose blocked side is [itemId]. */
    internal suspend fun blockingEdgesOf(itemId: UUID): List<BlockingEdge> =
        DependencyEdges.normalize(dependencyRepository.findByItemId(itemId)).blocking.filter { it.blocked == itemId }

    /** Normalized blocking edges whose blocker side is [itemId]. */
    internal suspend fun edgesBlockedBy(itemId: UUID): List<BlockingEdge> =
        DependencyEdges.normalize(dependencyRepository.findByItemId(itemId)).blocking.filter { it.blocker == itemId }

    /** Current roles of [ids]; an id with no readable row is absent, a lifecycle-free row maps to null. */
    internal suspend fun rolesOf(ids: Set<UUID>): Map<UUID, Role?> =
        if (ids.isEmpty()) emptyMap() else workItemRepository.findByIds(ids).associate { it.id to it.role }

    companion object {
        private val DEPENDENCY_TARGETS: Set<Role> = setOf(Role.WORK, Role.REVIEW, Role.TERMINAL)
    }
}
