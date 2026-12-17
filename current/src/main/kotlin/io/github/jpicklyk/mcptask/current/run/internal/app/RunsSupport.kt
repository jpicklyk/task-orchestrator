package io.github.jpicklyk.mcptask.current.run.internal.app

import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.EntityKind
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.ErrorDetail
import io.github.jpicklyk.mcptask.current.model.error.FieldViolation
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.model.run.Run
import io.github.jpicklyk.mcptask.current.model.run.RunBudget
import io.github.jpicklyk.mcptask.current.platform.call.CallContext
import io.github.jpicklyk.mcptask.current.platform.call.ScopedIds
import io.github.jpicklyk.mcptask.current.platform.port.AccessScope
import io.github.jpicklyk.mcptask.current.platform.support.IdRef
import io.github.jpicklyk.mcptask.current.platform.support.ScopeGuard
import io.github.jpicklyk.mcptask.current.platform.support.eventRootOf
import io.github.jpicklyk.mcptask.current.run.RunRefs
import io.github.jpicklyk.mcptask.current.run.RunStoreProvider
import io.github.jpicklyk.mcptask.current.run.RunToolServices
import kotlinx.serialization.json.JsonObject
import java.time.Instant
import java.util.UUID

/** What a raise or a log is anchored to: the [run] and [item] it names, and the [rootId] they agree on. */
internal data class RunAnchor(
    val run: Run?,
    val item: WorkItem?,
    val rootId: UUID
)

/** Helpers shared by the `runs_read` and `runs_write` handlers. */
internal object RunsSupport {
    /** A mark key: lowercase letters, digits, `-` and `_`, starting with a letter, at most 64 characters. */
    val MARK_KEY = Regex("^[a-z][a-z0-9_-]{0,63}$")

    /** Resolves a run id as the caller wrote it, under [scope]: [RunRefs.resolveRunId] (the rule lives in the application layer). */
    suspend fun resolveRunId(
        stores: RunStoreProvider,
        scope: AccessScope,
        ref: IdRef
    ): Outcome<UUID> = RunRefs.resolveRunId(stores, scope, ref)

    /** Resolves and loads the run [ref] under the call scope: [RunRefs.loadRun]. */
    suspend fun loadRun(
        stores: RunStoreProvider,
        ctx: CallContext,
        ref: IdRef
    ): Outcome<Run> = RunRefs.loadRun(stores, ctx.scope, ref)

    /**
     * Resolves the anchor of a raise or a log (task-scope D3: ids under scope, forbidden before not_found; the item's root,
     * else the run's, else `rootRef`; they must agree), then checks the scope of the root. With [seatFallback] a missing
     * run ref falls back to the seat token's run and a missing item ref to its item (raise); without it only the refs count (log).
     */
    suspend fun resolveAnchor(
        stores: RunStoreProvider,
        ctx: CallContext,
        runRef: IdRef?,
        itemRef: IdRef?,
        rootRef: IdRef?,
        seatFallback: Boolean
    ): Outcome<RunAnchor> {
        val repo = stores.workItemRepository()
        val token = ctx.seat.takeIf { seatFallback }
        val run: Run? =
            when {
                runRef != null ->
                    when (val r = loadRun(stores, ctx, runRef)) {
                        is Outcome.Ok -> r.value
                        is Outcome.Err -> return r
                    }
                token != null -> stores.runStore().getById(token.runId) ?: return Outcome.Err(runNotFound(token.runId.toString()))
                else -> null
            }
        val itemId: UUID? =
            if (itemRef != null) {
                when (val r = ScopedIds.resolveTarget(repo, ctx.scope, itemRef, "/itemId")) {
                    is Outcome.Ok -> r.value
                    is Outcome.Err -> return r
                }
            } else {
                token?.itemId
            }
        val item: WorkItem? = itemId?.let { repo.getById(it) ?: return Outcome.Err(notFoundItem(it)) }
        val itemRoot = item?.let { eventRootOf(it, stores.hierarchyStore()) }
        if (item != null && run != null && itemRoot != run.rootId) {
            return Outcome.Err(invalid("/itemId", "belongs to root $itemRoot, not the run's root ${run.rootId}", item.id.toString()))
        }
        val explicitRoot: UUID? =
            rootRef?.let { ref ->
                when (val r = ScopedIds.resolveTarget(repo, ctx.scope, ref, "/rootId")) {
                    is Outcome.Ok -> r.value
                    is Outcome.Err -> return r
                }
            }
        val rootId =
            itemRoot ?: run?.rootId ?: explicitRoot
                ?: return Outcome.Err(invalid("/rootId", "one of itemId, runId or rootId is required"))
        if (explicitRoot != null && explicitRoot != rootId) {
            return Outcome.Err(invalid("/rootId", "does not match the root $rootId of the item or run", explicitRoot.toString()))
        }
        if (item == null && run == null) {
            val root = repo.getById(rootId) ?: return Outcome.Err(notFoundItem(rootId))
            if (root.parentId != null) {
                return Outcome.Err(invalid("/rootId", "must be a root item (it has a parent)", rootId.toString()))
            }
        }
        when (val guard = ScopeGuard.check(ctx.scope, rootId, repo)) {
            is Outcome.Err -> return guard
            is Outcome.Ok -> Unit
        }
        return Outcome.Ok(RunAnchor(run, item, rootId))
    }

    /**
     * [run] as its wire view: the member count and the active seats (one seat read) are read now. Under a restricted
     * [scope] only members and seats on items the scope can see are counted (one `filterVisible` statement); an
     * unrestricted scope reads nothing extra.
     */
    suspend fun view(
        env: RunToolServices,
        stores: RunStoreProvider,
        run: Run,
        scope: AccessScope
    ): JsonObject = view(stores, run, scope, env.clock.now())

    /** [view] at the instant [now]. */
    suspend fun view(
        stores: RunStoreProvider,
        run: Run,
        scope: AccessScope,
        now: Instant
    ): JsonObject {
        val members = stores.runStore().members(run.id)
        val seats = stores.runSeatStore().memberSeats(run.id)
        if (scope.isUnrestricted) return RunView.of(run, members.size, seats, now)
        val visible = stores.itemStore().filterVisible(members.toHashSet() + seats.mapNotNull { it.itemId }, scope)
        val visibleSeats = seats.filter { s -> s.itemId?.let { it in visible } == true }
        return RunView.of(run, members.count { it in visible }, visibleSeats, now)
    }

    /** The request budget as a domain budget. */
    fun budget(request: RunBudgetRequest?): Outcome<RunBudget?> =
        Outcome.Ok(request?.let { RunBudget(it.attemptsPerSeat, it.maxActiveSeats) })

    /** An `invalid_request` on one JSON-pointer [field]. */
    fun invalid(
        field: String,
        reason: String,
        received: String? = null
    ): DomainError =
        DomainError(
            code = ErrorCode.INVALID_REQUEST,
            message = "Invalid $field: $reason",
            detail = ErrorDetail.InvalidRequest(listOf(FieldViolation(field, reason, received)))
        )

    fun notFoundItem(id: UUID): DomainError =
        DomainError(
            code = ErrorCode.NOT_FOUND,
            message = "No item matches $id.",
            detail = ErrorDetail.NotFound(EntityKind.ITEM, id.toString()),
            fixArgs = mapOf("kind" to "item", "id" to id.toString())
        )

    fun runNotFound(id: String): DomainError = RunRefs.runNotFound(id)

    /**
     * Rewrites the field names of a service `invalid_request` as JSON pointers (`items[0]` becomes `/items/0`,
     * `budget.attemptsPerSeat` becomes `/budget/attemptsPerSeat`): the wire never shows index brackets. Other
     * errors pass through.
     */
    fun <T> wire(outcome: Outcome<T>): Outcome<T> {
        if (outcome !is Outcome.Err) return outcome
        val detail = outcome.error.detail as? ErrorDetail.InvalidRequest ?: return outcome
        val fields = detail.fields.map { it.copy(field = pointer(it.field)) }
        return Outcome.Err(outcome.error.copy(detail = ErrorDetail.InvalidRequest(fields)))
    }

    private fun pointer(field: String): String {
        if (field.startsWith("/")) return field
        val plain = field.replace('[', '.').replace("]", "")
        return "/" + plain.replace('.', '/')
    }
}
