package io.github.jpicklyk.mcptask.current.run.internal.app

import io.github.jpicklyk.mcptask.current.model.run.RunSeatOutcome
import io.github.jpicklyk.mcptask.current.model.run.RunTerminalReason
import io.github.jpicklyk.mcptask.current.platform.request.Doc
import io.github.jpicklyk.mcptask.current.platform.support.IdRef
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

/** Why a caller closes a run. `budget_exhausted` is server-only and is not accepted. */
@Serializable
enum class RunCloseReason(
    val domain: RunTerminalReason
) {
    @SerialName("completed")
    COMPLETED(RunTerminalReason.COMPLETED),

    @SerialName("cancelled")
    CANCELLED(RunTerminalReason.CANCELLED),

    @SerialName("failed")
    FAILED(RunTerminalReason.FAILED),

    @SerialName("abandoned")
    ABANDONED(RunTerminalReason.ABANDONED)
}

/** A run budget as the caller writes it. Every field is optional; an unset field is unlimited (or, on update, unchanged). */
@Serializable
@Doc("A run budget. Every field is optional; an unset field is unlimited. On update a field can only be lowered or newly set.")
data class RunBudgetRequest(
    @Doc("Most attempts one seat may take.") val attemptsPerSeat: Int? = null,
    @Doc("Most seats active at once.") val maxActiveSeats: Int? = null
)

private const val BUDGET_DOC =
    "Run budget: attemptsPerSeat, maxActiveSeats; absent means no cap. On open it may not exceed a " +
        "configured ceiling; on update a field can only be lowered or newly set."
private const val HINTS_DOC =
    "Short structured hints for the run's orchestrator, string to string. On update they replace the stored hints."
private const val ITEM_DOC = "Item id: UUID or 8-32 hex."
private const val LINKS_DOC = "Up to 10 {kind, ref} pointers; kind is item, note, doc, commit or url."
private const val SEAT_DOC =
    "A seat name. On assign, a seat of the item's schema (implementer or planner when it has none, plus reviewer when " +
        "it has review notes)."
private const val SESSION_DOC = "The calling session's id, 1 to 128 letters, digits, : _ . -."
private const val ROOT_DOC = "The root item the run or event belongs to. Item id: UUID or 8-32 hex."

/** How the calling seat ended: the outcomes a seat reports itself (`superseded` and `run_closed` are server-only). */
@Serializable
enum class SeatEndOutcome(
    val domain: RunSeatOutcome
) {
    @SerialName("done")
    DONE(RunSeatOutcome.DONE),

    @SerialName("failed")
    FAILED(RunSeatOutcome.FAILED),

    @SerialName("abandoned")
    ABANDONED(RunSeatOutcome.ABANDONED)
}

/** `runs_write open`: starts a run over a set of items of one root. */
@Serializable
data class RunsOpenRequest(
    @Doc(ROOT_DOC) val rootId: IdRef,
    @Doc("Member items, at most 500. Each is an item of the root that has a lifecycle and is in no other open run.")
    val items: List<IdRef> = emptyList(),
    @Doc("An item the run is scoped to. $ITEM_DOC") val scopeId: IdRef? = null,
    @Doc("A short label, at most 64 characters.") val label: String? = null,
    @Doc("A title, at most 200 characters.") val title: String? = null,
    @Doc(BUDGET_DOC) val budget: RunBudgetRequest? = null,
    @Doc("Seconds without a sign of life from the run's orchestrator before the run reads as stalled. Default from config.")
    val stallAfterSeconds: Int? = null,
    @Doc(HINTS_DOC) val hints: Map<String, String>? = null
)

/** `runs_write update`: changes an open run. */
@Serializable
data class RunsUpdateRequest(
    @Doc(RUN_ID_DOC) val runId: IdRef,
    @Doc("Items to add to the run. $ITEM_DOC") val addItems: List<IdRef> = emptyList(),
    @Doc("Items to remove from the run; their active seats end abandoned. $ITEM_DOC") val removeItems: List<IdRef> = emptyList(),
    @Doc(BUDGET_DOC) val budget: RunBudgetRequest? = null,
    @Doc(HINTS_DOC) val hints: Map<String, String>? = null,
    @Doc("Fails with version_conflict unless the run is at this version.") val expectedVersion: Long? = null
)

/** `runs_write close`: ends a run. */
@Serializable
data class RunsCloseRequest(
    @Doc(RUN_ID_DOC) val runId: IdRef,
    @Doc("Why the run ends: completed, cancelled, failed or abandoned. completed is refused while a seat is active.")
    val reason: RunCloseReason
)

/** `runs_write pause`: pauses an open run. */
@Serializable
data class RunsPauseRequest(
    @Doc(RUN_ID_DOC) val runId: IdRef
)

/** `runs_write resume`: resumes a manually paused run. */
@Serializable
data class RunsResumeRequest(
    @Doc(RUN_ID_DOC) val runId: IdRef
)

/** `runs_write reissue`: issues a new run token for an open or paused run. */
@Serializable
data class RunsReissueRequest(
    @Doc(RUN_ID_DOC) val runId: IdRef
)

/** `runs_write assign`: the run's orchestrator assigns a seat of a member item and receives the seat token. */
@Serializable
data class RunsAssignRequest(
    @Doc(RUN_ID_DOC) val runId: IdRef,
    @Doc(ITEM_DOC) val itemId: IdRef,
    @Doc(SEAT_DOC) val seat: String,
    @Doc(HINTS_DOC) val hints: Map<String, String>? = null
)

/** `runs_write end_seat`: the calling seat ends its own assignment. */
@Serializable
data class RunsEndSeatRequest(
    @Doc("How the calling seat ended.") val outcome: SeatEndOutcome,
    @Doc("Closing summary, at most 500 characters.") val summary: String? = null,
    @Doc(LINKS_DOC) val links: List<JsonObject>? = null
)

/** `runs_write mark`: sets a named mark on a run. */
@Serializable
data class RunsMarkRequest(
    @Doc(RUN_ID_DOC) val runId: IdRef,
    @Doc("The mark key: lowercase letters, digits, - and _, starting with a letter, at most 64 characters.") val key: String
)

/** The two event types `runs_write log` records. */
@Serializable
enum class RunsLogEvent(
    val wire: String
) {
    @SerialName("guard.refused")
    GUARD_REFUSED("guard.refused"),

    @SerialName("rule.digest")
    RULE_DIGEST("rule.digest")
}

/** Where a guard refused: a dispatch, a seat's entry or a seat's exit. */
@Serializable
enum class RunsLogPoint(
    val wire: String
) {
    @SerialName("dispatch")
    DISPATCH("dispatch"),

    @SerialName("seat_entry")
    SEAT_ENTRY("seat_entry"),

    @SerialName("exit")
    EXIT("exit")
}

/**
 * `runs_write log` (REST only): appends one `guard.refused` or `rule.digest` event. Codes, ids and a count only; an unknown
 * field is refused, so no text of a refused call can be stored.
 */
@Serializable
data class RunsLogRequest(
    @Doc("The event to record: guard.refused, or rule.digest (the rolled-up count of rule deliveries to one seat).")
    val event: RunsLogEvent,
    @Doc("guard.refused only: dispatch, seat_entry or exit.") val point: RunsLogPoint? = null,
    @Doc("guard.refused only: the guard check's code, lowercase letters, digits, - and _, starting with a letter, at most 64 characters.")
    val check: String? = null,
    @Doc("guard.refused only: the refused agent's type, 1 to 128 letters, digits, : _ . -.") val agentType: String? = null,
    @Doc(SEAT_DOC) val seat: String? = null,
    @Doc(ITEM_DOC) val itemId: IdRef? = null,
    @Doc(RUN_ID_DOC) val runId: IdRef? = null,
    @Doc(ROOT_DOC) val rootId: IdRef? = null,
    @Doc(SESSION_DOC) val sessionId: String? = null,
    @Doc("rule.digest only: the number of rules delivered, 1 to 10000.") val count: Int? = null
)
