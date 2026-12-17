package io.github.jpicklyk.mcptask.current.run.internal.wire

import io.github.jpicklyk.mcptask.current.lifecycle.AdvanceOutcome
import io.github.jpicklyk.mcptask.current.lifecycle.AdvanceSupport
import io.github.jpicklyk.mcptask.current.lifecycle.BlockInput
import io.github.jpicklyk.mcptask.current.model.config.PerRootConfigInvalidException
import io.github.jpicklyk.mcptask.current.model.config.PerRootConfigUnavailableException
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.FieldViolation
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.model.item.BlockedReason
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestOption
import io.github.jpicklyk.mcptask.current.model.schema.SeatCaller
import io.github.jpicklyk.mcptask.current.platform.call.ApiCapability
import io.github.jpicklyk.mcptask.current.platform.call.CallContext
import io.github.jpicklyk.mcptask.current.platform.call.of
import io.github.jpicklyk.mcptask.current.platform.port.WriteScope
import io.github.jpicklyk.mcptask.current.platform.support.toDomainError
import io.github.jpicklyk.mcptask.current.platform.tool.OpSpec
import io.github.jpicklyk.mcptask.current.platform.tool.invalidFields
import io.github.jpicklyk.mcptask.current.platform.tool.orchestration
import io.github.jpicklyk.mcptask.current.run.DecisionRaiseCommand
import io.github.jpicklyk.mcptask.current.run.RunStoreProvider
import io.github.jpicklyk.mcptask.current.run.RunToolServices
import io.github.jpicklyk.mcptask.current.run.internal.app.DecisionsRaiseRequest
import io.github.jpicklyk.mcptask.current.run.internal.app.RunPermissions
import io.github.jpicklyk.mcptask.current.run.internal.app.RunsSupport
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.serializer

/** decisions_write raise: raise a decision request for an answer. */
internal val decisionsRaiseOp =
    OpSpec<RunToolServices, DecisionsRaiseRequest, JsonObject, RunStoreProvider>(
        name = "raise",
        doc = RAISE_DOC,
        profiles = orchestration(),
        capability = ApiCapability.RUNS,
        services = RunToolServices::class,
        stores = RunStoreProvider::class,
        request = serializer<DecisionsRaiseRequest>(),
        errors =
            setOf(
                ErrorCode.NOT_FOUND,
                ErrorCode.AMBIGUOUS_ID,
                ErrorCode.FORBIDDEN,
                ErrorCode.IDEMPOTENCY_MISMATCH,
                ErrorCode.PAYLOAD_TOO_LARGE,
                ErrorCode.INVALID_TRANSITION,
                ErrorCode.SEAT_FORBIDDEN,
                ErrorCode.NOT_CLAIM_HOLDER
            ),
        execute = { env, ctx, req -> raiseDecision(env, ctx, req) }
    )

/** The `raise` op text. */
private const val RAISE_DOC =
    "Raise a decision. Needs itemId, runId or rootId (a seat token supplies its run and item). The class sets " +
        "the answerers and default severity. Re-raising a dedupeKey in the same scope returns the pending or " +
        "answered decision (existing: true), or idempotency_mismatch if class, question or options differ or the " +
        "answer predates the item last leaving terminal. " +
        "Payload at most 4096 bytes."

private const val OPTION_KEY = "key"
private const val OPTION_LABEL = "label"
private const val OPTION_CONSEQUENCE = "consequence"
private val OPTION_MEMBERS = setOf(OPTION_KEY, OPTION_LABEL, OPTION_CONSEQUENCE)

/**
 * Resolves the run, item and root (task-scope D3: ids under scope, forbidden before not_found; the item's root, else the
 * run's, else rootId; they must agree), checks the scope of the root, then hands the raise to the decision service
 * (lifecycle, class, payload and dedupe rules).
 */
internal suspend fun WriteScope<RunStoreProvider>.raiseDecision(
    env: RunToolServices,
    ctx: CallContext,
    req: DecisionsRaiseRequest
): Outcome<JsonObject> {
    if (req.block == true && req.itemId == null && ctx.seat?.itemId == null) {
        return Outcome.Err(RunsSupport.invalid("/block", "needs an item (itemId or the seat token's item)"))
    }
    val options =
        when (val r = options(req.options)) {
            is Outcome.Ok -> r.value
            is Outcome.Err -> return r
        }
    val links =
        when (val r = links(req.links)) {
            is Outcome.Ok -> r.value
            is Outcome.Err -> return r
        }
    val token = ctx.seat
    val anchor =
        when (val r = RunsSupport.resolveAnchor(stores, ctx, req.runId, req.itemId, req.rootId, seatFallback = true)) {
            is Outcome.Ok -> r.value
            is Outcome.Err -> return r
        }
    val (run, item, rootId) = anchor

    val command =
        DecisionRaiseCommand(
            rootId = rootId,
            runId = run?.id,
            itemId = item?.id,
            decisionClass = req.`class`,
            question = req.question,
            options = options,
            recommended = req.recommended,
            links = links,
            context = req.context,
            dedupeKey = req.dedupeKey,
            severity = req.severity?.domain,
            raisedById = RunPermissions.callerId(ctx),
            raisedByKind = RunPermissions.openerKind(ctx),
            raisedBySeat = token?.seat
        )
    val result =
        when (val r = env.decisionService.raise(command)) {
            is Outcome.Ok -> r.value
            is Outcome.Err -> return r
        }
    val decision = result.decision
    var blocked: Boolean? = null
    if (req.block == true && item != null) {
        // Same unit as the raise: a refused block returns Err, which rolls the raise back (no decision row, no event).
        blocked =
            when {
                !decision.status.isPending -> false
                item.role == Role.BLOCKED && item.blockedRef == decision.id -> true
                else -> {
                    val outcome =
                        try {
                            env.advanceServiceFactory().forItem(item).advance(
                                item = item,
                                trigger = "block",
                                summary = null,
                                actorClaim = ctx.principal.claim,
                                verification = ctx.principal.verification,
                                enforceResourceLeases = true,
                                assignmentId = ctx.seat?.assignmentId,
                                seatCaller = SeatCaller.of(ctx),
                                block = BlockInput(BlockedReason.AWAITING_DECISION, decision.id)
                            )
                        } catch (e: PerRootConfigUnavailableException) {
                            return Outcome.Err(AdvanceSupport.configUnavailable(e.message))
                        } catch (e: PerRootConfigInvalidException) {
                            return Outcome.Err(e.toDomainError())
                        }
                    when (outcome) {
                        is AdvanceOutcome.Failure -> return Outcome.Err(AdvanceSupport.rooted(outcome.failure.error))
                        is AdvanceOutcome.Success -> true
                    }
                }
            }
    }
    val view = DecisionView.full(decision, env.clock.now(), ctx.principalsVisible)
    val extra = LinkedHashMap<String, JsonElement>()
    extra["existing"] = JsonPrimitive(result.existing)
    blocked?.let { extra["blocked"] = JsonPrimitive(it) }
    return Outcome.Ok(JsonObject(view + extra))
}

/**
 * The request [raw] options as decision options. Each element must be an object of `key` and `label` (strings) and an
 * optional `consequence` (a string); a missing or non-string member is `/options/<i>/<member>`, another member is
 * `/options/<i>`. The count, key, length and uniqueness rules are checked by the decision service.
 */
private fun options(raw: List<JsonObject>): Outcome<List<DecisionRequestOption>> {
    val out = ArrayList<DecisionRequestOption>(raw.size)
    val faults = ArrayList<FieldViolation>()
    raw.forEachIndexed { i, obj ->
        val extra = obj.keys.filter { it !in OPTION_MEMBERS }
        if (extra.isNotEmpty()) faults += FieldViolation("/options/$i", "unknown member(s): ${extra.sorted().joinToString(", ")}")
        val key = string(obj[OPTION_KEY])
        val label = string(obj[OPTION_LABEL])
        val consequence = string(obj[OPTION_CONSEQUENCE])
        if (key == null) faults += FieldViolation("/options/$i/$OPTION_KEY", "is required and must be a string")
        if (label == null) faults += FieldViolation("/options/$i/$OPTION_LABEL", "is required and must be a string")
        if (obj.containsKey(OPTION_CONSEQUENCE) && obj[OPTION_CONSEQUENCE] !is JsonNull && consequence == null) {
            faults += FieldViolation("/options/$i/$OPTION_CONSEQUENCE", "must be a string")
        }
        if (key != null && label != null) out += DecisionRequestOption(key, label, consequence)
    }
    return if (faults.isEmpty()) Outcome.Ok(out) else Outcome.Err(invalidFields(faults))
}

private fun string(value: JsonElement?): String? =
    when (value) {
        null, is JsonNull, is JsonObject, is JsonArray -> null
        is JsonPrimitive -> value.takeIf { it.isString }?.content
    }
