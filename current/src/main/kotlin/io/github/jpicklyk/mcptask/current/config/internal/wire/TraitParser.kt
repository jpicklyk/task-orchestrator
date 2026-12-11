package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.config.TraitDescriptor
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.schema.SeatDefinition

/** Parses a trait's own keys: notes, descriptor, `builds` and seats. */
internal object TraitParser {
    /** Known keys on a `traits.<name>:` map (A1a W3). */
    private val KNOWN_TRAIT_LEVEL_KEYS = ConfigKeyCatalog.TRAIT_LEVEL

    @Suppress("UNCHECKED_CAST")
    internal fun parseTraits(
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
                    NoteEntryParser.parseEntry(raw, "trait:$traitName", index, "$traitPath/notes/$index", warnings)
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
    internal fun parseTraitDescriptors(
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
    internal fun parseTraitBuilds(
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
     * mirroring [ResourceParser.parseTraitResources]/[DispatchParser.parseTraitDispatchAndBySeat] — see [ConfigDocument.traitSeats].
     * Each trait's own seats list is validated standalone (F1-F4); the cross-check against a
     * schema's own seats (for schemas naming this trait in `default_traits`, in the SAME document)
     * happens separately in [SchemaParser.parseWorkItemSchemas].
     */
    @Suppress("UNCHECKED_CAST")
    internal fun parseTraitSeatsMap(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): Map<String, List<SeatDefinition>> {
        val traitsRaw = root["traits"] as? Map<String, Any> ?: return emptyMap()
        val result = mutableMapOf<String, List<SeatDefinition>>()
        for ((traitName, rawValue) in traitsRaw) {
            val rawMap = rawValue as? Map<String, Any> ?: continue
            if (!rawMap.containsKey("seats")) continue
            val seatsPath = ptr("traits", traitName, "seats")
            val seats = SeatParser.parseSeatEntries(rawMap["seats"], "Trait '$traitName'", seatsPath, warnings)
            SeatParser.validateSeatScope("Trait '$traitName'", seats, seatsPath)
            result[traitName] = seats
        }
        return result
    }

    /**
     * Parses each trait's optional `seat_rules:` into a trait-name to (seat name to rule keys) map: the rules the trait adds
     * to a seat it does not declare itself. A trait without the key is absent from the result. A non-mapping value is a
     * soft finding at the key and is ignored. A reserved seat name (`orchestrator`, `director`, `unowned`) is a soft
     * finding at its own pointer and is ignored. Each seat's list parses as a seat's `rules:` list does
     * ([SeatParser.parseRuleKeyList]); a seat whose value is not a list is a finding and absent.
     */
    @Suppress("UNCHECKED_CAST") // SnakeYAML mapping nodes are untyped String-keyed maps; erasure leaves the cast unchecked
    internal fun parseTraitSeatRules(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): Map<String, Map<String, List<String>>> {
        val traitsRaw = root["traits"] as? Map<String, Any> ?: return emptyMap()
        val result = mutableMapOf<String, Map<String, List<String>>>()
        for ((traitName, rawValue) in traitsRaw) {
            val rawMap = rawValue as? Map<String, Any?> ?: continue
            if (!rawMap.containsKey("seat_rules")) continue
            val path = ptr("traits", traitName, "seat_rules")
            val subject = "Trait '$traitName' seat_rules"
            val seatsRaw = rawMap["seat_rules"] as? Map<String, Any?>
            if (seatsRaw == null) {
                warnings.soft(path, "$subject must be a mapping of seat name to rule keys; ignoring")
                continue
            }
            val bySeat = LinkedHashMap<String, List<String>>()
            for (seatName in seatsRaw.keys) {
                val seatPath = "$path/$seatName"
                when (seatName) {
                    SeatParser.RESERVED_ORCHESTRATOR_NAME ->
                        warnings.soft(
                            seatPath,
                            "$subject names '$seatName', which a trait binds through its own 'orchestrator:' block; ignoring"
                        )
                    SeatParser.DIRECTOR_RESERVED_SEAT_NAME, SeatParser.UNOWNED_RESERVED_SEAT_NAME ->
                        warnings.soft(seatPath, "$subject names the reserved seat name '$seatName', which holds no rules; ignoring")
                    else ->
                        SeatParser
                            .parseRuleKeyList(seatsRaw, "$subject (seat '$seatName')", path, warnings, seatName)
                            ?.let { bySeat[seatName] = it }
                }
            }
            result[traitName] = bySeat
        }
        return result
    }
}
