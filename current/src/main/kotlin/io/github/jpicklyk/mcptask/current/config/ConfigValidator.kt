package io.github.jpicklyk.mcptask.current.config

import io.github.jpicklyk.mcptask.current.config.internal.app.LayeredConfig
import io.github.jpicklyk.mcptask.current.config.internal.app.TraitResolver
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import io.github.jpicklyk.mcptask.current.model.error.ConfigViolation
import io.github.jpicklyk.mcptask.current.model.item.LifecycleMode
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.note.OwningSeat
import io.github.jpicklyk.mcptask.current.model.note.requiredEntries
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestAnswerers

/** What [ConfigValidator] found: [errors] reject the document, [warnings] never do. Both are in a stable order. */
data class ConfigValidationResult(
    val errors: List<ConfigViolation>,
    val warnings: List<ConfigViolation>,
) {
    val isValid: Boolean get() = errors.isEmpty()
}

/**
 * Structural (JSON Schema) check of a parsed config root, implemented in infrastructure so the application layer
 * stays library-free. Returns one [ConfigViolation] per structural error, with JSON Pointer paths (an unknown key is
 * reported at the unknown key's own path).
 */
fun interface ConfigStructuralValidator {
    fun validate(root: Map<String, Any?>): List<ConfigViolation>

    companion object {
        /** Reports nothing; used where no structural validator is wired (the parser's own findings still apply). */
        val NONE: ConfigStructuralValidator = ConfigStructuralValidator { emptyList() }
    }
}

/**
 * The admission check for config: the structural pass ([structural]), the parser's findings (a document parsed in
 * [ParseMode.STRICT]) and a semantic pass, merged into one result.
 *
 * Semantic rules: a per-root document must not carry the server-only key `resources`; every `default_traits` entry must name a
 * trait defined in the document or in the server layer; every trait `resources[].key` must be declared in the server
 * resource registry; a `lifecycle: none` schema declares no `seats` of its own and no `required: true` note (a
 * lifecycle-free item has no phase, so no gate could ever enforce either); a
 * schema merged with its default traits, and a trait on its own, holds at most one `satisfied_by` entry. For
 * a [ConfigScope.SERVER] document the
 * document is the server layer, so it is checked against
 * itself. [serverLayer] is the server-wide config (today the global file); with none, a per-root document sees no
 * server traits and an empty registry.
 *
 * A `satisfied_by` entry naming a human-only or undeclared decision class draws a warning.
 *
 * A schema whose merged seats (through [TraitResolver], server-layer traits included) own no required note it lists draws a
 * warning here, so `push` and the import store it. Lint is separate: [lint] returns warning-only quality findings for a
 * valid per-root document, never part of a [ConfigValidationResult], so `push` and the import neither compute nor store them.
 */
class ConfigValidator(
    private val structural: ConfigStructuralValidator = ConfigStructuralValidator.NONE,
    private val serverLayer: GlobalConfigSource = GlobalConfigSource { null },
) {
    /**
     * Validates an already-parsed [parsed] outcome. The document must have been parsed in [ParseMode.STRICT]; its
     * `errors` are the parser's findings, which own every value fact (a block's value rules live in the parser, never
     * here: this pass adds only what needs more than the document alone, such as the server layer or the scope).
     */
    fun validate(
        parsed: ConfigDocumentParser.Outcome.Parsed,
        scope: ConfigScope = ConfigScope.ROOT,
    ): ConfigValidationResult = validate(parsed, scope, serverLayer.layer())

    /**
     * Same as the 2-arg overload, but checks a per-root document against the explicitly supplied [serverLayer] (the
     * DB head, read by the caller) instead of the constructor's. Ignored for [ConfigScope.SERVER]: that document is
     * its own server layer.
     */
    fun validate(
        parsed: ConfigDocumentParser.Outcome.Parsed,
        scope: ConfigScope,
        serverLayer: ConfigLayer?,
    ): ConfigValidationResult {
        val document = parsed.document
        val root = parsed.rawRoot
        val errors = document.errors.toMutableList()
        var semanticWarnings: List<ConfigViolation> = emptyList()

        if (root != null) {
            // The structural pass states the same value facts for editors in its own words. A pointer the parser flagged
            // keeps the parser's finding; the pass adds only findings at pointers the parser did not flag (it may still
            // add a finding at a parent or child of a flagged pointer).
            val parserPaths = document.errors.mapTo(HashSet()) { it.path }
            errors += structural.validate(root).filter { it.path !in parserPaths }
            errors += semantic(document, root, scope, serverLayer)
            semanticWarnings =
                traitOrderWarnings(document, root, scope, serverLayer) +
                unownedRequiredNoteWarnings(document, scope, serverLayer) +
                purposeDuplicateWarnings(document, scope, serverLayer) +
                satisfiedByClassWarnings(document, scope, serverLayer)
        }

        val order = compareBy<ConfigViolation>({ it.path }, { it.reason })
        return ConfigValidationResult(
            errors = errors.sortedWith(order),
            warnings = (document.warningViolations + semanticWarnings).sortedWith(order),
        )
    }

    /**
     * Parses [yaml] with [parser] in [ParseMode.STRICT] and validates it. A document the parser cannot read
     * (a YAML syntax error, a non-mapping root, a structural seat error) comes back as errors of its own.
     */
    fun validate(
        yaml: String,
        parser: ConfigDocumentParser,
        scope: ConfigScope = ConfigScope.ROOT,
    ): ConfigValidationResult =
        when (val outcome = parser.parse(yaml, warnOnMissingSchemas = false, mode = ParseMode.STRICT)) {
            is ConfigDocumentParser.Outcome.Parsed -> validate(outcome, scope)
            is ConfigDocumentParser.Outcome.Failed ->
                ConfigValidationResult(
                    errors = outcome.violations.ifEmpty { listOf(ConfigViolation("", outcome.detail)) },
                    warnings = emptyList(),
                )
        }

    /**
     * Lint findings for a per-root [parsed] document that has already passed [validate] with no errors, checked against
     * the constructor's server layer. See the 3-arg overload.
     */
    fun lint(
        parsed: ConfigDocumentParser.Outcome.Parsed,
        servedRuleKeys: Set<String>,
    ): List<ConfigViolation> = lint(parsed, serverLayer.layer(), servedRuleKeys)

    /**
     * Lint: warning-only structural findings about the quality of a valid per-root document, kept apart from
     * [ConfigValidationResult] so `push` and the import can never compute or store them. Only content declared in
     * [parsed] is reported; [serverLayer] is read for resolution and comparison only. A trait named in
     * `default_traits` resolves from this document first, else [serverLayer] (a per-root trait replaces every
     * dimension of the server's trait of the same name). [servedRuleKeys] are the rule keys the root serves.
     *
     * Checks: a seat that owns no note of its phase (a note labelled `orchestrator` counts for a seat of that name in any phase); an unseated optional note on a seat-aware schema or trait; an optional note
     * (or a required trait note no schema here lists) whose seat no seat owns; an `independent_of` or seat `after` name no
     * seat declares; a trait `dispatch` seat override no seat declares for its phase; the same guidance on several notes; a per-root schema or trait that shadows a server one; a trait with no
     * `applies_when`; a seat `rules` entry that is not served; a seat or note skill that names a served rule; a seat that
     * declares no `skills`; a seat of a type here whose dispatch (its type's `default_traits` dispatch for its phase and
     * seat, each unset or cleared field taking the seat entry's value) resolves without a model or an effort. The
     * required-unowned-note case is [validate]'s warning and is not repeated here. The result is
     * sorted by path, then reason. The caller passes a valid document (the paths use the positions of a
     * strict parse; the parser collapses a repeated seat rule or skill, so those two use raw positions).
     */
    fun lint(
        parsed: ConfigDocumentParser.Outcome.Parsed,
        serverLayer: ConfigLayer?,
        servedRuleKeys: Set<String>,
    ): List<ConfigViolation> {
        val root = parsed.rawRoot ?: return emptyList()
        val layers = traitLayers(parsed.document, ConfigScope.ROOT, serverLayer)
        return ConfigLinter(parsed.document, root, serverLayer?.document, layers, servedRuleKeys).run()
    }

    /**
     * The layers a document's schemas merge their traits through, as the gates see them: a per-root document over the
     * server layer, or (for a [ConfigScope.SERVER] document) the document as the server layer alone.
     */
    private fun traitLayers(
        document: ConfigDocument,
        scope: ConfigScope,
        serverLayer: ConfigLayer?,
    ): LayeredConfig =
        if (scope == ConfigScope.SERVER) {
            LayeredConfig(null, null, LayerBackedGlobalLookup(ConfigLayer(document, null, ConfigSource.GLOBAL)))
        } else {
            LayeredConfig(null, ConfigLayer(document, null, ConfigSource.PER_ROOT), LayerBackedGlobalLookup(serverLayer))
        }

    /**
     * In a schema whose merged seats (its own and its traits', through [TraitResolver]) are non-empty, a warning for
     * every merged REQUIRED note that [OwningSeat] gives no owner: the gate serves it under the `unowned` bucket of
     * `missingBySeat`. Reported at `/work_item_schemas/<name>`. A schema with no merged seats is not seat-aware.
     */
    private fun unownedRequiredNoteWarnings(
        document: ConfigDocument,
        scope: ConfigScope,
        serverLayer: ConfigLayer?,
    ): List<ConfigViolation> {
        val resolver = TraitResolver(traitLayers(document, scope, serverLayer))
        val out = mutableListOf<ConfigViolation>()
        document.workItemSchemas.forEach { (name, schema) ->
            val merged = resolver.mergeSchema(schema, emptyList(), name)
            if (merged.seats.isEmpty()) return@forEach
            merged.notes.requiredEntries().filter { OwningSeat.of(it, merged.seats) == null }.forEach { note ->
                out.add(
                    ConfigViolation(
                        pointer("work_item_schemas", name),
                        "Schema '$name': required note '${note.key}' (role '${note.role.name.lowercase()}') is " +
                            "not owned by any declared seat; listed under 'unowned' in missingBySeat"
                    )
                )
            }
        }
        // A note entry listed twice (nothing rejects it) names the same note, so it is one warning.
        return out.distinct()
    }

    /**
     * A warning for every group of merged notes (a schema's own and its default traits', through [TraitResolver]) that
     * share a purpose and an owning seat, found by `WorkItemSchema.purposeDuplicates`. Reported at
     * `/work_item_schemas/<name>`; never an error. Item traits are unknown here, so the resolver's own WARN covers them.
     */
    private fun purposeDuplicateWarnings(
        document: ConfigDocument,
        scope: ConfigScope,
        serverLayer: ConfigLayer?,
    ): List<ConfigViolation> {
        val resolver = TraitResolver(traitLayers(document, scope, serverLayer))
        return document.workItemSchemas.flatMap { (name, schema) ->
            resolver.mergeSchema(schema, emptyList(), name).purposeDuplicates().map { duplicate ->
                ConfigViolation(
                    pointer("work_item_schemas", name),
                    "Schema '$name': notes ${duplicate.keys.joinToString(", ") { "'$it'" }} share the purpose " +
                        "'${duplicate.purpose.wire}' and the owning seat '${duplicate.owningSeat ?: "unowned"}'"
                )
            }
        }
    }

    /**
     * One `satisfied_by` entry per type: an error for a schema whose merged notes (its own and its default traits',
     * through [TraitResolver]) hold two or more, and for a trait whose own notes do. Item traits are unknown here.
     */
    private fun satisfiedByCountViolations(
        document: ConfigDocument,
        scope: ConfigScope,
        serverLayer: ConfigLayer?,
    ): List<ConfigViolation> {
        val resolver = TraitResolver(traitLayers(document, scope, serverLayer))
        val schemas =
            document.workItemSchemas.map { (name, schema) ->
                Triple("work_item_schemas", name, resolver.mergeSchema(schema, emptyList(), name).notes)
            }
        val traits = document.traits.map { (name, trait) -> Triple("traits", name, trait.notes) }
        return (schemas + traits).mapNotNull { (section, name, notes) ->
            val keys = notes.filter { it.satisfiedBy != null }.map { it.key }
            if (keys.size < 2) return@mapNotNull null
            ConfigViolation(
                pointer(section, name),
                "only one note may declare satisfied_by, found ${keys.joinToString(", ") { "'$it'" }}",
            )
        }
    }

    /**
     * A warning for every `satisfied_by` entry whose decision class is human-only or neither declared nor built in. A
     * per-root class entry replaces the server layer's of the same name. A trait of this document reports at
     * `/traits/<name>`; a schema reports its other merged entries, a server trait's included.
     */
    private fun satisfiedByClassWarnings(
        document: ConfigDocument,
        scope: ConfigScope,
        serverLayer: ConfigLayer?,
    ): List<ConfigViolation> {
        val layers = traitLayers(document, scope, serverLayer)
        val resolver = TraitResolver(layers)
        val classes = layers.decisionClasses()

        fun warning(
            section: String,
            name: String,
            note: NoteSchemaEntry,
        ): ConfigViolation? {
            val decisionClass = note.satisfiedBy?.decisionClass ?: return null
            val declared = classes[decisionClass]
            val problem =
                when {
                    declared?.answerers == DecisionRequestAnswerers.HUMAN_ONLY -> "is human-only"
                    declared == null && decisionClass !in BUILT_IN_DECISION_CLASSES -> "is not declared"
                    else -> return null
                }
            return ConfigViolation(
                pointer(section, name),
                "note '${note.key}' is satisfied by decision class '$decisionClass', which $problem",
            )
        }

        val traitNotes = document.traits.values.flatMap { it.notes }
        val fromTraits = document.traits.flatMap { (name, trait) -> trait.notes.mapNotNull { warning("traits", name, it) } }
        val fromSchemas =
            document.workItemSchemas.flatMap { (name, schema) ->
                resolver
                    .mergeSchema(schema, emptyList(), name)
                    .notes
                    .filter { it !in traitNotes }
                    .mapNotNull { warning("work_item_schemas", name, it) }
            }
        // A note entry listed twice (nothing rejects it) names the same class, so it is one warning.
        return (fromTraits + fromSchemas).distinct()
    }

    /**
     * Advisory warnings for `default_traits` lists where a trait that does not select a model for a
     * seat precedes a seat-only trait that does. Dispatch resolution lets the model-selecting trait
     * win regardless of order, so the old order is only reported as a migration aid. One warning per
     * (phase, seat), at the later (model-selecting) trait's list index. Trait definitions come
     * per-root first, then the server layer; a duplicate list entry counts at its first position.
     */
    private fun traitOrderWarnings(
        document: ConfigDocument,
        root: Map<String, Any?>,
        scope: ConfigScope,
        serverLayer: ConfigLayer?,
    ): List<ConfigViolation> {
        val serverDocument = if (scope == ConfigScope.SERVER) document else serverLayer?.document

        fun sourceFor(trait: String): ConfigDocument? =
            if (trait in document.traits) document else serverDocument?.takeIf { trait in it.traits }

        val out = mutableListOf<ConfigViolation>()
        val schemas = root["work_item_schemas"] as? Map<*, *> ?: return out
        schemas.forEach { (schemaName, schemaValue) ->
            val defaults = (schemaValue as? Map<*, *>)?.get("default_traits") as? List<*> ?: return@forEach
            val entries = mutableListOf<Pair<Int, String>>()
            defaults.forEachIndexed { index, trait ->
                if (trait is String && entries.none { it.second == trait }) entries.add(index to trait)
            }
            // (phase, seat) -> first trait declaring an override there, and whether that one selects a model
            val first = LinkedHashMap<Pair<Role, String>, Pair<String, Boolean>>()
            val warned = HashSet<Pair<Role, String>>()
            for ((index, trait) in entries) {
                val source = sourceFor(trait) ?: continue
                val bySeat = source.traits[trait]?.dispatchBySeat.orEmpty()
                if (bySeat.isEmpty()) continue
                val seatOnly = source.traits[trait]?.dispatch.isNullOrEmpty()
                for ((role, seatMap) in bySeat) {
                    for ((seat, override) in seatMap) {
                        val key = role to seat
                        val selecting = seatOnly && TraitResolver.isModelSelecting(override)
                        val earlier = first[key]
                        if (earlier == null) {
                            first[key] = trait to selecting
                        } else if (selecting && !earlier.second && warned.add(key)) {
                            out.add(
                                ConfigViolation(
                                    pointer("work_item_schemas", schemaName.toString(), "default_traits", index.toString()),
                                    "trait '$trait' selects a model for ${role.name.lowercase()} seat '$seat' but follows " +
                                        "'${earlier.first}' in default_traits; the model-selecting trait now wins " +
                                        "regardless of order, so this order is deprecated (migration aid)",
                                )
                            )
                        }
                    }
                }
            }
        }
        return out
    }

    private fun semantic(
        document: ConfigDocument,
        root: Map<String, Any?>,
        scope: ConfigScope,
        serverLayer: ConfigLayer?,
    ): List<ConfigViolation> {
        val out = mutableListOf<ConfigViolation>()

        if (scope == ConfigScope.ROOT) {
            for (key in SERVER_ONLY_KEYS) {
                if (root.containsKey(key)) {
                    out.add(ConfigViolation(pointer(key), "'$key' is server-only and cannot be set in a per-root config"))
                }
            }
        }

        val serverDocument = if (scope == ConfigScope.SERVER) document else serverLayer?.document
        val knownTraits = document.traits.keys + (serverDocument?.traits?.keys ?: emptySet())
        val knownResources = serverDocument?.resourceRegistry?.keys ?: emptySet()

        val schemas = root["work_item_schemas"] as? Map<*, *>
        schemas?.forEach { (schemaName, schemaValue) -> out.addAll(lifecycleFreeViolations(schemaName.toString(), schemaValue)) }
        schemas?.forEach { (schemaName, schemaValue) ->
            val defaults = (schemaValue as? Map<*, *>)?.get("default_traits") as? List<*> ?: return@forEach
            defaults.forEachIndexed { index, trait ->
                if (trait is String && trait !in knownTraits) {
                    out.add(
                        ConfigViolation(
                            pointer("work_item_schemas", schemaName.toString(), "default_traits", index.toString()),
                            "default trait '$trait' is not defined in this document or in the server config",
                        )
                    )
                }
            }
        }

        out.addAll(satisfiedByCountViolations(document, scope, serverLayer))

        val traits = root["traits"] as? Map<*, *>
        traits?.forEach { (traitName, traitValue) ->
            val resources = (traitValue as? Map<*, *>)?.get("resources") as? List<*> ?: return@forEach
            resources.forEachIndexed { index, entry ->
                val base = arrayOf("traits", traitName.toString(), "resources", index.toString())
                val (key, keyPath) =
                    when (entry) {
                        is String -> entry to base
                        is Map<*, *> -> (entry["key"] as? String) to base + "key"
                        else -> null to base
                    }
                if (key != null && key !in knownResources) {
                    out.add(
                        ConfigViolation(
                            pointer(*keyPath),
                            "resource '$key' is not declared in the server resource registry",
                        )
                    )
                }
            }
        }
        return out
    }

    /**
     * The lifecycle-free rule for the raw schema [schemaValue] named [schemaName]: when its `lifecycle` reads as
     * [LifecycleMode.NONE], a non-empty `seats` list is an error at `.../seats` and every note with `required: true` is
     * an error at `.../notes/<i>/required`. Any other lifecycle yields nothing.
     */
    private fun lifecycleFreeViolations(
        schemaName: String,
        schemaValue: Any?,
    ): List<ConfigViolation> {
        val schema = schemaValue as? Map<*, *> ?: return emptyList()
        val lifecycle = (schema["lifecycle"] as? String)?.let { LifecycleMode.fromString(it) }
        if (lifecycle != LifecycleMode.NONE) return emptyList()
        val out = mutableListOf<ConfigViolation>()
        val seats = schema["seats"]
        if (seats != null && !(seats is List<*> && seats.isEmpty())) {
            out.add(
                ConfigViolation(
                    pointer("work_item_schemas", schemaName, "seats"),
                    "a 'lifecycle: none' schema cannot declare seats (a lifecycle-free item has no phases)",
                )
            )
        }
        (schema["notes"] as? List<*>)?.forEachIndexed { index, note ->
            if ((note as? Map<*, *>)?.get("required") == true) {
                out.add(
                    ConfigViolation(
                        pointer("work_item_schemas", schemaName, "notes", index.toString(), "required"),
                        "a 'lifecycle: none' schema cannot declare a required note (no gate runs on a lifecycle-free item)",
                    )
                )
            }
        }
        return out
    }

    companion object {
        private val SERVER_ONLY_KEYS = listOf("resources")

        /**
         * The names of the built-in decision classes, none of them human-only unless a config says so. Mirrors the run
         * slice's table, which config cannot call; a test holds the two equal.
         */
        internal val BUILT_IN_DECISION_CLASSES: Set<String> = setOf("attempt-cap", "deviation", "question")

        /** Builds an RFC 6901 JSON Pointer from unescaped path [segments]. */
        fun pointer(vararg segments: String): String = segments.joinToString("") { "/" + escape(it) }

        /** Escapes one JSON Pointer reference token: `~` becomes `~0` and `/` becomes `~1`, in that order. */
        fun escape(segment: String): String = segment.replace("~", "~0").replace("/", "~1")
    }
}
