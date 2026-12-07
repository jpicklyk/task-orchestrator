package io.github.jpicklyk.mcptask.current.report.internal.app

import io.github.jpicklyk.mcptask.current.model.item.BlockedReason
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestStatus
import io.github.jpicklyk.mcptask.current.model.run.RunStatus
import io.github.jpicklyk.mcptask.current.platform.port.AccessScope
import io.github.jpicklyk.mcptask.current.platform.port.ReadScope
import io.github.jpicklyk.mcptask.current.report.ReportStoreProvider
import io.github.jpicklyk.mcptask.current.run.RunFacts
import java.time.Instant
import java.util.UUID

/**
 * Reads the [BoardParts] over the existing store ports, inside the caller's read unit. The statement count is one
 * frontier read per listed run plus a constant: closed runs are never listed, and the frontier is read for the first
 * [BoardAssembler.RUNS_CAP] runs only.
 */
internal class BoardReader(
    private val runFacts: RunFacts
) {
    /**
     * The parts over the roots in scope: [rootId] alone when given (the caller has already checked it against [scope]),
     * else every root of [scope].
     */
    suspend fun read(
        unit: ReadScope<ReportStoreProvider>,
        scope: AccessScope,
        rootId: UUID?,
        now: Instant
    ): BoardParts {
        val stores = unit.stores
        val roots = if (rootId != null) setOf(rootId) else scope.rootIds
        // two filtered reads: a null status would also read every closed run
        val runs =
            (stores.runStore().list(roots, RunStatus.OPEN) + stores.runStore().list(roots, RunStatus.PAUSED))
                .sortedWith(BoardAssembler.RUN_ORDER)
        val pending = stores.decisionRequestStore().list(rootIds = roots, statuses = PENDING)
        val blocked = stores.itemStore().findByRoles(setOf(Role.BLOCKED), roots, Int.MAX_VALUE, 0, scope)
        val refs =
            blocked.items
                .filter { it.effectiveBlockedReason == BlockedReason.AWAITING_DECISION }
                .mapNotNullTo(LinkedHashSet()) { it.blockedRef }
        val referenced = if (refs.isEmpty()) emptyList() else stores.decisionRequestStore().findByIds(refs)
        val frontiers = runs.take(BoardAssembler.RUNS_CAP).associate { it.id to runFacts.frontierCounts(it, scope, now) }
        return BoardParts(
            rootId = rootId,
            now = now,
            runs = runs,
            frontiers = frontiers,
            pending = pending,
            blocked = blocked.items,
            blockedTotal = blocked.total,
            referenced = referenced
        )
    }

    private companion object {
        val PENDING: Set<DecisionRequestStatus> = DecisionRequestStatus.entries.filterTo(LinkedHashSet()) { it.isPending }
    }
}
