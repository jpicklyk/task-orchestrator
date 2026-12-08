package io.github.jpicklyk.mcptask.current.config

import io.github.jpicklyk.mcptask.current.config.internal.app.LayeredConfig
import io.github.jpicklyk.mcptask.current.config.internal.app.TraitResolver
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import io.github.jpicklyk.mcptask.current.model.item.LifecycleMode
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.note.OwningSeat
import io.github.jpicklyk.mcptask.current.model.note.requiredEntries
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestAnswerers
import io.github.jpicklyk.mcptask.current.model.schema.SeatDefinition

/**
 * One validation finding: [path] is an RFC 6901 JSON Pointer into the config document (the root is the empty
 * string; an object key containing `~` or `/` is escaped as `~0` / `~1`) and [reason] says what is wrong there.
 */
data class ConfigViolation(
    val path: String,
    val reason: String,
)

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
 * Semantic rules: a per-root document must not carry the server-only key `resources`;
 * `work_item_schemas` and the legacy `note_schemas` cannot be combined; every `default_traits` entry must name a
 * trait defined in the document or in the server layer; every trait `resources[].key` must be declared in the server
 * resource registry; a `lifecycle: none` schema declares no `seats` of its own and no `required: true` note (a
 * lifecycle-free item has no phase, so no gate could ever enforce either); the `runs:` block (allowed in either scope)
 * follows [runsValueViolations], the `decision_classes:` block (either scope) [decisionClassesValueViolations] and
 * the `run_steps:` list (either scope) [runStepsValueViolations]; a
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
     * `errors` are the parser's former soft skips.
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
        val errors = LinkedHashMap<Pair<String, String>, ConfigViolation>()
        var semanticWarnings: List<ConfigViolation> = emptyList()

        fun add(violation: ConfigViolation) {
            errors.putIfAbsent(violation.path to violation.reason, violation)
        }

        document.errors.forEach(::add)
        val parserPaths = document.errors.mapTo(HashSet()) { it.path }
        if (root != null) {
            structural
                .validate(root)
                .filter { it.path !in parserPaths }
                .forEach(::add)
            semantic(document, root, scope, serverLayer).forEach(::add)
            semanticWarnings =
                traitOrderWarnings(document, root, scope, serverLayer) +
                unownedRequiredNoteWarnings(document, scope, serverLayer) +
                purposeDuplicateWarnings(document, scope, serverLayer) +
                satisfiedByClassWarnings(document, scope, serverLayer)
        }

        val order = compareBy<ConfigViolation>({ it.path }, { it.reason })
        return ConfigValidationResult(
            errors = errors.values.sortedWith(order),
            warnings = (document.warningViolations + semanticWarnings).distinct().sortedWith(order),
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
     * distinct and sorted by path, then reason. The caller passes a valid document (the paths use the positions of a
     * strict parse; the parser collapses a repeated seat rule or skill, so those two use raw positions).
     */
    fun lint(
        parsed: ConfigDocumentParser.Outcome.Parsed,
        serverLayer: ConfigLayer?,
        servedRuleKeys: Set<String>,
    ): List<ConfigViolation> {
        val document = parsed.document
        val root = parsed.rawRoot ?: return emptyList()
        val serverDocument = serverLayer?.document
        val out = mutableListOf<ConfigViolation>()

        val rawSchemas = root["work_item_schemas"] as? Map<*, *>
        val rawTraits = root["traits"] as? Map<*, *>
        val schemas = document.workItemSchemas.filterKeys { rawSchemas?.containsKey(it) == true }
        val traits = document.traits.filterKeys { rawTraits?.containsKey(it) == true }

        // Every schema of this document as the gates resolve it: the real trait merge, so a server-layer trait counts.
        val layers = traitLayers(document, ConfigScope.ROOT, serverLayer)
        val resolver = TraitResolver(layers)
        val mergedAll = document.workItemSchemas.mapValues { (name, schema) -> resolver.mergeSchema(schema, emptyList(), name) }

        // Every seat visible to this document. A server trait's seats count only when this document does not declare a
        // trait of that name, and a server schema's only when it does not declare that key: a per-root entry replaces
        // the server one whole.
        val visibleSeats: List<SeatDefinition> =
            document.traitSeats.values.flatten() +
                mergedAll.values.flatMap { it.seats } +
                serverDocument
                    ?.workItemSchemas
                    .orEmpty()
                    .filterKeys { it !in document.workItemSchemas }
                    .values
                    .flatMap { it.seats } +
                serverDocument
                    ?.traitSeats
                    .orEmpty()
                    .filterKeys { it !in document.traits }
                    .values
                    .flatten()
        val hereTraitScope = "which no schema or trait here or in the server config declares"

        fun unownedNoteLabel(
            note: NoteSchemaEntry,
            seat: String,
            scope: String,
        ): String =
            "note '${note.key}' (${note.role.name.lowercase()}) names seat '$seat', $scope for the ${note.role.name.lowercase()} phase; no seat owns it"

        // A name in a note's `independent_of` or a seat's `after` that no declared seat carries, once per name.
        fun <T> undeclaredNameChecks(
            items: List<T>,
            rawItems: List<*>?,
            basePath: Array<String>,
            listKey: String,
            field: String,
            names: (T) -> List<String>,
            declared: List<SeatDefinition>,
            reason: (T, String) -> String,
        ) {
            items.forEachIndexed { i, item ->
                val raw = (rawItems?.getOrNull(i) as? Map<*, *>)?.get(field) as? List<*>
                val seen = HashSet<String>()
                names(item).forEachIndexed { parsedIndex, name ->
                    if (name in seen || declared.any { it.name == name }) return@forEachIndexed
                    seen.add(name)
                    val j = raw?.indexOf(name)?.takeIf { it >= 0 } ?: parsedIndex
                    out.add(ConfigViolation(pointer(*basePath, listKey, i.toString(), field, j.toString()), reason(item, name)))
                }
            }
        }

        fun owns(
            seat: SeatDefinition,
            notes: List<NoteSchemaEntry>,
        ): Boolean = OwningSeat.keysOf(seat.name, notes, listOf(seat)).isNotEmpty()

        fun seatChecks(
            seats: List<SeatDefinition>,
            rawSeats: List<*>?,
            basePath: Array<String>,
        ) {
            seats.forEachIndexed { i, seat ->
                val seatPath = arrayOf(*basePath, "seats", i.toString())
                val rawSeat = rawSeats?.getOrNull(i) as? Map<*, *>
                // The parser collapses a repeated rule or skill, so a kept entry's index in the parsed list is not its
                // position in the document: point at its first occurrence in the raw list.
                val rawRules = rawSeat?.get("rules") as? List<*>
                val rawSkills = rawSeat?.get("skills") as? List<*>
                val rulesPath = arrayOf(*seatPath, "rules")
                val skillsPath = arrayOf(*seatPath, "skills")
                if (seat.skills == null) {
                    out.add(
                        ConfigViolation(
                            pointer(*seatPath),
                            "seat '${seat.name}' declares no skills, so it is bound to no skill (decision 0024); list the " +
                                "skills it works under, or declare skills: [] to bind none"
                        )
                    )
                }
                seat.rules.orEmpty().forEachIndexed { parsedIndex, rule ->
                    val j = rawRules?.indexOf(rule)?.takeIf { it >= 0 } ?: parsedIndex
                    if (rule !in servedRuleKeys) {
                        out.add(
                            ConfigViolation(
                                pointer(*rulesPath, j.toString()),
                                "seat '${seat.name}' names rule '$rule', which this root does not serve"
                            )
                        )
                    }
                }
                seat.skills.orEmpty().forEachIndexed { parsedIndex, skill ->
                    val j = rawSkills?.indexOf(skill)?.takeIf { it >= 0 } ?: parsedIndex
                    if (skill in servedRuleKeys) {
                        out.add(
                            ConfigViolation(
                                pointer(*skillsPath, j.toString()),
                                "seat '${seat.name}' lists '$skill' under skills, but it is a served rule; consider listing it under rules"
                            )
                        )
                    }
                }
            }
        }

        fun noteSkillChecks(
            notes: List<NoteSchemaEntry>,
            rawNotes: List<*>?,
            basePath: Array<String>,
        ) {
            notes.forEachIndexed { i, note ->
                val listForm = (rawNotes?.getOrNull(i) as? Map<*, *>)?.get("skill") is List<*>
                note.skills.forEachIndexed { j, skill ->
                    if (skill in servedRuleKeys) {
                        val path =
                            if (listForm) {
                                arrayOf(
                                    *basePath,
                                    "notes",
                                    i.toString(),
                                    "skill",
                                    j.toString()
                                )
                            } else {
                                arrayOf(*basePath, "notes", i.toString(), "skill")
                            }
                        out.add(
                            ConfigViolation(
                                pointer(*path),
                                "note '${note.key}' names skill '$skill', which is a served rule; consider a rule pointer instead"
                            )
                        )
                    }
                }
            }
        }

        // L1, L2, L7, L8, L9 over schemas.
        schemas.forEach { (name, schema) ->
            val base = arrayOf("work_item_schemas", name)
            val merged = mergedAll.getValue(name)
            val mergedRequired =
                merged.notes
                    .requiredEntries()
                    .map { it.key }
                    .toSet()
            val schemaScope = "which schema '$name' does not declare"
            val rawSchema = rawSchemas?.get(name) as? Map<*, *>
            schema.seats.forEachIndexed { i, seat ->
                if (!owns(seat, merged.notes)) {
                    out.add(
                        ConfigViolation(
                            pointer(*base, "seats", i.toString()),
                            "seat '${seat.name}' (${seat.phase.name.lowercase()}) owns no ${seat.phase.name.lowercase()}-phase note in schema '$name'"
                        )
                    )
                }
            }
            if (merged.seats.isNotEmpty()) {
                schema.notes.forEachIndexed { i, note ->
                    // A note the merge makes required is the advisory's (validate), not a lint finding.
                    if (note.required || note.key in mergedRequired) return@forEachIndexed
                    val label = note.seat
                    if (label == null) {
                        out.add(
                            ConfigViolation(
                                pointer(*base, "notes", i.toString()),
                                "optional note '${note.key}' has no seat although schema '$name' declares seats; no seat owns it"
                            )
                        )
                    } else if (OwningSeat.of(note, merged.seats) == null) {
                        out.add(
                            ConfigViolation(
                                pointer(*base, "notes", i.toString()),
                                unownedNoteLabel(note, label, schemaScope)
                            )
                        )
                    }
                }
                undeclaredNameChecks(schema.notes, rawSchema?.get("notes") as? List<*>, base, "notes", "independent_of", {
                    it.independentOf
                }, merged.seats) { note, seatName ->
                    "note '${note.key}' is independent_of seat '$seatName', $schemaScope; the independence check skips it"
                }
                undeclaredNameChecks(schema.seats, rawSchema?.get("seats") as? List<*>, base, "seats", "after", {
                    it.after
                }, merged.seats) { seat, seatName ->
                    "seat '${seat.name}' lists '$seatName' under after, $schemaScope"
                }
            }
            seatChecks(schema.seats, rawSchema?.get("seats") as? List<*>, base)
            noteSkillChecks(schema.notes, rawSchema?.get("notes") as? List<*>, base)
        }

        // A seat whose dispatch resolves without a model or an effort (decision 0024), per type: its type's default_traits
        // dispatch for the seat (seat override over phase profile), each field it leaves unset or clears taking the seat's.
        schemas.forEach { (name, schema) ->
            val merged = mergedAll.getValue(name)
            if (merged.seats.isEmpty()) return@forEach
            val traits = TraitResolver.order(emptyList(), schema.defaultTraits)
            val resolved = resolver.dispatchBySeat(traits, merged.seats, withSeatEntries = true)
            merged.seats.forEach { seat ->
                val profile = resolved[seat.phase]?.get(seat.name)
                val missing =
                    listOfNotNull(
                        "model".takeIf { profile?.model == null },
                        "effort".takeIf { profile?.effort == null },
                    )
                if (missing.isEmpty()) return@forEach
                val ownIndex = schema.seats.indexOfFirst { it.name == seat.name }
                val own = ownIndex >= 0
                val supplier = traits.takeUnless { own }?.firstOrNull { trait -> layers.traitSeats(trait).any { it.name == seat.name } }
                val supplierIndex = supplier?.let { schema.defaultTraits.indexOf(it).toString() }
                val path =
                    when {
                        own -> pointer("work_item_schemas", name, "seats", ownIndex.toString())
                        supplierIndex != null -> pointer("work_item_schemas", name, "default_traits", supplierIndex)
                        else -> pointer("work_item_schemas", name)
                    }
                val via = if (supplier != null) " (from trait '$supplier')" else ""
                out.add(
                    ConfigViolation(
                        path,
                        "seat '${seat.name}'$via (${seat.phase.name.lowercase()}) of type '$name' resolves its dispatch without " +
                            "${missing.joinToString(" or ")}; declare it on the seat entry or in a trait's dispatch, or the run " +
                            "planner refuses the seat (decision 0024)"
                    )
                )
            }
        }

        // L1, L2, L7, L8, L9 over traits.
        traits.forEach { (name, notes) ->
            val base = arrayOf("traits", name)
            val seats = document.traitSeats[name].orEmpty()
            val listing = schemas.filter { name in it.value.defaultTraits }.map { mergedAll.getValue(it.key) }
            seats.forEachIndexed { i, seat ->
                if (!owns(seat, notes) && listing.none { owns(seat, it.notes) }) {
                    out.add(
                        ConfigViolation(
                            pointer(*base, "seats", i.toString()),
                            "seat '${seat.name}' (${seat.phase.name.lowercase()}) owns no ${seat.phase.name.lowercase()}-phase note in trait '$name' or in a schema here that lists it"
                        )
                    )
                }
            }
            val rawTrait = rawTraits?.get(name) as? Map<*, *>
            if (seats.isNotEmpty()) {
                notes.forEachIndexed { i, note ->
                    val label = note.seat
                    if (label == null && !note.required) {
                        out.add(
                            ConfigViolation(
                                pointer(*base, "notes", i.toString()),
                                "optional note '${note.key}' has no seat although trait '$name' declares seats; no seat owns it"
                            )
                        )
                    }
                    if (label != null && (!note.required || listing.isEmpty()) && OwningSeat.of(note, visibleSeats) == null) {
                        out.add(
                            ConfigViolation(
                                pointer(*base, "notes", i.toString()),
                                unownedNoteLabel(note, label, hereTraitScope)
                            )
                        )
                    }
                }
                undeclaredNameChecks(notes, rawTrait?.get("notes") as? List<*>, base, "notes", "independent_of", {
                    it.independentOf
                }, visibleSeats) { note, seatName ->
                    "note '${note.key}' is independent_of seat '$seatName', $hereTraitScope; the independence check skips it"
                }
                undeclaredNameChecks(
                    seats,
                    rawTrait?.get("seats") as? List<*>,
                    base,
                    "seats",
                    "after",
                    { it.after },
                    visibleSeats
                ) { seat, seatName ->
                    "seat '${seat.name}' lists '$seatName' under after, $hereTraitScope"
                }
            }
            seatChecks(seats, rawTrait?.get("seats") as? List<*>, base)
            noteSkillChecks(notes, rawTrait?.get("notes") as? List<*>, base)
            // L6
            if (document.traitDescriptors[name]?.appliesWhen.isNullOrBlank()) {
                out.add(ConfigViolation(pointer(*base), "trait '$name' has no applies_when; say when the trait should be applied"))
            }
        }

        // Trait dispatch seat overrides: phase-strict, no orchestrator exception (TraitResolver applies one only to a seat
        // declared for that phase).
        document.traitDispatchBySeat.forEach { (trait, byPhase) ->
            if (rawTraits?.containsKey(trait) != true) return@forEach
            byPhase.forEach { (phase, bySeat) ->
                bySeat.keys.forEach { seat ->
                    if (visibleSeats.none { it.name == seat && it.phase == phase }) {
                        val phaseName = phase.name.lowercase()
                        out.add(
                            ConfigViolation(
                                pointer("traits", trait, "dispatch", phaseName, "seats", seat),
                                "trait '$trait' overrides dispatch for $phaseName seat '$seat', $hereTraitScope for the $phaseName phase; the override never applies"
                            )
                        )
                    }
                }
            }
        }

        // L3 duplicate guidance, in document order: every schema's notes, then every trait's notes.
        class Occurrence(
            val owner: String,
            val key: String,
            val path: String,
            val guidance: String,
        )
        val occurrences = mutableListOf<Occurrence>()
        schemas.forEach { (name, schema) ->
            schema.notes.forEachIndexed { i, note ->
                val text = note.guidance?.trim().orEmpty()
                if (text.isNotEmpty()) {
                    occurrences.add(Occurrence(name, note.key, pointer("work_item_schemas", name, "notes", i.toString(), "guidance"), text))
                }
            }
        }
        traits.forEach { (name, notes) ->
            notes.forEachIndexed { i, note ->
                val text = note.guidance?.trim().orEmpty()
                if (text.isNotEmpty()) {
                    occurrences.add(Occurrence(name, note.key, pointer("traits", name, "notes", i.toString(), "guidance"), text))
                }
            }
        }
        occurrences.groupBy { it.guidance }.values.filter { it.size > 1 }.forEach { group ->
            val first = group.first()
            val others = group.drop(1).joinToString(", ") { "${it.owner}/${it.key}" }
            out.add(ConfigViolation(first.path, "guidance of '${first.owner}/${first.key}' is identical to that of: $others"))
        }

        // L4 shadowed type.
        if (serverDocument != null) {
            schemas.forEach { (name, schema) ->
                val server = serverDocument.workItemSchemas[name] ?: return@forEach
                val differs = mutableListOf<String>()
                if (schema.lifecycleMode != server.lifecycleMode) differs.add("lifecycle")
                if (schema.defaultTraits != server.defaultTraits) differs.add("default_traits")
                if (schema.seats != server.seats) differs.add("seats")
                if (schema.builds != server.builds) differs.add("builds")
                noteDiff(schema.notes, server.notes)?.let { differs.add(it) }
                out.add(
                    ConfigViolation(
                        pointer("work_item_schemas", name),
                        if (differs.isEmpty()) {
                            "per-root type '$name' shadows an identical server type"
                        } else {
                            "per-root type '$name' shadows the server type; differs in: ${differs.joinToString(", ")}"
                        }
                    )
                )
            }

            // L5 shadowed trait.
            traits.forEach { (name, notes) ->
                if (name !in serverDocument.traits) return@forEach
                val differs = mutableListOf<String>()
                noteDiff(notes, serverDocument.traits[name].orEmpty())?.let { differs.add(it) }
                if (document.traitSeats[name].orEmpty() != serverDocument.traitSeats[name].orEmpty()) differs.add("seats")
                if (document.traitDispatch[name].orEmpty() != serverDocument.traitDispatch[name].orEmpty() ||
                    document.traitDispatchBySeat[name].orEmpty() != serverDocument.traitDispatchBySeat[name].orEmpty()
                ) {
                    differs.add("dispatch")
                }
                if (document.traitResources[name].orEmpty() != serverDocument.traitResources[name].orEmpty()) differs.add("resources")
                val mine = document.traitDescriptors[name]
                val theirs = serverDocument.traitDescriptors[name]
                if (mine?.description != theirs?.description) differs.add("description")
                if (mine?.appliesWhen != theirs?.appliesWhen) differs.add("applies_when")
                if (document.traitBuilds[name] != serverDocument.traitBuilds[name]) differs.add("builds")
                if (document.traitOrchestrator[name] != serverDocument.traitOrchestrator[name]) differs.add("orchestrator")
                out.add(
                    ConfigViolation(
                        pointer("traits", name),
                        if (differs.isEmpty()) {
                            "per-root trait '$name' shadows an identical server trait"
                        } else {
                            "per-root trait '$name' shadows the server trait; differs in: ${differs.joinToString(", ")}"
                        }
                    )
                )
            }
        }

        return out.distinct().sortedWith(compareBy({ it.path }, { it.reason }))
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
        return out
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
        val traits = document.traits.map { (name, notes) -> Triple("traits", name, notes) }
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

        val traitNotes = document.traits.values.flatten()
        val fromTraits = document.traits.flatMap { (name, notes) -> notes.mapNotNull { warning("traits", name, it) } }
        val fromSchemas =
            document.workItemSchemas.flatMap { (name, schema) ->
                resolver
                    .mergeSchema(schema, emptyList(), name)
                    .notes
                    .filter { it !in traitNotes }
                    .mapNotNull { warning("work_item_schemas", name, it) }
            }
        return fromTraits + fromSchemas
    }

    /** `notes (added: ..; removed: ..; changed: ..)` between a per-root and a server note list, or null when equal. */
    private fun noteDiff(
        mine: List<NoteSchemaEntry>,
        server: List<NoteSchemaEntry>,
    ): String? {
        val mineByKey = mine.associateBy { it.key }
        val serverByKey = server.associateBy { it.key }
        val added = mine.map { it.key }.filter { it !in serverByKey }
        val removed = server.map { it.key }.filter { it !in mineByKey }
        val changed = mine.map { it.key }.filter { it in serverByKey && mineByKey[it] != serverByKey[it] }
        val parts =
            listOf("added" to added, "removed" to removed, "changed" to changed)
                .filter { it.second.isNotEmpty() }
                .map { "${it.first}: ${it.second.joinToString(",")}" }
        return if (parts.isEmpty()) null else "notes (${parts.joinToString("; ")})"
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
                val bySeat = source.traitDispatchBySeat[trait].orEmpty()
                if (bySeat.isEmpty()) continue
                val seatOnly = source.traitDispatch[trait].isNullOrEmpty()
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

        if (root.containsKey("work_item_schemas") && root.containsKey("note_schemas")) {
            out.add(
                ConfigViolation(
                    pointer("note_schemas"),
                    "'note_schemas' cannot be combined with 'work_item_schemas'; use 'work_item_schemas' only",
                )
            )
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

        if (root.containsKey("runs")) out.addAll(runsValueViolations(root["runs"]))
        if (root.containsKey("decision_classes")) out.addAll(decisionClassesValueViolations(root["decision_classes"]))
        if (root.containsKey("run_steps")) out.addAll(runStepsValueViolations(root["run_steps"]))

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

        /** The `runs.budgets` ceilings that are checked: both are integers. `tokens` and `cost_usd` were removed in 4.0.1. */
        private val RUN_INTEGER_CEILINGS = listOf("attempts_per_seat", "max_active_seats")

        /**
         * The value rules of the top-level `runs:` block [raw]: it is a mapping; `stall_after` is an integer greater
         * than 0; `budgets` is a mapping whose ceilings are each greater than 0 (`attempts_per_seat` and
         * `max_active_seats`, integers; the removed `tokens` and `cost_usd` keys are not checked). Unknown keys are not reported here (the
         * parser and the structural schema report them). The parser reports the same findings with the same paths and
         * reasons, so a strict validation lists each once.
         */
        fun runsValueViolations(raw: Any?): List<ConfigViolation> {
            val runs = raw as? Map<*, *> ?: return listOf(ConfigViolation(pointer("runs"), "runs must be a mapping"))
            val out = mutableListOf<ConfigViolation>()
            if (runs.containsKey("stall_after") && !isPositiveInteger(runs["stall_after"], Int.MAX_VALUE.toLong())) {
                out.add(ConfigViolation(pointer("runs", "stall_after"), "stall_after must be an integer greater than 0 (seconds)"))
            }
            if (runs.containsKey("budgets")) {
                val budgets = runs["budgets"] as? Map<*, *>
                if (budgets == null) {
                    out.add(ConfigViolation(pointer("runs", "budgets"), "budgets must be a mapping"))
                } else {
                    for (key in RUN_INTEGER_CEILINGS) {
                        if (!budgets.containsKey(key)) continue
                        if (!isPositiveInteger(budgets[key], Int.MAX_VALUE.toLong())) {
                            out.add(ConfigViolation(pointer("runs", "budgets", key), "$key must be an integer greater than 0"))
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
         * parser and the structural schema report them). The parser reports the same findings with the same paths and
         * reasons, so a strict validation lists each once.
         */
        fun runStepsValueViolations(raw: Any?): List<ConfigViolation> {
            val entries = raw as? List<*> ?: return listOf(ConfigViolation(pointer("run_steps"), "run_steps must be a list"))
            val out = mutableListOf<ConfigViolation>()
            val seen = mutableSetOf<String>()
            entries.forEachIndexed { index, rawEntry ->
                fun refuse(
                    reason: String,
                    vararg field: String,
                ) {
                    out.add(ConfigViolation(pointer("run_steps", index.toString(), *field), reason))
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
        private val DECISION_NEVER_ANY_ACTOR = setOf("run-budget", "attempt-cap")

        /**
         * The names of the built-in decision classes, none of them human-only unless a config says so. Mirrors the run
         * slice's table, which config cannot call; a test holds the two equal.
         */
        internal val BUILT_IN_DECISION_CLASSES: Set<String> = setOf("run-budget", "attempt-cap", "deviation", "question")

        /** A decision class name. */
        private val DECISION_CLASS_NAME = Regex("^[a-z][a-z0-9_-]{0,63}$")

        /**
         * The value rules of the top-level `decision_classes:` block [raw] (allowed in either scope): it is a mapping of
         * class names (`^[a-z][a-z0-9_-]{0,63}$`) to mappings; `answerers` is human-only, director-or-human or any-actor,
         * and never any-actor for `run-budget` or `attempt-cap`; `severity` is high, normal or low; `expires_after` is an
         * integer greater than 0 (seconds); `on_expiry` is escalate; `freeform` is a boolean; `autonomy` is answer or ask, and never answer for a human-only class. Unknown keys are not
         * reported here (the parser and the structural schema report them). The parser reports the same findings with
         * the same paths and reasons, so a strict validation lists each once.
         */
        fun decisionClassesValueViolations(raw: Any?): List<ConfigViolation> {
            val classes =
                raw as? Map<*, *>
                    ?: return listOf(ConfigViolation(pointer("decision_classes"), "decision_classes must be a mapping"))
            val out = mutableListOf<ConfigViolation>()
            for ((rawName, rawEntry) in classes) {
                val name = rawName.toString()
                if (!DECISION_CLASS_NAME.matches(name)) {
                    out.add(
                        ConfigViolation(
                            pointer("decision_classes", name),
                            "a decision class name must match ${DECISION_CLASS_NAME.pattern}"
                        )
                    )
                    continue
                }
                val entry = rawEntry as? Map<*, *>
                if (entry == null) {
                    out.add(ConfigViolation(pointer("decision_classes", name), "a decision class must be a mapping"))
                    continue
                }
                if (entry.containsKey("answerers")) {
                    val answerers = entry["answerers"]
                    if (answerers !is String || answerers !in DECISION_ANSWERERS) {
                        out.add(
                            ConfigViolation(
                                pointer("decision_classes", name, "answerers"),
                                "answerers must be one of: ${DECISION_ANSWERERS.joinToString(", ")}"
                            )
                        )
                    } else if (answerers == "any-actor" && name in DECISION_NEVER_ANY_ACTOR) {
                        out.add(
                            ConfigViolation(
                                pointer("decision_classes", name, "answerers"),
                                "cannot be lowered below director-or-human"
                            )
                        )
                    }
                }
                if (entry.containsKey("severity") && entry["severity"] !in DECISION_SEVERITIES) {
                    out.add(
                        ConfigViolation(
                            pointer("decision_classes", name, "severity"),
                            "severity must be one of: ${DECISION_SEVERITIES.joinToString(", ")}"
                        )
                    )
                }
                if (entry.containsKey("expires_after") && !isPositiveInteger(entry["expires_after"], Int.MAX_VALUE.toLong())) {
                    out.add(
                        ConfigViolation(
                            pointer("decision_classes", name, "expires_after"),
                            "expires_after must be an integer greater than 0 (seconds)"
                        )
                    )
                }
                if (entry.containsKey("on_expiry") && entry["on_expiry"] !in DECISION_ON_EXPIRY) {
                    out.add(ConfigViolation(pointer("decision_classes", name, "on_expiry"), "on_expiry must be escalate"))
                }
                if (entry.containsKey("freeform") && entry["freeform"] !is Boolean) {
                    out.add(ConfigViolation(pointer("decision_classes", name, "freeform"), "freeform must be true or false"))
                }
                if (entry.containsKey("autonomy")) {
                    val autonomy = entry["autonomy"]
                    if (autonomy !is String || autonomy !in DECISION_AUTONOMY) {
                        out.add(
                            ConfigViolation(
                                pointer("decision_classes", name, "autonomy"),
                                "autonomy must be one of: ${DECISION_AUTONOMY.joinToString(", ")}"
                            )
                        )
                    } else if (autonomy == "answer" && entry["answerers"] == "human-only") {
                        out.add(
                            ConfigViolation(pointer("decision_classes", name, "autonomy"), "a human-only class is always ask")
                        )
                    }
                }
            }
            return out
        }

        /** True when [value] is a whole number in `1..max` (a YAML integer: Int, Long or BigInteger). */
        fun isPositiveInteger(
            value: Any?,
            max: Long
        ): Boolean =
            when (value) {
                is Int, is Long, is Short, is Byte -> (value as Number).toLong() in 1..max
                is java.math.BigInteger -> value.signum() > 0 && value.bitLength() < 64 && value.toLong() <= max
                else -> false
            }

        /** Builds an RFC 6901 JSON Pointer from unescaped path [segments]. */
        fun pointer(vararg segments: String): String = segments.joinToString("") { "/" + escape(it) }

        /** Escapes one JSON Pointer reference token: `~` becomes `~0` and `/` becomes `~1`, in that order. */
        fun escape(segment: String): String = segment.replace("~", "~0").replace("/", "~1")
    }
}
