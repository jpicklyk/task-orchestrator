package io.github.jpicklyk.mcptask.current.platform.tool

import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.ErrorDetail
import io.github.jpicklyk.mcptask.current.model.error.FieldViolation
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.platform.call.ApiCapability
import io.github.jpicklyk.mcptask.current.platform.call.CallContext
import io.github.jpicklyk.mcptask.current.platform.envelope.EncodedEnvelope
import io.github.jpicklyk.mcptask.current.platform.envelope.EnvelopeEncoder
import io.github.jpicklyk.mcptask.current.platform.idempotency.IdempotencyCodec
import io.github.jpicklyk.mcptask.current.platform.port.ListPage
import io.github.jpicklyk.mcptask.current.platform.port.WriteScope
import io.github.jpicklyk.mcptask.current.platform.request.RequestDecoder
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlin.reflect.KClass

/**
 * A 4.0 tool declaration (plan section 3.2, Q1b). The contract is PROVISIONAL until R20 merges.
 *
 * A spec is a context-free declaration: each select or op names the services holder its handler takes (`services`),
 * and the dispatcher hands that holder in as `env` at call time ([ToolServiceLookup]), so guards and goldens render
 * specs without a database. Each select or op lives in
 * its own file and registers into its tool (plan section 2, "Tool registry layout").
 */
sealed interface ToolSpec {
    val name: String

    /** The shared description: the full form, shown by REST and by every profile without an entry in [profileDescriptions]. */
    val description: String

    /**
     * A profile's own description, for a tool whose shared [description] names a select or op that profile lacks. A
     * description never names a member its serving profile hides; see [descriptionFor].
     */
    val profileDescriptions: Map<ToolProfile, String>
}

/** The description [view] shows: its entry in [ToolSpec.profileDescriptions] when [view] is a profile that has one, else the shared one. */
fun ToolSpec.descriptionFor(view: ToolView): String = (view as? ToolProfile)?.let { profileDescriptions[it] } ?: description

/** A read tool dispatched by its top-level `select`. */
class SelectToolSpec(
    override val name: String,
    override val description: String,
    val selects: List<SelectSpec<*, *, *>>,
    override val profileDescriptions: Map<ToolProfile, String> = emptyMap()
) : ToolSpec

/**
 * One select of a [SelectToolSpec]: the [services] holder its handler takes, its [request] class (decoded strictly; `describe` and
 * `select` are lifted first), the [profiles] it is visible in (an empty set is REST-only), the [capability] a caller needs (READ
 * unless declared otherwise; ADMIN grants all), and the [errors] its handler may return beyond the common ones.
 */
sealed class SelectSpec<S : Any, R : Any, T>(
    val name: String,
    val doc: String,
    val profiles: Set<ToolProfile>,
    val services: KClass<S>,
    val request: KSerializer<R>,
    val errors: Set<ErrorCode>,
    val capability: ApiCapability
) {
    /** A select returning one value; [data] maps it to `data` (null means no `data` member). */
    class Single<S : Any, R : Any, T>(
        name: String,
        doc: String,
        profiles: Set<ToolProfile>,
        services: KClass<S>,
        request: KSerializer<R>,
        errors: Set<ErrorCode> = emptySet(),
        capability: ApiCapability = ApiCapability.READ,
        val handler: suspend (S, CallContext, R) -> Outcome<T>,
        val data: (T) -> JsonElement?
    ) : SelectSpec<S, R, T>(name, doc, profiles, services, request, errors, capability) {
        override suspend fun respond(
            env: S,
            ctx: CallContext,
            value: R
        ): EncodedEnvelope = EnvelopeEncoder.outcome(handler(env, ctx, value), ctx.reqId, data = data)
    }

    /** A select returning one page of a list; [item] maps each element of `data.items`. */
    class Paged<S : Any, R : Any, T>(
        name: String,
        doc: String,
        profiles: Set<ToolProfile>,
        services: KClass<S>,
        request: KSerializer<R>,
        errors: Set<ErrorCode> = emptySet(),
        capability: ApiCapability = ApiCapability.READ,
        val handler: suspend (S, CallContext, R) -> Outcome<ListPage<T>>,
        val item: (T) -> JsonElement
    ) : SelectSpec<S, R, T>(name, doc, profiles, services, request, errors, capability) {
        override suspend fun respond(
            env: S,
            ctx: CallContext,
            value: R
        ): EncodedEnvelope =
            when (val outcome = handler(env, ctx, value)) {
                is Outcome.Err -> EnvelopeEncoder.error(outcome.error, ctx.reqId)
                is Outcome.Ok -> EnvelopeEncoder.page(outcome.value, ctx.reqId, item)
            }
    }

    /**
     * A paged select whose `data` also carries sibling members next to `items` and `page` (for example `report`'s
     * `window`): [handler] returns a [PageWith], whose [PageWith.extra] members are emitted after `page`.
     */
    class PagedWith<S : Any, R : Any, T>(
        name: String,
        doc: String,
        profiles: Set<ToolProfile>,
        services: KClass<S>,
        request: KSerializer<R>,
        errors: Set<ErrorCode> = emptySet(),
        capability: ApiCapability = ApiCapability.READ,
        val handler: suspend (S, CallContext, R) -> Outcome<PageWith<T>>,
        val item: (T) -> JsonElement
    ) : SelectSpec<S, R, T>(name, doc, profiles, services, request, errors, capability) {
        override suspend fun respond(
            env: S,
            ctx: CallContext,
            value: R
        ): EncodedEnvelope =
            when (val outcome = handler(env, ctx, value)) {
                is Outcome.Err -> EnvelopeEncoder.error(outcome.error, ctx.reqId)
                is Outcome.Ok -> EnvelopeEncoder.pageWith(outcome.value.page, ctx.reqId, outcome.value.extra, item)
            }
    }

    /** True for a select answering a list page ([Paged] or [PagedWith]), so it may also return `invalid_cursor`. */
    val paged: Boolean get() = this is Paged<*, *, *> || this is PagedWith<*, *, *>

    /** Runs the handler on a decoded request and encodes its result. */
    protected abstract suspend fun respond(
        env: S,
        ctx: CallContext,
        value: R
    ): EncodedEnvelope

    /** Decodes [arguments] into [request]; the error is the decoder's `invalid_request`/`unknown_parameter`. */
    internal fun decode(
        decoder: RequestDecoder,
        arguments: JsonObject
    ): Outcome<Bound> = decoder.decode(request, arguments, SELECT_RESERVED).map { value -> Bound(value) }

    /** A decoded request of this select, ready to run. */
    inner class Bound internal constructor(
        private val value: R
    ) {
        suspend fun run(
            services: ToolServiceLookup,
            ctx: CallContext
        ): EncodedEnvelope = respond(services.get(this@SelectSpec.services), ctx, value)
    }

    companion object {
        /**
         * Top-level keys a select request never decodes: the dispatcher reads them itself (`seatToken`: R22; the renderer
         * declares it on the orchestration schemas).
         */
        val SELECT_RESERVED: Set<String> = setOf("describe", "select", "seatToken")
    }
}

/** One page of a [SelectSpec.PagedWith] select and the [extra] `data` members emitted after `page` (never `items` or `page`). */
class PageWith<out T>(
    val page: ListPage<T>,
    val extra: JsonObject
)

/**
 * A write tool: one `ops[]` array of flat objects, each naming its op in `op` (plan section 3.2: one flat
 * object per op, `oneOf` rejected). Every element runs through `BatchRunner`; [codec] stores an element's
 * result in an idempotency record and [element] maps a successful result to its `results[i]` fields.
 */
class OpsToolSpec<R>(
    override val name: String,
    override val description: String,
    val ops: List<OpSpec<*, *, R, *>>,
    val codec: IdempotencyCodec<R>,
    override val profileDescriptions: Map<ToolProfile, String> = emptyMap(),
    val element: (R) -> JsonObject
) : ToolSpec

/**
 * One op of an [OpsToolSpec]: the [services] holder [execute] takes, its element [request] class (decoded strictly; `op` and `idempotencyKey`
 * are lifted first), the [profiles] it is visible in (an empty set is REST-only), whether it is [destructive], the [capability] a caller
 * needs (required, no default: a new write op must never silently be READ-only), the [errors] it may return
 * beyond the common ones, and [execute], which runs inside the element's write unit. [P] is the store provider [execute]'s
 * scope exposes: the op's own slice provider, which the unit's provider type implements; [stores] is its class, and
 * the dispatcher checks it against that type when it is built (see [declaredStores]), which is what makes the cast in
 * [decode] sound. [P] is contravariant: it appears only as the scope [execute] receives.
 */
class OpSpec<S : Any, E : Any, R, in P : Any>(
    val name: String,
    val doc: String,
    val profiles: Set<ToolProfile>,
    val destructive: Boolean = false,
    val capability: ApiCapability,
    val services: KClass<S>,
    private val stores: KClass<P>,
    val request: KSerializer<E>,
    val errors: Set<ErrorCode> = emptySet(),
    val execute: suspend WriteScope<P>.(S, CallContext, E) -> Outcome<R>
) {
    /** The class of [P], read by [declaredStores] (the constructor property is private so [P] stays contravariant). */
    internal val storeType: KClass<*> get() = stores

    /** Decodes one `ops[]` element into [request]; field pointers are relative to the element. */
    internal fun decode(
        decoder: RequestDecoder,
        element: JsonObject
    ): Outcome<BoundOp<R>> =
        decoder.decode(request, element, OP_RESERVED).map { value ->
            BoundOp(name) { lookup, ctx ->
                // The dispatcher's unit exposes the server's full store provider; ToolDispatcher's init requires that provider type
                // to implement every op's `stores` class (P), so the scope this restores to WriteScope<P> is one.
                @Suppress("UNCHECKED_CAST")
                execute.invoke(this as WriteScope<P>, lookup.get(services), ctx, value)
            }
        }

    companion object {
        /** Element keys an op request never decodes: the dispatcher reads them itself. */
        val OP_RESERVED: Set<String> = setOf("op", "idempotencyKey")

        /**
         * Field names an op request class must not declare. `seatToken` is a top-level call field (R22), never an element
         * field: inside an `ops[]` element it is an unknown parameter.
         */
        val OP_FORBIDDEN_FIELDS: Set<String> = setOf("op", "idempotencyKey", "seatToken")
    }
}

/**
 * A decoded `ops[]` element of op [op], ready to run inside a write unit. The scope is erased here (`<*>`): the dispatcher's
 * unit does not know the op's provider type, and [OpSpec.decode] restores it.
 */
class BoundOp<R> internal constructor(
    val op: String,
    val run: suspend WriteScope<*>.(ToolServiceLookup, CallContext) -> Outcome<R>
)

/** Every select or op of this tool as `tool.member` paired with the services holder type it declares, in registration order. */
fun ToolSpec.declaredServices(): List<Pair<String, KClass<*>>> =
    when (this) {
        is SelectToolSpec -> selects.map { "$name.${it.name}" to it.services }
        is OpsToolSpec<*> -> ops.map { "$name.${it.name}" to it.services }
    }

/**
 * Every op of this tool as `tool.op` paired with the store provider class it declares as [OpSpec] `P`, in registration order;
 * a select declares none. The dispatcher requires `RepositoryProvider`, its unit's provider type, to implement each.
 */
fun ToolSpec.declaredStores(): List<Pair<String, KClass<*>>> =
    when (this) {
        is SelectToolSpec -> emptyList()
        is OpsToolSpec<*> -> ops.map { "$name.${it.name}" to it.storeType }
    }

/** A tool's selects or ops visible to [view] ([ToolView.sees]), in registration order. */
internal fun SelectToolSpec.visibleSelects(view: ToolView): List<SelectSpec<*, *, *>> = selects.filter { view.sees(it.profiles) }

/** See [visibleSelects]. */
internal fun <R> OpsToolSpec<R>.visibleOps(view: ToolView): List<OpSpec<*, *, R, *>> = ops.filter { view.sees(it.profiles) }

/** Names of the selects or ops of [spec] visible to [profile], in registration order. */
internal fun visibleNames(
    spec: ToolSpec,
    profile: ToolView
): List<String> =
    when (spec) {
        is SelectToolSpec -> spec.visibleSelects(profile).map { it.name }
        is OpsToolSpec<*> -> spec.visibleOps(profile).map { it.name }
    }

/** Builds the `invalid_request` error of a single offending field. */
internal fun invalidField(
    field: String,
    reason: String,
    received: String? = null
): DomainError = invalidFields(listOf(FieldViolation(field, reason, received)))

/** Builds an `invalid_request` error over [fields], sorted by pointer (the decoder's message form). */
internal fun invalidFields(fields: List<FieldViolation>): DomainError {
    val sorted = fields.sortedBy { it.field }
    return DomainError(
        code = ErrorCode.INVALID_REQUEST,
        message = "The request has ${sorted.size} invalid field(s): ${sorted.joinToString(", ") { it.field }}.",
        detail = ErrorDetail.InvalidRequest(sorted)
    )
}

/** Builds an `unknown_parameter` error over [parameters], sorted (the decoder's message form). */
internal fun unknownParameters(parameters: List<String>): DomainError {
    val sorted = parameters.sorted()
    return DomainError(
        code = ErrorCode.UNKNOWN_PARAMETER,
        message = "The request has ${sorted.size} unknown parameter(s): ${sorted.joinToString(", ")}.",
        detail = ErrorDetail.UnknownParameter(sorted)
    )
}
