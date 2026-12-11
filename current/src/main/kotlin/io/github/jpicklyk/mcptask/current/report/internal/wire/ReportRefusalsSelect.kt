package io.github.jpicklyk.mcptask.current.report.internal.wire

import io.github.jpicklyk.mcptask.current.item.ItemView
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.platform.tool.SelectSpec
import io.github.jpicklyk.mcptask.current.platform.tool.director
import io.github.jpicklyk.mcptask.current.platform.tool.orchestration
import io.github.jpicklyk.mcptask.current.report.CappedRows
import io.github.jpicklyk.mcptask.current.report.ReportToolServices
import io.github.jpicklyk.mcptask.current.report.internal.app.RefusalsReport
import io.github.jpicklyk.mcptask.current.report.internal.app.ReportRefusalsRequest
import io.github.jpicklyk.mcptask.current.report.internal.app.ReportService
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.serializer

/**
 * `report refusals`: one object, counts only (never an event body or a principal). `data` is `{scope, window?, refusals,
 * ruleDigests, rejections, overflow}`.
 */
internal val reportRefusalsSelect =
    SelectSpec.Single<ReportToolServices, ReportRefusalsRequest, RefusalsReport>(
        name = "refusals",
        doc =
            "Guard refusals and rule digests as counts. runId: the whole run; else [since, until), default the 7 days " +
                "before now, at most 31, on rootId or every root in scope. refusals: guard.refused {point, check, seat?, " +
                "count}; ruleDigests: rule.digest {seat, count}; rejections: transition.rejected {code, count}; each " +
                "{total, items} with at most 50 groups, largest first. overflow: a refusal cap was hit, so counts are " +
                "lower bounds. A tag-scoped credential is forbidden.",
        profiles = orchestration() + director(),
        services = ReportToolServices::class,
        request = serializer<ReportRefusalsRequest>(),
        errors = setOf(ErrorCode.NOT_FOUND, ErrorCode.AMBIGUOUS_ID, ErrorCode.FORBIDDEN),
        handler = { env, ctx, req -> ReportService(env.unitOfWork, env.clock).refusals(ctx, req) },
        data = { refusalsJson(it) }
    )

/** `data` of a `refusals` answer, in a fixed member order; a null group member is omitted. */
internal fun refusalsJson(report: RefusalsReport): JsonObject =
    buildJsonObject {
        put(
            "scope",
            buildJsonObject {
                report.runId?.let { put("runId", ItemView.shortId(it)) }
                report.rootId?.let { put("rootId", ItemView.shortId(it)) }
            }
        )
        report.window?.let { windowJson(it).forEach { (key, value) -> put(key, value) } }
        put(
            "refusals",
            listJson(report.counts.refusals) { row ->
                buildJsonObject {
                    putIfPresent("point", row.point)
                    putIfPresent("check", row.check)
                    putIfPresent("seat", row.seat)
                    put("count", row.count)
                }
            }
        )
        put(
            "ruleDigests",
            listJson(report.counts.digests) { row ->
                buildJsonObject {
                    putIfPresent("seat", row.seat)
                    put("count", row.count)
                }
            }
        )
        put(
            "rejections",
            listJson(report.counts.rejections) { row ->
                buildJsonObject {
                    putIfPresent("code", row.code)
                    put("count", row.count)
                }
            }
        )
        put("overflow", report.counts.overflow)
    }

private fun <T> listJson(
    list: CappedRows<T>,
    item: (T) -> JsonObject
): JsonObject =
    buildJsonObject {
        put("total", list.total)
        put("items", JsonArray(list.rows.map(item)))
    }

private fun kotlinx.serialization.json.JsonObjectBuilder.putIfPresent(
    key: String,
    value: String?
) {
    if (value != null) put(key, value)
}
