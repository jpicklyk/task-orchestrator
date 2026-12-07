package io.github.jpicklyk.mcptask.current.report.internal.app

import io.github.jpicklyk.mcptask.current.model.item.BlockedReason
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequest
import io.github.jpicklyk.mcptask.current.model.run.DecisionWaitingOn
import io.github.jpicklyk.mcptask.current.model.run.Run
import io.github.jpicklyk.mcptask.current.model.run.RunLiveness
import io.github.jpicklyk.mcptask.current.model.run.RunPauseReason
import io.github.jpicklyk.mcptask.current.model.run.RunStatus
import io.github.jpicklyk.mcptask.current.run.RunFrontierCounts
import java.time.Instant
import java.util.UUID

/**
 * The inputs of [BoardAssembler.assemble], all read at [now]. [runs] are every open and paused run; [frontiers] holds
 * the frontier sizes by run id, read for the listed runs only. [pending] are the open and acknowledged decisions,
 * [blocked] every blocked item (with [blockedTotal] their count) and [referenced] the decisions the
 * `awaiting_decision` ones point at.
 */
data class BoardParts(
    val rootId: UUID?,
    val now: Instant,
    val runs: List<Run>,
    val frontiers: Map<UUID, RunFrontierCounts?>,
    val pending: List<DecisionRequest>,
    val blocked: List<WorkItem>,
    val blockedTotal: Int,
    val referenced: List<DecisionRequest>
)

/** One listed run; a null [frontier] (not tracked) omits the members it feeds. */
data class BoardRun(
    val runId: UUID,
    val status: RunStatus,
    val pauseReason: RunPauseReason?,
    val label: String?,
    val frontier: RunFrontierCounts?,
    val orchestratorSilent: Boolean,
    val decisionsOpen: Int
)

/** The pending decisions by routing; [overdue] overlaps the other three counts. */
data class BoardDecisions(
    val pending: Int,
    val unrouted: Int,
    val waitingOnDirector: Int,
    val waitingOnUser: Int,
    val overdue: Int
)

/** The blocked items: [total] in the blocked role, and [byReason] by effective reason (key-sorted, zero omitted). */
data class BoardBlocked(
    val total: Int,
    val byReason: Map<String, Int>
)

/**
 * The closed set of attention kinds, in wire order. [fullIds] is true for the kinds that list decision ids, which are
 * full UUIDs on the wire (`decisions_read` takes no prefix); every other kind lists short ids.
 */
enum class BoardAttentionKind(
    val wire: String,
    val fullIds: Boolean = false
) {
    DECISION_UNROUTED("decision_unrouted", true),
    DECISION_WAITING_USER("decision_waiting_user", true),
    DECISION_WAITING_DIRECTOR("decision_waiting_director", true),
    DECISION_OVERDUE("decision_overdue", true),
    RESUMABLE("resumable"),
    RUN_PAUSED("run_paused"),
    ORCHESTRATOR_SILENT("orchestrator_silent"),
    SEAT_SILENT("seat_silent"),
    BLOCKED_MANUAL("blocked_manual"),
    BLOCKED_RESOURCE("blocked_resource")
}

/** One attention entry: [count] is the true number, [ids] at most [BoardAssembler.ATTENTION_ID_CAP] of them. */
data class BoardAttention(
    val kind: BoardAttentionKind,
    val count: Int,
    val ids: List<UUID>
)

/** The `report board` answer: ids and counts only. [runs] holds at most [BoardAssembler.RUNS_CAP] of [runsTotal]. */
data class BoardReport(
    val rootId: UUID?,
    val runsTotal: Int,
    val runs: List<BoardRun>,
    val decisions: BoardDecisions,
    val blocked: BoardBlocked,
    val attention: List<BoardAttention>
)

/** Builds the board from [BoardParts]. [assemble] is pure: no I/O and no clock. */
object BoardAssembler {
    /** The most runs the board lists; `runs.total` keeps the true count. */
    const val RUNS_CAP = 20

    /** The most ids one attention entry carries; its count keeps the true total. */
    const val ATTENTION_ID_CAP = 10

    /** The listing order of runs: newest `openedAt` first, then id. */
    val RUN_ORDER: Comparator<Run> = compareByDescending<Run> { it.openedAt }.thenBy { it.id.toString() }

    /**
     * The board of [parts]. Runs are listed in [RUN_ORDER], at most [RUNS_CAP]; every attention kind but `seat_silent`
     * covers all runs, blocked items and pending decisions, `seat_silent` only the listed runs (their frontiers). A kind
     * with no id is omitted.
     */
    fun assemble(parts: BoardParts): BoardReport {
        val runs = parts.runs.sortedWith(RUN_ORDER)
        val pending = parts.pending
        val openByRun = pending.mapNotNull { it.runId }.groupingBy { it }.eachCount()
        val listed =
            runs.take(RUNS_CAP).map { run ->
                BoardRun(
                    runId = run.id,
                    status = run.status,
                    pauseReason = run.pauseReason,
                    label = run.label,
                    frontier = parts.frontiers[run.id],
                    orchestratorSilent = isSilent(run, parts.now),
                    decisionsOpen = openByRun[run.id] ?: 0
                )
            }
        val unrouted = pending.filter { it.waitingOn == null }
        val waitingOnUser = pending.filter { it.waitingOn == DecisionWaitingOn.USER }
        val waitingOnDirector = pending.filter { it.waitingOn == DecisionWaitingOn.DIRECTOR }
        val overdue = pending.filter { it.isOverdue(parts.now) }
        val stillWaiting = parts.referenced.filter { it.status.isPending }.mapTo(HashSet()) { it.id }
        val resumable =
            parts.blocked.filter {
                it.effectiveBlockedReason == BlockedReason.AWAITING_DECISION && it.blockedRef !in stillWaiting
            }
        val attention =
            BoardAttentionKind.entries.mapNotNull { kind ->
                val ids =
                    when (kind) {
                        BoardAttentionKind.DECISION_UNROUTED -> unrouted.map { it.id }
                        BoardAttentionKind.DECISION_WAITING_USER -> waitingOnUser.map { it.id }
                        BoardAttentionKind.DECISION_WAITING_DIRECTOR -> waitingOnDirector.map { it.id }
                        BoardAttentionKind.DECISION_OVERDUE -> overdue.map { it.id }
                        BoardAttentionKind.RESUMABLE -> resumable.map { it.id }
                        BoardAttentionKind.RUN_PAUSED -> runs.filter { it.status == RunStatus.PAUSED }.map { it.id }
                        BoardAttentionKind.ORCHESTRATOR_SILENT -> runs.filter { isSilent(it, parts.now) }.map { it.id }
                        BoardAttentionKind.SEAT_SILENT -> listed.flatMap { it.frontier?.stalledSeatItems.orEmpty() }.distinct()
                        BoardAttentionKind.BLOCKED_MANUAL -> blockedFor(parts.blocked, BlockedReason.MANUAL)
                        BoardAttentionKind.BLOCKED_RESOURCE -> blockedFor(parts.blocked, BlockedReason.RESOURCE)
                    }
                if (ids.isEmpty()) null else BoardAttention(kind, ids.size, ids.take(ATTENTION_ID_CAP))
            }
        return BoardReport(
            rootId = parts.rootId,
            runsTotal = runs.size,
            runs = listed,
            decisions =
                BoardDecisions(
                    pending = pending.size,
                    unrouted = unrouted.size,
                    waitingOnDirector = waitingOnDirector.size,
                    waitingOnUser = waitingOnUser.size,
                    overdue = overdue.size
                ),
            blocked =
                BoardBlocked(
                    total = parts.blockedTotal,
                    byReason =
                        parts.blocked
                            .mapNotNull { it.effectiveBlockedReason?.wire }
                            .groupingBy { it }
                            .eachCount()
                            .toSortedMap()
                ),
            attention = attention
        )
    }

    /** A paused run is expected to be quiet, so only an open run's orchestrator reads as silent. */
    private fun isSilent(
        run: Run,
        now: Instant
    ): Boolean = run.status == RunStatus.OPEN && RunLiveness.isOrchestratorStalled(run, now)

    private fun blockedFor(
        blocked: List<WorkItem>,
        reason: BlockedReason
    ): List<UUID> = blocked.filter { it.effectiveBlockedReason == reason }.map { it.id }
}
