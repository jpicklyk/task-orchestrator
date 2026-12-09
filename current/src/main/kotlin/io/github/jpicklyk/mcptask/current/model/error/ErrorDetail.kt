package io.github.jpicklyk.mcptask.current.model.error

import java.time.Instant
import java.util.UUID

/** Entity families that errors can refer to. */
enum class EntityKind { ITEM, NOTE, DEPENDENCY, DOCUMENT, RUN, ROOT, LEASE, CONFIG, SEAT, DECISION }

/** Scope that a `forbidden` error says the caller lacks. */
enum class ForbiddenScope { ROOT, TAG, CAPABILITY, HOST, PRINCIPAL_KIND }

/** One offending request field. */
data class FieldViolation(
    val field: String,
    val reason: String,
    val received: String? = null
)

/** One note an item still needs before it can advance. */
data class MissingNote(
    val key: String,
    val role: String,
    val seat: String? = null
)

/** One blocking dependency. */
data class Blocker(
    val id: UUID,
    val role: String
)

/** One contended shared resource. */
data class ResourceRef(
    val name: String,
    val mode: String
)

/** One blocking finding of a gate that is not a missing note (today: an independence-attestation conflict). */
data class GateViolation(
    val gate: String,
    val reason: String
)

/**
 * One configuration finding: [path] is an RFC 6901 JSON Pointer into the config document (the root is the empty
 * string; an object key containing `~` or `/` is escaped as `~0` / `~1`) and [reason] says what is wrong there.
 */
data class ConfigViolation(
    val path: String,
    val reason: String
)

/**
 * Code-specific error detail. One nested data class per [ErrorCode] that defines a detail
 * (see [ErrorCode.detailClass]). Details must never carry another principal's identity.
 */
sealed interface ErrorDetail {
    data class InvalidRequest(
        val fields: List<FieldViolation>
    ) : ErrorDetail {
        init {
            require(fields.isNotEmpty()) { "fields must not be empty" }
        }
    }

    data class UnknownParameter(
        val parameters: List<String>
    ) : ErrorDetail {
        init {
            require(parameters.isNotEmpty()) { "parameters must not be empty" }
        }
    }

    /** [id] is null only when the unit-of-work boundary translates a raw FK violation; services that know the id must set it. */
    data class NotFound(
        val kind: EntityKind,
        val id: String?
    ) : ErrorDetail

    data class AmbiguousId(
        val prefix: String,
        val candidates: List<UUID>
    ) : ErrorDetail {
        init {
            require(candidates.size >= 2) { "candidates must contain at least 2 ids" }
        }
    }

    data class VersionConflict(
        val kind: EntityKind,
        val id: String,
        val expected: Long,
        val actual: Long
    ) : ErrorDetail {
        init {
            require(expected != actual) { "expected and actual versions must differ" }
        }
    }

    /** [existingId] is null only for a raw unique-constraint translation at the unit-of-work boundary. */
    data class Duplicate(
        val kind: EntityKind,
        val id: String? = null,
        val existingId: String?
    ) : ErrorDetail

    data class IdempotencyMismatch(
        val idempotencyKey: String
    ) : ErrorDetail

    data class InvalidTransition(
        val itemId: UUID,
        val fromRole: String,
        val trigger: String,
        val allowed: List<String>
    ) : ErrorDetail

    /** [violations] is null unless blocking findings other than missing notes exist (an independence-only block has an empty [missing]). */
    data class GateBlocked(
        val itemId: UUID,
        val role: String,
        val missing: List<MissingNote>,
        val violations: List<GateViolation>? = null
    ) : ErrorDetail {
        init {
            require(missing.isNotEmpty() || !violations.isNullOrEmpty()) { "missing and violations must not both be empty" }
        }
    }

    data class DependencyUnmet(
        val itemId: UUID,
        val blockers: List<Blocker>
    ) : ErrorDetail {
        init {
            require(blockers.isNotEmpty()) { "blockers must not be empty" }
        }
    }

    data class CycleDetected(
        val path: List<UUID>
    ) : ErrorDetail {
        init {
            require(path.isNotEmpty()) { "path must not be empty" }
        }
    }

    data class ClaimHeld(
        val itemId: UUID,
        val expiresAt: Instant,
        val retryAfterMs: Long
    ) : ErrorDetail

    data class NotClaimHolder(
        val itemId: UUID
    ) : ErrorDetail

    /**
     * [seat] is the caller's seat-token seat, null when the caller carries no seat token (the member is then omitted).
     * [runId] is the open run whose seat rule refused the caller: the run token of that run may always send the trigger.
     */
    data class SeatForbidden(
        val itemId: UUID,
        val seat: String?,
        val action: String,
        val allowedSeats: List<String>,
        val runId: UUID
    ) : ErrorDetail

    /** [runId] is the open run whose seat rule owns the key (null for the plain owner-actor refusal). */
    data class NoteOwnedByOther(
        val itemId: UUID,
        val key: String,
        val ownerSeat: String? = null,
        val runId: UUID? = null
    ) : ErrorDetail

    data class NoteTooLong(
        val key: String,
        val max: Int,
        val actual: Int
    ) : ErrorDetail {
        init {
            require(actual > max) { "actual must exceed max" }
        }
    }

    data class ResourceUnavailable(
        val itemId: UUID,
        val resources: List<ResourceRef>,
        val retryAfterMs: Long? = null
    ) : ErrorDetail {
        init {
            require(resources.isNotEmpty()) { "resources must not be empty" }
        }
    }

    /** The run is closed; [terminalReason] is its wire terminal reason. */
    data class RunClosed(
        val runId: UUID,
        val terminalReason: String
    ) : ErrorDetail

    /** The run is paused and the operation needs an open run; [pauseReason] is the wire pause reason. */
    data class RunPaused(
        val runId: UUID,
        val pauseReason: String,
        val pauseDecisionId: UUID? = null
    ) : ErrorDetail

    /** The run already has [active] member seats assigned, its `maxActiveSeats` cap [max]; retry when a seat ends. */
    data class RunAtCapacity(
        val runId: UUID,
        val active: Int,
        val max: Int
    ) : ErrorDetail

    /** The run's [status] does not allow the operation; [allowed] lists what it accepts now (`close:<reason>` for closes). */
    data class InvalidRunState(
        val runId: UUID,
        val status: String,
        val allowed: List<String>
    ) : ErrorDetail

    /** The decision is answered or withdrawn and takes no further ack, answer or withdraw; [status] is its wire status. */
    data class DecisionClosed(
        val decisionId: UUID,
        val status: String
    ) : ErrorDetail

    data class SchemaViolation(
        val type: String? = null,
        val reason: String,
        val availableTypes: List<String>? = null,
        val availableTraits: List<String>? = null
    ) : ErrorDetail

    data class SchemaPinnedConflict(
        val itemId: UUID,
        val pinnedVersion: String,
        val currentVersion: String
    ) : ErrorDetail

    data class ConfigInvalid(
        val errors: List<ConfigViolation>
    ) : ErrorDetail {
        init {
            require(errors.isNotEmpty()) { "errors must not be empty" }
        }
    }

    data class PayloadTooLarge(
        val max: Long,
        val actual: Long
    ) : ErrorDetail {
        init {
            require(actual > max) { "actual must exceed max" }
        }
    }

    data class Forbidden(
        val scope: ForbiddenScope,
        val required: String
    ) : ErrorDetail

    data class Unavailable(
        val retryAfterMs: Long
    ) : ErrorDetail
}
