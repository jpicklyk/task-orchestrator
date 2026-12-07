package io.github.jpicklyk.mcptask.current.run

import io.github.jpicklyk.mcptask.current.model.item.BlockedReason
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequest
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestStatus
import io.github.jpicklyk.mcptask.current.model.run.Run
import io.github.jpicklyk.mcptask.current.model.run.RunLiveness
import io.github.jpicklyk.mcptask.current.model.run.RunSeat
import io.github.jpicklyk.mcptask.current.platform.port.AccessScope
import io.github.jpicklyk.mcptask.current.platform.port.Clock
import io.github.jpicklyk.mcptask.current.platform.port.UnitOfWork
import io.github.jpicklyk.mcptask.current.run.internal.app.RunFrontierQueries
import java.time.Duration
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID

/**
 * [RunFacts] over the W5 tables (plan R28): runs and membership ([io.github.jpicklyk.mcptask.current.run.RunStore]),
 * seat assignments ([io.github.jpicklyk.mcptask.current.run.RunSeatStore]), decision requests and items.
 * Every method is a [UnitOfWork.read] that JOINS the caller's unit (a report read, or the close write when the rollup is
 * snapshotted), and issues a constant number of statements whatever the members, seats or decisions. The time-dependent
 * facts (stalled seats, effective severity) are read at [clock]'s now, to the millisecond.
 */
class StoreRunFacts(
    private val unitOfWork: UnitOfWork<RunStoreProvider>,
    private val clock: Clock
) : RunFacts {
    /** The run row as a [RunHeader] (instants to the millisecond, the precision the row keeps). */
    override suspend fun run(runId: UUID): RunHeader? =
        unitOfWork.read {
            val run = stores.runStore().getById(runId) ?: return@read null
            RunHeader(
                status = run.status,
                terminalReason = run.terminalReason,
                openedAt = run.openedAt.truncatedTo(ChronoUnit.MILLIS),
                closedAt = run.closedAt?.truncatedTo(ChronoUnit.MILLIS),
                rootId = run.rootId
            )
        }

    /** The CURRENT members (`run_items`). */
    override suspend fun members(runId: UUID): Set<UUID> =
        unitOfWork.read { stores.runStore().members(runId).toCollection(LinkedHashSet()) }

    /**
     * The items of [itemIds] in the blocked role, counted by effective reason wire (a legacy NULL reason reads `manual`),
     * in reason-wire order; the counts sum to the blocked items among [itemIds].
     */
    override suspend fun blockedReasons(itemIds: Set<UUID>): Map<String, Int> {
        if (itemIds.isEmpty()) return emptyMap()
        return unitOfWork.read {
            stores
                .itemStore()
                .findByIdSet(itemIds)
                .mapNotNull { it.effectiveBlockedReason?.wire }
                .groupingBy { it }
                .eachCount()
                .toSortedMap()
        }
    }

    /**
     * The blocked `awaiting_decision` items of [itemIds] whose decision no longer waits for an answer (answered,
     * withdrawn or gone): the work view's `resumable` rule.
     */
    override suspend fun resumable(itemIds: Set<UUID>): Int {
        if (itemIds.isEmpty()) return 0
        return unitOfWork.read {
            val awaiting =
                stores
                    .itemStore()
                    .findByIdSet(itemIds)
                    .filter { it.role == Role.BLOCKED && it.effectiveBlockedReason == BlockedReason.AWAITING_DECISION }
            if (awaiting.isEmpty()) return@read 0
            val refs = awaiting.mapNotNullTo(LinkedHashSet()) { it.blockedRef }
            val decisions =
                if (refs.isEmpty()) emptyMap() else stores.decisionRequestStore().findByIds(refs).associateBy { it.id }
            awaiting.count { item -> decisions[item.blockedRef]?.status?.isPending != true }
        }
    }

    /** The run's decisions still open or acknowledged, by class and by effective severity at now (overdue reads one step up). */
    override suspend fun openDecisions(runId: UUID): DecisionCounts {
        val now = clock.now().truncatedTo(ChronoUnit.MILLIS)
        return unitOfWork.read {
            val open =
                stores
                    .decisionRequestStore()
                    .list(runId = runId, statuses = PENDING)
            decisionCounts(open, now)
        }
    }

    /**
     * The active member seats of the run and those of them stalled under the run's
     * `stallAfterSeconds` at now, silent longest first (then item id, then seat), at most [limit] entries; `count` is the
     * true number. Null when there is no such run.
     */
    override suspend fun stalledSeats(
        runId: UUID,
        limit: Int
    ): StalledSeats? {
        val now = clock.now().truncatedTo(ChronoUnit.MILLIS)
        return unitOfWork.read {
            val run = stores.runStore().getById(runId) ?: return@read null
            stalledOf(run, stores.runSeatStore().memberSeats(runId), now, limit)
        }
    }

    /** Every member-seat assignment of the run, ended ones included, and the highest attempt. */
    override suspend fun attempts(runId: UUID): AttemptCounts =
        unitOfWork.read {
            val rows = stores.runSeatStore().memberSeats(runId, includeEnded = true)
            AttemptCounts(total = rows.size, max = rows.maxOfOrNull { it.attempt } ?: 0)
        }

    /** The sizes of [RunFrontierQueries.frontier], so the counts follow the one frontier rule. */
    override suspend fun frontierCounts(
        run: Run,
        scope: AccessScope,
        now: Instant
    ): RunFrontierCounts? {
        val frontier = RunFrontierQueries(unitOfWork).frontier(run.id, now, scope) ?: return null
        return RunFrontierCounts(
            counts = frontier.counts,
            ready = frontier.ready.size,
            inFlight = frontier.inFlight.size,
            waiting = frontier.waiting.size,
            stalledSeatItems = frontier.inFlight.filter { it.stalled }.map { it.itemId }
        )
    }

    /**
     * Every fact for [run] with one read per table: the member items, the run's seats (ended ones included), the run's
     * decisions (any status) and, only when a member awaits a decision, the referenced decisions. The header comes from
     * [run] itself.
     */
    override suspend fun snapshot(
        run: Run,
        members: Set<UUID>,
        stalledLimit: Int
    ): RunFactsSnapshot {
        val now = clock.now().truncatedTo(ChronoUnit.MILLIS)
        return unitOfWork.read {
            val items = if (members.isEmpty()) emptyList() else stores.itemStore().findByIdSet(members)
            val awaiting = items.filter { it.role == Role.BLOCKED && it.effectiveBlockedReason == BlockedReason.AWAITING_DECISION }
            val refs = awaiting.mapNotNullTo(LinkedHashSet()) { it.blockedRef }
            val referenced =
                if (refs.isEmpty()) emptyMap() else stores.decisionRequestStore().findByIds(refs).associateBy { it.id }
            val allDecisions = stores.decisionRequestStore().list(runId = run.id)
            val open = allDecisions.filter { it.status in PENDING }
            val allSeats = stores.runSeatStore().memberSeats(run.id, includeEnded = true)
            val active = allSeats.filter { it.isActive }
            RunFactsSnapshot(
                header =
                    RunHeader(
                        status = run.status,
                        terminalReason = run.terminalReason,
                        openedAt = run.openedAt.truncatedTo(ChronoUnit.MILLIS),
                        closedAt = run.closedAt?.truncatedTo(ChronoUnit.MILLIS),
                        rootId = run.rootId
                    ),
                blockedReasons =
                    items
                        .mapNotNull { it.effectiveBlockedReason?.wire }
                        .groupingBy { it }
                        .eachCount()
                        .toSortedMap(),
                resumable = awaiting.count { item -> referenced[item.blockedRef]?.status?.isPending != true },
                decisions = decisionCounts(open, now),
                seats = stalledOf(run, active, now, stalledLimit),
                attempts = AttemptCounts(total = allSeats.size, max = allSeats.maxOfOrNull { it.attempt } ?: 0)
            )
        }
    }

    private fun decisionCounts(
        open: List<DecisionRequest>,
        now: Instant
    ): DecisionCounts =
        DecisionCounts(
            open = open.size,
            byClass = open.groupingBy { it.decisionClass }.eachCount().toSortedMap(),
            bySeverity = open.groupingBy { it.effectiveSeverity(now).wire }.eachCount().toSortedMap()
        )

    private fun stalledOf(
        run: Run,
        active: List<RunSeat>,
        now: Instant,
        limit: Int
    ): StalledSeats {
        val stalled =
            active
                .filter { RunLiveness.isSeatStalled(it, now, run.stallAfterSeconds) }
                .map { seat ->
                    StalledSeat(
                        seat = seat.seat,
                        itemId = requireNotNull(seat.itemId) { "a member seat names its item" },
                        silentMs = Duration.between(RunLiveness.seatReference(seat), now).toMillis()
                    )
                }.sortedWith(compareByDescending<StalledSeat> { it.silentMs }.thenBy { it.itemId.toString() }.thenBy { it.seat })
        return StalledSeats(active = active.size, stalled = stalled.take(limit.coerceAtLeast(0)), count = stalled.size)
    }

    companion object {
        private val PENDING: Set<DecisionRequestStatus> = setOf(DecisionRequestStatus.OPEN, DecisionRequestStatus.ACKNOWLEDGED)
    }
}
