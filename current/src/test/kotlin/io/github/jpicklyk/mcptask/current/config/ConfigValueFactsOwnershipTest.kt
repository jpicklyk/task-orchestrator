package io.github.jpicklyk.mcptask.current.config

import io.github.jpicklyk.mcptask.current.config.internal.wire.YamlConfigDocumentParser
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertTrue

/**
 * The parser owns the value facts of the `runs:`, `decision_classes:` and `run_steps:` blocks: the validator adds no
 * finding of its own for them, so it is the strict parse that makes a bad value an error. The validator is given a
 * migration-mode parse here, which carries no errors, and a structural pass that reports nothing, so a finding that
 * comes back could only be the validator's own rule.
 */
class ConfigValueFactsOwnershipTest {
    private val base = "work_item_schemas:\n  feature-task:\n    notes:\n      - key: spec\n        role: queue\n"

    private val badValues =
        listOf(
            "runs" to "runs: { stall_after: 0, budgets: { attempts_per_seat: 0 } }\n",
            "decision_classes" to "decision_classes:\n  Bad: {}\n  ok: { severity: urgent }\n",
            "run_steps" to "run_steps:\n  - { step: Live, when: now }\n"
        )

    @Test
    fun `the validator reports no value finding of its own for the run blocks`() {
        val validator = ConfigValidator(ConfigStructuralValidator.NONE, GlobalConfigSource { null })
        for ((block, yaml) in badValues) {
            val outcome = YamlConfigDocumentParser.parse(base + yaml, warnOnMissingSchemas = false, mode = ParseMode.MIGRATION)
            val parsed = assertIs<ConfigDocumentParser.Outcome.Parsed>(outcome)
            assertTrue(parsed.document.errors.isEmpty(), "$block: a migration parse carries no errors")
            assertEquals(emptyList(), validator.validate(parsed, ConfigScope.ROOT).errors, "$block: the parser owns its value facts")
        }
    }

    @Test
    fun `a strict parse still makes each bad value an error`() {
        val validator = ConfigValidator(ConfigStructuralValidator.NONE, GlobalConfigSource { null })
        for ((block, yaml) in badValues) {
            val result = validator.validate(base + yaml, YamlConfigDocumentParser, ConfigScope.ROOT)
            assertFalse(result.isValid, "$block: a bad value is rejected")
            assertTrue(result.errors.all { it.path.startsWith("/$block") }, "$block: ${result.errors}")
        }
    }
}
