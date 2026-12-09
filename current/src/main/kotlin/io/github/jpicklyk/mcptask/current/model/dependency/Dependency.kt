package io.github.jpicklyk.mcptask.current.model.dependency

import io.github.jpicklyk.mcptask.current.model.error.ValidationException
import java.time.Instant
import java.util.UUID

/**
 * A directed dependency between two WorkItems.
 *
 * UNIQUE constraint: (fromItemId, toItemId, type)
 * ON DELETE CASCADE on both foreign keys.
 */
data class Dependency(
    val id: UUID = UUID.randomUUID(),
    val fromItemId: UUID,
    val toItemId: UUID,
    val type: DependencyType = DependencyType.BLOCKS,
    val unblockAt: String? = null,
    val createdAt: Instant = Instant.now()
) {
    init {
        validate()
    }

    fun validate() {
        if (fromItemId == toItemId) throw ValidationException("A dependency cannot reference the same item on both sides")
        if (type == DependencyType.RELATES_TO && unblockAt != null) {
            throw ValidationException("RELATES_TO dependencies cannot have an unblockAt threshold (no blocking semantics)")
        }
        unblockAt?.let { threshold ->
            val validThresholds = setOf("queue", "work", "review", "terminal")
            if (threshold.lowercase() !in validThresholds) {
                throw ValidationException("unblockAt must be one of: queue, work, review, terminal. Got: '$threshold'")
            }
        }
    }

    /**
     * Returns the effective unblock role threshold.
     * If unblockAt is null, defaults to "terminal".
     * Returns null for RELATES_TO dependencies (no blocking semantics).
     */
    fun effectiveUnblockRole(): String? {
        if (type == DependencyType.RELATES_TO) return null
        return unblockAt ?: "terminal"
    }

    /**
     * The storage form of this dependency. IS_BLOCKED_BY from a to b becomes BLOCKS from b to a, keeping the
     * same id, unblockAt and createdAt; BLOCKS and RELATES_TO are returned unchanged. IS_BLOCKED_BY survives
     * only as an input alias, so no IS_BLOCKED_BY row is ever stored.
     */
    fun normalized(): Dependency =
        if (type == DependencyType.IS_BLOCKED_BY) {
            copy(fromItemId = toItemId, toItemId = fromItemId, type = DependencyType.BLOCKS)
        } else {
            this
        }

    /**
     * This dependency oriented as (blocker, blocked), or null for RELATES_TO (no blocking
     * semantics). BLOCKS: [fromItemId] blocks [toItemId]. IS_BLOCKED_BY: [fromItemId] is blocked
     * by [toItemId], so the pair is swapped.
     */
    fun blockingEdge(): Pair<UUID, UUID>? = type.orientBlocking(fromItemId, toItemId)

    /** The item that blocks the other side, or null for RELATES_TO. See [blockingEdge]. */
    fun blockerId(): UUID? = blockingEdge()?.first

    /** The item blocked by the other side, or null for RELATES_TO. See [blockingEdge]. */
    fun blockedId(): UUID? = blockingEdge()?.second

    companion object {
        /**
         * The `invalid_request` field reason of a BLOCKS edge with a lifecycle-free endpoint. Telemetry matches it to
         * count lifecycle-free rejections (`call_log.lifecycle_free_rejections`), so the text is a contract.
         */
        const val LIFECYCLE_FREE_ENDPOINT_REASON = "a lifecycle-free item cannot be an endpoint of a BLOCKS dependency; use RELATES_TO"

        /**
         * The `invalid_request` field reason of a BLOCKS edge between an item and its own ancestor or descendant: such an
         * edge ties an item to its own subtree. A gated parent cannot complete before its children, so an ancestor that
         * blocks a descendant at terminal deadlocks, and the rule refuses the whole class.
         */
        const val ANCESTOR_DESCENDANT_REASON =
            "a BLOCKS dependency cannot join an item and its own ancestor or descendant; use RELATES_TO"
    }
}
