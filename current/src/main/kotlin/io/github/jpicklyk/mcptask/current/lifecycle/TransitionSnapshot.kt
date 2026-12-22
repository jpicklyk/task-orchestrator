package io.github.jpicklyk.mcptask.current.lifecycle

import io.github.jpicklyk.mcptask.current.lifecycle.internal.domain.SeatFacts
import io.github.jpicklyk.mcptask.current.model.dependency.BlockingEdge
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.lease.ResourceMode
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestStatus
import io.github.jpicklyk.mcptask.current.model.schema.IndependenceMode
import io.github.jpicklyk.mcptask.current.model.schema.IndependenceViolation
import io.github.jpicklyk.mcptask.current.model.schema.ParentFacts
import io.github.jpicklyk.mcptask.current.model.schema.SchemaFacts
import java.util.UUID

/**
 * The item being transitioned. [role] is null for a lifecycle-free (NONE) item. [previousRole] is the
 * role saved when it was blocked.
 */
data class ItemFacts(
    val id: UUID,
    val role: Role?,
    val previousRole: Role? = null,
    val parentId: UUID? = null
)

/** One REQUIRED note of the resolved schema, in schema order. */
data class RequiredNote(
    val key: String,
    val role: Role,
    val seat: String? = null,
    /** True for a `satisfied_by` entry: checked only by a gate into terminal, whatever its role. */
    val satisfiedByDecision: Boolean = false
)

/**
 * Independence (A2) findings, precomputed by the service. [currentPhase] covers declaring notes of
 * the item's current role, [allPhases] every phase, [throughWork] the current role and WORK (loaded only for a complete
 * cascade into REVIEW, record 0025); each is null when the predicate declared nothing or it was not loaded.
 */
data class IndependenceFacts(
    val mode: IndependenceMode,
    val currentPhase: List<IndependenceViolation>?,
    val allPhases: List<IndependenceViolation>?,
    val throughWork: List<IndependenceViolation>? = null
)

/** Child counts, for the complete-cascade warrant and the open-children gate of a user trigger that finishes a gated item. */
data class ChildFacts(
    val total: Int,
    val terminal: Int
) {
    companion object {
        val NONE: ChildFacts = ChildFacts(0, 0)
    }
}

/** One edge blocking the item, with its blocker's current role (null = unreadable, fail-closed). */
data class BlockerState(
    val edge: BlockingEdge,
    val blockerRole: Role?
)

/**
 * Claim ownership. ([activeHolder], [activeHolderAssignment]) is the holder pair of a live (unexpired) claim, already
 * filtered by the service; ([callerId], [callerAssignment]) is the acting holder pair (the assignment is the seat
 * assignment of the call's seat token, null without one). The caller holds the claim only when BOTH members match.
 */
data class OwnershipFacts(
    val enforced: Boolean,
    val activeHolder: String?,
    val callerId: String?,
    val activeHolderAssignment: UUID? = null,
    val callerAssignment: UUID? = null
) {
    companion object {
        val NONE: OwnershipFacts = OwnershipFacts(enforced = false, activeHolder = null, callerId = null)
    }
}

/**
 * Resource leases. [exclusiveKeys] are the keys the item declares; [heldElsewhere] the subset held
 * by another item right now; [retryAfterMs] the earliest expiry among those, when known. [heldModes] is the
 * declared requirement mode of each [heldElsewhere] key, as the loader read it from the item's requirements.
 */
data class LeaseFacts(
    val enforced: Boolean,
    val exclusiveKeys: List<String>,
    val heldElsewhere: List<String>,
    val retryAfterMs: Long?,
    val heldModes: Map<String, ResourceMode> = emptyMap()
) {
    companion object {
        val NONE: LeaseFacts = LeaseFacts(enforced = false, exclusiveKeys = emptyList(), heldElsewhere = emptyList(), retryAfterMs = null)
    }
}

/** The decision a block waits on while it is still pending ([status] is open or acknowledged). */
data class PendingDecision(
    val id: UUID,
    val status: DecisionRequestStatus
)

/**
 * Everything [TransitionPolicy] reads, loaded by the service inside its unit of work.
 *
 * @property requiredNotes required notes of the resolved schema; null = schema-free (no note gate).
 * @property filledKeys keys that count as filled (`GatePredicate.filledNoteKeys`).
 * @property independence null when independence is OFF or no note declares it.
 * @property blockers edges whose blocked side is this item.
 * @property seat seat-enforcement facts ([SeatFacts.NONE] outside an open run or without a caller).
 * @property pendingDecision the still-pending decision an `awaiting_decision` block names, loaded only for a `resume`
 *   that resolves a target; null otherwise (not blocked on a decision, or the decision is settled or missing).
 */
data class TransitionSnapshot(
    val item: ItemFacts,
    val schema: SchemaFacts = SchemaFacts.SCHEMA_FREE,
    val requiredNotes: List<RequiredNote>? = null,
    val filledKeys: Set<String> = emptySet(),
    val independence: IndependenceFacts? = null,
    val children: ChildFacts = ChildFacts.NONE,
    val blockers: List<BlockerState> = emptyList(),
    val ownership: OwnershipFacts = OwnershipFacts.NONE,
    val lease: LeaseFacts = LeaseFacts.NONE,
    val seat: SeatFacts = SeatFacts.NONE,
    val pendingDecision: PendingDecision? = null
) {
    companion object {
        /** The snapshot for a [Trigger.Structural.Create] of a new item [newId] under [parent]. */
        fun forCreate(
            newId: UUID,
            parent: ParentFacts?
        ): TransitionSnapshot = TransitionSnapshot(item = ItemFacts(id = newId, role = Role.QUEUE, parentId = parent?.id))
    }
}
