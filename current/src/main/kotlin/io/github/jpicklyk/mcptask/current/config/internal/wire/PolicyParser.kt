package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.model.schema.IndependenceMode
import io.github.jpicklyk.mcptask.current.model.schema.IndependencePolicy

/** Parses the `note_limits:`, `independence:` and `status_labels:` blocks. */
internal object PolicyParser {
    /** Default `note_limits.mode` when unconfigured: accept notes over maxLength, just warn. */
    const val DEFAULT_NOTE_LIMITS_MODE = "warn"

    /** Recognized `note_limits.mode` values. */
    private val VALID_NOTE_LIMITS_MODES = setOf("warn", "reject")

    /** Known keys on a top-level `independence:` map (A2). */
    private val KNOWN_INDEPENDENCE_KEYS = ConfigKeyCatalog.INDEPENDENCE

    /**
     * Parses the top-level `note_limits.mode` key, defaulting to [DEFAULT_NOTE_LIMITS_MODE]
     * ("warn") when the block is absent or the value is not one of [VALID_NOTE_LIMITS_MODES].
     * An invalid (non-empty, unrecognized) value is recorded as a load warning.
     */
    @Suppress("UNCHECKED_CAST")
    internal fun parseNoteLimitsMode(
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
    internal fun parseIndependencePolicy(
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

    /**
     * Parses the top-level `status_labels` key into a trigger→label map: each value is coerced to a string via `toString()` (YAML
     * `null` survives as a Kotlin `null`, meaning "explicitly no label for this trigger").
     *
     * Returns null when the document has no `status_labels` key at all (see [ConfigDocument.statusLabels]
     * for what callers do with that distinction), or when the key is present but not a map (a
     * malformed section is treated the same as "absent", with a warning).
     */
    @Suppress("UNCHECKED_CAST")
    internal fun parseStatusLabels(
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
