package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.config.RuleService
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.Trigger
import io.github.jpicklyk.mcptask.current.model.schema.DispatchProfile
import io.github.jpicklyk.mcptask.current.model.schema.SeatDefinition

/** Parses a `seats:` list (a schema's or a trait's), the `rules:` and `skills:` lists a seat and an orchestrator binding share, and the seat-scope checks that fail a load. */
internal object SeatParser {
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
     * Parses a `seats:` list (schema-level or trait-level) into [SeatDefinition]s. Malformed
     * entries warn-and-skip at their own granularity (A1a W4), never failing the whole section:
     * missing/blank `name`, invalid/missing `phase`, non-boolean `enters` (defaults to false),
     * non-list `after`/`reads_exclude` (default to empty), a non-boolean `writes` (treated as absent), a non-list `transitions` (treated as absent) or an element
     * of it that is not a user trigger other than `start` (dropped), and an unknown entry key.
     */
    @Suppress("UNCHECKED_CAST")
    internal fun parseSeatEntries(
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
     * [DispatchParser.VALID_DISPATCH_EFFORTS] is a soft finding at `<entry>/effort` and is unset. Unlike the phase profile, a seat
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
        if (effort != null && effort !in DispatchParser.VALID_DISPATCH_EFFORTS) {
            warnings.soft(
                "$entryPath/effort",
                "$subject has invalid 'effort' value '$effort' (valid: ${DispatchParser.VALID_DISPATCH_EFFORTS}); dropping"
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
    internal fun parseRuleKeyList(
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
    internal fun parseSkillNameList(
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
     * seats (see [SchemaParser.parseWorkItemSchemas]).
     *
     * F3 (reserved name) and F2 (duplicate name) are checked before F1 (duplicate `enters` per
     * phase), F5 (an entering seat declaring `complete` or `cancel` in `transitions`) and F4 (an
     * `after` cycle), in that order, so a config violating more than one rule fails with a
     * deterministic message.
     */
    internal fun validateSeatScope(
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
}
