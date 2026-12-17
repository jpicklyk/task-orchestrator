package io.github.jpicklyk.mcptask.current.config

import io.github.jpicklyk.mcptask.current.config.internal.app.LayeredConfig
import io.github.jpicklyk.mcptask.current.config.internal.app.TraitResolver
import io.github.jpicklyk.mcptask.current.model.error.ConfigViolation
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.note.OwningSeat
import io.github.jpicklyk.mcptask.current.model.note.requiredEntries
import io.github.jpicklyk.mcptask.current.model.schema.SeatDefinition

private fun pointer(vararg segments: String): String = ConfigValidator.pointer(*segments)

/**
 * One lint run over a per-root [document] (see [ConfigValidator.lint] for the rules): the shared lint context (raw maps,
 * merged views, visible seats, violation sink) and one private function per rule family. [layers] is the trait merge
 * the gates resolve through, [serverDocument] the server layer's document (read for resolution and comparison only).
 */
internal class ConfigLinter(
    private val document: ConfigDocument,
    root: Map<String, Any?>,
    private val serverDocument: ConfigDocument?,
    private val layers: LayeredConfig,
    private val servedRuleKeys: Set<String>,
) {
    private val out = mutableListOf<ConfigViolation>()
    private val rawSchemas = root["work_item_schemas"] as? Map<*, *>
    private val rawTraits = root["traits"] as? Map<*, *>
    private val schemas = document.workItemSchemas.filterKeys { rawSchemas?.containsKey(it) == true }
    private val traits = document.traits.filterKeys { rawTraits?.containsKey(it) == true }
    private val resolver = TraitResolver(layers)

    // Every schema of this document as the gates resolve it: the real trait merge, so a server-layer trait counts.
    private val mergedAll = document.workItemSchemas.mapValues { (name, schema) -> resolver.mergeSchema(schema, emptyList(), name) }

    // Every seat visible to this document. A server trait's seats count only when this document does not declare a
    // trait of that name, and a server schema's only when it does not declare that key: a per-root entry replaces
    // the server one whole.
    private val visibleSeats: List<SeatDefinition> =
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
    private val hereTraitScope = "which no schema or trait here or in the server config declares"

    /** What one schema or one trait lends the shared seat and note checks (L1, L2, L7, L8, L9). */
    private class Subject(
        val name: String,
        val section: String,
        val seats: List<SeatDefinition>,
        val rawSeats: List<*>?,
        val notes: List<NoteSchemaEntry>,
        val rawNotes: List<*>?,
        /** Whether the seat-aware note checks run at all (the schema's merged seats, or the trait's own, are non-empty). */
        val seatAware: Boolean,
        /** The seats a note's `independent_of` and a seat's `after` must name. */
        val declared: List<SeatDefinition>,
        /** The scope phrase of the undeclared-name reasons. */
        val scope: String,
        /** Ends the "owns no note" reason. */
        val ownsNoNoteSuffix: String,
        val ownsNote: (SeatDefinition) -> Boolean,
        /** The reason a note draws a finding, or null. */
        val noteProblem: (NoteSchemaEntry) -> String?,
    )

    fun run(): List<ConfigViolation> {
        schemaSeatAndNoteChecks()
        seatDispatchCompleteness()
        traitSeatAndNoteChecks()
        traitDispatchOverrides()
        duplicateGuidance()
        shadowedTypesAndTraits()
        return out.sortedWith(compareBy({ it.path }, { it.reason }))
    }

    private fun unownedNoteLabel(
        note: NoteSchemaEntry,
        seat: String,
        scope: String,
    ): String =
        "note '${note.key}' (${note.role.name.lowercase()}) names seat '$seat', $scope for the ${note.role.name.lowercase()} phase; no seat owns it"

    private fun owns(
        seat: SeatDefinition,
        notes: List<NoteSchemaEntry>,
    ): Boolean = OwningSeat.keysOf(seat.name, notes, listOf(seat)).isNotEmpty()

    // A name in a note's `independent_of` or a seat's `after` that no declared seat carries, once per name.
    private fun <T> undeclaredNameChecks(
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

    private fun seatChecks(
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

    private fun noteSkillChecks(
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
                            arrayOf(*basePath, "notes", i.toString(), "skill", j.toString())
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

    /** The seat and note checks both subjects share, in one order: ownership, notes, `independent_of`, `after`, seat and note skills. */
    private fun subjectChecks(subject: Subject) {
        val base = arrayOf(subject.section, subject.name)
        subject.seats.forEachIndexed { i, seat ->
            if (!subject.ownsNote(seat)) {
                out.add(
                    ConfigViolation(
                        pointer(*base, "seats", i.toString()),
                        "seat '${seat.name}' (${seat.phase.name.lowercase()}) owns no ${seat.phase.name.lowercase()}-phase note in ${subject.ownsNoNoteSuffix}"
                    )
                )
            }
        }
        if (subject.seatAware) {
            subject.notes.forEachIndexed { i, note ->
                subject.noteProblem(note)?.let { out.add(ConfigViolation(pointer(*base, "notes", i.toString()), it)) }
            }
            undeclaredNameChecks(subject.notes, subject.rawNotes, base, "notes", "independent_of", {
                it.independentOf
            }, subject.declared) { note, seatName ->
                "note '${note.key}' is independent_of seat '$seatName', ${subject.scope}; the independence check skips it"
            }
            undeclaredNameChecks(
                subject.seats,
                subject.rawSeats,
                base,
                "seats",
                "after",
                { it.after },
                subject.declared
            ) { seat, seatName ->
                "seat '${seat.name}' lists '$seatName' under after, ${subject.scope}"
            }
        }
        seatChecks(subject.seats, subject.rawSeats, base)
        noteSkillChecks(subject.notes, subject.rawNotes, base)
    }

    // L1, L2, L7, L8, L9 over schemas.
    private fun schemaSeatAndNoteChecks() {
        schemas.forEach { (name, schema) ->
            val merged = mergedAll.getValue(name)
            val mergedRequired =
                merged.notes
                    .requiredEntries()
                    .map { it.key }
                    .toSet()
            val schemaScope = "which schema '$name' does not declare"
            val rawSchema = rawSchemas?.get(name) as? Map<*, *>
            subjectChecks(
                Subject(
                    name = name,
                    section = "work_item_schemas",
                    seats = schema.seats,
                    rawSeats = rawSchema?.get("seats") as? List<*>,
                    notes = schema.notes,
                    rawNotes = rawSchema?.get("notes") as? List<*>,
                    seatAware = merged.seats.isNotEmpty(),
                    declared = merged.seats,
                    scope = schemaScope,
                    ownsNoNoteSuffix = "schema '$name'",
                    ownsNote = { owns(it, merged.notes) },
                    noteProblem = { note ->
                        val label = note.seat
                        when {
                            // A note the merge makes required is the advisory's (validate), not a lint finding.
                            note.required || note.key in mergedRequired -> null
                            label == null ->
                                "optional note '${note.key}' has no seat although schema '$name' declares seats; no seat owns it"
                            OwningSeat.of(note, merged.seats) == null -> unownedNoteLabel(note, label, schemaScope)
                            else -> null
                        }
                    },
                ),
            )
        }
    }

    // A seat whose dispatch resolves without a model or an effort (decision 0024), per type: its type's default_traits
    // dispatch for the seat (seat override over phase profile), each field it leaves unset or clears taking the seat's.
    private fun seatDispatchCompleteness() {
        schemas.forEach { (name, schema) ->
            val merged = mergedAll.getValue(name)
            if (merged.seats.isEmpty()) return@forEach
            val defaultTraits = TraitResolver.order(emptyList(), schema.defaultTraits)
            val resolved = resolver.dispatchBySeat(defaultTraits, merged.seats, withSeatEntries = true)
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
                val supplier =
                    defaultTraits.takeUnless { own }?.firstOrNull { trait -> layers.traitSeats(trait).any { it.name == seat.name } }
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
    }

    // L1, L2, L7, L8, L9 over traits, then L6.
    private fun traitSeatAndNoteChecks() {
        traits.forEach { (name, notes) ->
            val seats = document.traitSeats[name].orEmpty()
            val listing = schemas.filter { name in it.value.defaultTraits }.map { mergedAll.getValue(it.key) }
            val rawTrait = rawTraits?.get(name) as? Map<*, *>
            subjectChecks(
                Subject(
                    name = name,
                    section = "traits",
                    seats = seats,
                    rawSeats = rawTrait?.get("seats") as? List<*>,
                    notes = notes,
                    rawNotes = rawTrait?.get("notes") as? List<*>,
                    seatAware = seats.isNotEmpty(),
                    declared = visibleSeats,
                    scope = hereTraitScope,
                    ownsNoNoteSuffix = "trait '$name' or in a schema here that lists it",
                    ownsNote = { owns(it, notes) || listing.any { schema -> owns(it, schema.notes) } },
                    noteProblem = { note ->
                        val label = note.seat
                        when {
                            label == null && !note.required ->
                                "optional note '${note.key}' has no seat although trait '$name' declares seats; no seat owns it"
                            label != null && (!note.required || listing.isEmpty()) && OwningSeat.of(note, visibleSeats) == null ->
                                unownedNoteLabel(note, label, hereTraitScope)
                            else -> null
                        }
                    },
                ),
            )
            if (document.traitDescriptors[name]?.appliesWhen.isNullOrBlank()) {
                out.add(ConfigViolation(pointer("traits", name), "trait '$name' has no applies_when; say when the trait should be applied"))
            }
        }
    }

    // Trait dispatch seat overrides: phase-strict, no orchestrator exception (TraitResolver applies one only to a seat
    // declared for that phase).
    private fun traitDispatchOverrides() {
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
    }

    private class Occurrence(
        val owner: String,
        val key: String,
        val path: String,
        val guidance: String,
    )

    // L3 duplicate guidance, in document order: every schema's notes, then every trait's notes.
    private fun duplicateGuidance() {
        val occurrences = mutableListOf<Occurrence>()

        fun collect(
            section: String,
            owner: String,
            notes: List<NoteSchemaEntry>,
        ) {
            notes.forEachIndexed { i, note ->
                val text = note.guidance?.trim().orEmpty()
                if (text.isNotEmpty()) {
                    occurrences.add(Occurrence(owner, note.key, pointer(section, owner, "notes", i.toString(), "guidance"), text))
                }
            }
        }
        schemas.forEach { (name, schema) -> collect("work_item_schemas", name, schema.notes) }
        traits.forEach { (name, notes) -> collect("traits", name, notes) }
        occurrences.groupBy { it.guidance }.values.filter { it.size > 1 }.forEach { group ->
            val first = group.first()
            val others = group.drop(1).joinToString(", ") { "${it.owner}/${it.key}" }
            out.add(ConfigViolation(first.path, "guidance of '${first.owner}/${first.key}' is identical to that of: $others"))
        }
    }

    // L4 shadowed type, then L5 shadowed trait.
    private fun shadowedTypesAndTraits() {
        val server = serverDocument ?: return
        shadowedTypes(server)
        shadowedTraits(server)
    }

    private fun shadowedTypes(server: ConfigDocument) {
        schemas.forEach { (name, schema) ->
            val serverSchema = server.workItemSchemas[name] ?: return@forEach
            val differs = mutableListOf<String>()
            if (schema.lifecycleMode != serverSchema.lifecycleMode) differs.add("lifecycle")
            if (schema.defaultTraits != serverSchema.defaultTraits) differs.add("default_traits")
            if (schema.seats != serverSchema.seats) differs.add("seats")
            if (schema.builds != serverSchema.builds) differs.add("builds")
            noteDiff(schema.notes, serverSchema.notes)?.let { differs.add(it) }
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
    }

    private fun shadowedTraits(server: ConfigDocument) {
        traits.forEach { (name, notes) ->
            if (name !in server.traits) return@forEach
            val differs = mutableListOf<String>()
            noteDiff(notes, server.traits[name].orEmpty())?.let { differs.add(it) }
            if (document.traitSeats[name].orEmpty() != server.traitSeats[name].orEmpty()) differs.add("seats")
            if (document.traitDispatch[name].orEmpty() != server.traitDispatch[name].orEmpty() ||
                document.traitDispatchBySeat[name].orEmpty() != server.traitDispatchBySeat[name].orEmpty()
            ) {
                differs.add("dispatch")
            }
            if (document.traitResources[name].orEmpty() != server.traitResources[name].orEmpty()) differs.add("resources")
            val mine = document.traitDescriptors[name]
            val theirs = server.traitDescriptors[name]
            if (mine?.description != theirs?.description) differs.add("description")
            if (mine?.appliesWhen != theirs?.appliesWhen) differs.add("applies_when")
            if (document.traitBuilds[name] != server.traitBuilds[name]) differs.add("builds")
            if (document.traitOrchestrator[name] != server.traitOrchestrator[name]) differs.add("orchestrator")
            if (document.traitSeatRules[name].orEmpty() != server.traitSeatRules[name].orEmpty()) differs.add("seat_rules")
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
}
