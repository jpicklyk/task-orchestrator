package io.github.jpicklyk.mcptask.current.run.internal.wire

import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.model.event.DomainEvent
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.model.run.Run
import io.github.jpicklyk.mcptask.current.platform.call.ApiCapability
import io.github.jpicklyk.mcptask.current.platform.call.CallContext
import io.github.jpicklyk.mcptask.current.platform.call.ScopedIds
import io.github.jpicklyk.mcptask.current.platform.port.WriteScope
import io.github.jpicklyk.mcptask.current.platform.support.ScopeGuard
import io.github.jpicklyk.mcptask.current.platform.support.eventRootOf
import io.github.jpicklyk.mcptask.current.platform.tool.OpSpec
import io.github.jpicklyk.mcptask.current.run.RunStoreProvider
import io.github.jpicklyk.mcptask.current.run.RunToolServices
import io.github.jpicklyk.mcptask.current.run.internal.app.RunsLogEvent
import io.github.jpicklyk.mcptask.current.run.internal.app.RunsLogRequest
import io.github.jpicklyk.mcptask.current.run.internal.app.RunsSupport
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.serializer
import java.util.UUID

/** runs_write log: REST only, like `mark`; the plugin hooks report guard refusals and rule digests through it. */
internal val runsLogOp =
    OpSpec<RunToolServices, RunsLogRequest, JsonObject, RunStoreProvider>(
        name = "log",
        doc =
            "Record a guard.refused or rule.digest event. REST only. Names a root in scope through itemId, runId or rootId. " +
                "guard.refused: point, check and agentType; at most $GUARD_CAP rows are kept per run (the runId, else the " +
                "seat token's run), else per session, else per root, then one overflow row and later calls drop. " +
                "rule.digest: seat and count, with a runId or sessionId; one per (run or session, item or root, seat), the " +
                "first wins. Returns recorded and, when dropped, dropped (cap or duplicate); a drop is not an error.",
        profiles = emptySet(),
        capability = ApiCapability.RUNS,
        services = RunToolServices::class,
        stores = RunStoreProvider::class,
        request = serializer<RunsLogRequest>(),
        errors = setOf(ErrorCode.NOT_FOUND, ErrorCode.AMBIGUOUS_ID, ErrorCode.FORBIDDEN),
        execute = { _, ctx, req -> logRunEvent(ctx, req) }
    )

/**
 * Raw `guard.refused` rows kept per run (the request's run, else the calling seat token's run), per session (no run) or per
 * root (no run, no session); the next call writes one overflow row.
 */
internal const val GUARD_CAP = 200

private val CHECK_CODE = Regex("^[a-z][a-z0-9_-]{0,63}$")
private val SEAT_NAME = Regex("^[A-Za-z][A-Za-z0-9_-]{0,63}$")
private val ID_LIKE = Regex("^[A-Za-z0-9][A-Za-z0-9:_.-]{0,127}$")
private const val MAX_DIGEST_COUNT = 10_000

private suspend fun WriteScope<RunStoreProvider>.logRunEvent(
    ctx: CallContext,
    req: RunsLogRequest
): Outcome<JsonObject> {
    val digest = req.event == RunsLogEvent.RULE_DIGEST
    shapeFault(req, digest)?.let { return Outcome.Err(it) }
    if (digest && req.runId == null && req.sessionId == null) {
        return Outcome.Err(RunsSupport.invalid("/runId", "rule.digest needs a runId or a sessionId"))
    }
    if (!digest && req.runId == null && req.sessionId == null && req.rootId == null) {
        return Outcome.Err(RunsSupport.invalid("/runId", "give a runId, a sessionId or a rootId"))
    }

    val repo = stores.workItemRepository()
    val run: Run? =
        req.runId?.let { ref ->
            when (val r = RunsSupport.loadRun(stores, ctx, ref)) {
                is Outcome.Ok -> r.value
                is Outcome.Err -> return r
            }
        }
    val item: WorkItem? =
        req.itemId?.let { ref ->
            val id =
                when (val r = ScopedIds.resolveTarget(repo, ctx.scope, ref, "/itemId")) {
                    is Outcome.Ok -> r.value
                    is Outcome.Err -> return r
                }
            repo.getById(id) ?: return Outcome.Err(RunsSupport.notFoundItem(id))
        }
    val itemRoot = item?.let { eventRootOf(it, stores.hierarchyStore()) }
    if (item != null && run != null && itemRoot != run.rootId) {
        return Outcome.Err(
            RunsSupport.invalid("/itemId", "belongs to root $itemRoot, not the run's root ${run.rootId}", item.id.toString())
        )
    }
    val explicitRoot: UUID? =
        req.rootId?.let { ref ->
            when (val r = ScopedIds.resolveTarget(repo, ctx.scope, ref, "/rootId")) {
                is Outcome.Ok -> r.value
                is Outcome.Err -> return r
            }
        }
    val rootId =
        itemRoot ?: run?.rootId ?: explicitRoot
            ?: return Outcome.Err(RunsSupport.invalid("/rootId", "one of itemId, runId or rootId is required"))
    if (explicitRoot != null && explicitRoot != rootId) {
        return Outcome.Err(RunsSupport.invalid("/rootId", "does not match the root $rootId of the item or run", explicitRoot.toString()))
    }
    if (item == null && run == null) {
        val root = repo.getById(rootId) ?: return Outcome.Err(RunsSupport.notFoundItem(rootId))
        if (root.parentId != null) {
            return Outcome.Err(RunsSupport.invalid("/rootId", "must be a root item (it has a parent)", rootId.toString()))
        }
    }
    when (val guard = ScopeGuard.check(ctx.scope, rootId, repo)) {
        is Outcome.Err -> return guard
        is Outcome.Ok -> Unit
    }

    val entityId = item?.id ?: rootId
    // The key the counts read is exactly the key the row is stored under: the recorder would fill a missing stamp from
    // the call (a seat token's run and seat, the call's session), so those fallbacks are resolved here and stamped.
    val runStamp = run?.id ?: ctx.seat?.runId
    val seatStamp = req.seat ?: ctx.seat?.seat
    val sessionStamp = req.sessionId ?: ctx.sessionId
    val runs = stores.runStore()
    if (digest) {
        val seen = runs.countKeyedEvents(DomainEvent.RULE_DIGEST, runStamp, sessionStamp, rootId, entityId, req.seat)
        if (seen > 0) return Outcome.Ok(dropped(DROP_DUPLICATE))
        events.record(
            DomainEvent.RuleDigest(entityId, rootId, checkNotNull(req.count), item?.id, runStamp, seatStamp, sessionStamp)
        )
        return Outcome.Ok(buildJsonObject { put("recorded", true) })
    }
    val stored = runs.countKeyedEvents(DomainEvent.GUARD_REFUSED, runStamp, sessionStamp, rootId)
    if (stored > GUARD_CAP) return Outcome.Ok(dropped(DROP_CAP))
    events.record(
        DomainEvent.GuardRefused(
            entityId = entityId,
            rootId = rootId,
            point = checkNotNull(req.point).wire,
            check = checkNotNull(req.check),
            agentType = checkNotNull(req.agentType),
            itemId = item?.id,
            overflow = stored == GUARD_CAP,
            runStamp = runStamp,
            seatStamp = seatStamp,
            sessionStamp = sessionStamp
        )
    )
    return Outcome.Ok(buildJsonObject { put("recorded", true) })
}

private const val DROP_CAP = "cap"
private const val DROP_DUPLICATE = "duplicate"

private fun dropped(reason: String): JsonObject =
    buildJsonObject {
        put("recorded", false)
        put("dropped", reason)
    }

/** The first field of [req] that does not fit its event, as an `invalid_request`, or null when the shape is right. */
private fun shapeFault(
    req: RunsLogRequest,
    digest: Boolean
) = run {
    val seat = req.seat
    val session = req.sessionId
    when {
        seat != null && !SEAT_NAME.matches(seat) ->
            RunsSupport.invalid("/seat", "must be letters, digits, - or _, starting with a letter, at most 64 characters", seat.take(80))
        session != null && !ID_LIKE.matches(session) ->
            RunsSupport.invalid(
                "/sessionId",
                "must be 1 to 128 letters, digits, : _ . -, starting with a letter or digit",
                session.take(80)
            )
        digest -> digestFault(req)
        else -> guardFault(req)
    }
}

private fun digestFault(req: RunsLogRequest) =
    when {
        req.seat == null -> RunsSupport.invalid("/seat", "rule.digest needs a seat")
        req.count == null || req.count !in 1..MAX_DIGEST_COUNT ->
            RunsSupport.invalid(
                "/count",
                "must be 1 to $MAX_DIGEST_COUNT",
                req.count?.toString()
            )
        req.point != null -> RunsSupport.invalid("/point", "belongs to guard.refused only")
        req.check != null -> RunsSupport.invalid("/check", "belongs to guard.refused only")
        req.agentType != null -> RunsSupport.invalid("/agentType", "belongs to guard.refused only")
        else -> null
    }

private fun guardFault(req: RunsLogRequest) =
    when {
        req.point == null -> RunsSupport.invalid("/point", "guard.refused needs a point")
        req.check == null || !CHECK_CODE.matches(req.check) ->
            RunsSupport.invalid(
                "/check",
                "must be lowercase letters, digits, - or _, starting with a letter, at most 64 characters",
                req.check?.take(80)
            )
        req.agentType == null || !ID_LIKE.matches(req.agentType) ->
            RunsSupport.invalid(
                "/agentType",
                "must be 1 to 128 letters, digits, : _ . -, starting with a letter or digit",
                req.agentType?.take(80)
            )
        req.count != null -> RunsSupport.invalid("/count", "belongs to rule.digest only")
        else -> null
    }
