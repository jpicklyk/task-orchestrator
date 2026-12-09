package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.config.OrchestratorBinding

/** Parses the `orchestrator:` binding block at the config root and under a trait. */
internal object OrchestratorParser {
    /**
     * An `orchestrator:` block (`rules`, `skills`) at the config root or under a trait. A non-map block is a soft finding
     * and null; an unknown key is a soft finding; each list follows the seat semantics (absent null, `[]` none).
     */
    internal fun parseOrchestratorBinding(
        raw: Any?,
        subject: String,
        path: String,
        warnings: ParseFindings
    ): OrchestratorBinding? {
        val map =
            raw as? Map<*, *> ?: run {
                warnings.soft(path, "$subject block must be a mapping; ignoring")
                return null
            }
        for (key in map.keys) {
            if (key.toString() !in ConfigKeyCatalog.ORCHESTRATOR_BINDING) {
                warnings.soft("$path/${ConfigValidator.escape(key.toString())}", "$subject block has unknown key '$key'; ignoring")
            }
        }
        val rules = SeatParser.parseRuleKeyList(map, subject, path, warnings)
        val skills = SeatParser.parseSkillNameList(map, subject, path, warnings)
        return OrchestratorBinding(rules = rules, skills = skills)
    }

    /** Each trait's `orchestrator:` block; a trait that does not declare one is absent from the result. */
    @Suppress("UNCHECKED_CAST") // SnakeYAML mapping nodes are untyped String-keyed maps; erasure leaves the cast unchecked
    internal fun parseTraitOrchestrator(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): Map<String, OrchestratorBinding> {
        val traitsRaw = root["traits"] as? Map<String, Any> ?: return emptyMap()
        val result = mutableMapOf<String, OrchestratorBinding>()
        for ((traitName, rawValue) in traitsRaw) {
            val rawMap = rawValue as? Map<String, Any?> ?: continue
            if (!rawMap.containsKey("orchestrator")) continue
            parseOrchestratorBinding(
                rawMap["orchestrator"],
                "Trait '$traitName' orchestrator",
                ptr("traits", traitName, "orchestrator"),
                warnings
            )?.let { result[traitName] = it }
        }
        return result
    }
}
