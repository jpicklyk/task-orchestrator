package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequest
import io.github.jpicklyk.mcptask.current.model.schema.LaneOutput
import io.github.jpicklyk.mcptask.current.model.schema.NotePurpose
import io.github.jpicklyk.mcptask.current.model.schema.ReviewLane
import io.github.jpicklyk.mcptask.current.model.schema.SatisfiedBy
import io.github.jpicklyk.mcptask.current.model.schema.SkillMode

/** Parses one `notes:` entry of a schema or trait and its fields (`lane`, `skill`, `purpose`, `satisfied_by`, `skill_mode`). */
internal object NoteEntryParser {
    /** Known keys on a note-schema entry map (A1a W1; `seat`/`independent_of` are new). */
    private val KNOWN_NOTE_ENTRY_KEYS = ConfigKeyCatalog.NOTE_ENTRY

    internal fun parseEntry(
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
}
