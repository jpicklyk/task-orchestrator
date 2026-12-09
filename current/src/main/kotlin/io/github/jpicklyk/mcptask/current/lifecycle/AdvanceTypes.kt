package io.github.jpicklyk.mcptask.current.lifecycle

import io.github.jpicklyk.mcptask.current.model.claim.ActorClaim
import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.EntityKind
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.ErrorDetail
import io.github.jpicklyk.mcptask.current.model.error.FieldViolation
import io.github.jpicklyk.mcptask.current.model.error.ResourceRef
import io.github.jpicklyk.mcptask.current.model.item.BlockedReason
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.Trigger
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.proof.VerificationResult
import io.github.jpicklyk.mcptask.current.model.schema.IndependenceViolation
import io.github.jpicklyk.mcptask.current.model.schema.WorkItemSchema
import java.util.UUID

/**
 * Reason an advance attempt failed before (or instead of) applying the transition.
 *
 * The variant names the gate or cause that answered; the catalog [error] is its only payload. No JSON is produced by
 * [AdvanceService]: callers build their own envelope from [error].
 */
sealed class AdvanceFailure {
    /**
     * The catalog error behind this failure: the policy rejection's own ([Decision.Reject.error]) or one
     * built here for failures raised outside the policy (unknown trigger, credential
     * refs, a missing row, an apply-time lease contention, a store fault). Always present: the MCP and REST
     * mappers read the failure's `kind` from it.
     */
    abstract val error: DomainError

    /** The caller does not hold the active claim on an actively-claimed item. */
    data class OwnershipRejected(
        override val error: DomainError
    ) : AdvanceFailure()

    /**
     * The caller's seat may not send this trigger to an item in an open run whose pinned schema is seat-aware (R23,
     * `seat_forbidden`). A permission refusal like [OwnershipRejected]: no rejection row is recorded.
     */
    data class SeatForbidden(
        override val error: DomainError
    ) : AdvanceFailure()

    /** The trigger could not be resolved to a target role from the item's current role. */
    data class ResolutionFailed(
        override val error: DomainError
    ) : AdvanceFailure()

    /** A blocking dependency prevents the forward transition (or a `credentialRefs` rule failed, with no blockers). */
    data class ValidationFailed(
        override val error: DomainError
    ) : AdvanceFailure()

    /** A required-note gate blocked the transition (start or complete), or a blocking independence finding did. */
    data class GateBlocked(
        override val error: DomainError
    ) : AdvanceFailure()

    /**
     * A required EXCLUSIVE resource lease is held by another work item, for a transition entering
     * [Role.WORK].
     *
     * Deliberately a SIBLING of [GateBlocked], not a variant of it: a gate block is a permanent
     * rejection the caller fixes by writing notes, whereas this is a TRANSIENT rejection the caller
     * fixes by waiting. Callers map it to a retryable error shape (MCP `resource_unavailable` with
     * `errorKind=transient`, REST 409 + `Retry-After`).
     *
     * **No holder identity is carried here.** Learning which item or actor holds a contended
     * resource is an operator-only capability exposed through `GET /api/v1/resources/leases`
     * (ADMIN-gated) - never through an advance rejection, which any agent can trigger by probing.
     */
    data class ResourceLeaseUnavailable(
        override val error: DomainError
    ) : AdvanceFailure()

    /** The persistence step failed (a store fault anywhere in the advance unit; nothing was applied). */
    data class ApplyFailed(
        override val error: DomainError
    ) : AdvanceFailure()
}

/**
 * One unmet blocking dependency of a transition.
 *
 * @property itemId the item whose transition is blocked.
 * @property fromItemId the blocker.
 * @property currentRole the blocker's current role; null when the blocker row could not be read
 *   (reported on the wire as `"unknown"`).
 * @property requiredRole the role (lowercase) the blocker must reach.
 */
data class BlockerInfo(
    val itemId: UUID,
    val fromItemId: UUID,
    val currentRole: Role?,
    val requiredRole: String
) {
    companion object {
        /** The wire value for an unreadable blocker's role. */
        const val UNKNOWN_ROLE: String = "unknown"
    }
}

/** The [AdvanceCascadeEvent.gateReason] of a TERMINAL cascade suppressed at a parent in [Role.REVIEW]. */
const val REVIEW_PENDING_REASON: String = "review-pending"

/**
 * A single cascade transition evaluated as a side effect of the primary advance, inside the same
 * unit of work.
 *
 * Covers terminal cascades (child completion auto-completing a parent, or moving a parent whose schema has a review
 * phase into REVIEW: the review requirement, reported as an applied event with [targetRole] REVIEW), start cascades (first
 * child starting auto-advancing a queued parent), and reopen cascades. The structured form lets the
 * tool and route layers build their own JSON/DTO shapes.
 *
 * @property gateBlocked true when a cascade was suppressed by a gate; in that case [applied] is false. Either the
 *   parent had unfilled required notes (or a blocking independence finding), in which case [gateMissingNotes] lists
 *   them, or the review-pending gate held it, in which case [gateMissingNotes] is empty and [gateReason] names the
 *   gate. Raised by TERMINAL cascades (all required notes, all phases; a cancel-origin chain only the entries satisfied
 *   by a decision; a cascade into REVIEW checks the parent's current phase and work only) and by START cascades (the
 *   parent's CURRENT-phase required notes only). REOPEN cascades never raise it.
 * @property gateReason why a [gateBlocked] cascade was suppressed when it is not a missing-note block; today only
 *   [REVIEW_PENDING_REASON] (a TERMINAL cascade never moves a REVIEW parent). Null otherwise.
 * @property gateMissingNotes structured required notes missing on the parent (only when [gateBlocked] and the block
 *   is a missing-note block; empty when [gateReason] is set).
 * @property resourceBlocked true when a START or REOPEN cascade into [Role.WORK] was suppressed
 *   because the parent's EXCLUSIVE resource leases are held by another item; [applied] is false and
 *   [contendedResources] is populated. The CHILD's own advance still succeeded.
 * @property contendedResources contended resource keys on the parent (only when [resourceBlocked]);
 *   never carries holder identity.
 * @property roleBlocked true when a TERMINAL cascade was suppressed because the parent is in
 *   [Role.BLOCKED] (an explicit hold); [applied] is false. Applies to cancel-originated cascades too.
 * @property dependencyBlocked true when a cascade was suppressed because the parent has an unmet
 *   blocking dependency (the same check a direct advance on the parent runs); [applied] is false
 *   and [blockers] is populated.
 * @property blockers the unmet blocking dependencies on the parent (only when [dependencyBlocked]).
 * @property violations A2 independence-attestation findings for the cascaded parent — null iff the
 *   cascade's note gate checked no independence (cancel-origin or reopen cascade, schema-free parent), independence
 *   mode is OFF, or the parent's schema declares no `independent_of`; otherwise a (possibly empty) list.
 * @property ownershipBlocked true when the cascade was suppressed because the parent has an active claim held by a
 *   principal other than the write's caller ([FenceGuard]; a write with no caller is fenced by any active claim).
 *   [applied] is false and the parent keeps its role and claim. Checked before every other cascade gate. Never carries
 *   the holder.
 * @property seatBlocked true when the cascade was suppressed because the parent is a seat-enforced member of an open run
 *   and the write's caller could not send the equivalent user trigger to it. [applied] is false and the parent keeps its
 *   role and claim. Checked after ownership and before every other cascade gate. Carries no seat, run or holder.
 */
data class AdvanceCascadeEvent(
    val itemId: UUID,
    val title: String,
    val previousRole: Role,
    val targetRole: Role,
    val applied: Boolean,
    val statusLabel: String? = null,
    val gateBlocked: Boolean = false,
    val gateMissingNotes: List<NoteSchemaEntry> = emptyList(),
    val gateReason: String? = null,
    val resourceBlocked: Boolean = false,
    val contendedResources: List<String> = emptyList(),
    val roleBlocked: Boolean = false,
    val dependencyBlocked: Boolean = false,
    val blockers: List<BlockerInfo> = emptyList(),
    val violations: List<IndependenceViolation>? = null,
    val ownershipBlocked: Boolean = false,
    val seatBlocked: Boolean = false
)

/** A downstream item that became fully unblocked as a result of the primary advance. */
data class AdvanceUnblockedItem(
    val itemId: UUID,
    val title: String
)

/**
 * Structured result of a successful advance.
 *
 * Carries everything the caller needs to build its response without re-querying: the role
 * change, the applied item, the resolved schema + target role (for expectedNotes /
 * guidanceKey / skillPointer, plus skillPointers / skillMode for a multi-skill or method-on-diff note), and the cascade + unblock side effects.
 *
 * Contains NO JSON - the `advance` tool's `transition` op maps this to its response element (MCP and
 * `POST /api/v1/ops/advance` share the mapping).
 */
data class AdvanceResult(
    val itemId: UUID,
    val previousRole: Role,
    val newRole: Role,
    val trigger: String,
    val applied: Boolean,
    /** The persisted item after the transition (carries the final statusLabel). */
    val appliedItem: WorkItem,
    /** Effective status label applied to the item, or null. */
    val statusLabel: String?,
    /** Optional human-readable summary recorded on the transition. */
    val summary: String?,
    /** Actor attribution recorded on the transition, or null. */
    val actorClaim: ActorClaim?,
    /** Verification attached to the actor claim, or null. */
    val verification: VerificationResult?,
    /** Cascade transitions applied (or suppressed) up the ancestor chain. */
    val cascadeEvents: List<AdvanceCascadeEvent>,
    /** Downstream items that became fully unblocked. */
    val unblockedItems: List<AdvanceUnblockedItem>,
    /** Resolved (trait-merged) schema for the item, or null in schema-free mode. */
    val resolvedSchema: WorkItemSchema?,
    /**
     * A2 independence-attestation findings for the PRIMARY transition — null iff the note gate did not
     * run for the trigger, independence mode is OFF, or the schema declares no `independent_of` in any
     * phase; otherwise a (possibly empty) list, populated in warn mode too.
     */
    val violations: List<IndependenceViolation>? = null
)

/**
 * Outcome of [AdvanceService.advance]: either a structured [AdvanceResult] or a structured
 * [AdvanceFailure]. Modeled as a sealed type so callers exhaustively handle both paths.
 */
sealed class AdvanceOutcome {
    data class Success(
        val result: AdvanceResult
    ) : AdvanceOutcome()

    data class Failure(
        val failure: AdvanceFailure
    ) : AdvanceOutcome()
}

/**
 * Catalog errors for the [AdvanceFailure]s raised outside the transition policy, so every failure carries a
 * [DomainError] (the mappers read `kind` from it).
 */
internal object AdvanceErrors {
    fun invalidField(
        field: String,
        reason: String,
        received: String?,
        message: String
    ): DomainError =
        DomainError(
            code = ErrorCode.INVALID_REQUEST,
            message = message,
            detail = ErrorDetail.InvalidRequest(listOf(FieldViolation(field, reason, received)))
        )

    fun unauthenticated(reason: String): DomainError = DomainError(ErrorCode.UNAUTHENTICATED, reason.ifBlank { "Authentication required" })

    fun itemNotFound(id: UUID): DomainError =
        DomainError(
            code = ErrorCode.NOT_FOUND,
            message = "WorkItem not found with id: $id",
            detail = ErrorDetail.NotFound(EntityKind.ITEM, id.toString()),
            fixArgs = mapOf("kind" to "item", "id" to id.toString())
        )

    fun notApplicable(
        item: WorkItem,
        trigger: Trigger.User
    ): DomainError =
        DomainError(
            code = ErrorCode.INVALID_TRANSITION,
            message = "Trigger '${trigger.wire}' is not applicable to item ${item.id} in role ${item.role.wireOrNone()}",
            detail = ErrorDetail.InvalidTransition(item.id, item.role.wireOrNone(), trigger.wire, emptyList()),
            fixArgs = mapOf("itemId" to item.id.toString(), "trigger" to trigger.wire, "fromRole" to item.role.wireOrNone())
        )

    /**
     * The `resource_unavailable` error for [resources], each with its declared requirement mode. An empty list is a
     * defect of the caller (a contention names at least one resource), reported as `internal`, never as a made-up key.
     */
    fun contended(
        itemId: UUID,
        resources: List<ResourceRef>,
        retryAfterMs: Long?
    ): DomainError =
        if (resources.isEmpty()) {
            DomainError(ErrorCode.INTERNAL, "A lease contention named no resource for item $itemId")
        } else {
            DomainError(
                code = ErrorCode.RESOURCE_UNAVAILABLE,
                message = "Resource(s) currently held by another work item: ${resources.joinToString { it.name }}",
                detail = ErrorDetail.ResourceUnavailable(itemId, resources, retryAfterMs),
                fixArgs = mapOf("itemId" to itemId.toString())
            )
        }
}

/**
 * The caller's raw typed-block fields of a block or hold (R26); a null member was not supplied. Validated and
 * defaulted inside the advance unit.
 */
data class BlockInput(
    val reason: BlockedReason?,
    val decisionId: UUID?,
    /**
     * True when the caller's restricted scope cannot see the decision [decisionId] names (missing, or its root fails the
     * scope check). It then reads as "names no decision", exactly like an unused id, so existence is not disclosed.
     */
    val decisionHidden: Boolean = false
)
