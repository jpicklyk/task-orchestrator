package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.model.lease.ResourceDefinition
import io.github.jpicklyk.mcptask.current.model.lease.ResourceMode
import io.github.jpicklyk.mcptask.current.model.lease.ResourceRequirement

/** Parses the top-level `resources:` registry and the per-trait `resources:` lists. */
internal object ResourceParser {
    /** Resource keys (`traits.<name>.resources[].key` / top-level `resources:` keys) must match this shape. */
    private val RESOURCE_KEY_REGEX = Regex("^[a-z0-9][a-z0-9\\-_./]*$")

    /** Max length for a resource key — see [RESOURCE_KEY_REGEX]. */
    private const val RESOURCE_KEY_MAX_LENGTH = 128

    /** Fallback TTL (seconds) for a resource with no registry entry and no per-requirement override. */
    const val DEFAULT_RESOURCE_TTL_SECONDS = 3600

    /** Valid inclusive bounds for [ResourceDefinition.defaultTtlSeconds]. */
    private const val MIN_RESOURCE_TTL_SECONDS = 1

    private const val MAX_RESOURCE_TTL_SECONDS = 86400

    /** A resource key declared by at least this many traits triggers a fan-out warning. */
    private const val RESOURCE_FANOUT_WARNING_THRESHOLD = 3

    /** Recognized `traits.<name>.resources[].mode` values, matched case-insensitively. */
    private val VALID_RESOURCE_MODES =
        mapOf(
            "exclusive" to ResourceMode.EXCLUSIVE,
            "advisory" to ResourceMode.ADVISORY,
        )

    /**
     * Budget-related keys reserved for future use. If present on a `resources:` entry (registry or
     * per-trait), they are parsed-and-warned but never stored — see [warnReservedBudgetKeys].
     */
    private val RESERVED_BUDGET_KEYS = setOf("budgetLimit", "budgetWindowSeconds")

    /**
     * Parses the top-level `resources:` registry into a key→[ResourceDefinition] map. A malformed
     * section (present but not a map) is warned-and-ignored, matching every other top-level-section
     * parse in this object — never fails the whole config load. Individual malformed/invalid
     * entries are warned-and-skipped the same way: the rest of the registry still loads.
     */
    @Suppress("UNCHECKED_CAST")
    internal fun parseResourceRegistry(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): Map<String, ResourceDefinition> {
        val raw = root["resources"] ?: return emptyMap()
        val rawMap =
            raw as? Map<String, Any> ?: run {
                warnings.soft(ptr("resources"), "Top-level 'resources' section is not a map; ignoring")
                return emptyMap()
            }

        val registry = mutableMapOf<String, ResourceDefinition>()
        for ((key, rawValue) in rawMap) {
            val entryPath = ptr("resources", key)
            if (!isValidResourceKey(key)) {
                warnings.soft(
                    entryPath,
                    "Resource registry key '$key' is invalid (must match '${RESOURCE_KEY_REGEX.pattern}', " +
                        "max $RESOURCE_KEY_MAX_LENGTH chars); skipping"
                )
                continue
            }

            val entryMap = rawValue as? Map<String, Any>
            if (entryMap == null) {
                warnings.soft(entryPath, "Resource registry entry '$key' is not a map; skipping")
                continue
            }

            warnReservedBudgetKeys(entryMap, "Resource registry entry '$key'", entryPath, warnings)

            val description = entryMap["description"] as? String ?: ""

            val maxHoldersRaw = entryMap["maxHolders"]
            val maxHolders =
                when (maxHoldersRaw) {
                    null -> 1
                    is Number -> maxHoldersRaw.toInt()
                    else -> {
                        warnings.soft(
                            "$entryPath/maxHolders",
                            "Resource registry entry '$key' has non-numeric 'maxHolders' value '$maxHoldersRaw'; defaulting to 1"
                        )
                        1
                    }
                }
            if (maxHolders > 1) {
                warnings.soft("$entryPath/maxHolders", "Resource registry entry '$key': maxHolders > 1 not yet supported; skipping entry")
                continue
            }
            if (maxHolders < 1) {
                warnings.soft(
                    "$entryPath/maxHolders",
                    "Resource registry entry '$key' has maxHolders '$maxHolders' below 1; defaulting to 1"
                )
            }

            val ttlRaw = entryMap["defaultTtlSeconds"]
            val defaultTtlSeconds =
                when (ttlRaw) {
                    null -> DEFAULT_RESOURCE_TTL_SECONDS
                    is Number -> {
                        val ttl = ttlRaw.toInt()
                        if (ttl in MIN_RESOURCE_TTL_SECONDS..MAX_RESOURCE_TTL_SECONDS) {
                            ttl
                        } else {
                            warnings.soft(
                                "$entryPath/defaultTtlSeconds",
                                "Resource registry entry '$key' has defaultTtlSeconds '$ttl' out of bounds " +
                                    "($MIN_RESOURCE_TTL_SECONDS..$MAX_RESOURCE_TTL_SECONDS); defaulting to ${DEFAULT_RESOURCE_TTL_SECONDS}s"
                            )
                            DEFAULT_RESOURCE_TTL_SECONDS
                        }
                    }
                    else -> {
                        warnings.soft(
                            "$entryPath/defaultTtlSeconds",
                            "Resource registry entry '$key' has non-numeric 'defaultTtlSeconds' value '$ttlRaw'; " +
                                "defaulting to ${DEFAULT_RESOURCE_TTL_SECONDS}s"
                        )
                        DEFAULT_RESOURCE_TTL_SECONDS
                    }
                }

            registry[key] =
                ResourceDefinition(
                    key = key,
                    description = description,
                    defaultTtlSeconds = defaultTtlSeconds,
                    maxHolders = maxHolders.coerceAtLeast(1)
                )
        }
        return registry
    }

    /**
     * Parses per-trait `resources:` lists into a trait-name→[ResourceRequirement] map (traits with
     * no `resources:` key are absent from the result, not mapped to an empty list), then emits two
     * cross-trait warnings against the already-parsed [registry]:
     *  - a requirement referencing a key absent from [registry] ("undeclared resource") — warned but
     *    still honored with built-in defaults, never dropped. This is a deferred finding reported only
     *    by the MIGRATION parse; a strict push or boot import rejects the undeclared key via
     *    `ConfigValidator` instead;
     *  - a resource key declared by [RESOURCE_FANOUT_WARNING_THRESHOLD] or more traits ("fan-out").
     */
    @Suppress("UNCHECKED_CAST")
    internal fun parseTraitResources(
        root: Map<String, Any>,
        registry: Map<String, ResourceDefinition>,
        warnings: ParseFindings
    ): Map<String, List<ResourceRequirement>> {
        val traitsRaw = root["traits"] as? Map<String, Any> ?: return emptyMap()

        val result = mutableMapOf<String, List<ResourceRequirement>>()
        val keyCounts = mutableMapOf<String, Int>()

        for ((traitName, rawValue) in traitsRaw) {
            val rawMap = rawValue as? Map<String, Any> ?: continue
            val resourcesRaw = rawMap["resources"] ?: continue

            val requirements = parseResourceRequirementList(resourcesRaw, traitName, warnings)
            if (requirements.isEmpty()) continue

            result[traitName] = requirements
            for (req in requirements) {
                keyCounts[req.key] = (keyCounts[req.key] ?: 0) + 1
                if (req.key !in registry) {
                    // Deferred: the strict validator checks the key against the SERVER registry, not this document's.
                    warnings.deferred(
                        ptr("traits", traitName, "resources"),
                        "Trait '$traitName' references undeclared resource '${req.key}'; enforcing with defaults " +
                            "(ttl ${DEFAULT_RESOURCE_TTL_SECONDS}s)"
                    )
                }
            }
        }

        keyCounts
            .filterValues { it >= RESOURCE_FANOUT_WARNING_THRESHOLD }
            .forEach { (key, count) ->
                warnings.advisory(ptr("traits"), "Resource '$key' is declared by $count traits (fan-out); contention is likely")
            }

        return result
    }

    /**
     * Parses a single trait's `resources:` value, which must be a list. Supports both short form
     * (bare key strings, coerced to [ResourceMode.EXCLUSIVE] with no ttl override) and long form
     * (maps with `key`, optional `mode` — case-insensitive, unknown values warn and fall back to
     * EXCLUSIVE — and optional `ttlSeconds`). A non-list value or an unrecognized list-element shape
     * is warned-and-skipped at that granularity (element or whole section), never fatal.
     */
    @Suppress("UNCHECKED_CAST")
    private fun parseResourceRequirementList(
        resourcesRaw: Any,
        traitName: String,
        warnings: ParseFindings
    ): List<ResourceRequirement> {
        val resourcesPath = ptr("traits", traitName, "resources")
        val list =
            resourcesRaw as? List<Any?> ?: run {
                warnings.soft(resourcesPath, "Trait '$traitName' has a malformed 'resources' section (expected a list); skipping")
                return emptyList()
            }

        val result = mutableListOf<ResourceRequirement>()
        for ((index, rawEntry) in list.withIndex()) {
            val entryPath = "$resourcesPath/$index"
            when (rawEntry) {
                is String -> {
                    if (!isValidResourceKey(rawEntry)) {
                        warnings.soft(entryPath, "Trait '$traitName' resources[$index] has invalid key '$rawEntry'; skipping")
                        continue
                    }
                    result.add(ResourceRequirement(key = rawEntry))
                }

                is Map<*, *> -> {
                    val entryMap = rawEntry as Map<String, Any>
                    val key = entryMap["key"] as? String
                    if (key == null) {
                        warnings.soft(entryPath, "Trait '$traitName' resources[$index] is missing required field 'key'; skipping")
                        continue
                    }
                    if (!isValidResourceKey(key)) {
                        warnings.soft("$entryPath/key", "Trait '$traitName' resources[$index] has invalid key '$key'; skipping")
                        continue
                    }

                    warnReservedBudgetKeys(entryMap, "Trait '$traitName' resources[$index] (key='$key')", entryPath, warnings)

                    val modeRaw = entryMap["mode"] as? String
                    val mode =
                        if (modeRaw == null) {
                            ResourceMode.EXCLUSIVE
                        } else {
                            VALID_RESOURCE_MODES[modeRaw.lowercase()] ?: run {
                                warnings.soft(
                                    "$entryPath/mode",
                                    "Trait '$traitName' resources[$index] (key='$key') has unknown mode '$modeRaw'; " +
                                        "defaulting to exclusive"
                                )
                                ResourceMode.EXCLUSIVE
                            }
                        }

                    val ttlRaw = entryMap["ttlSeconds"]
                    val ttlSeconds =
                        when (ttlRaw) {
                            null -> null
                            is Number -> ttlRaw.toInt()
                            else -> {
                                warnings.soft(
                                    "$entryPath/ttlSeconds",
                                    "Trait '$traitName' resources[$index] (key='$key') has non-numeric 'ttlSeconds' " +
                                        "value '$ttlRaw'; ignoring"
                                )
                                null
                            }
                        }

                    result.add(ResourceRequirement(key = key, mode = mode, ttlSeconds = ttlSeconds))
                }

                else -> {
                    warnings.soft(entryPath, "Trait '$traitName' resources[$index] is neither a string nor a map; skipping")
                }
            }
        }
        return result
    }

    private fun isValidResourceKey(key: String): Boolean = key.length in 1..RESOURCE_KEY_MAX_LENGTH && RESOURCE_KEY_REGEX.matches(key)

    /**
     * Warns (without storing) when [entryMap] contains any of [RESERVED_BUDGET_KEYS] — these fields
     * are reserved for a future budget-enforcement feature and are intentionally not modeled by
     * [ResourceDefinition]/[ResourceRequirement] yet.
     */
    private fun warnReservedBudgetKeys(
        entryMap: Map<String, Any>,
        context: String,
        entryPath: String,
        warnings: ParseFindings
    ) {
        for (budgetKey in RESERVED_BUDGET_KEYS) {
            if (entryMap.containsKey(budgetKey)) {
                warnings.soft("$entryPath/$budgetKey", "$context uses '$budgetKey', which is reserved for future use; ignoring")
            }
        }
    }
}
