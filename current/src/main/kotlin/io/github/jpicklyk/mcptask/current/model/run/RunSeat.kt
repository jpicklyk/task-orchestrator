package io.github.jpicklyk.mcptask.current.model.run

import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.schema.SeatDefinition
import java.time.Instant
import java.util.UUID

/** Whether a seat assignment is still running. */
enum class RunSeatStatus(
    val wire: String
) {
    ACTIVE("active"),
    ENDED("ended");

    companion object {
        fun fromWire(value: String): RunSeatStatus? = entries.firstOrNull { it.wire == value }
    }
}

/**
 * How a seat assignment ended. [DONE], [FAILED] and [ABANDONED] are what a seat reports itself (`end_seat`); the server
 * also ends the seats of an item that leaves the run as [ABANDONED];
 * [SUPERSEDED] (a re-assignment of the same seat) and [RUN_CLOSED] (the run's close) are server-only.
 */
enum class RunSeatOutcome(
    val wire: String
) {
    DONE("done"),
    FAILED("failed"),
    ABANDONED("abandoned"),
    SUPERSEDED("superseded"),
    RUN_CLOSED("run_closed");

    companion object {
        fun fromWire(value: String): RunSeatOutcome? = entries.firstOrNull { it.wire == value }
    }
}

/** One pointer a seat leaves when it ends: [kind] is one of [RunSeat.LINK_KINDS], [ref] what it points at. */
data class RunSeatLink(
    val kind: String,
    val ref: String
)

/**
 * One seat assignment of a run (`run_seats`): [seat] on member [itemId], attempt [attempt], held by the principal
 * [principalId] that the assignment's token is bound to. The token itself is never kept; [tokenHash] is its lowercase hex
 * SHA-256.
 *
 * The [ORCHESTRATOR] run-token row is the one run-scoped row: its [itemId] is null.
 */
data class RunSeat(
    val id: UUID = UUID.randomUUID(),
    val runId: UUID,
    val itemId: UUID?,
    val seat: String,
    val attempt: Int,
    val principalId: String,
    val tokenHash: String,
    val status: RunSeatStatus = RunSeatStatus.ACTIVE,
    val outcome: RunSeatOutcome? = null,
    val summary: String? = null,
    val links: List<RunSeatLink> = emptyList(),
    val hints: Map<String, String> = emptyMap(),
    val assignedAt: Instant,
    val endedAt: Instant? = null,
    val lastSeenAt: Instant? = null
) {
    init {
        require(seat.isNotEmpty() && seat.length <= MAX_SEAT_LENGTH) { "seat must be 1 to $MAX_SEAT_LENGTH characters" }
        require(attempt >= 1) { "attempt must be at least 1" }
        require((itemId == null) == (seat == ORCHESTRATOR)) { "only the run-token row is run-scoped (no item)" }
        require((status == RunSeatStatus.ACTIVE) == (outcome == null && endedAt == null)) {
            "an active seat has no outcome or end time, an ended one has both"
        }
        require(summary == null || summary.length <= MAX_SUMMARY_LENGTH) { "summary must be at most $MAX_SUMMARY_LENGTH characters" }
        require(links.size <= MAX_LINKS) { "at most $MAX_LINKS links" }
    }

    /** True for the run-token row. */
    val isOrchestrator: Boolean get() = seat == ORCHESTRATOR

    val isActive: Boolean get() = status == RunSeatStatus.ACTIVE

    companion object {
        /**
         * The run-token row `open` creates, held by the run's orchestrator; it is never a seat of an item's schema. The value
         * equals the reserved note owner ([io.github.jpicklyk.mcptask.current.model.note.OwningSeat.ORCHESTRATOR]) by design:
         * the run token writes the orchestrator's notes.
         */
        const val ORCHESTRATOR = "orchestrator"

        /** The review seat a seat-less item may be assigned when its schema has a review phase. */
        const val REVIEWER = "reviewer"

        /** The default seat of the queue phase. */
        const val PLANNER = "planner"

        /** The default seat that enters the work phase. */
        const val IMPLEMENTER = "implementer"

        /** The seats a seat-less (or schema-free) item may always be assigned. */
        val DEFAULT_SEATS: Set<String> = setOf(IMPLEMENTER, PLANNER)

        /**
         * The seats a seat-less (or schema-free) item may be assigned: [DEFAULT_SEATS], plus [REVIEWER] when its
         * resolved schema has a review phase ([hasReviewPhase], any review-role note).
         */
        fun defaultSeats(hasReviewPhase: Boolean): Set<String> = defaultSeatDefinitions(hasReviewPhase).mapTo(LinkedHashSet()) { it.name }

        /**
         * The facts of [defaultSeats], in phase order, served on a seat-less item's schema read (decision 0024): `planner`
         * in the queue phase, `implementer` entering the work phase, and `reviewer` in the review phase when the schema has
         * one. The phases and the entering seat are the ones the plugin's seat hooks assumed for these names before the
         * server served them. They declare no `rules`, `skills`, `writes` or dispatch: a run never dispatches them.
         * `assign` accepts them for any seat-less item, a `lifecycle: none` one included, but the schema read serves no
         * `defaultSeats` for a `lifecycle: none` schema, which has no phases.
         */
        fun defaultSeatDefinitions(hasReviewPhase: Boolean): List<SeatDefinition> =
            listOfNotNull(
                SeatDefinition(name = PLANNER, phase = Role.QUEUE),
                SeatDefinition(name = IMPLEMENTER, phase = Role.WORK, enters = true),
                SeatDefinition(name = REVIEWER, phase = Role.REVIEW).takeIf { hasReviewPhase },
            )

        const val MAX_SEAT_LENGTH = 64
        const val MAX_SUMMARY_LENGTH = 500
        const val MAX_LINKS = 10
        const val MAX_LINK_REF_LENGTH = 200

        /** The kinds a seat link may name. */
        val LINK_KINDS: Set<String> = setOf("item", "note", "doc", "commit", "url")
    }
}
