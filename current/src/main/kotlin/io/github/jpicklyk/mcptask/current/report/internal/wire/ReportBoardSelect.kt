package io.github.jpicklyk.mcptask.current.report.internal.wire

import io.github.jpicklyk.mcptask.current.item.ItemView
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.platform.tool.SelectSpec
import io.github.jpicklyk.mcptask.current.platform.tool.director
import io.github.jpicklyk.mcptask.current.platform.tool.orchestration
import io.github.jpicklyk.mcptask.current.report.ReportToolServices
import io.github.jpicklyk.mcptask.current.report.internal.app.BoardReport
import io.github.jpicklyk.mcptask.current.report.internal.app.BoardRun
import io.github.jpicklyk.mcptask.current.report.internal.app.ReportBoardRequest
import io.github.jpicklyk.mcptask.current.report.internal.app.ReportService
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.serializer

/**
 * `report board`: one object, no page and no window, ids and counts only. `data` is
 * `{scope, runs, decisions, blocked, attention}`.
 */
internal val reportBoardSelect =
    SelectSpec.Single<ReportToolServices, ReportBoardRequest, BoardReport>(
        name = "board",
        doc =
            "What needs attention now, over rootId or every root in scope. runs {total, items}: the open and paused runs, " +
                "newest first, at most 20 (total is the true count), each {runId, status, pauseReason?, label?, counts " +
                "(members by role, zero omitted), ready, inFlight, waiting, silentSeats, orchestratorSilent, decisionsOpen}. " +
                "decisions: the open and acknowledged ones {pending, unrouted, waitingOnDirector, waitingOnUser, overdue}. " +
                "blocked {total, byReason}: items in the blocked role. attention: [{kind, count, ids}], kinds without a hit " +
                "omitted, at most 10 ids with the true count, in this order: decision_unrouted, decision_waiting_user, " +
                "decision_waiting_director, decision_overdue (overlaps the three before), resumable (awaiting_decision items " +
                "whose decision no longer waits), run_paused, orchestrator_silent (open runs), seat_silent (items with a " +
                "silent seat, in the listed runs only), blocked_manual, blocked_resource. A dependency block is no kind, only " +
                "counted in blocked.byReason. Decision ids are full UUIDs, item and run ids 8-character short ids. A " +
                "tag-scoped credential is forbidden; a root-scoped one sees only its roots.",
        profiles = orchestration() + director(),
        services = ReportToolServices::class,
        request = serializer<ReportBoardRequest>(),
        errors = setOf(ErrorCode.NOT_FOUND, ErrorCode.AMBIGUOUS_ID, ErrorCode.FORBIDDEN),
        handler = { env, ctx, req -> ReportService(env.unitOfWork, env.clock).board(ctx, req) },
        data = { boardJson(it) }
    )

/** `data` of a `board` answer, in a fixed member order; an absent member is omitted, never null. */
internal fun boardJson(report: BoardReport): JsonObject =
    buildJsonObject {
        put("scope", buildJsonObject { report.rootId?.let { put("rootId", ItemView.shortId(it)) } })
        put(
            "runs",
            buildJsonObject {
                put("total", report.runsTotal)
                put("items", buildJsonArray { report.runs.forEach { add(boardRunJson(it)) } })
            }
        )
        put(
            "decisions",
            buildJsonObject {
                put("pending", report.decisions.pending)
                put("unrouted", report.decisions.unrouted)
                put("waitingOnDirector", report.decisions.waitingOnDirector)
                put("waitingOnUser", report.decisions.waitingOnUser)
                put("overdue", report.decisions.overdue)
            }
        )
        put(
            "blocked",
            buildJsonObject {
                put("total", report.blocked.total)
                put("byReason", buildJsonObject { report.blocked.byReason.forEach { (reason, count) -> put(reason, count) } })
            }
        )
        put(
            "attention",
            buildJsonArray {
                report.attention.forEach { entry ->
                    add(
                        buildJsonObject {
                            put("kind", entry.kind.wire)
                            put("count", entry.count)
                            put(
                                "ids",
                                buildJsonArray {
                                    entry.ids.forEach { add(if (entry.kind.fullIds) it.toString() else ItemView.shortId(it)) }
                                }
                            )
                        }
                    )
                }
            }
        )
    }

private fun boardRunJson(run: BoardRun): JsonObject =
    buildJsonObject {
        put("runId", ItemView.shortId(run.runId))
        put("status", run.status.wire)
        run.pauseReason?.let { put("pauseReason", it.wire) }
        run.label?.let { put("label", it) }
        run.frontier?.let { frontier ->
            put(
                "counts",
                buildJsonObject {
                    Role.entries.forEach { role ->
                        frontier.counts[role]?.takeIf { it > 0 }?.let { put(role.name.lowercase(), it) }
                    }
                }
            )
            put("ready", frontier.ready)
            put("inFlight", frontier.inFlight)
            put("waiting", frontier.waiting)
            put("silentSeats", frontier.stalledSeatItems.size)
        }
        put("orchestratorSilent", run.orchestratorSilent)
        put("decisionsOpen", run.decisionsOpen)
    }
