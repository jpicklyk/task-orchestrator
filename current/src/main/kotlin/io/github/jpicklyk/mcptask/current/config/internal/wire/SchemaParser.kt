package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.model.item.LifecycleMode
import io.github.jpicklyk.mcptask.current.model.schema.SeatDefinition
import io.github.jpicklyk.mcptask.current.model.schema.WorkItemSchema

/** Parses the `work_item_schemas:` block and the legacy `note_schemas:` form. */
internal object SchemaParser {
    /** Known keys on a `work_item_schemas.<name>:` map (A1a W3). */
    private val KNOWN_SCHEMA_LEVEL_KEYS = ConfigKeyCatalog.SCHEMA_LEVEL

    @Suppress("UNCHECKED_CAST")
    internal fun parseWorkItemSchemas(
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
                    NoteEntryParser.parseEntry(raw, schemaName, index, "$schemaPath/notes/$index", warnings)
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

            val seats = SeatParser.parseSeatEntries(schemaMap["seats"], "Schema '$schemaName'", "$schemaPath/seats", warnings)
            SeatParser.validateSeatScope("Schema '$schemaName'", seats, "$schemaPath/seats")

            val effectiveSeats = mutableListOf<SeatDefinition>()
            effectiveSeats.addAll(seats)
            // distinct(): a trait listed twice in default_traits contributes its seats once — resolve-time
            // mergeTraits de-dups the same way, so a repeat must not trip a false F2 duplicate-name fatal.
            for (trait in defaultTraits.distinct()) {
                traitSeatsMap[trait]?.let { effectiveSeats.addAll(it) }
            }
            if (effectiveSeats.size != seats.size) {
                SeatParser.validateSeatScope("Schema '$schemaName'", effectiveSeats, "$schemaPath/seats")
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
    internal fun parseLegacyNoteSchemas(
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
                    NoteEntryParser.parseEntry(raw, schemaName, index, ptr("note_schemas", schemaName, index), warnings)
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
}
