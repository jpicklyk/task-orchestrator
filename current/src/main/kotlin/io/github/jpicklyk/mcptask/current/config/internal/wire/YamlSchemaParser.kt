package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.config.ConfigViolation
import io.github.jpicklyk.mcptask.current.config.DecisionClassConfig
import io.github.jpicklyk.mcptask.current.config.OrchestratorBinding
import io.github.jpicklyk.mcptask.current.config.ParseMode
import io.github.jpicklyk.mcptask.current.config.RuleService
import io.github.jpicklyk.mcptask.current.config.RunStep
import io.github.jpicklyk.mcptask.current.config.RunsConfig
import io.github.jpicklyk.mcptask.current.config.TraitDescriptor
import io.github.jpicklyk.mcptask.current.model.item.LifecycleMode
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.Trigger
import io.github.jpicklyk.mcptask.current.model.lease.ResourceDefinition
import io.github.jpicklyk.mcptask.current.model.lease.ResourceMode
import io.github.jpicklyk.mcptask.current.model.lease.ResourceRequirement
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.run.DecisionAutonomy
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequest
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestAnswerers
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestSeverity
import io.github.jpicklyk.mcptask.current.model.run.RunBudget
import io.github.jpicklyk.mcptask.current.model.run.SeatDispatchOverride
import io.github.jpicklyk.mcptask.current.model.schema.DispatchProfile
import io.github.jpicklyk.mcptask.current.model.schema.IndependenceMode
import io.github.jpicklyk.mcptask.current.model.schema.IndependencePolicy
import io.github.jpicklyk.mcptask.current.model.schema.LaneOutput
import io.github.jpicklyk.mcptask.current.model.schema.NotePurpose
import io.github.jpicklyk.mcptask.current.model.schema.ReviewLane
import io.github.jpicklyk.mcptask.current.model.schema.SatisfiedBy
import io.github.jpicklyk.mcptask.current.model.schema.SeatDefinition
import io.github.jpicklyk.mcptask.current.model.schema.SkillMode
import io.github.jpicklyk.mcptask.current.model.schema.WorkItemSchema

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
private fun ptr(vararg segments: Any): String = ConfigValidator.pointer(*segments.map { it.toString() }.toTypedArray())

/**
 * Parses a already-YAML-deserialized config root map (`work_item_schemas:` / `note_schemas:` /
 * `traits:` / `note_limits:`) into the schema/trait structures the rest of the application
 * consumes.
 *
 * Shared so both the global config loader (file-backed,
 * `.taskorchestrator/config.yaml`) and `PerRootConfigService` (DB-backed, one YAML document per
 * project root) share exactly one parsing implementation — there is no behavioral difference
 * between "global schema YAML" and "per-root schema YAML" beyond *where the bytes come from* and
 * whether a missing schemas section is worth warning about (see [warnOnMissingSchemas]).
 *
 * File-level work (resolving the config file path, checking file existence, reading bytes, and
 * catching/logging YAML syntax and IO errors) lives in [GlobalConfigFile]. Only the "given a
 * parsed `Map<String, Any>` root, produce schemas/traits/warnings" step lives here.
 */
internal object YamlSchemaParser {
    private val VALID_SCHEMA_ROLES =
        mapOf(
            "queue" to Role.QUEUE,
            "work" to Role.WORK,
            "review" to Role.REVIEW,
        )

    /** Default `note_limits.mode` when unconfigured: accept notes over maxLength, just warn. */
    const val DEFAULT_NOTE_LIMITS_MODE = "warn"

    /** The one warning a document carrying the removed 3.x `schema_resolution` key gets; the key has no effect. */
    const val SCHEMA_RESOLUTION_REMOVED_WARNING =
        "schema_resolution was removed in 4.0 and has no effect; schemas resolve by one fixed precedence rule " +
            "(per-root type, server type, per-root default, server default)"

    /**
     * The 4.0.0 `runs.budgets` keys: never applied since 4.0.1, and no longer known keys in 5.0. Each gets the finding
     * [removedRunBudgetKeyReason] instead of the generic unknown-key one.
     */
    private val REMOVED_RUN_BUDGET_KEYS = setOf("tokens", "cost_usd")

    /** The finding a removed `runs.budgets` [key] gets: it says the key is gone and names the ceilings that remain. */
    private fun removedRunBudgetKeyReason(key: String): String =
        "runs.budgets.$key was removed in 5.0 (run token and cost budgets stopped applying in 4.0.1); delete it. " +
            "The run ceilings are runs.budgets.attempts_per_seat and runs.budgets.max_active_seats; ignoring"

    /** Recognized `note_limits.mode` values. */
    private val VALID_NOTE_LIMITS_MODES = setOf("warn", "reject")

    /** Known keys on a top-level `independence:` map (A2). */
    private val KNOWN_INDEPENDENCE_KEYS = ConfigKeyCatalog.INDEPENDENCE

    /** Resource keys (`traits.<name>.resources[].key` / top-level `resources:` keys) must match this shape. */
    private val RESOURCE_KEY_REGEX = Regex("^[a-z0-9][a-z0-9\\-_./]*$")

    /** Max length for a resource key — see [RESOURCE_KEY_REGEX]. */
    private const val RESOURCE_KEY_MAX_LENGTH = 128

    /** Fallback TTL (seconds) for a resource with no registry entry and no per-requirement override. */
    const val DEFAULT_RESOURCE_TTL_SECONDS = 3600

    /** Valid inclusive bounds for [ResourceDefinition.defaultTtlSeconds]. */
    private const val MIN_RESOURCE_TTL_SECONDS = 1
    private const val MAX_RESOURCE_TTL_SECONDS = 86400

    /** A resource key declared by at least this many traits triggers a fan-out warning. */
    private const val RESOURCE_FANOUT_WARNING_THRESHOLD = 3

    /** Recognized `traits.<name>.resources[].mode` values, matched case-insensitively. */
    private val VALID_RESOURCE_MODES =
        mapOf(
            "exclusive" to ResourceMode.EXCLUSIVE,
            "advisory" to ResourceMode.ADVISORY,
        )

    /**
     * Recognized `traits.<name>.dispatch.<phase>.effort` values, matched case-SENSITIVELY —
     * unlike [VALID_RESOURCE_MODES], `"HIGH"` is invalid (dropped with a warning), only exact
     * lowercase matches.
     */
    private val VALID_DISPATCH_EFFORTS = setOf("low", "medium", "high", "xhigh", "max")

    /** Recognized fields on a `traits.<name>.dispatch.<phase>:` profile map. */
    private val VALID_DISPATCH_FIELDS = ConfigKeyCatalog.DISPATCH_PROFILE

    /**
     * Recognized keys on a `dispatch.<phase>:` map, INCLUDING `seats` (A1a) — used only for the
     * unknown-field warning; [VALID_DISPATCH_FIELDS] (which does not include `seats`) still governs
     * what [parseDispatchProfile] reads into a phase-level [DispatchProfile].
     */
    private val VALID_DISPATCH_PHASE_KEYS = ConfigKeyCatalog.DISPATCH_PHASE

    /** Known top-level sections when reading existing config: the strict set plus what 3.x config still carries. */
    private val KNOWN_TOP_LEVEL_SECTIONS_MIGRATION = ConfigKeyCatalog.TOP_LEVEL + ConfigKeyCatalog.TOP_LEVEL_MIGRATION_ONLY

    /** Known keys on a `work_item_schemas.<name>:` map (A1a W3). */
    private val KNOWN_SCHEMA_LEVEL_KEYS = ConfigKeyCatalog.SCHEMA_LEVEL

    /** Known keys on a `traits.<name>:` map (A1a W3). */
    private val KNOWN_TRAIT_LEVEL_KEYS = ConfigKeyCatalog.TRAIT_LEVEL

    /** Known keys on a note-schema entry map (A1a W1; `seat`/`independent_of` are new). */
    private val KNOWN_NOTE_ENTRY_KEYS = ConfigKeyCatalog.NOTE_ENTRY

    /** Known keys on a `seats[]` entry map (A1a W4). */
    private val VALID_SEAT_ENTRY_KEYS = ConfigKeyCatalog.SEAT_ENTRY

    /** The triggers a seat's `transitions:` may list: every user trigger except `start` (governed by `enters`). */
    private val SEAT_TRANSITION_TRIGGERS: List<String> =
        Trigger.User.entries
            .filter { it != Trigger.User.START }
            .map { it.wire }

    /** F5: the triggers a seat that `enters` its phase may never declare. */
    private val ENTERING_SEAT_FORBIDDEN_TRANSITIONS: Set<String> = setOf(Trigger.User.COMPLETE.wire, Trigger.User.CANCEL.wire)

    /** Reserved seat name: the `missingBySeat`/served-schema "unowned" bucket (DEC-11, A1a F3). Exact match only. */
    private const val UNOWNED_RESERVED_SEAT_NAME = "unowned"

    /** Reserved seat name: the director never fills a seat or writes notes (F3). Exact match only. */
    private const val DIRECTOR_RESERVED_SEAT_NAME = "director"

    /** Retired seat name for a run's orchestrator: loads, with an advisory. Exact match only. */
    private const val RETIRED_COORDINATOR_SEAT_NAME = "coordinator"
    private const val RESERVED_ORCHESTRATOR_NAME = "orchestrator"

    /**
     * Budget-related keys reserved for future use. If present on a `resources:` entry (registry or
     * per-trait), they are parsed-and-warned but never stored — see [warnReservedBudgetKeys].
     */
    private val RESERVED_BUDGET_KEYS = setOf("budgetLimit", "budgetWindowSeconds")

    /**
     * Parses [root] into a [ConfigDocument].
     *
     * Precedence: `work_item_schemas:` wins entirely over `note_schemas:` when both are present;
     * `note_schemas:` is the legacy format (wrapped into [WorkItemSchema] with AUTO lifecycle for
     * backward compatibility). When neither key is present, [warnOnMissingSchemas] controls
     * whether a "no schemas loaded" warning is recorded — the global file-backed loader wants
     * this warning (a `.taskorchestrator/config.yaml` with no schema section is almost always a
     * mistake), but a per-root config document legitimately may carry only other settings with no
     * schema section at all, so callers with looser expectations pass `false`.
     *
     * [ConfigDocument.noteLimitsMode] is `null` only when the document has no top-level
     * `note_limits` key at all; otherwise it holds the resolved mode (defaulting to `"warn"` even
     * when the key's own `mode` sub-key was absent, empty, or invalid). Callers layering this
     * document over another use that `null` to distinguish "this document doesn't opine, fall
     * through" from "this document explicitly configures note limits".
     *
     * A top-level `schema_resolution` key (3.x) is removed: when present, whatever its value, it adds
     * exactly one warning saying so and has no effect.
     * [ConfigDocument.presentSections] is `root.keys` in document order (a `LinkedHashMap`'s
     * iteration order, since SnakeYAML deserializes mappings into `LinkedHashMap`).
     *
     * [mode] only classifies findings; see [ParseMode]. In [ParseMode.STRICT] a former soft skip lands in
     * [ConfigDocument.errors] and an unknown top-level key (including the 3.x plugin sections) is one of them; in
     * [ParseMode.MIGRATION] every finding is a warning, exactly as before.
     */
    @Suppress("UNCHECKED_CAST")
    fun parseRoot(
        root: Map<String, Any>,
        warnOnMissingSchemas: Boolean = true,
        mode: ParseMode = ParseMode.MIGRATION,
    ): ConfigDocument {
        val warnings = ParseFindings()

        val knownTopLevel = if (mode == ParseMode.STRICT) ConfigKeyCatalog.TOP_LEVEL else KNOWN_TOP_LEVEL_SECTIONS_MIGRATION
        for (key in root.keys) {
            if (key !in knownTopLevel && key != "schema_resolution") {
                warnings.soft(ptr(key), "Unknown top-level section '$key'; ignoring")
            }
        }

        val parsedTraits = parseTraits(root, warnings)
        val traitSeatsMap = parseTraitSeatsMap(root, warnings)
        val traitDescriptors = parseTraitDescriptors(root, warnings)
        val traitBuilds = parseTraitBuilds(root, warnings)
        val orchestrator =
            if (root.containsKey("orchestrator")) {
                parseOrchestratorBinding(
                    root["orchestrator"],
                    "orchestrator",
                    ptr("orchestrator"),
                    warnings,
                )
            } else {
                null
            }
        val traitOrchestrator = parseTraitOrchestrator(root, warnings)
        val parsedNoteLimitsMode = parseNoteLimitsMode(root, warnings)
        val noteLimitsMode = if (root.containsKey("note_limits")) parsedNoteLimitsMode else null
        val independence = parseIndependencePolicy(root, warnings)
        val runs = parseRunsConfig(root, warnings)
        val decisionClasses = parseDecisionClasses(root, warnings)
        val runSteps = parseRunSteps(root, warnings)
        val parsedStatusLabels = parseStatusLabels(root, warnings)
        val resourceRegistry = parseResourceRegistry(root, warnings)
        val traitResources = parseTraitResources(root, resourceRegistry, warnings)
        val (traitDispatch, traitDispatchBySeat) = parseTraitDispatchAndBySeat(root, warnings)
        if (root.containsKey("schema_resolution")) {
            warnings.soft(ptr("schema_resolution"), SCHEMA_RESOLUTION_REMOVED_WARNING)
        }
        val presentSections: Set<String> = LinkedHashSet(root.keys)

        val base =
            when {
                root.containsKey("work_item_schemas") -> parseWorkItemSchemas(root, traitSeatsMap, warnings)
                root.containsKey("note_schemas") -> parseLegacyNoteSchemas(root, warnings)
                else -> {
                    if (warnOnMissingSchemas) {
                        warnings.advisory("", "Config file is missing 'note_schemas' key; no schemas loaded")
                    }
                    ConfigDocument(workItemSchemas = emptyMap(), traits = emptyMap())
                }
            }

        val findings = warnings.all()
        val errors: List<ConfigViolation>
        val warningViolations: List<ConfigViolation>
        if (mode == ParseMode.STRICT) {
            // A strict rejection must not say "ignoring": the lenient wording describes a skip that does not happen here.
            errors =
                findings
                    .filter { it.kind == ParseFindings.Kind.SOFT }
                    .map { ConfigViolation(it.path, it.reason.removeSuffix("; ignoring")) }
            warningViolations = findings.filter { it.kind == ParseFindings.Kind.ADVISORY }.map { ConfigViolation(it.path, it.reason) }
        } else {
            errors = emptyList()
            warningViolations = findings.map { ConfigViolation(it.path, it.reason) }
        }

        return base.copy(
            traits = parsedTraits,
            warnings = warningViolations.map { it.reason },
            errors = errors,
            warningViolations = warningViolations,
            noteLimitsMode = noteLimitsMode,
            independence = independence,
            runs = runs,
            decisionClasses = decisionClasses,
            runSteps = runSteps,
            statusLabels = parsedStatusLabels,
            traitResources = traitResources,
            resourceRegistry = resourceRegistry,
            traitDispatch = traitDispatch,
            traitDispatchBySeat = traitDispatchBySeat,
            traitSeats = traitSeatsMap,
            traitDescriptors = traitDescriptors,
            traitBuilds = traitBuilds,
            orchestrator = orchestrator,
            traitOrchestrator = traitOrchestrator,
            presentSections = presentSections,
        )
    }

    @Suppress("UNCHECKED_CAST")
    private fun parseWorkItemSchemas(
        root: Map<String, Any>,
        traitSeatsMap: Map<String, List<SeatDefinition>>,
        warnings: ParseFindings
    ): ConfigDocument {
        val rawSchemas =
            root["work_item_schemas"] as? Map<String, Any>
                ?: return ConfigDocument(workItemSchemas = emptyMap(), traits = emptyMap())

        val workItemSchemasMap = mutableMapOf<String, WorkItemSchema>()

        for ((schemaName, rawValue) in rawSchemas) {
            val schemaMap = rawValue as? Map<String, Any> ?: continue
            val schemaPath = ptr("work_item_schemas", schemaName)

            for (key in schemaMap.keys) {
                if (key !in KNOWN_SCHEMA_LEVEL_KEYS) {
                    warnings.soft("$schemaPath/${ConfigValidator.escape(key)}", "Schema '$schemaName' has unknown key '$key'; ignoring")
                }
            }

            val lifecycleRaw = schemaMap["lifecycle"] as? String
            val lifecycleMode =
                if (lifecycleRaw != null) {
                    val normalized = lifecycleRaw.trim().uppercase().replace('-', '_')
                    if (normalized == "AUTO_REOPEN") {
                        warnings.soft(
                            "$schemaPath/lifecycle",
                            "Schema '$schemaName': lifecycle 'auto-reopen' was removed (it behaved exactly like " +
                                "'auto'); treating as 'auto'"
                        )
                        LifecycleMode.AUTO
                    } else {
                        val parsed = LifecycleMode.fromString(lifecycleRaw)
                        if (parsed == null) {
                            warnings.soft(
                                "$schemaPath/lifecycle",
                                "Schema '$schemaName' has invalid lifecycle value '$lifecycleRaw'; defaulting to AUTO"
                            )
                            LifecycleMode.AUTO
                        } else {
                            parsed
                        }
                    }
                } else {
                    LifecycleMode.AUTO
                }

            @Suppress("UNCHECKED_CAST")
            val defaultTraits = (schemaMap["default_traits"] as? List<String>) ?: emptyList()

            val rawNotes = schemaMap["notes"] as? List<Map<String, Any>> ?: emptyList()
            val entries =
                rawNotes.mapIndexedNotNull { index, raw ->
                    parseEntry(raw, schemaName, index, "$schemaPath/notes/$index", warnings)
                }

            val builds =
                when (val rawBuilds = schemaMap["builds"]) {
                    null -> true
                    is Boolean -> rawBuilds
                    else -> {
                        warnings.soft("$schemaPath/builds", "Schema '$schemaName' 'builds' must be a boolean; ignoring")
                        true
                    }
                }

            val seats = parseSeatEntries(schemaMap["seats"], "Schema '$schemaName'", "$schemaPath/seats", warnings)
            validateSeatScope("Schema '$schemaName'", seats, "$schemaPath/seats")

            val effectiveSeats = mutableListOf<SeatDefinition>()
            effectiveSeats.addAll(seats)
            // distinct(): a trait listed twice in default_traits contributes its seats once — resolve-time
            // mergeTraits de-dups the same way, so a repeat must not trip a false F2 duplicate-name fatal.
            for (trait in defaultTraits.distinct()) {
                traitSeatsMap[trait]?.let { effectiveSeats.addAll(it) }
            }
            if (effectiveSeats.size != seats.size) {
                validateSeatScope("Schema '$schemaName'", effectiveSeats, "$schemaPath/seats")
            }

            workItemSchemasMap[schemaName] =
                WorkItemSchema(
                    type = schemaName,
                    lifecycleMode = lifecycleMode,
                    notes = entries,
                    defaultTraits = defaultTraits,
                    seats = seats,
                    builds = builds
                )
        }

        return ConfigDocument(workItemSchemas = workItemSchemasMap, traits = emptyMap())
    }

    @Suppress("UNCHECKED_CAST")
    private fun parseLegacyNoteSchemas(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): ConfigDocument {
        val noteSchemas =
            root["note_schemas"] as? Map<String, Any>
                ?: return ConfigDocument(workItemSchemas = emptyMap(), traits = emptyMap())

        val workItemSchemasMap = mutableMapOf<String, WorkItemSchema>()

        for ((schemaName, rawEntries) in noteSchemas) {
            val entryList = rawEntries as? List<Map<String, Any>> ?: emptyList()
            val entries =
                entryList.mapIndexedNotNull { index, raw ->
                    parseEntry(raw, schemaName, index, ptr("note_schemas", schemaName, index), warnings)
                }
            // Wrap into WorkItemSchema with AUTO lifecycle for backward compat
            workItemSchemasMap[schemaName] =
                WorkItemSchema(
                    type = schemaName,
                    lifecycleMode = LifecycleMode.AUTO,
                    notes = entries
                )
        }

        return ConfigDocument(workItemSchemas = workItemSchemasMap, traits = emptyMap())
    }

    @Suppress("UNCHECKED_CAST")
    private fun parseTraits(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): Map<String, List<NoteSchemaEntry>> {
        val traitsRaw = root["traits"] as? Map<String, Any> ?: return emptyMap()
        return traitsRaw.entries.associate { (traitName, rawValue) ->
            val rawMap = rawValue as? Map<String, Any> ?: emptyMap()
            val traitPath = ptr("traits", traitName)
            for (key in rawMap.keys) {
                if (key !in KNOWN_TRAIT_LEVEL_KEYS) {
                    warnings.soft("$traitPath/${ConfigValidator.escape(key)}", "Trait '$traitName' has unknown key '$key'; ignoring")
                }
            }
            val notesList = rawMap["notes"] as? List<Map<String, Any>> ?: emptyList()
            val entries =
                notesList.mapIndexedNotNull { index, raw ->
                    parseEntry(raw, "trait:$traitName", index, "$traitPath/notes/$index", warnings)
                }
            traitName to entries
        }
    }

    /**
     * Parses each trait's optional `description` and `applies_when` strings into a trait-name to
     * [TraitDescriptor] map. Values are trimmed and a blank string is absent; a non-string value
     * (including YAML null) is a soft finding and the field is dropped. A trait with neither field
     * is absent from the result. Text only: nothing here evaluates `applies_when`.
     */
    @Suppress("UNCHECKED_CAST")
    private fun parseTraitDescriptors(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): Map<String, TraitDescriptor> {
        val traitsRaw = root["traits"] as? Map<String, Any> ?: return emptyMap()
        val result = mutableMapOf<String, TraitDescriptor>()
        for ((traitName, rawValue) in traitsRaw) {
            val rawMap = rawValue as? Map<String, Any?> ?: continue

            fun text(key: String): String? {
                if (!rawMap.containsKey(key)) return null
                val value = rawMap[key]
                if (value is String) return value.trim().ifEmpty { null }
                warnings.soft(ptr("traits", traitName, key), "Trait '$traitName' '$key' must be a string; ignoring")
                return null
            }
            val description = text("description")
            val appliesWhen = text("applies_when")
            if (description != null || appliesWhen != null) {
                result[traitName] = TraitDescriptor(description, appliesWhen)
            }
        }
        return result
    }

    /**
     * Parses each trait's optional `builds` boolean into a trait-name to value map. A trait that does not set it is
     * absent from the result; a non-boolean value (including YAML null) is a soft finding and is ignored.
     */
    @Suppress("UNCHECKED_CAST") // SnakeYAML mapping nodes are untyped String-keyed maps; erasure leaves the cast unchecked
    private fun parseTraitBuilds(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): Map<String, Boolean> {
        val traitsRaw = root["traits"] as? Map<String, Any> ?: return emptyMap()
        val result = mutableMapOf<String, Boolean>()
        for ((traitName, rawValue) in traitsRaw) {
            val rawMap = rawValue as? Map<String, Any?> ?: continue
            if (!rawMap.containsKey("builds")) continue
            when (val value = rawMap["builds"]) {
                is Boolean -> result[traitName] = value
                else -> warnings.soft(ptr("traits", traitName, "builds"), "Trait '$traitName' 'builds' must be a boolean; ignoring")
            }
        }
        return result
    }

    /**
     * Parses per-trait `seats:` lists into a trait-name→[SeatDefinition] map. A trait with no
     * `seats:` key at all is absent from the result entirely (not mapped to an empty list),
     * mirroring [parseTraitResources]/[parseTraitDispatchAndBySeat] — see [ConfigDocument.traitSeats].
     * Each trait's own seats list is validated standalone (F1-F4); the cross-check against a
     * schema's own seats (for schemas naming this trait in `default_traits`, in the SAME document)
     * happens separately in [parseWorkItemSchemas].
     */
    @Suppress("UNCHECKED_CAST")
    private fun parseTraitSeatsMap(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): Map<String, List<SeatDefinition>> {
        val traitsRaw = root["traits"] as? Map<String, Any> ?: return emptyMap()
        val result = mutableMapOf<String, List<SeatDefinition>>()
        for ((traitName, rawValue) in traitsRaw) {
            val rawMap = rawValue as? Map<String, Any> ?: continue
            if (!rawMap.containsKey("seats")) continue
            val seatsPath = ptr("traits", traitName, "seats")
            val seats = parseSeatEntries(rawMap["seats"], "Trait '$traitName'", seatsPath, warnings)
            validateSeatScope("Trait '$traitName'", seats, seatsPath)
            result[traitName] = seats
        }
        return result
    }

    /**
     * Parses a `seats:` list (schema-level or trait-level) into [SeatDefinition]s. Malformed
     * entries warn-and-skip at their own granularity (A1a W4), never failing the whole section:
     * missing/blank `name`, invalid/missing `phase`, non-boolean `enters` (defaults to false),
     * non-list `after`/`reads_exclude` (default to empty), a non-boolean `writes` (treated as absent), a non-list `transitions` (treated as absent) or an element
     * of it that is not a user trigger other than `start` (dropped), and an unknown entry key.
     */
    @Suppress("UNCHECKED_CAST")
    private fun parseSeatEntries(
        rawSeats: Any?,
        context: String,
        seatsPath: String,
        warnings: ParseFindings
    ): List<SeatDefinition> {
        if (rawSeats == null) return emptyList()
        val list =
            rawSeats as? List<Any?> ?: run {
                warnings.soft(seatsPath, "$context has a malformed 'seats' section (expected a list); ignoring")
                return emptyList()
            }

        val result = mutableListOf<SeatDefinition>()
        for ((index, rawEntry) in list.withIndex()) {
            val entryPath = "$seatsPath/$index"
            val entryMap =
                rawEntry as? Map<String, Any> ?: run {
                    warnings.soft(entryPath, "$context seats[$index] is not a map; skipping")
                    continue
                }

            val nameRaw = entryMap["name"] as? String
            val name = nameRaw?.trim()
            if (name.isNullOrBlank()) {
                warnings.soft(entryPath, "$context seats[$index] is missing required field 'name'; skipping")
                continue
            }

            val phaseRaw = entryMap["phase"] as? String
            val phase = phaseRaw?.let { VALID_SCHEMA_ROLES[it] }
            if (phase == null) {
                warnings.soft(
                    "$entryPath/phase",
                    "$context seats[$index] (name='$name') has invalid or missing 'phase' value '$phaseRaw' " +
                        "(valid: ${VALID_SCHEMA_ROLES.keys}); skipping"
                )
                continue
            }

            if (name == RETIRED_COORDINATOR_SEAT_NAME) {
                warnings.advisory(
                    "$entryPath/name",
                    "$context seats[$index] is named '$RETIRED_COORDINATOR_SEAT_NAME', a retired name for a run's " +
                        "orchestrator, and this name will be refused in a later release; rename the seat (notes " +
                        "labelled `seat: orchestrator` are orchestrator notes in every schema)"
                )
            }
            if (name == RESERVED_ORCHESTRATOR_NAME) {
                warnings.advisory(
                    "$entryPath/name",
                    "$context seats[$index] is named '$RESERVED_ORCHESTRATOR_NAME', a reserved note owner; the " +
                        "orchestrator is not a seat and this name will be refused in a later release: remove the " +
                        "seat entry (notes labelled `seat: orchestrator` are orchestrator notes in every schema)"
                )
            }

            val entersRaw = entryMap["enters"]
            val enters =
                when (entersRaw) {
                    null -> false
                    is Boolean -> entersRaw
                    else -> {
                        warnings.soft(
                            "$entryPath/enters",
                            "$context seats[$index] (name='$name') has non-boolean 'enters' value '$entersRaw'; " +
                                "defaulting to false"
                        )
                        false
                    }
                }

            val after = parseSeatStringListField(entryMap, "after", context, name, entryPath, warnings)
            val readsExclude = parseSeatStringListField(entryMap, "reads_exclude", context, name, entryPath, warnings)
            val transitions = parseSeatTransitions(entryMap, context, name, entryPath, warnings)
            val rules = parseSeatRules(entryMap, context, name, entryPath, warnings)
            val skills = parseSeatSkills(entryMap, context, name, entryPath, warnings)
            val writes = parseSeatWrites(entryMap, context, name, entryPath, warnings)
            val dispatch = parseSeatDispatch(entryMap, "$context seats (name='$name')", entryPath, warnings)

            for (key in entryMap.keys) {
                if (key !in VALID_SEAT_ENTRY_KEYS) {
                    warnings.soft(
                        "$entryPath/${ConfigValidator.escape(key)}",
                        "$context seats[$index] (name='$name') has unknown key '$key'; ignoring"
                    )
                }
            }

            result.add(
                SeatDefinition(
                    name = name,
                    phase = phase,
                    enters = enters,
                    after = after,
                    readsExclude = readsExclude,
                    transitions = transitions,
                    rules = rules,
                    skills = skills,
                    writes = writes,
                    agent = dispatch.agent,
                    model = dispatch.model,
                    effort = dispatch.effort
                )
            )
        }
        return result
    }

    /**
     * A seat's `writes:` flag: null when absent (the phase default applies) or when not a boolean (a soft warning at
     * `<entry>/writes`); otherwise the declared value.
     */
    private fun parseSeatWrites(
        entryMap: Map<String, Any>,
        context: String,
        seatName: String,
        entryPath: String,
        warnings: ParseFindings
    ): Boolean? {
        if (!entryMap.containsKey("writes")) return null
        val raw = entryMap["writes"]
        if (raw is Boolean) return raw
        warnings.soft(
            "$entryPath/writes",
            "$context seats (name='$seatName') has non-boolean 'writes' value '$raw'; ignoring"
        )
        return null
    }

    /**
     * A seat entry's own dispatch (`agent`, `model`, `effort`, decision 0024), read exactly like a trait's phase-level
     * `dispatch.<phase>:` profile: an absent field is unset; a present field that is not a non-blank string (an explicit
     * YAML `null` included) is a soft finding at `<entry>/<field>` and is unset; an `effort` outside
     * [VALID_DISPATCH_EFFORTS] is a soft finding at `<entry>/effort` and is unset. Unlike the phase profile, a seat
     * that declares none of the three is valid and simply carries no dispatch of its own.
     */
    private fun parseSeatDispatch(
        entryMap: Map<String, Any>,
        subject: String,
        entryPath: String,
        warnings: ParseFindings
    ): DispatchProfile {
        fun field(name: String): String? {
            if (!entryMap.containsKey(name)) return null
            val raw = entryMap[name]
            val value = raw as? String
            if (value == null) {
                warnings.soft("$entryPath/$name", "$subject has non-string '$name' value '$raw'; dropping")
                return null
            }
            if (value.isBlank()) {
                warnings.soft("$entryPath/$name", "$subject has blank '$name'; dropping")
                return null
            }
            return value
        }
        val agent = field("agent")
        val model = field("model")
        var effort = field("effort")
        if (effort != null && effort !in VALID_DISPATCH_EFFORTS) {
            warnings.soft(
                "$entryPath/effort",
                "$subject has invalid 'effort' value '$effort' (valid: $VALID_DISPATCH_EFFORTS); dropping"
            )
            effort = null
        }
        return DispatchProfile(agent = agent, model = model, effort = effort)
    }

    /**
     * A seat's `transitions:` list: null when absent (the default triggers apply) or when not a list (a soft warning at
     * `<entry>/transitions`); otherwise the declared user triggers other than `start`, duplicates collapsed in first
     * order. An element that is not one of them (`start` included, which `enters` governs) is a soft warning at
     * `<entry>/transitions/<i>` and is dropped. `[]` declares no extra trigger at all.
     */
    private fun parseSeatTransitions(
        entryMap: Map<String, Any>,
        context: String,
        seatName: String,
        entryPath: String,
        warnings: ParseFindings
    ): List<String>? {
        if (!entryMap.containsKey("transitions")) return null
        val raw = entryMap["transitions"]
        val list =
            raw as? List<*> ?: run {
                warnings.soft(
                    "$entryPath/transitions",
                    "$context seats (name='$seatName') has non-list 'transitions' value '$raw'; ignoring"
                )
                return null
            }
        val result = LinkedHashSet<String>()
        for ((i, element) in list.withIndex()) {
            val wire = element as? String
            if (wire == null || wire !in SEAT_TRANSITION_TRIGGERS) {
                warnings.soft(
                    "$entryPath/transitions/$i",
                    "$context seats (name='$seatName') has invalid transition '$element' " +
                        "(valid: $SEAT_TRANSITION_TRIGGERS; 'start' is governed by 'enters'); ignoring"
                )
                continue
            }
            result.add(wire)
        }
        return result.toList()
    }

    /**
     * A seat's `rules:` list: null when absent (the seat is bound to no rule) or when not a list (a soft warning at
     * `<entry>/rules`; the removed `{add: [..]}` form is read as described on [parseBindingList]); otherwise the declared
     * rule keys, duplicates collapsed in first order. An element that is not a string, or does not match
     * [RuleService.KEY_PATTERN], is a soft warning at `<entry>/rules/<i>` and is dropped. `[]` declares no rule at all.
     * Existence is not checked: the parser has no store and rules are pushed separately.
     */
    private fun parseSeatRules(
        entryMap: Map<String, Any>,
        context: String,
        seatName: String,
        entryPath: String,
        warnings: ParseFindings
    ): List<String>? = parseRuleKeyList(entryMap, "$context seats (name='$seatName')", entryPath, warnings)

    /**
     * A seat's `skills:` list: null when absent (the seat is bound to no skill) or when not a list (a soft warning at
     * `<entry>/skills`; the removed `{add: [..]}` form is read as described on [parseBindingList]); otherwise the declared
     * skill names verbatim, duplicates collapsed in first order. An element that is not a string, or is blank, is a soft
     * warning at `<entry>/skills/<i>` and is dropped. `[]` declares no skill at all. Existence is not checked: a skill is
     * resolved by the plugin, not the server.
     */
    private fun parseSeatSkills(
        entryMap: Map<String, Any>,
        context: String,
        seatName: String,
        entryPath: String,
        warnings: ParseFindings
    ): List<String>? = parseSkillNameList(entryMap, "$context seats (name='$seatName')", entryPath, warnings)

    /** The shared `rules:` list parse of a seat and an orchestrator binding; [subject] opens each finding's text. */
    private fun parseRuleKeyList(
        map: Map<*, *>,
        subject: String,
        path: String,
        warnings: ParseFindings
    ): List<String>? =
        parseBindingList(map, "rules", subject, path, warnings) { element, elementPath ->
            val key = element as? String
            if (key == null || !RuleService.KEY_PATTERN.matches(key)) {
                warnings.soft(
                    elementPath,
                    "$subject has invalid rule key '$element' " +
                        "(expected lowercase letters, digits, '.', '_' or '-', starting alphanumeric, at most 100 characters); ignoring"
                )
                null
            } else {
                key
            }
        }

    /** The shared `skills:` list parse of a seat and an orchestrator binding; [subject] opens each finding's text. */
    private fun parseSkillNameList(
        map: Map<*, *>,
        subject: String,
        path: String,
        warnings: ParseFindings
    ): List<String>? =
        parseBindingList(map, "skills", subject, path, warnings) { element, elementPath ->
            val name = element as? String
            if (name == null || name.isBlank()) {
                warnings.soft(elementPath, "$subject has invalid skill name '$element' (expected a non-blank string); ignoring")
                null
            } else {
                name
            }
        }

    /**
     * The shape handling common to a `rules:` and a `skills:` value: a list is the whole binding. The `{ add: [..] }`
     * object form was removed (decision 0024): a mapping is a soft finding at the field (an error when validating or
     * pushing a new document), and when it holds a list under `add` those entries are still read as the whole list, so
     * a stored document written before the removal keeps loading (its stored reads parse in migration mode, where a
     * soft finding is a warning). Any other value is a soft finding at the field and reads as absent. Absent or unusable
     * values are null; duplicates collapse in first order and an invalid element is dropped.
     */
    private fun parseBindingList(
        map: Map<*, *>,
        field: String,
        subject: String,
        path: String,
        warnings: ParseFindings,
        element: (Any?, String) -> String?
    ): List<String>? {
        if (!map.containsKey(field)) return null
        val raw = map[field]
        val fieldPath = "$path/$field"
        var list = raw as? List<*>
        var elementsPath = fieldPath
        if (list == null && raw is Map<*, *>) {
            val ignored = raw.keys.map { it.toString() }.filter { it != ConfigKeyCatalog.BINDING_LIST_ADD }
            val ignoredText = if (ignored.isEmpty()) "" else "; ignoring key(s) ${ignored.joinToString(", ") { "'$it'" }}"
            warnings.soft(fieldPath, addFormRemoved(subject, field) + ignoredText)
            list = raw[ConfigKeyCatalog.BINDING_LIST_ADD] as? List<*> ?: return null
            elementsPath = "$fieldPath/${ConfigKeyCatalog.BINDING_LIST_ADD}"
        }
        if (list == null) {
            warnings.soft(fieldPath, "$subject has non-list '$field' value '$raw'; ignoring")
            return null
        }
        val result = LinkedHashSet<String>()
        for ((i, item) in list.withIndex()) element(item, "$elementsPath/$i")?.let { result.add(it) }
        return result.toList()
    }

    /** The finding for a `rules:` or `skills:` mapping: the add form is gone, state the whole list. */
    private fun addFormRemoved(
        subject: String,
        field: String
    ): String =
        "$subject '$field' uses the '{ ${ConfigKeyCatalog.BINDING_LIST_ADD}: [..] }' form, which was removed (decision 0024): " +
            "state the whole list as a plain list (a stored document still reads its entries as the whole list)"

    /**
     * An `orchestrator:` block (`rules`, `skills`) at the config root or under a trait. A non-map block is a soft finding
     * and null; an unknown key is a soft finding; each list follows the seat semantics (absent null, `[]` none).
     */
    private fun parseOrchestratorBinding(
        raw: Any?,
        subject: String,
        path: String,
        warnings: ParseFindings
    ): OrchestratorBinding? {
        val map =
            raw as? Map<*, *> ?: run {
                warnings.soft(path, "$subject block must be a mapping; ignoring")
                return null
            }
        for (key in map.keys) {
            if (key.toString() !in ConfigKeyCatalog.ORCHESTRATOR_BINDING) {
                warnings.soft("$path/${ConfigValidator.escape(key.toString())}", "$subject block has unknown key '$key'; ignoring")
            }
        }
        val rules = parseRuleKeyList(map, subject, path, warnings)
        val skills = parseSkillNameList(map, subject, path, warnings)
        return OrchestratorBinding(rules = rules, skills = skills)
    }

    /** Each trait's `orchestrator:` block; a trait that does not declare one is absent from the result. */
    @Suppress("UNCHECKED_CAST") // SnakeYAML mapping nodes are untyped String-keyed maps; erasure leaves the cast unchecked
    private fun parseTraitOrchestrator(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): Map<String, OrchestratorBinding> {
        val traitsRaw = root["traits"] as? Map<String, Any> ?: return emptyMap()
        val result = mutableMapOf<String, OrchestratorBinding>()
        for ((traitName, rawValue) in traitsRaw) {
            val rawMap = rawValue as? Map<String, Any?> ?: continue
            if (!rawMap.containsKey("orchestrator")) continue
            parseOrchestratorBinding(
                rawMap["orchestrator"],
                "Trait '$traitName' orchestrator",
                ptr("traits", traitName, "orchestrator"),
                warnings
            )?.let { result[traitName] = it }
        }
        return result
    }

    private fun parseSeatStringListField(
        entryMap: Map<String, Any>,
        field: String,
        context: String,
        seatName: String,
        entryPath: String,
        warnings: ParseFindings
    ): List<String> {
        if (!entryMap.containsKey(field)) return emptyList()
        val raw = entryMap[field]
        val list =
            raw as? List<*> ?: run {
                warnings.soft("$entryPath/$field", "$context seats (name='$seatName') has non-list '$field' value '$raw'; ignoring")
                return emptyList()
            }
        return list.filterIsInstance<String>()
    }

    /**
     * Structural validation (F1-F4, ConfigStructureException — fails the whole load/push, see
     * [ConfigStructureException]) over one seats scope: a single list (a schema's own, or a
     * trait's own), or the union of a schema's own seats with its same-document default traits'
     * seats (see [parseWorkItemSchemas]).
     *
     * F3 (reserved name) and F2 (duplicate name) are checked before F1 (duplicate `enters` per
     * phase), F5 (an entering seat declaring `complete` or `cancel` in `transitions`) and F4 (an
     * `after` cycle), in that order, so a config violating more than one rule fails with a
     * deterministic message.
     */
    private fun validateSeatScope(
        context: String,
        seats: List<SeatDefinition>,
        path: String
    ) {
        if (seats.isEmpty()) return

        seats.firstOrNull { it.name == UNOWNED_RESERVED_SEAT_NAME }?.let {
            throw ConfigStructureException(
                "$context declares a seat named '$UNOWNED_RESERVED_SEAT_NAME', which is reserved for the " +
                    "unowned-notes bucket",
                path
            )
        }

        seats.firstOrNull { it.name == DIRECTOR_RESERVED_SEAT_NAME }?.let {
            throw ConfigStructureException(
                "$context declares a seat named '$DIRECTOR_RESERVED_SEAT_NAME', which is reserved: " +
                    "the director never fills a seat or writes notes",
                path
            )
        }

        val seenNames = mutableSetOf<String>()
        for (seat in seats) {
            if (!seenNames.add(seat.name)) {
                throw ConfigStructureException("$context declares duplicate seat name '${seat.name}'", path)
            }
        }

        val entersByPhase = mutableMapOf<Role, String>()
        for (seat in seats) {
            if (!seat.enters) continue
            val existing = entersByPhase[seat.phase]
            if (existing != null) {
                throw ConfigStructureException(
                    "$context has two seats entering phase '${seat.phase.name.lowercase()}' " +
                        "('$existing' and '${seat.name}')",
                    path
                )
            }
            entersByPhase[seat.phase] = seat.name
        }

        // F5: the seat that enters a phase may never complete or cancel the item.
        for (seat in seats) {
            if (!seat.enters) continue
            val forbidden = seat.transitions.orEmpty().firstOrNull { it in ENTERING_SEAT_FORBIDDEN_TRANSITIONS } ?: continue
            throw ConfigStructureException(
                "$context seat '${seat.name}' enters phase '${seat.phase.name.lowercase()}' and may not declare " +
                    "transition '$forbidden'",
                path
            )
        }

        val byName = seats.associateBy { it.name }
        val visiting = mutableSetOf<String>()
        val visited = mutableSetOf<String>()

        fun visit(name: String) {
            if (name in visited) return
            if (!visiting.add(name)) {
                throw ConfigStructureException("$context has a seat 'after' cycle involving '$name'", path)
            }
            byName[name]?.after?.forEach { dep -> if (dep in byName) visit(dep) }
            visiting.remove(name)
            visited.add(name)
        }
        for (seat in seats) visit(seat.name)
    }

    /**
     * Parses the top-level `resources:` registry into a key→[ResourceDefinition] map. A malformed
     * section (present but not a map) is warned-and-ignored, matching every other top-level-section
     * parse in this object — never fails the whole config load. Individual malformed/invalid
     * entries are warned-and-skipped the same way: the rest of the registry still loads.
     */
    @Suppress("UNCHECKED_CAST")
    private fun parseResourceRegistry(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): Map<String, ResourceDefinition> {
        val raw = root["resources"] ?: return emptyMap()
        val rawMap =
            raw as? Map<String, Any> ?: run {
                warnings.soft(ptr("resources"), "Top-level 'resources' section is not a map; ignoring")
                return emptyMap()
            }

        val registry = mutableMapOf<String, ResourceDefinition>()
        for ((key, rawValue) in rawMap) {
            val entryPath = ptr("resources", key)
            if (!isValidResourceKey(key)) {
                warnings.soft(
                    entryPath,
                    "Resource registry key '$key' is invalid (must match '${RESOURCE_KEY_REGEX.pattern}', " +
                        "max $RESOURCE_KEY_MAX_LENGTH chars); skipping"
                )
                continue
            }

            val entryMap = rawValue as? Map<String, Any>
            if (entryMap == null) {
                warnings.soft(entryPath, "Resource registry entry '$key' is not a map; skipping")
                continue
            }

            warnReservedBudgetKeys(entryMap, "Resource registry entry '$key'", entryPath, warnings)

            val description = entryMap["description"] as? String ?: ""

            val maxHoldersRaw = entryMap["maxHolders"]
            val maxHolders =
                when (maxHoldersRaw) {
                    null -> 1
                    is Number -> maxHoldersRaw.toInt()
                    else -> {
                        warnings.soft(
                            "$entryPath/maxHolders",
                            "Resource registry entry '$key' has non-numeric 'maxHolders' value '$maxHoldersRaw'; defaulting to 1"
                        )
                        1
                    }
                }
            if (maxHolders > 1) {
                warnings.soft("$entryPath/maxHolders", "Resource registry entry '$key': maxHolders > 1 not yet supported; skipping entry")
                continue
            }
            if (maxHolders < 1) {
                warnings.soft(
                    "$entryPath/maxHolders",
                    "Resource registry entry '$key' has maxHolders '$maxHolders' below 1; defaulting to 1"
                )
            }

            val ttlRaw = entryMap["defaultTtlSeconds"]
            val defaultTtlSeconds =
                when (ttlRaw) {
                    null -> DEFAULT_RESOURCE_TTL_SECONDS
                    is Number -> {
                        val ttl = ttlRaw.toInt()
                        if (ttl in MIN_RESOURCE_TTL_SECONDS..MAX_RESOURCE_TTL_SECONDS) {
                            ttl
                        } else {
                            warnings.soft(
                                "$entryPath/defaultTtlSeconds",
                                "Resource registry entry '$key' has defaultTtlSeconds '$ttl' out of bounds " +
                                    "($MIN_RESOURCE_TTL_SECONDS..$MAX_RESOURCE_TTL_SECONDS); defaulting to ${DEFAULT_RESOURCE_TTL_SECONDS}s"
                            )
                            DEFAULT_RESOURCE_TTL_SECONDS
                        }
                    }
                    else -> {
                        warnings.soft(
                            "$entryPath/defaultTtlSeconds",
                            "Resource registry entry '$key' has non-numeric 'defaultTtlSeconds' value '$ttlRaw'; " +
                                "defaulting to ${DEFAULT_RESOURCE_TTL_SECONDS}s"
                        )
                        DEFAULT_RESOURCE_TTL_SECONDS
                    }
                }

            registry[key] =
                ResourceDefinition(
                    key = key,
                    description = description,
                    defaultTtlSeconds = defaultTtlSeconds,
                    maxHolders = maxHolders.coerceAtLeast(1)
                )
        }
        return registry
    }

    /**
     * Parses per-trait `resources:` lists into a trait-name→[ResourceRequirement] map (traits with
     * no `resources:` key are absent from the result, not mapped to an empty list), then emits two
     * cross-trait warnings against the already-parsed [registry]:
     *  - a requirement referencing a key absent from [registry] ("undeclared resource") — warned but
     *    still honored with built-in defaults, never dropped. This is a deferred finding reported only
     *    by the MIGRATION parse; a strict push or boot import rejects the undeclared key via
     *    `ConfigValidator` instead;
     *  - a resource key declared by [RESOURCE_FANOUT_WARNING_THRESHOLD] or more traits ("fan-out").
     */
    @Suppress("UNCHECKED_CAST")
    private fun parseTraitResources(
        root: Map<String, Any>,
        registry: Map<String, ResourceDefinition>,
        warnings: ParseFindings
    ): Map<String, List<ResourceRequirement>> {
        val traitsRaw = root["traits"] as? Map<String, Any> ?: return emptyMap()

        val result = mutableMapOf<String, List<ResourceRequirement>>()
        val keyCounts = mutableMapOf<String, Int>()

        for ((traitName, rawValue) in traitsRaw) {
            val rawMap = rawValue as? Map<String, Any> ?: continue
            val resourcesRaw = rawMap["resources"] ?: continue

            val requirements = parseResourceRequirementList(resourcesRaw, traitName, warnings)
            if (requirements.isEmpty()) continue

            result[traitName] = requirements
            for (req in requirements) {
                keyCounts[req.key] = (keyCounts[req.key] ?: 0) + 1
                if (req.key !in registry) {
                    // Deferred: the strict validator checks the key against the SERVER registry, not this document's.
                    warnings.deferred(
                        ptr("traits", traitName, "resources"),
                        "Trait '$traitName' references undeclared resource '${req.key}'; enforcing with defaults " +
                            "(ttl ${DEFAULT_RESOURCE_TTL_SECONDS}s)"
                    )
                }
            }
        }

        keyCounts
            .filterValues { it >= RESOURCE_FANOUT_WARNING_THRESHOLD }
            .forEach { (key, count) ->
                warnings.advisory(ptr("traits"), "Resource '$key' is declared by $count traits (fan-out); contention is likely")
            }

        return result
    }

    /**
     * Parses a single trait's `resources:` value, which must be a list. Supports both short form
     * (bare key strings, coerced to [ResourceMode.EXCLUSIVE] with no ttl override) and long form
     * (maps with `key`, optional `mode` — case-insensitive, unknown values warn and fall back to
     * EXCLUSIVE — and optional `ttlSeconds`). A non-list value or an unrecognized list-element shape
     * is warned-and-skipped at that granularity (element or whole section), never fatal.
     */
    @Suppress("UNCHECKED_CAST")
    private fun parseResourceRequirementList(
        resourcesRaw: Any,
        traitName: String,
        warnings: ParseFindings
    ): List<ResourceRequirement> {
        val resourcesPath = ptr("traits", traitName, "resources")
        val list =
            resourcesRaw as? List<Any?> ?: run {
                warnings.soft(resourcesPath, "Trait '$traitName' has a malformed 'resources' section (expected a list); skipping")
                return emptyList()
            }

        val result = mutableListOf<ResourceRequirement>()
        for ((index, rawEntry) in list.withIndex()) {
            val entryPath = "$resourcesPath/$index"
            when (rawEntry) {
                is String -> {
                    if (!isValidResourceKey(rawEntry)) {
                        warnings.soft(entryPath, "Trait '$traitName' resources[$index] has invalid key '$rawEntry'; skipping")
                        continue
                    }
                    result.add(ResourceRequirement(key = rawEntry))
                }

                is Map<*, *> -> {
                    val entryMap = rawEntry as Map<String, Any>
                    val key = entryMap["key"] as? String
                    if (key == null) {
                        warnings.soft(entryPath, "Trait '$traitName' resources[$index] is missing required field 'key'; skipping")
                        continue
                    }
                    if (!isValidResourceKey(key)) {
                        warnings.soft("$entryPath/key", "Trait '$traitName' resources[$index] has invalid key '$key'; skipping")
                        continue
                    }

                    warnReservedBudgetKeys(entryMap, "Trait '$traitName' resources[$index] (key='$key')", entryPath, warnings)

                    val modeRaw = entryMap["mode"] as? String
                    val mode =
                        if (modeRaw == null) {
                            ResourceMode.EXCLUSIVE
                        } else {
                            VALID_RESOURCE_MODES[modeRaw.lowercase()] ?: run {
                                warnings.soft(
                                    "$entryPath/mode",
                                    "Trait '$traitName' resources[$index] (key='$key') has unknown mode '$modeRaw'; " +
                                        "defaulting to exclusive"
                                )
                                ResourceMode.EXCLUSIVE
                            }
                        }

                    val ttlRaw = entryMap["ttlSeconds"]
                    val ttlSeconds =
                        when (ttlRaw) {
                            null -> null
                            is Number -> ttlRaw.toInt()
                            else -> {
                                warnings.soft(
                                    "$entryPath/ttlSeconds",
                                    "Trait '$traitName' resources[$index] (key='$key') has non-numeric 'ttlSeconds' " +
                                        "value '$ttlRaw'; ignoring"
                                )
                                null
                            }
                        }

                    result.add(ResourceRequirement(key = key, mode = mode, ttlSeconds = ttlSeconds))
                }

                else -> {
                    warnings.soft(entryPath, "Trait '$traitName' resources[$index] is neither a string nor a map; skipping")
                }
            }
        }
        return result
    }

    private fun isValidResourceKey(key: String): Boolean = key.length in 1..RESOURCE_KEY_MAX_LENGTH && RESOURCE_KEY_REGEX.matches(key)

    /**
     * Parses per-trait `dispatch:` maps into BOTH the by-role profile map (unchanged behavior) and
     * the new by-seat override map (A1a, `dispatch.<phase>.seats:`), sharing one pass over the
     * phase entries so both shapes see identical phase/role validation. A trait with no `dispatch:`
     * key is absent from BOTH result maps entirely, mirroring [parseTraitResources]. See
     * [ConfigDocument.traitDispatch] / [ConfigDocument.traitDispatchBySeat] for the "absent, not
     * empty" convention this preserves.
     */
    @Suppress("UNCHECKED_CAST")
    private fun parseTraitDispatchAndBySeat(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): Pair<Map<String, Map<Role, DispatchProfile>>, Map<String, Map<Role, Map<String, SeatDispatchOverride>>>> {
        val traitsRaw =
            root["traits"] as? Map<String, Any>
                ?: return emptyMap<String, Map<Role, DispatchProfile>>() to emptyMap()

        val byRoleResult = mutableMapOf<String, Map<Role, DispatchProfile>>()
        val bySeatResult = mutableMapOf<String, Map<Role, Map<String, SeatDispatchOverride>>>()

        for ((traitName, rawValue) in traitsRaw) {
            val rawMap = rawValue as? Map<String, Any> ?: continue
            val dispatchRaw = rawMap["dispatch"] ?: continue

            val dispatchPath = ptr("traits", traitName, "dispatch")
            val dispatchMap =
                dispatchRaw as? Map<String, Any> ?: run {
                    warnings.soft(dispatchPath, "Trait '$traitName' has a malformed 'dispatch' section (expected a map); skipping")
                    continue
                }

            // EnumMap: iteration (and so the wire order) follows the phase order, not the YAML key order, so a stored
            // version rebuilt from its key-sorted canonical JSON serializes exactly like the YAML it came from.
            val phases: MutableMap<Role, DispatchProfile> = java.util.EnumMap(Role::class.java)
            val phasesBySeat: MutableMap<Role, Map<String, SeatDispatchOverride>> = java.util.EnumMap(Role::class.java)

            for ((phaseKey, phaseRaw) in dispatchMap) {
                val phasePath = "$dispatchPath/${ConfigValidator.escape(phaseKey)}"
                val role = VALID_SCHEMA_ROLES[phaseKey]
                if (role == null) {
                    warnings.soft(
                        phasePath,
                        "Trait '$traitName' dispatch has invalid phase '$phaseKey' " +
                            "(valid: ${VALID_SCHEMA_ROLES.keys}); skipping"
                    )
                    continue
                }

                val phaseMap =
                    phaseRaw as? Map<String, Any> ?: run {
                        warnings.soft(phasePath, "Trait '$traitName' dispatch.$phaseKey is not a map; skipping")
                        continue
                    }

                val profile = parseDispatchProfile(phaseMap, traitName, phaseKey, phasePath, warnings)
                if (profile != null) {
                    phases[role] = profile
                }

                if (phaseMap.containsKey("seats")) {
                    val seatOverrides = parseSeatDispatchOverrides(phaseMap["seats"], traitName, phaseKey, "$phasePath/seats", warnings)
                    if (seatOverrides.isNotEmpty()) {
                        phasesBySeat[role] = seatOverrides
                    }
                }
            }

            if (phases.isNotEmpty()) {
                byRoleResult[traitName] = phases
            }
            if (phasesBySeat.isNotEmpty()) {
                bySeatResult[traitName] = phasesBySeat
            }
        }
        return byRoleResult to bySeatResult
    }

    /**
     * Parses a `dispatch.<phase>.seats:` map into a seat-name→[SeatDispatchOverride] map (A1a).
     * Malformed shapes warn-and-skip at their own granularity: `seats:` not a map -> the whole
     * sub-section is ignored; an individual seat's override not a map -> that seat is skipped; an
     * override with no valid field -> that seat is skipped (see [parseSeatDispatchOverride]).
     */
    @Suppress("UNCHECKED_CAST")
    private fun parseSeatDispatchOverrides(
        rawSeats: Any?,
        traitName: String,
        phaseKey: String,
        seatsPath: String,
        warnings: ParseFindings
    ): Map<String, SeatDispatchOverride> {
        val seatsMap =
            rawSeats as? Map<String, Any?> ?: run {
                warnings.soft(seatsPath, "Trait '$traitName' dispatch.$phaseKey.seats is not a map; ignoring")
                return emptyMap()
            }
        val result = mutableMapOf<String, SeatDispatchOverride>()
        for ((seatName, overrideRaw) in seatsMap) {
            val overridePath = "$seatsPath/${ConfigValidator.escape(seatName)}"
            val overrideMap =
                overrideRaw as? Map<String, Any?> ?: run {
                    warnings.soft(overridePath, "Trait '$traitName' dispatch.$phaseKey.seats.$seatName is not a map; skipping")
                    continue
                }
            parseSeatDispatchOverride(overrideMap, traitName, phaseKey, seatName, overridePath, warnings)?.let {
                result[seatName] = it
            }
        }
        return result
    }

    /**
     * Parses one `dispatch.<phase>.seats.<seat>:` override map. A field present with an explicit
     * YAML `null` value is recorded in [SeatDispatchOverride.cleared] (agent:null CLEARS the phase
     * default for that seat, per DEC — task-scope §2); a field present with a non-string or blank
     * value drops with a warning (same rule as [parseDispatchField]); `effort` is additionally
     * validated against [VALID_DISPATCH_EFFORTS]. An override with no field set at all (nothing
     * overridden, nothing cleared) is dropped with a warning, matching an empty phase-level profile.
     */
    private fun parseSeatDispatchOverride(
        overrideMap: Map<String, Any?>,
        traitName: String,
        phaseKey: String,
        seatName: String,
        overridePath: String,
        warnings: ParseFindings
    ): SeatDispatchOverride? {
        var agent: String? = null
        var model: String? = null
        var effort: String? = null
        val cleared = mutableSetOf<String>()

        for (field in VALID_DISPATCH_FIELDS) {
            if (!overrideMap.containsKey(field)) continue
            val raw = overrideMap[field]
            if (raw == null) {
                cleared.add(field)
                continue
            }
            val value = raw as? String
            if (value == null) {
                warnings.soft(
                    "$overridePath/$field",
                    "Trait '$traitName' dispatch.$phaseKey.seats.$seatName.$field has non-string value '$raw'; dropping"
                )
                continue
            }
            if (value.isBlank()) {
                warnings.soft("$overridePath/$field", "Trait '$traitName' dispatch.$phaseKey.seats.$seatName.$field is blank; dropping")
                continue
            }
            if (field == "effort" && value !in VALID_DISPATCH_EFFORTS) {
                warnings.soft(
                    "$overridePath/effort",
                    "Trait '$traitName' dispatch.$phaseKey.seats.$seatName.effort has invalid value '$value' " +
                        "(valid: $VALID_DISPATCH_EFFORTS); dropping"
                )
                continue
            }
            when (field) {
                "agent" -> agent = value
                "model" -> model = value
                "effort" -> effort = value
            }
        }

        for (key in overrideMap.keys) {
            if (key !in VALID_DISPATCH_FIELDS) {
                warnings.soft(
                    "$overridePath/${ConfigValidator.escape(key)}",
                    "Trait '$traitName' dispatch.$phaseKey.seats.$seatName has unknown field '$key'; ignoring"
                )
            }
        }

        if (agent == null && model == null && effort == null && cleared.isEmpty()) {
            warnings.soft(overridePath, "Trait '$traitName' dispatch.$phaseKey.seats.$seatName has no valid fields; skipping")
            return null
        }
        return SeatDispatchOverride(agent = agent, model = model, effort = effort, cleared = cleared)
    }

    /**
     * Parses a single `traits.<name>.dispatch.<phase>:` map into a [DispatchProfile]. Returns null
     * (caller skips the phase, with a warning already recorded) when no field survives parsing —
     * an empty profile is never stored, matching a `resources:` entry with no valid fields.
     */
    private fun parseDispatchProfile(
        phaseMap: Map<String, Any>,
        traitName: String,
        phaseKey: String,
        phasePath: String,
        warnings: ParseFindings
    ): DispatchProfile? {
        val agent = parseDispatchField(phaseMap, "agent", traitName, phaseKey, phasePath, warnings)
        val model = parseDispatchField(phaseMap, "model", traitName, phaseKey, phasePath, warnings)
        var effort = parseDispatchField(phaseMap, "effort", traitName, phaseKey, phasePath, warnings)
        if (effort != null && effort !in VALID_DISPATCH_EFFORTS) {
            warnings.soft(
                "$phasePath/effort",
                "Trait '$traitName' dispatch.$phaseKey.effort has invalid value '$effort' " +
                    "(valid: $VALID_DISPATCH_EFFORTS); dropping"
            )
            effort = null
        }

        for (key in phaseMap.keys) {
            if (key !in VALID_DISPATCH_PHASE_KEYS) {
                warnings.soft(
                    "$phasePath/${ConfigValidator.escape(key)}",
                    "Trait '$traitName' dispatch.$phaseKey has unknown field '$key'; ignoring"
                )
            }
        }

        if (agent == null && model == null && effort == null) {
            // A phase map carrying ONLY `seats:` (A1a) is valid — no phase-level profile, but not
            // a "no valid fields" warning either; parseSeatDispatchOverrides handles its content.
            if (!phaseMap.containsKey("seats")) {
                warnings.soft(phasePath, "Trait '$traitName' dispatch.$phaseKey has no valid fields; skipping")
            }
            return null
        }
        return DispatchProfile(agent = agent, model = model, effort = effort)
    }

    /**
     * Reads a single string field off a `dispatch.<phase>:` profile map, warning-and-dropping
     * (returning null) when the field is present but non-string or blank. An absent field is
     * silently null (not a warning) — the field is simply unset for this profile.
     */
    private fun parseDispatchField(
        phaseMap: Map<String, Any>,
        field: String,
        traitName: String,
        phaseKey: String,
        phasePath: String,
        warnings: ParseFindings
    ): String? {
        if (!phaseMap.containsKey(field)) return null
        val raw = phaseMap[field]
        val value = raw as? String
        if (value == null) {
            warnings.soft("$phasePath/$field", "Trait '$traitName' dispatch.$phaseKey.$field has non-string value '$raw'; dropping")
            return null
        }
        if (value.isBlank()) {
            warnings.soft("$phasePath/$field", "Trait '$traitName' dispatch.$phaseKey.$field is blank; dropping")
            return null
        }
        return value
    }

    /**
     * Warns (without storing) when [entryMap] contains any of [RESERVED_BUDGET_KEYS] — these fields
     * are reserved for a future budget-enforcement feature and are intentionally not modeled by
     * [ResourceDefinition]/[ResourceRequirement] yet.
     */
    private fun warnReservedBudgetKeys(
        entryMap: Map<String, Any>,
        context: String,
        entryPath: String,
        warnings: ParseFindings
    ) {
        for (budgetKey in RESERVED_BUDGET_KEYS) {
            if (entryMap.containsKey(budgetKey)) {
                warnings.soft("$entryPath/$budgetKey", "$context uses '$budgetKey', which is reserved for future use; ignoring")
            }
        }
    }

    private fun parseEntry(
        raw: Map<String, Any>,
        schemaName: String,
        index: Int,
        entryPath: String,
        warnings: ParseFindings
    ): NoteSchemaEntry? {
        val key = raw["key"] as? String
        if (key == null) {
            warnings.soft(entryPath, "Schema '$schemaName' entry[$index] is missing required field 'key'; skipping")
            return null
        }

        val roleRaw = raw["role"] as? String
        if (roleRaw == null) {
            warnings.soft(entryPath, "Schema '$schemaName' entry[$index] (key='$key') is missing required field 'role'; skipping")
            return null
        }

        val parsedRole = VALID_SCHEMA_ROLES[roleRaw]
        if (parsedRole == null) {
            warnings.soft(
                "$entryPath/role",
                "Schema '$schemaName' entry[$index] (key='$key') has invalid role '$roleRaw' " +
                    "(valid: ${VALID_SCHEMA_ROLES.keys}); skipping"
            )
            return null
        }

        val requiredRaw = raw["required"]
        val required =
            if (requiredRaw != null && requiredRaw !is Boolean) {
                warnings.soft(
                    "$entryPath/required",
                    "Schema '$schemaName' entry (key='$key') has non-boolean 'required' value '$requiredRaw'; defaulting to false"
                )
                false
            } else {
                requiredRaw ?: false
            }

        val description = raw["description"] as? String ?: ""
        val guidance = raw["guidance"] as? String
        val skills = parseSkills(raw["skill"], entryPath, warnings)
        val skill = skills.firstOrNull() ?: (raw["skill"] as? String)
        val skillMode = parseSkillMode(raw["skill_mode"], skill != null || skills.isNotEmpty(), entryPath, warnings)

        val lane = parseLane(raw["lane"], parsedRole, key, entryPath, warnings)
        val purpose = parsePurpose(raw["purpose"], key, entryPath, warnings)
        val satisfiedBy = parseSatisfiedBy(raw["satisfied_by"], required, key, entryPath, warnings)

        val maxLengthRaw = raw["maxLength"]
        val maxLength =
            if (maxLengthRaw != null && maxLengthRaw !is Number) {
                warnings.soft(
                    "$entryPath/maxLength",
                    "Schema '$schemaName' entry (key='$key') has non-numeric 'maxLength' value '$maxLengthRaw'; ignoring"
                )
                null
            } else {
                maxLengthRaw?.toInt()
            }

        val seat = raw["seat"] as? String

        val independentOfRaw = raw["independent_of"]
        val independentOf =
            when (independentOfRaw) {
                null -> emptyList()
                is List<*> -> independentOfRaw.filterIsInstance<String>()
                else -> {
                    warnings.soft(
                        "$entryPath/independent_of",
                        "Schema '$schemaName' entry (key='$key') has non-list 'independent_of' value " +
                            "'$independentOfRaw'; ignoring"
                    )
                    emptyList()
                }
            }

        val sharedRaw = raw["shared"]
        val shared =
            if (sharedRaw != null && sharedRaw !is Boolean) {
                warnings.soft(
                    "$entryPath/shared",
                    "Schema '$schemaName' entry (key='$key') has non-boolean 'shared' value '$sharedRaw'; defaulting to false"
                )
                false
            } else {
                sharedRaw ?: false
            }

        for (rawKey in raw.keys) {
            if (rawKey !in KNOWN_NOTE_ENTRY_KEYS) {
                warnings.soft(
                    "$entryPath/${ConfigValidator.escape(rawKey)}",
                    "Schema '$schemaName' entry (key='$key') has unknown key '$rawKey'; ignoring"
                )
            }
        }

        return NoteSchemaEntry(
            key = key,
            role = parsedRole,
            required = required,
            description = description,
            guidance = guidance,
            skill = skill,
            maxLength = maxLength,
            seat = seat,
            independentOf = independentOf,
            shared = shared,
            skills = if (skills.isNotEmpty()) skills else listOfNotNull(skill),
            skillMode = skillMode,
            lane = lane,
            purpose = purpose,
            satisfiedBy = satisfiedBy,
        )
    }

    /**
     * Reads a review entry's `lane`: `output` (`verdict` or `findings`) and `after` (a note key or a list of them).
     * Absent or null is no lane. Anything unusable is a soft finding and falls back to the default for that part.
     */
    private fun parseLane(
        raw: Any?,
        role: Role,
        key: String,
        entryPath: String,
        warnings: ParseFindings
    ): ReviewLane? {
        if (raw == null) return null
        val lanePath = "$entryPath/lane"
        if (role != Role.REVIEW) {
            warnings.soft(lanePath, "Note entry (key='$key') has 'lane' on a non-review note; ignoring")
            return null
        }
        if (raw !is Map<*, *>) {
            warnings.soft(lanePath, "Note entry (key='$key') 'lane' must be a map; ignoring")
            return null
        }
        for (rawKey in raw.keys) {
            if (rawKey !in ConfigKeyCatalog.NOTE_LANE) {
                warnings.soft(
                    "$lanePath/${ConfigValidator.escape(rawKey.toString())}",
                    "Note entry 'lane' has unknown key '$rawKey'; ignoring"
                )
            }
        }
        val outputRaw = raw["output"]
        val output =
            if (outputRaw == null) {
                LaneOutput.VERDICT
            } else {
                (outputRaw as? String)?.let { LaneOutput.fromConfigString(it) }
                    ?: run {
                        warnings.soft(
                            "$lanePath/output",
                            "Note entry 'lane.output' '$outputRaw' is not one of ${LaneOutput.entries.map { it.wire }}; using verdict"
                        )
                        LaneOutput.VERDICT
                    }
            }
        return ReviewLane(output = output, after = parseLaneAfter(raw["after"], key, lanePath, warnings))
    }

    private fun parseLaneAfter(
        raw: Any?,
        key: String,
        lanePath: String,
        warnings: ParseFindings
    ): List<String> {
        val afterPath = "$lanePath/after"
        val elements: List<*> =
            when (raw) {
                null -> return emptyList()
                is String -> listOf(raw)
                is List<*> -> raw
                else -> {
                    warnings.soft(afterPath, "Note entry 'lane.after' must be a note key or a list of note keys; ignoring")
                    return emptyList()
                }
            }
        val out = mutableListOf<String>()
        for ((i, element) in elements.withIndex()) {
            if (element !is String || element.isBlank()) {
                warnings.soft("$afterPath/$i", "Note entry 'lane.after' element $i is not a non-blank string; ignoring the whole after")
                return emptyList()
            }
            if (element == key) {
                warnings.soft("$afterPath/$i", "Note entry 'lane.after' names the entry's own key '$element'; ignoring that element")
            } else if (element in out) {
                warnings.soft("$afterPath/$i", "Note entry 'lane.after' names '$element' twice; ignoring the later copy")
            } else {
                out += element
            }
        }
        return out
    }

    /**
     * Reads a note entry's `skill`: a string (kept as-is, blank included) or a non-empty list of distinct non-blank
     * strings. Returns the skills in invocation order; empty when there is none or the value is unusable (a soft
     * finding says why). A blank single string yields no list but the caller keeps it as the legacy `skill`.
     */
    private fun parseSkills(
        raw: Any?,
        entryPath: String,
        warnings: ParseFindings
    ): List<String> {
        when (raw) {
            null -> return emptyList()
            is String -> return if (raw.isBlank()) emptyList() else listOf(raw)
            is List<*> -> {
                if (raw.isEmpty()) {
                    warnings.soft("$entryPath/skill", "Note entry 'skill' is an empty list; ignoring")
                    return emptyList()
                }
                val out = mutableListOf<String>()
                for ((i, element) in raw.withIndex()) {
                    if (element !is String || element.isBlank()) {
                        warnings.soft(
                            "$entryPath/skill/$i",
                            "Note entry 'skill' element $i is not a non-blank string; ignoring the whole skill"
                        )
                        return emptyList()
                    }
                    if (element in out) {
                        warnings.soft("$entryPath/skill/$i", "Note entry 'skill' names '$element' twice; ignoring the later copy")
                    } else {
                        out += element
                    }
                }
                return out
            }
            else -> {
                warnings.soft("$entryPath/skill", "Note entry 'skill' must be a string or a list of strings; ignoring")
                return emptyList()
            }
        }
    }

    /**
     * Reads a note entry's `purpose`. Absent or null is none. An unknown or non-string value is one soft finding (an
     * error under strict parsing, a warning in migration mode) and the entry is kept without a purpose.
     */
    private fun parsePurpose(
        raw: Any?,
        key: String,
        entryPath: String,
        warnings: ParseFindings
    ): NotePurpose? {
        if (raw == null) return null
        val purpose = (raw as? String)?.let { NotePurpose.fromConfigString(it) }
        if (purpose == null) {
            warnings.soft(
                "$entryPath/purpose",
                "Note entry (key='$key') 'purpose' '$raw' is not one of ${NotePurpose.entries.map { it.wire }}; ignoring"
            )
        }
        return purpose
    }

    /**
     * Reads a note entry's `satisfied_by`. Absent or null is none. The first thing wrong with it is one soft finding at
     * the most specific path, and the entry is kept without it.
     */
    private fun parseSatisfiedBy(
        raw: Any?,
        required: Boolean,
        key: String,
        entryPath: String,
        warnings: ParseFindings
    ): SatisfiedBy? {
        if (raw == null) return null
        val base = "$entryPath/satisfied_by"

        fun refuse(
            suffix: String,
            problem: String
        ): Nothing? {
            warnings.soft("$base$suffix", "Note entry (key='$key') 'satisfied_by' $problem; ignoring")
            return null
        }

        if (raw !is Map<*, *>) return refuse("", "must be a map")
        val unknown = raw.keys.firstOrNull { it !in ConfigKeyCatalog.NOTE_SATISFIED_BY }?.toString()
        if (unknown != null) return refuse("/${ConfigValidator.escape(unknown)}", "has unknown key '$unknown'")
        if (!required) return refuse("", "needs 'required: true'")

        val decisionClass = raw["decision_class"] as? String
        if (decisionClass == null || !DecisionRequest.CLASS_NAME.matches(decisionClass)) {
            return refuse("/decision_class", "needs a decision_class matching ${DecisionRequest.CLASS_NAME.pattern}")
        }

        val seen = HashSet<String>()

        fun optionKeys(name: String): List<String>? {
            val list = raw[name] as? List<*>
            if (list.isNullOrEmpty()) return refuse("/$name", "needs '$name' to be a non-empty list of option keys")
            return list.mapIndexed { i, element ->
                if (element !is String || !DecisionRequest.OPTION_KEY.matches(element)) {
                    return refuse("/$name/$i", "option key '$element' does not match ${DecisionRequest.OPTION_KEY.pattern}")
                }
                if (!seen.add(element)) return refuse("/$name/$i", "lists the option key '$element' twice")
                element
            }
        }

        val options = optionKeys("options") ?: return null
        val conditional = if (raw["conditional_options"] == null) emptyList() else optionKeys("conditional_options") ?: return null
        return SatisfiedBy(decisionClass, options, conditional)
    }

    /** Reads `skill_mode`: `invoke` or `method-on-diff`; anything else, or a mode with no skill, is invoke. */
    private fun parseSkillMode(
        raw: Any?,
        hasSkill: Boolean,
        entryPath: String,
        warnings: ParseFindings
    ): SkillMode {
        if (raw == null) return SkillMode.INVOKE
        val mode = (raw as? String)?.let { SkillMode.fromConfigString(it) }
        if (mode == null) {
            warnings.soft(
                "$entryPath/skill_mode",
                "Note entry 'skill_mode' '$raw' is not one of ${SkillMode.entries.map { it.wire }}; using invoke"
            )
            return SkillMode.INVOKE
        }
        if (!hasSkill) {
            warnings.soft("$entryPath/skill_mode", "Note entry 'skill_mode' has no 'skill' to apply to; using invoke")
            return SkillMode.INVOKE
        }
        return mode
    }

    /**
     * Parses the top-level `note_limits.mode` key, defaulting to [DEFAULT_NOTE_LIMITS_MODE]
     * ("warn") when the block is absent or the value is not one of [VALID_NOTE_LIMITS_MODES].
     * An invalid (non-empty, unrecognized) value is recorded as a load warning.
     */
    @Suppress("UNCHECKED_CAST")
    private fun parseNoteLimitsMode(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): String {
        val noteLimits = root["note_limits"] as? Map<String, Any> ?: return DEFAULT_NOTE_LIMITS_MODE
        val modeRaw = noteLimits["mode"] as? String ?: return DEFAULT_NOTE_LIMITS_MODE
        if (modeRaw !in VALID_NOTE_LIMITS_MODES) {
            warnings.soft(
                ptr("note_limits", "mode"),
                "Invalid note_limits.mode value '$modeRaw'; defaulting to '$DEFAULT_NOTE_LIMITS_MODE' " +
                    "(valid: $VALID_NOTE_LIMITS_MODES)"
            )
            return DEFAULT_NOTE_LIMITS_MODE
        }
        return modeRaw
    }

    /**
     * Parses the top-level `independence:` block (A2) into an [IndependencePolicy], or null when
     * the key is absent entirely. A present-but-non-map value is treated as "block present with
     * defaults" (with a warning), matching the addendum's frozen semantics. An unrecognized `mode`
     * defaults to WARN (with a warning); a non-boolean `require_verified` defaults to false (with a
     * warning); an unknown sub-key warns but is otherwise ignored.
     */
    @Suppress("UNCHECKED_CAST")
    private fun parseIndependencePolicy(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): IndependencePolicy? {
        if (!root.containsKey("independence")) return null
        val raw = root["independence"]
        val independenceMap = raw as? Map<String, Any>
        if (independenceMap == null) {
            warnings.soft(ptr("independence"), "Top-level 'independence' section is not a map; treating as present with defaults")
            return IndependencePolicy.DEFAULT
        }

        for (key in independenceMap.keys) {
            if (key !in KNOWN_INDEPENDENCE_KEYS) {
                warnings.soft(ptr("independence", key), "Unknown key 'independence.$key'; ignoring")
            }
        }

        // A non-string mode (e.g. an unquoted `off`, which YAML 1.1 parses as Boolean false) is
        // invalid and fails toward warn WITH a warning -- never silently, never toward off.
        val modeValue = independenceMap["mode"]
        val mode =
            when (modeValue) {
                null -> IndependenceMode.WARN
                is String ->
                    IndependenceMode.fromConfigString(modeValue) ?: run {
                        warnings.soft(
                            ptr("independence", "mode"),
                            "Invalid independence.mode value '$modeValue'; defaulting to 'warn' " +
                                "(valid: off, warn, reject)"
                        )
                        IndependenceMode.WARN
                    }
                else -> {
                    warnings.soft(
                        ptr("independence", "mode"),
                        "Invalid independence.mode value '$modeValue' (not a string); defaulting to 'warn' " +
                            "(valid: off, warn, reject -- quote \"off\": unquoted off is a YAML boolean)"
                    )
                    IndependenceMode.WARN
                }
            }

        val requireVerifiedRaw = independenceMap["require_verified"]
        val requireVerified =
            when (requireVerifiedRaw) {
                null -> false
                is Boolean -> requireVerifiedRaw
                else -> {
                    warnings.soft(
                        ptr("independence", "require_verified"),
                        "Invalid independence.require_verified value '$requireVerifiedRaw'; defaulting to false"
                    )
                    false
                }
            }

        return IndependencePolicy(mode = mode, requireVerified = requireVerified)
    }

    /** The `runs.budgets` ceilings that are checked: both are integers. */
    private val RUN_INTEGER_CEILINGS = listOf("attempts_per_seat", "max_active_seats")

    /**
     * The value rules of the top-level `runs:` block [raw]: it is a mapping; `stall_after` is an integer greater
     * than 0; `budgets` is a mapping whose ceilings are each greater than 0 (`attempts_per_seat` and
     * `max_active_seats`, integers). Unknown keys are not reported here (the
     * parser and the structural schema report them). The parser reports them as soft findings, so a strict
     * validation lists each once.
     */
    private fun runsValueViolations(raw: Any?): List<ConfigViolation> {
        val runs = raw as? Map<*, *> ?: return listOf(ConfigViolation(ptr("runs"), "runs must be a mapping"))
        val out = mutableListOf<ConfigViolation>()
        if (runs.containsKey("stall_after") && !isPositiveInteger(runs["stall_after"], Int.MAX_VALUE.toLong())) {
            out.add(ConfigViolation(ptr("runs", "stall_after"), "stall_after must be an integer greater than 0 (seconds)"))
        }
        if (runs.containsKey("budgets")) {
            val budgets = runs["budgets"] as? Map<*, *>
            if (budgets == null) {
                out.add(ConfigViolation(ptr("runs", "budgets"), "budgets must be a mapping"))
            } else {
                for (key in RUN_INTEGER_CEILINGS) {
                    if (!budgets.containsKey(key)) continue
                    if (!isPositiveInteger(budgets[key], Int.MAX_VALUE.toLong())) {
                        out.add(ConfigViolation(ptr("runs", "budgets", key), "$key must be an integer greater than 0"))
                    }
                }
            }
        }
        return out
    }

    /** The `when` values of a run step. */
    private val RUN_STEP_WHEN = listOf("post-run", "post-merge", "accept")

    /**
     * The value rules of the top-level `run_steps:` list [raw] (allowed in either scope): it is a list of mappings;
     * `step` is a rule-key-shaped name ([RuleService.KEY_PATTERN]) not used by an earlier entry; `when` is post-run,
     * post-merge or accept; the entry names a `skill` (non-blank), a `rule` (a rule key) or both; `applies_to` is a
     * non-empty list of repo-relative patterns. `command` is refused: a config document is shared by every client
     * of a root, so a shell string in it would run on all of them. Other unknown keys are not reported here (the
     * parser and the structural schema report them). The parser reports them as soft findings, so a strict
     * validation lists each once.
     */
    private fun runStepsValueViolations(raw: Any?): List<ConfigViolation> {
        val entries = raw as? List<*> ?: return listOf(ConfigViolation(ptr("run_steps"), "run_steps must be a list"))
        val out = mutableListOf<ConfigViolation>()
        val seen = mutableSetOf<String>()
        entries.forEachIndexed { index, rawEntry ->
            fun refuse(
                reason: String,
                vararg field: String,
            ) {
                out.add(ConfigViolation(ptr("run_steps", index.toString(), *field), reason))
            }

            val entry = rawEntry as? Map<*, *>
            if (entry == null) {
                refuse("a run step must be a mapping")
                return@forEachIndexed
            }
            val step = entry["step"]
            if (!isRuleKey(step)) {
                refuse("step must be a name matching ${RuleService.KEY_PATTERN.pattern}", "step")
            } else if (!seen.add(step.toString())) {
                refuse("step '$step' repeats an earlier step", "step")
            }
            if (entry["when"] !in RUN_STEP_WHEN) refuse("when must be post-run, post-merge or accept", "when")
            if (!entry.containsKey("skill") && !entry.containsKey("rule")) refuse("a run step must name a skill, a rule or both")
            if (entry.containsKey("skill") && (entry["skill"] as? String).isNullOrBlank()) {
                refuse("skill must be a non-empty string", "skill")
            }
            if (entry.containsKey("rule") && !isRuleKey(entry["rule"])) refuse("rule must be a rule key", "rule")
            if (entry.containsKey("applies_to") && !isRepoRelativePatternList(entry["applies_to"])) {
                refuse("applies_to must be a non-empty list of repo-relative patterns", "applies_to")
            }
            if (entry.containsKey("command")) refuse("a step's command stays in the checkout", "command")
        }
        return out
    }

    private fun isRuleKey(value: Any?): Boolean = value is String && RuleService.KEY_PATTERN.matches(value)

    private val REPEATED_SLASHES = Regex("/{2,}")
    private val DRIVE_PREFIX = Regex("^[a-zA-Z]:")

    /** The plugin's `appliesTo` rule: not absolute, not drive-qualified, no `..` segment, not empty or `.`. */
    private fun isRepoRelativePatternList(value: Any?): Boolean {
        val patterns = value as? List<*> ?: return false
        return patterns.isNotEmpty() &&
            patterns.all { raw ->
                if (raw !is String) return@all false
                val path = raw.replace('\\', '/').removePrefix("./").replace(REPEATED_SLASHES, "/")
                path.isNotEmpty() &&
                    path != "." &&
                    !path.startsWith("/") &&
                    !DRIVE_PREFIX.containsMatchIn(path) &&
                    ".." !in path.split('/')
            }
    }

    /** The `answerers` values of a decision class. */
    private val DECISION_ANSWERERS = listOf("human-only", "director-or-human", "any-actor")

    /** The `severity` values of a decision class. */
    private val DECISION_SEVERITIES = listOf("high", "normal", "low")

    /** The `autonomy` values of a decision class. */
    private val DECISION_AUTONOMY = listOf("answer", "ask")

    /** The `on_expiry` values of a decision class. */
    private val DECISION_ON_EXPIRY = listOf("escalate")

    /** The classes whose answerers can be raised but never lowered to `any-actor`. */
    private val DECISION_NEVER_ANY_ACTOR = setOf("attempt-cap")

    /**
     * The value rules of the top-level `decision_classes:` block [raw] (allowed in either scope): it is a mapping of
     * class names (`^[a-z][a-z0-9_-]{0,63}$`) to mappings; `answerers` is human-only, director-or-human or any-actor,
     * and never any-actor for `attempt-cap`; `severity` is high, normal or low; `expires_after` is an
     * integer greater than 0 (seconds); `on_expiry` is escalate; `freeform` is a boolean; `autonomy` is answer or ask, and never answer for a human-only class. Unknown keys are not
     * reported here (the parser and the structural schema report them). Each is a soft finding here, so a strict
     * validation lists it once.
     */
    private fun decisionClassesValueViolations(raw: Any?): List<ConfigViolation> {
        val classes =
            raw as? Map<*, *>
                ?: return listOf(ConfigViolation(ptr("decision_classes"), "decision_classes must be a mapping"))
        val out = mutableListOf<ConfigViolation>()
        for ((rawName, rawEntry) in classes) {
            val name = rawName.toString()
            if (!DecisionRequest.CLASS_NAME.matches(name)) {
                out.add(
                    ConfigViolation(
                        ptr("decision_classes", name),
                        "a decision class name must match ${DecisionRequest.CLASS_NAME.pattern}"
                    )
                )
                continue
            }
            val entry = rawEntry as? Map<*, *>
            if (entry == null) {
                out.add(ConfigViolation(ptr("decision_classes", name), "a decision class must be a mapping"))
                continue
            }
            if (entry.containsKey("answerers")) {
                val answerers = entry["answerers"]
                if (answerers !is String || answerers !in DECISION_ANSWERERS) {
                    out.add(
                        ConfigViolation(
                            ptr("decision_classes", name, "answerers"),
                            "answerers must be one of: ${DECISION_ANSWERERS.joinToString(", ")}"
                        )
                    )
                } else if (answerers == "any-actor" && name in DECISION_NEVER_ANY_ACTOR) {
                    out.add(
                        ConfigViolation(
                            ptr("decision_classes", name, "answerers"),
                            "cannot be lowered below director-or-human"
                        )
                    )
                }
            }
            if (entry.containsKey("severity") && entry["severity"] !in DECISION_SEVERITIES) {
                out.add(
                    ConfigViolation(
                        ptr("decision_classes", name, "severity"),
                        "severity must be one of: ${DECISION_SEVERITIES.joinToString(", ")}"
                    )
                )
            }
            if (entry.containsKey("expires_after") && !isPositiveInteger(entry["expires_after"], Int.MAX_VALUE.toLong())) {
                out.add(
                    ConfigViolation(
                        ptr("decision_classes", name, "expires_after"),
                        "expires_after must be an integer greater than 0 (seconds)"
                    )
                )
            }
            if (entry.containsKey("on_expiry") && entry["on_expiry"] !in DECISION_ON_EXPIRY) {
                out.add(ConfigViolation(ptr("decision_classes", name, "on_expiry"), "on_expiry must be escalate"))
            }
            if (entry.containsKey("freeform") && entry["freeform"] !is Boolean) {
                out.add(ConfigViolation(ptr("decision_classes", name, "freeform"), "freeform must be true or false"))
            }
            if (entry.containsKey("autonomy")) {
                val autonomy = entry["autonomy"]
                if (autonomy !is String || autonomy !in DECISION_AUTONOMY) {
                    out.add(
                        ConfigViolation(
                            ptr("decision_classes", name, "autonomy"),
                            "autonomy must be one of: ${DECISION_AUTONOMY.joinToString(", ")}"
                        )
                    )
                } else if (autonomy == "answer" && entry["answerers"] == "human-only") {
                    out.add(
                        ConfigViolation(ptr("decision_classes", name, "autonomy"), "a human-only class is always ask")
                    )
                }
            }
        }
        return out
    }

    /** True when [value] is a whole number in `1..max` (a YAML integer: Int, Long or BigInteger). */
    private fun isPositiveInteger(
        value: Any?,
        max: Long
    ): Boolean =
        when (value) {
            is Int, is Long, is Short, is Byte -> (value as Number).toLong() in 1..max
            is java.math.BigInteger -> value.signum() > 0 && value.bitLength() < 64 && value.toLong() <= max
            else -> false
        }

    /**
     * Parses the top-level `runs:` block into a [RunsConfig], or null when the key is absent. Every invalid value
     * ([runsValueViolations]) and every unknown key is a soft finding and is
     * left out, so a field that does not parse falls through to the next layer like an absent one. The removed
     * `runs.budgets.tokens` and `cost_usd` keys are unknown keys whose finding says they were removed
     * ([REMOVED_RUN_BUDGET_KEYS]). A block whose fields all fail still yields a (field-less) [RunsConfig].
     */
    private fun parseRunsConfig(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): RunsConfig? {
        if (!root.containsKey("runs")) return null
        val violations = runsValueViolations(root["runs"])
        violations.forEach { warnings.soft(it.path, it.reason) }
        val bad = violations.mapTo(HashSet()) { it.path }
        val runs = root["runs"] as? Map<*, *> ?: return RunsConfig()

        for (key in runs.keys) {
            if (key.toString() !in ConfigKeyCatalog.RUNS) {
                warnings.soft(ptr("runs", key.toString()), "Unknown key 'runs.$key'; ignoring")
            }
        }
        val stallAfter =
            if (runs.containsKey("stall_after") && ptr("runs", "stall_after") !in bad) (runs["stall_after"] as Number).toInt() else null

        val budgetsRaw = runs["budgets"] as? Map<*, *>
        val budgets =
            if (budgetsRaw == null) {
                null
            } else {
                for (key in budgetsRaw.keys) {
                    val name = key.toString()
                    when {
                        name in REMOVED_RUN_BUDGET_KEYS ->
                            warnings.soft(ptr("runs", "budgets", name), removedRunBudgetKeyReason(name))
                        name !in ConfigKeyCatalog.RUN_BUDGETS ->
                            warnings.soft(ptr("runs", "budgets", name), "Unknown key 'runs.budgets.$key'; ignoring")
                    }
                }

                fun valid(key: String): Any? =
                    if (budgetsRaw.containsKey(key) &&
                        ptr("runs", "budgets", key) !in bad
                    ) {
                        budgetsRaw[key]
                    } else {
                        null
                    }
                RunBudget(
                    attemptsPerSeat = (valid("attempts_per_seat") as? Number)?.toInt(),
                    maxActiveSeats = (valid("max_active_seats") as? Number)?.toInt(),
                ).takeUnless { it.isUnlimited }
            }
        return RunsConfig(stallAfterSeconds = stallAfter, budgets = budgets)
    }

    /**
     * Parses the top-level `decision_classes:` block into class configs by name, or null when the key is absent. Every
     * invalid value ([decisionClassesValueViolations]) and every unknown key is
     * a soft finding and is left out: an invalid field falls back to the built-in or default value like an absent one,
     * and an entry with an invalid name or that is not a mapping is left out whole. `expires_after` is in seconds.
     */
    private fun parseDecisionClasses(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): Map<String, DecisionClassConfig>? {
        if (!root.containsKey("decision_classes")) return null
        val violations = decisionClassesValueViolations(root["decision_classes"])
        violations.forEach { warnings.soft(it.path, it.reason) }
        val bad = violations.mapTo(HashSet()) { it.path }
        val classes = root["decision_classes"] as? Map<*, *> ?: return emptyMap()

        val out = LinkedHashMap<String, DecisionClassConfig>()
        for ((rawName, rawEntry) in classes) {
            val name = rawName.toString()
            if (ptr("decision_classes", name) in bad) continue
            val entry = rawEntry as? Map<*, *> ?: continue
            for (key in entry.keys) {
                if (key.toString() !in ConfigKeyCatalog.DECISION_CLASS) {
                    warnings.soft(ptr("decision_classes", name, key.toString()), "Unknown key 'decision_classes.$name.$key'; ignoring")
                }
            }

            fun valid(key: String): Any? = if (entry.containsKey(key) && ptr("decision_classes", name, key) !in bad) entry[key] else null
            out[name] =
                DecisionClassConfig(
                    answerers = (valid("answerers") as? String)?.let { DecisionRequestAnswerers.fromWire(it) },
                    severity = (valid("severity") as? String)?.let { DecisionRequestSeverity.fromWire(it) },
                    expiresAfterSeconds = (valid("expires_after") as? Number)?.toLong(),
                    onExpiry = valid("on_expiry") as? String,
                    freeform = valid("freeform") as? Boolean,
                    autonomy = (valid("autonomy") as? String)?.let { DecisionAutonomy.fromWire(it) },
                )
        }
        return out
    }

    /**
     * Parses the top-level `run_steps:` list, or null when the key is absent or its value is not a list. Every invalid
     * value ([runStepsValueViolations]) and every unknown key is a soft finding.
     * An entry with an invalid value is left out whole (keeping it without, say, its `applies_to` would widen it); an
     * unknown key, `command` included, is ignored and the entry kept.
     */
    private fun parseRunSteps(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): List<RunStep>? {
        if (!root.containsKey("run_steps")) return null
        val violations = runStepsValueViolations(root["run_steps"])
        violations.forEach { warnings.soft(it.path, it.reason) }
        val bad = violations.mapTo(HashSet()) { it.path }
        val entries = root["run_steps"] as? List<*> ?: return null

        return entries.mapIndexedNotNull { index, raw ->
            val entry = raw as? Map<*, *> ?: return@mapIndexedNotNull null
            for (key in entry.keys) {
                if (key.toString() !in ConfigKeyCatalog.RUN_STEP_ENTRY && key != "command") {
                    warnings.soft(ptr("run_steps", index, key.toString()), "Unknown key 'run_steps[$index].$key'; ignoring")
                }
            }
            val invalid = ptr("run_steps", index) in bad || ConfigKeyCatalog.RUN_STEP_ENTRY.any { ptr("run_steps", index, it) in bad }
            if (invalid) {
                null
            } else {
                RunStep(
                    step = entry["step"] as String,
                    runWhen = entry["when"] as String,
                    skill = entry["skill"] as? String,
                    rule = entry["rule"] as? String,
                    appliesTo = (entry["applies_to"] as? List<*>)?.map { it.toString() },
                )
            }
        }
    }

    /**
     * Parses the top-level `status_labels` key into a trigger→label map: each value is coerced to a string via `toString()` (YAML
     * `null` survives as a Kotlin `null`, meaning "explicitly no label for this trigger").
     *
     * Returns null when the document has no `status_labels` key at all (see [ConfigDocument.statusLabels]
     * for what callers do with that distinction), or when the key is present but not a map (a
     * malformed section is treated the same as "absent", with a warning).
     */
    @Suppress("UNCHECKED_CAST")
    private fun parseStatusLabels(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): Map<String, String?>? {
        if (!root.containsKey("status_labels")) return null
        val raw = root["status_labels"] as? Map<String, Any?>
        if (raw == null) {
            warnings.soft(ptr("status_labels"), "status_labels section is not a map; ignoring")
            return null
        }
        return raw.entries.associate { (trigger, label) -> trigger to label?.toString() }
    }
}
