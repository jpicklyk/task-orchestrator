package io.github.jpicklyk.mcptask.current.dependency.internal.wire

import io.github.jpicklyk.mcptask.current.dependency.DependencyStoreProvider
import io.github.jpicklyk.mcptask.current.dependency.DependencyToolServices
import io.github.jpicklyk.mcptask.current.dependency.DepsDeleteRequest
import io.github.jpicklyk.mcptask.current.model.claim.ClaimHolder
import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.EntityKind
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.FieldViolation
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.platform.call.ApiCapability
import io.github.jpicklyk.mcptask.current.platform.call.CallContext
import io.github.jpicklyk.mcptask.current.platform.port.WriteScope
import io.github.jpicklyk.mcptask.current.platform.support.IdRef
import io.github.jpicklyk.mcptask.current.platform.tool.OpSpec
import io.github.jpicklyk.mcptask.current.platform.tool.invalidFields
import io.github.jpicklyk.mcptask.current.platform.tool.knowledge
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.serializer
import java.util.UUID

private val FULL_UUID = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

/** deps_write delete: by dependency id, by endpoints, or every edge of one item. */
internal val depsDeleteOp =
    OpSpec<DependencyToolServices, DepsDeleteRequest, JsonObject, DependencyStoreProvider>(
        name = "delete",
        doc =
            "Delete dependency edges. Give exactly one of: id (one edge, full UUID), from + to (with optional type), or " +
                "item (every edge touching it). A relates_to edge matches in either order; a blocks edge matches only when from blocks to. " +
                "An unknown id is not_found; " +
                "a from/to or item that matches nothing deletes 0.",
        destructive = true,
        capability = ApiCapability.MANAGE_DEPENDENCIES,
        profiles = knowledge(),
        services = DependencyToolServices::class,
        stores = DependencyStoreProvider::class,
        request = serializer<DepsDeleteRequest>(),
        errors =
            setOf(
                ErrorCode.NOT_FOUND,
                ErrorCode.AMBIGUOUS_ID,
                ErrorCode.FORBIDDEN,
                ErrorCode.NOT_CLAIM_HOLDER,
                ErrorCode.UNAUTHENTICATED
            ),
        execute = { env, ctx, req ->
            shapeError(req)?.let { return@OpSpec Outcome.Err(it) }
            val caller = ClaimHolder.resolve(ctx.principal.claim, ctx.seat?.assignmentId)
            val result: Outcome<Int> =
                when {
                    req.id != null -> deleteById(env, ctx, req.id, caller)
                    req.item != null -> deleteByItem(env, ctx, req.item, caller)
                    else -> deleteByEnds(env, ctx, req, caller)
                }
            result.map { n -> buildJsonObject { put("deleted", n) } }
        }
    )

private fun shapeError(req: DepsDeleteRequest): DomainError? {
    val forms = listOf(req.id != null, req.from != null || req.to != null, req.item != null).count { it }
    if (forms != 1) {
        return invalidFields(listOf(FieldViolation("/", "give exactly one of: id, from + to, item")))
    }
    val faults = ArrayList<FieldViolation>()
    if (req.id != null && !FULL_UUID.matches(req.id)) faults += FieldViolation("/id", "must be a full UUID", req.id)
    if ((req.from == null) != (req.to == null)) {
        faults += FieldViolation(if (req.from == null) "/from" else "/to", "is required together with the other end")
    }
    if (req.type != null && req.from == null && req.to == null) faults += FieldViolation("/type", "is only allowed with from and to")
    return if (faults.isEmpty()) null else invalidFields(faults)
}

private suspend fun WriteScope<DependencyStoreProvider>.deleteById(
    env: DependencyToolServices,
    ctx: CallContext,
    rawId: String,
    caller: ClaimHolder
): Outcome<Int> {
    val id = UUID.fromString(rawId)
    val dep =
        stores.dependencyRepository().findById(id)
            ?: return Outcome.Err(DepsSupport.notFound(EntityKind.DEPENDENCY, id.toString()))
    DepsSupport.forbiddenIfAny(ctx, listOf(dep.fromItemId, dep.toItemId), stores.workItemRepository())?.let { return Outcome.Err(it) }
    return env.dependencyCommandService.deleteById(id, caller).map { if (it) 1 else 0 }
}

private suspend fun WriteScope<DependencyStoreProvider>.deleteByItem(
    env: DependencyToolServices,
    ctx: CallContext,
    ref: IdRef,
    caller: ClaimHolder
): Outcome<Int> {
    val item =
        when (val r = DepsSupport.resolve(env, ctx, ref, "/item")) {
            is Outcome.Ok -> r.value
            is Outcome.Err -> return r
        }
    val touched = LinkedHashSet<UUID>().apply { add(item) }
    for (dep in stores.dependencyRepository().findByItemId(item)) {
        touched += dep.fromItemId
        touched += dep.toItemId
    }
    DepsSupport.forbiddenIfAny(ctx, touched, stores.workItemRepository())?.let { return Outcome.Err(it) }
    return env.dependencyCommandService.deleteByItemId(item, caller)
}

private suspend fun WriteScope<DependencyStoreProvider>.deleteByEnds(
    env: DependencyToolServices,
    ctx: CallContext,
    req: DepsDeleteRequest,
    caller: ClaimHolder
): Outcome<Int> {
    val ids =
        when (val r = DepsSupport.resolveAll(env, ctx, listOf(requireNotNull(req.from), requireNotNull(req.to)), "/from")) {
            is Outcome.Ok -> r.value
            is Outcome.Err -> return r
        }
    DepsSupport.forbiddenIfAny(ctx, ids, stores.workItemRepository())?.let { return Outcome.Err(it) }
    return env.dependencyCommandService.deleteByRelationship(ids[0], ids[1], req.type?.domain, caller)
}
