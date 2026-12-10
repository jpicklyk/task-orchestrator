@file:OptIn(StoreWrite::class)

package io.github.jpicklyk.mcptask.current.dependency

import io.github.jpicklyk.mcptask.current.claim.FenceGuard
import io.github.jpicklyk.mcptask.current.dependency.internal.app.CycleDetector
import io.github.jpicklyk.mcptask.current.model.claim.ClaimHolder
import io.github.jpicklyk.mcptask.current.model.dependency.BlockingEdge
import io.github.jpicklyk.mcptask.current.model.dependency.Dependency
import io.github.jpicklyk.mcptask.current.model.dependency.DependencyType
import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.EntityKind
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.ErrorDetail
import io.github.jpicklyk.mcptask.current.model.error.FieldViolation
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.model.event.DeleteCause
import io.github.jpicklyk.mcptask.current.platform.port.StoreWrite
import io.github.jpicklyk.mcptask.current.platform.port.UnitOfWork
import io.github.jpicklyk.mcptask.current.platform.port.WriteScope
import io.github.jpicklyk.mcptask.current.platform.support.eventRootOf
import java.util.UUID

/**
 * The single owner of the dependency write policy, shared by `deps_write` and `items_write` `create_tree`.
 * JSON-free and transport-free: callers map the returned [DomainError] codes to their own wire shapes.
 *
 * Policy, in this order: normalization ([Dependency.normalized]: IS_BLOCKED_BY is stored as BLOCKS with its
 * ends swapped), duplicates within the request, a BLOCKS edge with a lifecycle-free end or between an item and its own
 * ancestor or descendant, duplicates against stored rows, then cycles over the normalized blocking edges. Two edges are
 * duplicates when they share the same normalized (from, to, type), whatever their `unblockAt`; a restatement (BLOCKS b to a
 * plus IS_BLOCKED_BY a to b) is therefore a duplicate, never a cycle. RELATES_TO endpoints are unordered for duplicate
 * identity: a RELATES_TO edge and its reverse are duplicates. A duplicate or a cycle rejects the whole request and stores
 * nothing. RELATES_TO never forms a cycle.
 *
 * Cycle detection loads the stored blocking edges reachable downstream of the request's ends
 * (a frontier walk over `findByItemIds`), inside the same write unit as the insert, then adds the
 * request's own earlier edges as it goes. A write called inside an ambient unit joins it. After the plain cycle check, a
 * second check treats each item as also blocking its ancestors (a parent cannot complete before its children): a chain of
 * BLOCKS edges from an item through other items to its own descendant is refused like the direct edge, whatever the
 * `unblockAt`. The walk follows the ancestors of each item it reaches, with a visited set.
 *
 * A work tree checks its edges before writing anything through [validateTreeEdges]: the pure overload for edges
 * between unstored items only, the store-reading overload when some endpoints are stored items. The store-reading
 * overload runs the same lifecycle-free, stored-duplicate and cycle checks as a write, without the fence (that needs
 * the write unit's clock and stays in [createInUnit]).
 *
 * Every write records its own `events` rows through the unit's sink, in the same unit: `dependency.added` per stored
 * row and `dependency.removed` (cause `explicit`) per deleted row, under the from item's root ([eventRootOf]).
 *
 * Every write is fenced ([FenceGuard]) for its `caller`, first thing in its unit: an item the write names that carries
 * an active claim another holder holds is `not_claim_holder` and nothing is written. The named items are the endpoints
 * of every requested edge (create), both ends (delete by relationship), the stored edge's two endpoints (delete by
 * id: naming the edge names its items), and the item itself, never its counterparties (delete by item).
 */
class DependencyCommandService(
    private val repositoryProvider: DependencyStoreProvider,
    private val unitOfWork: UnitOfWork<DependencyStoreProvider>
) {
    /** Applies the write policy to [deps] and stores them in one write unit, returning the stored rows in request order. */
    suspend fun create(
        deps: List<Dependency>,
        caller: ClaimHolder?
    ): Outcome<List<Dependency>> = unitOfWork.write("DependencyCommandService.create") { createBody(deps, caller) }

    /**
     * The same policy as [create], for a caller that already holds a write unit (an atomic composite). It
     * joins the caller's unit: the caller's unit decides commit, and an [Outcome.Err] returned from the
     * caller's block rolls it back.
     */
    suspend fun createInUnit(
        deps: List<Dependency>,
        caller: ClaimHolder?
    ): Outcome<List<Dependency>> = unitOfWork.write("DependencyCommandService.createInUnit") { createBody(deps, caller) }

    private suspend fun WriteScope<DependencyStoreProvider>.createBody(
        deps: List<Dependency>,
        caller: ClaimHolder?
    ): Outcome<List<Dependency>> {
        if (deps.isEmpty()) return Outcome.Ok(emptyList())
        fence(deps.flatMap { listOf(it.fromItemId, it.toItemId) }, caller)?.let { return Outcome.Err(it) }
        val normalized =
            when (val checked = checkRequest(deps)) {
                is Outcome.Ok -> checked.value
                is Outcome.Err -> return checked
            }
        val blockedEnds = normalized.filter { it.type == DependencyType.BLOCKS }.mapTo(LinkedHashSet()) { it.toItemId }
        storeChecks(normalized, blockedEnds)?.let { return Outcome.Err(it) }

        val created = repositoryProvider.dependencyRepository().createBatch(normalized)
        events.record(created.map { dependencyAddedEvent(it, rootOfItem(it.fromItemId)) })
        return Outcome.Ok(created)
    }

    /**
     * Pure, store-free check for a set of edges between items that are not stored yet (a work tree):
     * normalizes, rejects duplicates within the set, then rejects a cycle among the blocking edges. Returns the
     * normalized edges in request order.
     */
    fun validateTreeEdges(
        deps: List<Dependency>,
        treeAncestry: Map<UUID, Set<UUID>> = emptyMap()
    ): Outcome<List<Dependency>> {
        val normalized =
            when (val checked = checkRequest(deps)) {
                is Outcome.Ok -> checked.value
                is Outcome.Err -> return checked
            }
        ancestorDescendantFault(normalized) { treeAncestry[it].orEmpty() }?.let { return Outcome.Err(it) }
        val edges = DependencyEdges.normalize(normalized).blocking
        val path = CycleDetector.findCycle(edges)
        if (path != null) return Outcome.Err(cycle("Circular dependency detected", path))
        hierarchyChainFault(edges, edges) { treeAncestry[it].orEmpty() }?.let { return Outcome.Err(it) }
        return Outcome.Ok(normalized)
    }

    /**
     * The check for a work tree whose edges name stored items, [storedEndpoints] (existing items and an attached root);
     * reads, never writes. Normalizes and rejects duplicates within the set, then applies the write policy's store
     * checks: a lifecycle-free endpoint, a pair already stored, and a cycle over the stored blocking edges downstream of
     * [storedEndpoints] plus the set's own. The fence is not checked here. Returns the normalized edges in request order.
     */
    suspend fun validateTreeEdges(
        deps: List<Dependency>,
        storedEndpoints: Set<UUID>,
        treeAncestry: Map<UUID, Set<UUID>> = emptyMap()
    ): Outcome<List<Dependency>> {
        val normalized =
            when (val checked = checkRequest(deps)) {
                is Outcome.Ok -> checked.value
                is Outcome.Err -> return checked
            }
        storeChecks(normalized, storedEndpoints, treeAncestry)?.let { return Outcome.Err(it) }
        return Outcome.Ok(normalized)
    }

    /**
     * The store checks of the write policy over [normalized] edges, in order: a lifecycle-free endpoint, a pair already
     * stored, then a cycle over the stored blocking edges downstream of [downstreamStarts] with the request's edges added
     * one by one. The first fault, or null.
     */
    private suspend fun storeChecks(
        normalized: List<Dependency>,
        downstreamStarts: Set<UUID>,
        treeAncestry: Map<UUID, Set<UUID>> = emptyMap()
    ): DomainError? {
        lifecycleFreeEndpoint(normalized)?.let { return it }
        ancestorDescendantEndpoint(normalized, treeAncestry)?.let { return it }
        val depRepo = repositoryProvider.dependencyRepository()

        val stored = depRepo.findByItemIds(normalized.flatMapTo(LinkedHashSet()) { listOf(it.fromItemId, it.toItemId) })
        val storedKeys = HashMap<Triple<UUID, UUID, DependencyType>, Dependency>()
        for (row in stored.values.flatten()) {
            val n = row.normalized()
            storedKeys.putIfAbsent(duplicateKey(n), row)
        }
        for (dep in normalized) {
            val existing = storedKeys[duplicateKey(dep)] ?: continue
            return duplicate(
                "A dependency of type ${dep.type} already exists between items ${dep.fromItemId} and ${dep.toItemId}",
                existing.id.toString()
            )
        }

        val blockingCandidates = normalized.filter { it.type == DependencyType.BLOCKS }
        if (blockingCandidates.isNotEmpty()) {
            // The walk also starts from each blocked end: a new tree item's stored ancestors lead to edges no stored start reaches.
            val starts = downstreamStarts + blockingCandidates.map { it.toItemId }
            val downstream = loadDownstream(starts, treeAncestry)
            downstream.fault?.let { return it }
            val existingEdges = DependencyEdges.normalize(downstream.rows).blocking.toMutableList()
            val candidates = ArrayList<BlockingEdge>()
            for (dep in blockingCandidates) {
                val candidate = DependencyEdges.toBlockingEdge(dep) ?: continue
                val path = CycleDetector.cycleIfAdded(existingEdges, candidate)
                if (path != null) return cycle("Creating these dependencies would result in a circular dependency chain", path)
                existingEdges += candidate
                candidates += candidate
            }
            return hierarchyChainFault(existingEdges, candidates) { downstream.ancestors[it].orEmpty() }
        }
        return null
    }

    /**
     * Deletes the dependencies from [fromItemId] to [toItemId], in one write unit, returning how many were removed.
     * [type] IS_BLOCKED_BY deletes the stored BLOCKS row from [toItemId] to [fromItemId]; BLOCKS deletes the stored BLOCKS
     * row from [fromItemId] to [toItemId] only; RELATES_TO has no direction, so it deletes the stored RELATES_TO rows
     * between the two items in either order (a legacy pair stored both ways goes together); null matches stored rows from
     * [fromItemId] to [toItemId] of any type, plus a RELATES_TO row stored the other way round (a BLOCKS row stored the
     * other way round is not matched).
     */
    suspend fun deleteByRelationship(
        fromItemId: UUID,
        toItemId: UUID,
        type: DependencyType?,
        caller: ClaimHolder?
    ): Outcome<Int> =
        unitOfWork.write("DependencyCommandService.deleteByRelationship") {
            fence(listOf(fromItemId, toItemId), caller)?.let { return@write Outcome.Err(it) }
            val depRepo = repositoryProvider.dependencyRepository()
            val matches =
                if (type == DependencyType.IS_BLOCKED_BY) {
                    depRepo.findByFromItemId(toItemId).filter { it.toItemId == fromItemId && it.type == DependencyType.BLOCKS }
                } else {
                    val forward =
                        depRepo.findByFromItemId(fromItemId).filter { it.toItemId == toItemId && (type == null || it.type == type) }
                    val reverse =
                        if (type == null || type == DependencyType.RELATES_TO) {
                            depRepo.findByFromItemId(toItemId).filter { it.toItemId == fromItemId && it.type == DependencyType.RELATES_TO }
                        } else {
                            emptyList()
                        }
                    (forward + reverse).distinctBy { it.id }
                }
            var deleted = 0
            for (dep in matches) {
                if (depRepo.delete(dep.id)) {
                    deleted++
                    events.record(dependencyRemovedEvent(dep, rootOfItem(dep.fromItemId), DeleteCause.EXPLICIT))
                }
            }
            Outcome.Ok(deleted)
        }

    /** Deletes the dependency [id] in one write unit; `Ok(false)` when it does not exist. Fences its two endpoints. */
    suspend fun deleteById(
        id: UUID,
        caller: ClaimHolder?
    ): Outcome<Boolean> =
        unitOfWork.write("DependencyCommandService.deleteById") {
            val depRepo = repositoryProvider.dependencyRepository()
            val dep = depRepo.findById(id)
            if (dep != null) fence(listOf(dep.fromItemId, dep.toItemId), caller)?.let { return@write Outcome.Err(it) }
            val deleted = depRepo.delete(id)
            if (deleted && dep != null) events.record(dependencyRemovedEvent(dep, rootOfItem(dep.fromItemId), DeleteCause.EXPLICIT))
            Outcome.Ok(deleted)
        }

    /**
     * Deletes every dependency touching [itemId] (either end) in one write unit, returning how many were removed. Fences
     * [itemId] only: the counterparties of its edges are not named by the request.
     */
    suspend fun deleteByItemId(
        itemId: UUID,
        caller: ClaimHolder?
    ): Outcome<Int> =
        unitOfWork.write("DependencyCommandService.deleteByItemId") {
            fence(listOf(itemId), caller)?.let { return@write Outcome.Err(it) }
            val depRepo = repositoryProvider.dependencyRepository()
            val edges = depRepo.findByItemId(itemId)
            val count = depRepo.deleteByItemId(itemId)
            if (count > 0) events.record(edges.map { dependencyRemovedEvent(it, rootOfItem(it.fromItemId), DeleteCause.EXPLICIT) })
            Outcome.Ok(count)
        }

    /**
     * The `not_claim_holder` of the first of [itemIds] (in the given order, each id once) whose row carries an active
     * claim [caller] does not hold, or null. An id with no row is not judged here (the write's own policy answers it).
     */
    private suspend fun WriteScope<DependencyStoreProvider>.fence(
        itemIds: List<UUID>,
        caller: ClaimHolder?
    ): DomainError? {
        val repo = repositoryProvider.workItemRepository()
        for (id in LinkedHashSet(itemIds)) {
            val item = repo.getById(id) ?: continue
            val checked = FenceGuard.check(item, caller, now)
            if (checked is Outcome.Err) return checked.error
        }
        return null
    }

    /** The root of the item [itemId] as it is NOW ([eventRootOf]; its own id when it cannot be resolved). */
    private suspend fun rootOfItem(itemId: UUID): UUID {
        val repo = repositoryProvider.workItemRepository()
        val item = repo.getById(itemId) ?: return eventRootOf(itemId, repo)
        return eventRootOf(item, repo)
    }

    /**
     * The `invalid_request` for the first BLOCKS edge of [normalized] (storage form: an IS_BLOCKED_BY input is already
     * a BLOCKS edge) with a lifecycle-free endpoint, or null. A lifecycle-free item has no role a blocker could be
     * satisfied by, so it can neither block nor be blocked; RELATES_TO edges are unaffected. The violation names the
     * endpoint field and carries the endpoint's id. An id with no row is left to the store (not judged here).
     */
    private suspend fun lifecycleFreeEndpoint(normalized: List<Dependency>): DomainError? {
        val blocking = normalized.filter { it.type == DependencyType.BLOCKS }
        if (blocking.isEmpty()) return null
        val roles = repositoryProvider.workItemRepository().rolesOf(blocking.flatMapTo(HashSet()) { listOf(it.fromItemId, it.toItemId) })

        fun lifecycleFree(id: UUID): Boolean = roles.containsKey(id) && roles[id] == null
        for (dep in blocking) {
            val (field, id) =
                when {
                    lifecycleFree(dep.fromItemId) -> FIELD_FROM to dep.fromItemId
                    lifecycleFree(dep.toItemId) -> FIELD_TO to dep.toItemId
                    else -> continue
                }
            val reason = Dependency.LIFECYCLE_FREE_ENDPOINT_REASON
            return DomainError(
                code = ErrorCode.INVALID_REQUEST,
                message = "Item $id is lifecycle-free and cannot be an endpoint of a BLOCKS dependency",
                detail = ErrorDetail.InvalidRequest(listOf(FieldViolation(field, reason, id.toString())))
            )
        }
        return null
    }

    /**
     * [ancestorDescendantFault] over the stored hierarchy: the ancestors of an endpoint are its stored ancestor chain plus
     * the ids [treeAncestry] gives it (a work tree's items are not stored yet). An id with no row has no stored ancestors.
     * Fails CLOSED: an endpoint whose stored chain is truncated (a `parent_id` cycle or a missing ancestor row) is an
     * `internal` error, since an unknown ancestry cannot be judged and must not let such an edge through.
     */
    private suspend fun ancestorDescendantEndpoint(
        normalized: List<Dependency>,
        treeAncestry: Map<UUID, Set<UUID>>
    ): DomainError? {
        val ends = normalized.filter { it.type == DependencyType.BLOCKS }.flatMapTo(LinkedHashSet()) { listOf(it.fromItemId, it.toItemId) }
        if (ends.isEmpty()) return null
        val chains = repositoryProvider.workItemRepository().findAncestorChainsDetailed(ends)
        for ((id, chain) in chains) {
            if (chain.truncated) {
                return DomainError(
                    ErrorCode.INTERNAL,
                    "failed to verify hierarchy for item '$id': its ancestor chain is truncated (${chain.truncationReason})"
                )
            }
        }
        return ancestorDescendantFault(normalized) { id -> treeAncestry[id].orEmpty() + chains[id]?.ancestors.orEmpty().map { it.id } }
    }

    /**
     * The `invalid_request` for the first BLOCKS edge of [normalized] whose ends are an item and its own ancestor or
     * descendant (either direction), or null. Such an edge ties an item to its own subtree: a gated parent cannot complete
     * before its children, so an ancestor that blocks a descendant at terminal deadlocks, and the rule refuses the whole
     * class. RELATES_TO edges are unaffected. [ancestorsOf] gives an item's ancestor ids.
     */
    private fun ancestorDescendantFault(
        normalized: List<Dependency>,
        ancestorsOf: (UUID) -> Set<UUID>
    ): DomainError? {
        for (dep in normalized) {
            if (dep.type != DependencyType.BLOCKS) continue
            val (ancestor, descendant) =
                when {
                    dep.fromItemId in ancestorsOf(dep.toItemId) -> dep.fromItemId to dep.toItemId
                    dep.toItemId in ancestorsOf(dep.fromItemId) -> dep.toItemId to dep.fromItemId
                    else -> continue
                }
            return DomainError(
                code = ErrorCode.INVALID_REQUEST,
                message =
                    "Item $ancestor is an ancestor of item $descendant: a BLOCKS dependency cannot join an item and its own " +
                        "ancestor or descendant, because it ties the item to its own subtree; use RELATES_TO",
                detail =
                    ErrorDetail.InvalidRequest(
                        listOf(FieldViolation(FIELD_TO, Dependency.ANCESTOR_DESCENDANT_REASON, dep.toItemId.toString()))
                    )
            )
        }
        return null
    }

    /**
     * The `invalid_request` for the first of [candidates] that, with [edges] and the rule that an item completes after its
     * descendants, closes a wait cycle (for example P blocks X and X blocks a child of P, or P1 blocks the child of P2 and
     * P2 blocks the child of P1), or null. The error is the one of a direct ancestor-descendant edge; its message names the
     * cycle with each hierarchy hop marked. The caller has already refused a cycle among [edges] alone. [ancestorsOf] gives
     * an item's ancestor ids.
     */
    private fun hierarchyChainFault(
        edges: List<BlockingEdge>,
        candidates: List<BlockingEdge>,
        ancestorsOf: (UUID) -> Set<UUID>
    ): DomainError? {
        val (candidate, closed) = CycleDetector.cycleThroughHierarchy(edges, candidates, ancestorsOf) ?: return null
        // A step from an item to one of its ancestors is the completion rule, not a dependency.
        val path =
            closed.zipWithNext().joinToString(" ", prefix = "${closed.first()}") { (from, to) ->
                if (to in ancestorsOf(from)) "-(child -> parent)-> $to" else "-> $to"
            }
        return DomainError(
            code = ErrorCode.INVALID_REQUEST,
            message =
                "These BLOCKS dependencies chain an item to its own ancestor or descendant: with the rule that an ancestor " +
                    "completes after its descendants they form a wait cycle ($path); use RELATES_TO or drop an edge of the chain",
            detail =
                ErrorDetail.InvalidRequest(
                    listOf(FieldViolation(FIELD_TO, Dependency.ANCESTOR_DESCENDANT_REASON, candidate.blocked.toString()))
                )
        )
    }

    /**
     * The identity two edges are duplicates by: the normalized (from, to, type). RELATES_TO is symmetric, so its
     * endpoints are ordered and the reverse edge is the same key.
     */
    private fun duplicateKey(dep: Dependency): Triple<UUID, UUID, DependencyType> =
        if (dep.type == DependencyType.RELATES_TO && dep.fromItemId > dep.toItemId) {
            Triple(dep.toItemId, dep.fromItemId, dep.type)
        } else {
            Triple(dep.fromItemId, dep.toItemId, dep.type)
        }

    /** Normalizes [deps] and rejects a duplicate within the request. */
    private fun checkRequest(deps: List<Dependency>): Outcome<List<Dependency>> {
        val normalized = deps.map { it.normalized() }
        val seen = HashSet<Triple<UUID, UUID, DependencyType>>()
        for (dep in normalized) {
            if (!seen.add(duplicateKey(dep))) {
                return Outcome.Err(
                    duplicate("Duplicate dependency within batch: ${dep.fromItemId} -> ${dep.toItemId} (${dep.type})", null)
                )
            }
        }
        return Outcome.Ok(normalized)
    }

    /**
     * The stored blocking rows reachable downstream (blocker to blocked) of [starts], where an item also reaches its
     * ancestors (an ancestor's completion waits on it), with the ancestor ids of every item reached. The walk keeps a
     * visited set and reads one batch of ancestor chains per level. An ancestor chain truncated by a `parent_id` cycle or a
     * missing row cannot be judged, so the result carries an `internal` [Downstream.fault] (fail closed, as for an end).
     */
    private suspend fun loadDownstream(
        starts: Set<UUID>,
        treeAncestry: Map<UUID, Set<UUID>>
    ): Downstream {
        val depRepo = repositoryProvider.dependencyRepository()
        val itemRepo = repositoryProvider.workItemRepository()
        val seen = HashSet<UUID>()
        val rows = LinkedHashMap<UUID, Dependency>()
        val ancestors = HashMap<UUID, Set<UUID>>()
        var frontier: Set<UUID> = starts
        while (frontier.isNotEmpty()) {
            seen += frontier
            val chains = itemRepo.findAncestorChainsDetailed(frontier)
            for ((id, chain) in chains) {
                if (chain.truncated) {
                    val reason = "its ancestor chain is truncated (${chain.truncationReason})"
                    val fault = DomainError(ErrorCode.INTERNAL, "failed to verify hierarchy for item '$id': $reason")
                    return Downstream(emptyList(), emptyMap(), fault)
                }
            }
            val next = LinkedHashSet<UUID>()
            for (node in frontier) {
                val above = treeAncestry[node].orEmpty() + chains[node]?.ancestors.orEmpty().map { it.id }
                ancestors[node] = above
                for (ancestor in above) if (ancestor !in seen) next += ancestor
            }
            for ((node, deps) in depRepo.findByItemIds(frontier)) {
                for (dep in deps) {
                    val n = dep.normalized()
                    if (n.type != DependencyType.BLOCKS || n.fromItemId != node) continue
                    rows[dep.id] = dep
                    if (n.toItemId !in seen) next += n.toItemId
                }
            }
            frontier = next
        }
        return Downstream(rows.values.toList(), ancestors, null)
    }

    /** What [loadDownstream] read: the blocking [rows], the ancestor ids of each item reached, or a [fault]. */
    private class Downstream(
        val rows: List<Dependency>,
        val ancestors: Map<UUID, Set<UUID>>,
        val fault: DomainError?
    )

    private fun duplicate(
        message: String,
        existingId: String?
    ): DomainError =
        DomainError(
            code = ErrorCode.DUPLICATE,
            message = message,
            detail = ErrorDetail.Duplicate(kind = EntityKind.DEPENDENCY, id = null, existingId = existingId),
            fixArgs = mapOf("kind" to "dependency", "existingId" to (existingId ?: "entry earlier in this request"))
        )

    private fun cycle(
        message: String,
        path: List<UUID>
    ): DomainError = DomainError(code = ErrorCode.CYCLE_DETECTED, message = message, detail = ErrorDetail.CycleDetected(path))

    companion object {
        private const val FIELD_FROM = "fromItemId"
        private const val FIELD_TO = "toItemId"
    }
}
