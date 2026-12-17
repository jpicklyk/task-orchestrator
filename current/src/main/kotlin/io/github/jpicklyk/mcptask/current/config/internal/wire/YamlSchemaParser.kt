package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ParseMode
import io.github.jpicklyk.mcptask.current.config.TraitDefinition
import io.github.jpicklyk.mcptask.current.model.error.ConfigViolation

/**
 * Parses a already-YAML-deserialized config root map (`work_item_schemas:` / `traits:` /
 * `note_limits:`) into the schema/trait structures the rest of the application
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
 *
 * [parseRoot] only sequences the blocks: each config block is read by its own object ([SchemaParser], [TraitParser],
 * [SeatParser], [NoteEntryParser], [ResourceParser], [DispatchParser], [OrchestratorParser], [RunBlockParser] and
 * [PolicyParser]), and the parser that reads a block owns that block's value facts.
 */
internal object YamlSchemaParser {
    /** The one warning a document carrying the removed 3.x `schema_resolution` key gets; the key has no effect. */
    const val SCHEMA_RESOLUTION_REMOVED_WARNING =
        "schema_resolution was removed in 4.0 and has no effect; schemas resolve by one fixed precedence rule " +
            "(per-root type, server type, per-root default, server default)"

    private const val REMOVED_NOTE_SCHEMAS_KEY = "note_schemas"

    /** The one finding a document carrying the removed 3.x `note_schemas` section gets; the section has no effect. */
    const val NOTE_SCHEMAS_REMOVED_WARNING =
        "note_schemas was removed in 5.0; move each type's list of notes under that type's 'notes:' key in " +
            "'work_item_schemas'; ignoring"

    /** Known top-level sections when reading existing config: the strict set plus what 3.x config still carries. */
    private val KNOWN_TOP_LEVEL_SECTIONS_MIGRATION = ConfigKeyCatalog.TOP_LEVEL + ConfigKeyCatalog.TOP_LEVEL_MIGRATION_ONLY

    /**
     * Parses [root] into a [ConfigDocument].
     *
     * When `work_item_schemas:` is absent, [warnOnMissingSchemas] controls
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
            if (key == REMOVED_NOTE_SCHEMAS_KEY) {
                warnings.soft(ptr(key), NOTE_SCHEMAS_REMOVED_WARNING)
            } else if (key !in knownTopLevel && key != "schema_resolution") {
                warnings.soft(ptr(key), "Unknown top-level section '$key'; ignoring")
            }
        }

        val parsedTraits = TraitParser.parseTraits(root, warnings)
        val traitSeatsMap = TraitParser.parseTraitSeatsMap(root, warnings)
        val traitDescriptors = TraitParser.parseTraitDescriptors(root, warnings)
        val traitBuilds = TraitParser.parseTraitBuilds(root, warnings)
        val traitSeatRules = TraitParser.parseTraitSeatRules(root, warnings)
        val orchestrator =
            if (root.containsKey("orchestrator")) {
                OrchestratorParser.parseOrchestratorBinding(
                    root["orchestrator"],
                    "orchestrator",
                    ptr("orchestrator"),
                    warnings,
                )
            } else {
                null
            }
        val traitOrchestrator = OrchestratorParser.parseTraitOrchestrator(root, warnings)
        val parsedNoteLimitsMode = PolicyParser.parseNoteLimitsMode(root, warnings)
        val noteLimitsMode = if (root.containsKey("note_limits")) parsedNoteLimitsMode else null
        val independence = PolicyParser.parseIndependencePolicy(root, warnings)
        val runs = RunBlockParser.parseRunsConfig(root, warnings)
        val decisionClasses = RunBlockParser.parseDecisionClasses(root, warnings)
        val runSteps = RunBlockParser.parseRunSteps(root, warnings)
        val parsedStatusLabels = PolicyParser.parseStatusLabels(root, warnings)
        val resourceRegistry = ResourceParser.parseResourceRegistry(root, warnings)
        val traitResources = ResourceParser.parseTraitResources(root, resourceRegistry, warnings)
        val (traitDispatch, traitDispatchBySeat) = DispatchParser.parseTraitDispatchAndBySeat(root, warnings)
        if (root.containsKey("schema_resolution")) {
            warnings.soft(ptr("schema_resolution"), SCHEMA_RESOLUTION_REMOVED_WARNING)
        }
        val presentSections: Set<String> = LinkedHashSet(root.keys)

        val base =
            if (root.containsKey("work_item_schemas")) {
                SchemaParser.parseWorkItemSchemas(root, traitSeatsMap, warnings)
            } else {
                if (warnOnMissingSchemas) {
                    warnings.advisory("", "Config file is missing 'work_item_schemas' key; no schemas loaded")
                }
                ConfigDocument(workItemSchemas = emptyMap(), traits = emptyMap())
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

        // The side parsers each skip a trait whose value is not a map, so a trait is absent from a side map, never
        // wrongly present: an absent entry is the dimension's default.
        val traits =
            parsedTraits.mapValues { (name, notes) ->
                TraitDefinition(
                    notes = notes,
                    seats = traitSeatsMap[name].orEmpty(),
                    dispatch = traitDispatch[name].orEmpty(),
                    dispatchBySeat = traitDispatchBySeat[name].orEmpty(),
                    resources = traitResources[name].orEmpty(),
                    descriptor = traitDescriptors[name],
                    builds = traitBuilds[name],
                    orchestrator = traitOrchestrator[name],
                    seatRules = traitSeatRules[name].orEmpty(),
                )
            }

        return base.copy(
            traits = traits,
            warnings = warningViolations.map { it.reason },
            errors = errors,
            warningViolations = warningViolations,
            noteLimitsMode = noteLimitsMode,
            independence = independence,
            runs = runs,
            decisionClasses = decisionClasses,
            runSteps = runSteps,
            statusLabels = parsedStatusLabels,
            resourceRegistry = resourceRegistry,
            orchestrator = orchestrator,
            presentSections = presentSections,
        )
    }
}
