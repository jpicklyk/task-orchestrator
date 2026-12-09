package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.DecisionClassConfig
import io.github.jpicklyk.mcptask.current.config.RuleService
import io.github.jpicklyk.mcptask.current.config.RunStep
import io.github.jpicklyk.mcptask.current.config.RunsConfig
import io.github.jpicklyk.mcptask.current.model.error.ConfigViolation
import io.github.jpicklyk.mcptask.current.model.run.DecisionAutonomy
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequest
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestAnswerers
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestSeverity
import io.github.jpicklyk.mcptask.current.model.run.RunBudget

/**
 * Parses the `runs:`, `decision_classes:` and `run_steps:` blocks. It owns their value rules: a bad value is one soft
 * finding at its own pointer, and the field falls back like an absent one.
 */
internal object RunBlockParser {
    /**
     * The 4.0.0 `runs.budgets` keys: never applied since 4.0.1, and no longer known keys in 5.0. Each gets the finding
     * [removedRunBudgetKeyReason] instead of the generic unknown-key one.
     */
    private val REMOVED_RUN_BUDGET_KEYS = setOf("tokens", "cost_usd")

    /** The finding a removed `runs.budgets` [key] gets: it says the key is gone and names the ceilings that remain. */
    private fun removedRunBudgetKeyReason(key: String): String =
        "runs.budgets.$key was removed in 5.0 (run token and cost budgets stopped applying in 4.0.1); delete it. " +
            "The run ceilings are runs.budgets.attempts_per_seat and runs.budgets.max_active_seats; ignoring"

    /** The `runs.budgets` ceilings that are checked: both are integers. */
    private val RUN_INTEGER_CEILINGS = listOf("attempts_per_seat", "max_active_seats")

    /**
     * The value rules of the top-level `runs:` block [raw]: it is a mapping; `stall_after` is an integer greater
     * than 0; `budgets` is a mapping whose ceilings are each greater than 0 (`attempts_per_seat` and
     * `max_active_seats`, integers). Unknown keys are not reported here ([parseRunsConfig]
     * reports them). Each violation becomes a soft finding, so a strict validation lists it once.
     */
    private fun runsValueViolations(raw: Any?): List<ConfigViolation> {
        val runs = raw as? Map<*, *> ?: return listOf(ConfigViolation(ptr("runs"), "runs must be a mapping"))
        val out = mutableListOf<ConfigViolation>()
        if (runs.containsKey("stall_after") && !isPositiveInteger(runs["stall_after"], Int.MAX_VALUE.toLong())) {
            out.add(ConfigViolation(ptr("runs", "stall_after"), "stall_after must be an integer greater than 0 (seconds)"))
        }
        if (runs.containsKey("budgets")) {
            val budgets = runs["budgets"] as? Map<*, *>
            if (budgets == null) {
                out.add(ConfigViolation(ptr("runs", "budgets"), "budgets must be a mapping"))
            } else {
                for (key in RUN_INTEGER_CEILINGS) {
                    if (!budgets.containsKey(key)) continue
                    if (!isPositiveInteger(budgets[key], Int.MAX_VALUE.toLong())) {
                        out.add(ConfigViolation(ptr("runs", "budgets", key), "$key must be an integer greater than 0"))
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
     * of a root, so a shell string in it would run on all of them. Other unknown keys are not reported here
     * ([parseRunSteps] reports them). Each violation becomes a soft finding, so a strict validation lists it once.
     */
    private fun runStepsValueViolations(raw: Any?): List<ConfigViolation> {
        val entries = raw as? List<*> ?: return listOf(ConfigViolation(ptr("run_steps"), "run_steps must be a list"))
        val out = mutableListOf<ConfigViolation>()
        val seen = mutableSetOf<String>()
        entries.forEachIndexed { index, rawEntry ->
            fun refuse(
                reason: String,
                vararg field: String,
            ) {
                out.add(ConfigViolation(ptr("run_steps", index.toString(), *field), reason))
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
    private val DECISION_NEVER_ANY_ACTOR = setOf("attempt-cap")

    /**
     * The value rules of the top-level `decision_classes:` block [raw] (allowed in either scope): it is a mapping of
     * class names (`^[a-z][a-z0-9_-]{0,63}$`) to mappings; `answerers` is human-only, director-or-human or any-actor,
     * and never any-actor for `attempt-cap`; `severity` is high, normal or low; `expires_after` is an integer greater
     * than 0 (seconds); `on_expiry` is escalate; `freeform` is a boolean; `autonomy` is answer or ask, and never answer
     * for a human-only class. Unknown keys are not reported here ([parseDecisionClasses] reports them). Each violation
     * becomes a soft finding, so a strict validation lists it once.
     */
    private fun decisionClassesValueViolations(raw: Any?): List<ConfigViolation> {
        val classes =
            raw as? Map<*, *>
                ?: return listOf(ConfigViolation(ptr("decision_classes"), "decision_classes must be a mapping"))
        val out = mutableListOf<ConfigViolation>()
        for ((rawName, rawEntry) in classes) {
            val name = rawName.toString()
            if (!DecisionRequest.CLASS_NAME.matches(name)) {
                out.add(
                    ConfigViolation(
                        ptr("decision_classes", name),
                        "a decision class name must match ${DecisionRequest.CLASS_NAME.pattern}"
                    )
                )
                continue
            }
            val entry = rawEntry as? Map<*, *>
            if (entry == null) {
                out.add(ConfigViolation(ptr("decision_classes", name), "a decision class must be a mapping"))
                continue
            }
            if (entry.containsKey("answerers")) {
                val answerers = entry["answerers"]
                if (answerers !is String || answerers !in DECISION_ANSWERERS) {
                    out.add(
                        ConfigViolation(
                            ptr("decision_classes", name, "answerers"),
                            "answerers must be one of: ${DECISION_ANSWERERS.joinToString(", ")}"
                        )
                    )
                } else if (answerers == "any-actor" && name in DECISION_NEVER_ANY_ACTOR) {
                    out.add(
                        ConfigViolation(
                            ptr("decision_classes", name, "answerers"),
                            "cannot be lowered below director-or-human"
                        )
                    )
                }
            }
            if (entry.containsKey("severity") && entry["severity"] !in DECISION_SEVERITIES) {
                out.add(
                    ConfigViolation(
                        ptr("decision_classes", name, "severity"),
                        "severity must be one of: ${DECISION_SEVERITIES.joinToString(", ")}"
                    )
                )
            }
            if (entry.containsKey("expires_after") && !isPositiveInteger(entry["expires_after"], Int.MAX_VALUE.toLong())) {
                out.add(
                    ConfigViolation(
                        ptr("decision_classes", name, "expires_after"),
                        "expires_after must be an integer greater than 0 (seconds)"
                    )
                )
            }
            if (entry.containsKey("on_expiry") && entry["on_expiry"] !in DECISION_ON_EXPIRY) {
                out.add(ConfigViolation(ptr("decision_classes", name, "on_expiry"), "on_expiry must be escalate"))
            }
            if (entry.containsKey("freeform") && entry["freeform"] !is Boolean) {
                out.add(ConfigViolation(ptr("decision_classes", name, "freeform"), "freeform must be true or false"))
            }
            if (entry.containsKey("autonomy")) {
                val autonomy = entry["autonomy"]
                if (autonomy !is String || autonomy !in DECISION_AUTONOMY) {
                    out.add(
                        ConfigViolation(
                            ptr("decision_classes", name, "autonomy"),
                            "autonomy must be one of: ${DECISION_AUTONOMY.joinToString(", ")}"
                        )
                    )
                } else if (autonomy == "answer" && entry["answerers"] == "human-only") {
                    out.add(
                        ConfigViolation(ptr("decision_classes", name, "autonomy"), "a human-only class is always ask")
                    )
                }
            }
        }
        return out
    }

    /** True when [value] is a whole number in `1..max` (a YAML integer: Int, Long or BigInteger). */
    private fun isPositiveInteger(
        value: Any?,
        max: Long
    ): Boolean =
        when (value) {
            is Int, is Long, is Short, is Byte -> (value as Number).toLong() in 1..max
            is java.math.BigInteger -> value.signum() > 0 && value.bitLength() < 64 && value.toLong() <= max
            else -> false
        }

    /**
     * Parses the top-level `runs:` block into a [RunsConfig], or null when the key is absent. Every invalid value
     * ([runsValueViolations]) and every unknown key is a soft finding and is
     * left out, so a field that does not parse falls through to the next layer like an absent one. The removed
     * `runs.budgets.tokens` and `cost_usd` keys are unknown keys whose finding says they were removed
     * ([REMOVED_RUN_BUDGET_KEYS]). A block whose fields all fail still yields a (field-less) [RunsConfig].
     */
    internal fun parseRunsConfig(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): RunsConfig? {
        if (!root.containsKey("runs")) return null
        val violations = runsValueViolations(root["runs"])
        violations.forEach { warnings.soft(it.path, it.reason) }
        val bad = violations.mapTo(HashSet()) { it.path }
        val runs = root["runs"] as? Map<*, *> ?: return RunsConfig()

        for (key in runs.keys) {
            if (key.toString() !in ConfigKeyCatalog.RUNS) {
                warnings.soft(ptr("runs", key.toString()), "Unknown key 'runs.$key'; ignoring")
            }
        }
        val stallAfter =
            if (runs.containsKey("stall_after") && ptr("runs", "stall_after") !in bad) (runs["stall_after"] as Number).toInt() else null

        val budgetsRaw = runs["budgets"] as? Map<*, *>
        val budgets =
            if (budgetsRaw == null) {
                null
            } else {
                for (key in budgetsRaw.keys) {
                    val name = key.toString()
                    when {
                        name in REMOVED_RUN_BUDGET_KEYS ->
                            warnings.soft(ptr("runs", "budgets", name), removedRunBudgetKeyReason(name))
                        name !in ConfigKeyCatalog.RUN_BUDGETS ->
                            warnings.soft(ptr("runs", "budgets", name), "Unknown key 'runs.budgets.$key'; ignoring")
                    }
                }

                fun valid(key: String): Any? =
                    if (budgetsRaw.containsKey(key) &&
                        ptr("runs", "budgets", key) !in bad
                    ) {
                        budgetsRaw[key]
                    } else {
                        null
                    }
                RunBudget(
                    attemptsPerSeat = (valid("attempts_per_seat") as? Number)?.toInt(),
                    maxActiveSeats = (valid("max_active_seats") as? Number)?.toInt(),
                ).takeUnless { it.isUnlimited }
            }
        return RunsConfig(stallAfterSeconds = stallAfter, budgets = budgets)
    }

    /**
     * Parses the top-level `decision_classes:` block into class configs by name, or null when the key is absent. Every
     * invalid value ([decisionClassesValueViolations]) and every unknown key is
     * a soft finding and is left out: an invalid field falls back to the built-in or default value like an absent one,
     * and an entry with an invalid name or that is not a mapping is left out whole. `expires_after` is in seconds.
     */
    internal fun parseDecisionClasses(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): Map<String, DecisionClassConfig>? {
        if (!root.containsKey("decision_classes")) return null
        val violations = decisionClassesValueViolations(root["decision_classes"])
        violations.forEach { warnings.soft(it.path, it.reason) }
        val bad = violations.mapTo(HashSet()) { it.path }
        val classes = root["decision_classes"] as? Map<*, *> ?: return emptyMap()

        val out = LinkedHashMap<String, DecisionClassConfig>()
        for ((rawName, rawEntry) in classes) {
            val name = rawName.toString()
            if (ptr("decision_classes", name) in bad) continue
            val entry = rawEntry as? Map<*, *> ?: continue
            for (key in entry.keys) {
                if (key.toString() !in ConfigKeyCatalog.DECISION_CLASS) {
                    warnings.soft(ptr("decision_classes", name, key.toString()), "Unknown key 'decision_classes.$name.$key'; ignoring")
                }
            }

            fun valid(key: String): Any? = if (entry.containsKey(key) && ptr("decision_classes", name, key) !in bad) entry[key] else null
            out[name] =
                DecisionClassConfig(
                    answerers = (valid("answerers") as? String)?.let { DecisionRequestAnswerers.fromWire(it) },
                    severity = (valid("severity") as? String)?.let { DecisionRequestSeverity.fromWire(it) },
                    expiresAfterSeconds = (valid("expires_after") as? Number)?.toLong(),
                    onExpiry = valid("on_expiry") as? String,
                    freeform = valid("freeform") as? Boolean,
                    autonomy = (valid("autonomy") as? String)?.let { DecisionAutonomy.fromWire(it) },
                )
        }
        return out
    }

    /**
     * Parses the top-level `run_steps:` list, or null when the key is absent or its value is not a list. Every invalid
     * value ([runStepsValueViolations]) and every unknown key is a soft finding.
     * An entry with an invalid value is left out whole (keeping it without, say, its `applies_to` would widen it); an
     * unknown key, `command` included, is ignored and the entry kept.
     */
    internal fun parseRunSteps(
        root: Map<String, Any>,
        warnings: ParseFindings
    ): List<RunStep>? {
        if (!root.containsKey("run_steps")) return null
        val violations = runStepsValueViolations(root["run_steps"])
        violations.forEach { warnings.soft(it.path, it.reason) }
        val bad = violations.mapTo(HashSet()) { it.path }
        val entries = root["run_steps"] as? List<*> ?: return null

        return entries.mapIndexedNotNull { index, raw ->
            val entry = raw as? Map<*, *> ?: return@mapIndexedNotNull null
            for (key in entry.keys) {
                if (key.toString() !in ConfigKeyCatalog.RUN_STEP_ENTRY && key != "command") {
                    warnings.soft(ptr("run_steps", index, key.toString()), "Unknown key 'run_steps[$index].$key'; ignoring")
                }
            }
            val invalid = ptr("run_steps", index) in bad || ConfigKeyCatalog.RUN_STEP_ENTRY.any { ptr("run_steps", index, it) in bad }
            if (invalid) {
                null
            } else {
                RunStep(
                    step = entry["step"] as String,
                    runWhen = entry["when"] as String,
                    skill = entry["skill"] as? String,
                    rule = entry["rule"] as? String,
                    appliesTo = (entry["applies_to"] as? List<*>)?.map { it.toString() },
                )
            }
        }
    }
}
