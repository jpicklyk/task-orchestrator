package io.github.jpicklyk.mcptask.current.run.internal.app

import io.github.jpicklyk.mcptask.current.model.error.Outcome
import java.util.UUID

/** One seat assignment a run close ended while it was still active: the member [itemId] and the [seat] name. */
data class InFlightSeat(
    val itemId: UUID,
    val seat: String
)

/**
 * The claim holder pair of one active seat assignee: the principal the assignment's token is bound to and the
 * assignment id. A member claim is the assignee's when BOTH columns match (`claimed_by`, `claim_assignment_id`).
 */
data class AssigneeHolder(
    val principalId: String,
    val assignmentId: UUID
)

/**
 * What a run close needs to know about the run's seat assignments, and how it ends them.
 *
 * The run-token row (stored seat value `orchestrator`) is a token, not a member seat: [activeCount] does not count it and
 * [endActive] never reports it, though it ends it with the others.
 */
interface RunSeatPort {
    /** The number of member-seat assignments of [runId] that are still active (the run-token row is not counted). */
    suspend fun activeCount(runId: UUID): Int

    /** The holder pairs of the run's active seat assignees (the run-token row included): the claims a close may clear. */
    suspend fun assigneeHolders(runId: UUID): Set<AssigneeHolder>

    /**
     * Ends every active assignment of [runId] (the run-token row included) with [outcome], a `run_seats` outcome wire
     * value, and returns the member seats it ended. Joins the caller's unit.
     */
    suspend fun endActive(
        runId: UUID,
        outcome: String
    ): List<InFlightSeat>
}

/**
 * The seat assignments of a run as the run service uses them: [RunSeatPort] for the close, and [endForItems] for items that
 * leave the run. [NONE] answers for every run: nothing is active, nobody is an assignee and nothing is ended (a run
 * service built without seats, in tests).
 */
interface RunMemberSeats : RunSeatPort {
    /**
     * Ends every active seat on [itemIds] in [runId] because those items left the run: outcome `abandoned`, each
     * holder's claims released, one `seat.ended` per seat. Joins the caller's unit; an [Outcome.Err] rolls it back.
     */
    suspend fun endForItems(
        runId: UUID,
        rootId: UUID,
        itemIds: List<UUID>
    ): Outcome<Unit>

    companion object {
        /** No seat assignments exist. */
        val NONE: RunMemberSeats =
            object : RunMemberSeats {
                override suspend fun activeCount(runId: UUID): Int = 0

                override suspend fun assigneeHolders(runId: UUID): Set<AssigneeHolder> = emptySet()

                override suspend fun endActive(
                    runId: UUID,
                    outcome: String
                ): List<InFlightSeat> = emptyList()

                override suspend fun endForItems(
                    runId: UUID,
                    rootId: UUID,
                    itemIds: List<UUID>
                ): Outcome<Unit> = Outcome.Ok(Unit)
            }
    }
}
