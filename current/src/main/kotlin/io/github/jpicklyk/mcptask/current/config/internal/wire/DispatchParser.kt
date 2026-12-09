package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.run.SeatDispatchOverride
import io.github.jpicklyk.mcptask.current.model.schema.DispatchProfile

/** Parses a trait's `dispatch:` block: phase profiles and per-seat overrides. */
internal object DispatchParser {
    /**
     * Recognized `traits.<name>.dispatch.<phase>.effort` values, matched case-SENSITIVELY —
     * unlike the case-insensitive resource `mode`, `"HIGH"` is invalid (dropped with a warning), only exact
     * lowercase matches.
     */
    internal val VALID_DISPATCH_EFFORTS = setOf("low", "medium", "high", "xhigh", "max")

    /** Recognized fields on a `traits.<name>.dispatch.<phase>:` profile map. */
    private val VALID_DISPATCH_FIELDS = ConfigKeyCatalog.DISPATCH_PROFILE

    /**
     * Recognized keys on a `dispatch.<phase>:` map, INCLUDING `seats` (A1a) — used only for the
     * unknown-field warning; [VALID_DISPATCH_FIELDS] (which does not include `seats`) still governs
     * what [parseDispatchProfile] reads into a phase-level [DispatchProfile].
     */
    private val VALID_DISPATCH_PHASE_KEYS = ConfigKeyCatalog.DISPATCH_PHASE

    /**
     * Parses per-trait `dispatch:` maps into BOTH the by-role profile map (unchanged behavior) and
     * the new by-seat override map (A1a, `dispatch.<phase>.seats:`), sharing one pass over the
     * phase entries so both shapes see identical phase/role validation. A trait with no `dispatch:`
     * key is absent from BOTH result maps entirely, mirroring [ResourceParser.parseTraitResources]. See
     * [ConfigDocument.traitDispatch] / [ConfigDocument.traitDispatchBySeat] for the "absent, not
     * empty" convention this preserves.
     */
    @Suppress("UNCHECKED_CAST")
    internal fun parseTraitDispatchAndBySeat(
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
}
