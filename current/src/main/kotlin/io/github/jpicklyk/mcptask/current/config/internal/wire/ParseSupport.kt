package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.config.ParseMode
import io.github.jpicklyk.mcptask.current.model.item.Role

/**
 * Thrown for a STRUCTURAL config error that must fail the whole config load/push rather than being
 * recorded as a load warning (A1a): currently only the seat-declaration checks F1-F4 in
 * [YamlSchemaParser.parseRoot] (two `enters: true` seats in one phase, a duplicate seat name, a
 * seat reserved-named `unowned` or `director`, or an `after` cycle — all within one seats list, or within a
 * schema's own seats plus the seats of its SAME-DOCUMENT default traits).
 *
 * Deliberately NOT an [IllegalArgumentException]: [io.github.jpicklyk.mcptask.current.config.internal.wire.GlobalConfigFile]
 * re-throws an [IllegalArgumentException] from [YamlSchemaParser.parseRoot] unchanged (so its
 * message would lose the "Failed to parse note schemas in '<path>'" wrapper this type needs), but
 * catches every other [Exception] — including this one — and wraps it, naming the config path, so
 * a structural seat error fails global startup the same way any other malformed config file does.
 * On the per-root push path, [io.github.jpicklyk.mcptask.current.config.internal.wire.YamlConfigDocumentParser]
 * catches every [Exception] generically and turns it into a parse-failure outcome (nothing stored),
 * so this type needs no special handling there either.
 *
 * [path] is the JSON Pointer of the offending `seats` list, so a push rejected for it can name where the error is.
 */
class ConfigStructureException(
    message: String,
    val path: String = "",
) : RuntimeException(message)

/**
 * The key sets the parser recognizes at each level of a config document. The JSON Schema
 * (`config/config.schema.json`) lists the same keys as `properties`; a parity test reads these sets and the schema
 * and fails when they differ, so the parser and the published schema cannot drift apart silently.
 */
internal object ConfigKeyCatalog {
    /** Top-level keys the strict parser accepts. */
    val TOP_LEVEL: Set<String> =
        setOf(
            "work_item_schemas",
            "note_schemas",
            "traits",
            "resources",
            "note_limits",
            "status_labels",
            "project",
            "independence",
            "extensions",
            "runs",
            "decision_classes",
            "orchestrator",
            "run_steps",
        )

    /**
     * Top-level keys that only migration-mode reading still accepts: 3.x config carried plugin settings at the top
     * level, and the removed `schema_resolution` key gets its own finding instead of an unknown-key one.
     */
    val TOP_LEVEL_MIGRATION_ONLY: Set<String> =
        setOf("schema_resolution", "retrospective", "actor_attribution", "orchestration")

    val SCHEMA_LEVEL: Set<String> = setOf("lifecycle", "default_traits", "notes", "seats", "builds")
    val TRAIT_LEVEL: Set<String> = setOf("notes", "resources", "dispatch", "seats", "description", "applies_when", "builds", "orchestrator")
    val NOTE_ENTRY: Set<String> =
        setOf(
            "key",
            "role",
            "required",
            "description",
            "guidance",
            "skill",
            "maxLength",
            "seat",
            "independent_of",
            "shared",
            "skill_mode",
            "lane",
            "purpose",
            "satisfied_by"
        )
    val NOTE_LANE: Set<String> = setOf("output", "after")
    val NOTE_SATISFIED_BY: Set<String> = setOf("decision_class", "options", "conditional_options")
    val ORCHESTRATOR_BINDING: Set<String> = setOf("rules", "skills")

    /**
     * The one key of the removed object form of a rule or skill list (`rules: { add: [..] }`, decision 0024): a new
     * document carrying it is refused, a stored one still loads with its entries read as the whole list.
     */
    const val BINDING_LIST_ADD: String = "add"
    val SEAT_ENTRY: Set<String> =
        setOf("name", "phase", "enters", "after", "reads_exclude", "transitions", "rules", "skills", "writes", "agent", "model", "effort")
    val INDEPENDENCE: Set<String> = setOf("mode", "require_verified")
    val NOTE_LIMITS: Set<String> = setOf("mode")
    val RUNS: Set<String> = setOf("stall_after", "budgets")
    val RUN_STEP_ENTRY: Set<String> = setOf("step", "when", "skill", "rule", "applies_to")
    val RUN_BUDGETS: Set<String> = setOf("attempts_per_seat", "max_active_seats")
    val DECISION_CLASS: Set<String> = setOf("answerers", "severity", "expires_after", "on_expiry", "freeform", "autonomy")
    val RESOURCE_DEFINITION: Set<String> = setOf("description", "maxHolders", "defaultTtlSeconds")
    val RESOURCE_REQUIREMENT: Set<String> = setOf("key", "mode", "ttlSeconds")
    val DISPATCH_PROFILE: Set<String> = setOf("agent", "model", "effort")
    val DISPATCH_PHASE: Set<String> = DISPATCH_PROFILE + "seats"
    val SEAT_DISPATCH_OVERRIDE: Set<String> = DISPATCH_PROFILE
}

/**
 * Collects what the parser finds wrong in a document, each with a JSON Pointer path. A finding is one of:
 * - [Kind.SOFT]: something the 3.x parser skipped with a warning (an error in [ParseMode.STRICT], a warning in
 *   [ParseMode.MIGRATION]);
 * - [Kind.ADVISORY]: worth saying but never an error (resource fan-out);
 * - [Kind.DEFERRED]: a check the validator redoes against the server layer (an undeclared resource), so only the
 *   migration parse reports it.
 */
internal class ParseFindings {
    enum class Kind { SOFT, ADVISORY, DEFERRED }

    data class Finding(
        val path: String,
        val reason: String,
        val kind: Kind,
    )

    private val items = mutableListOf<Finding>()

    fun soft(
        path: String,
        reason: String
    ) {
        items.add(Finding(path, reason, Kind.SOFT))
    }

    fun advisory(
        path: String,
        reason: String
    ) {
        items.add(Finding(path, reason, Kind.ADVISORY))
    }

    fun deferred(
        path: String,
        reason: String
    ) {
        items.add(Finding(path, reason, Kind.DEFERRED))
    }

    fun all(): List<Finding> = items
}

/** Builds an RFC 6901 JSON Pointer from path segments (each is escaped). */
internal fun ptr(vararg segments: Any): String = ConfigValidator.pointer(*segments.map { it.toString() }.toTypedArray())

/** The phase names a config document may use, by their wire text. */
internal val VALID_SCHEMA_ROLES =
    mapOf(
        "queue" to Role.QUEUE,
        "work" to Role.WORK,
        "review" to Role.REVIEW,
    )
