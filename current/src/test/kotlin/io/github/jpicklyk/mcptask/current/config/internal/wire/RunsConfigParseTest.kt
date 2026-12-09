package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ConfigDocumentParser
import io.github.jpicklyk.mcptask.current.config.ConfigLayer
import io.github.jpicklyk.mcptask.current.config.ConfigSource
import io.github.jpicklyk.mcptask.current.config.ConfigValidationResult
import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.config.GlobalConfigSource
import io.github.jpicklyk.mcptask.current.config.LayerBackedGlobalLookup
import io.github.jpicklyk.mcptask.current.config.ParseMode
import io.github.jpicklyk.mcptask.current.config.RunsConfig
import io.github.jpicklyk.mcptask.current.config.internal.app.LayeredConfig
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import io.github.jpicklyk.mcptask.current.model.run.RunBudget
import io.github.jpicklyk.mcptask.current.test.StrictConfigCases
import io.github.jpicklyk.mcptask.current.test.TestConfigResolver
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.DynamicTest
import org.junit.jupiter.api.DynamicTest.dynamicTest
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.TestFactory
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Independent tests (test-author seat, item 8a71510c / R17) for the `runs:` config block: parsing, per-field layering,
 * and validation.
 *
 * Scenarios: S8 (parse and layered resolution) and S16 (validator errors at /runs/... paths) of the frozen test-plan.
 * Oracles: task-scope "Config `runs:`" and the planner additions (stall_after default 600; the two budget ceilings
 * attempts_per_seat, max_active_seats (the 4.0.0 tokens and cost_usd keys are gone in 5.0: unknown keys whose one
 * finding says the key was removed in 5.0 and names the two remaining ceilings, read with a warning from stored config
 * and refused by a strict push); budgets are opt-in so an absent ceiling is null
 * and never invented;
 * resolution is per FIELD: per-root value, else server value, else default;
 * `runs:` is allowed in both a server and a per-root document; the block is strict, so an unknown key is a finding),
 * the declared JSON schema (stall_after integer 1..2147483647; attempts_per_seat and
 * max_active_seats integer 1..2147483647; additionalProperties false) and RFC 6901 for the error paths (the leading-slash
 * pointer is the form every existing ConfigValidatorTest assertion uses, e.g. "/bogus_section").
 * Expected values are written out from those clauses, never read from the parser, resolver or validator.
 *
 * Ambiguity arbitration: whether an absent `budgets` resolves to a null [RunBudget] or to an all-null [RunBudget] is not
 * stated; the tests assert the two ceilings through [ceilings], which is the same list for both representations
 * (RunBudget documents all-null as unlimited).
 */
class RunsConfigParseTest {
    private val base = StrictConfigCases.VALID_ROOT_YAML

    private fun parsed(
        yaml: String,
        mode: ParseMode = ParseMode.MIGRATION
    ): ConfigDocument {
        val outcome = YamlConfigDocumentParser.parse(yaml, warnOnMissingSchemas = false, mode = mode)
        return assertIs<ConfigDocumentParser.Outcome.Parsed>(outcome, "expected Parsed: $outcome").document
    }

    private fun ceilings(budget: RunBudget?): List<Number?> = listOf(budget?.attemptsPerSeat, budget?.maxActiveSeats)

    private val noCeilings: List<Number?> = listOf(null, null)

    private fun validate(
        yaml: String,
        scope: ConfigScope = ConfigScope.ROOT
    ): ConfigValidationResult =
        ConfigValidator(NetworkntConfigStructuralValidator(), GlobalConfigSource { null }).validate(yaml, YamlConfigDocumentParser, scope)

    private fun ConfigValidationResult.hasErrorAt(
        pointer: String,
        within: Boolean
    ): Boolean = errors.any { it.path == pointer || (within && it.path.startsWith("$pointer/")) }

    // ---------------------------------------------------------------------------------------------
    // S8 - parsing
    // ---------------------------------------------------------------------------------------------

    @Test
    fun `S8 the runs-valid fixture parses to the stall_after and the two ceilings`() {
        val runs = assertNotNull(parsed(StrictConfigCases.resource("/config/runs-valid.yaml")).runs)

        assertEquals(300, runs.stallAfterSeconds)
        assertEquals(listOf<Number?>(3, 4), ceilings(runs.budgets))
    }

    @Test
    fun `S8 the task-scope example parses to RunsConfig 300 with budget 2 3`() {
        val yaml = base + "runs:\n  stall_after: 300\n  budgets:\n    attempts_per_seat: 2\n    max_active_seats: 3\n"

        assertEquals(RunsConfig(300, RunBudget(2, 3)), parsed(yaml).runs)
    }

    @Test
    fun `S8 a stored document still carrying the 4_0_0 tokens and cost_usd keys loads its caps with one removed-key warning each`() {
        for (value in listOf("5", "-5", "0", "2.5", "\"x\"")) {
            val yaml =
                base + "runs:\n  budgets:\n    tokens: $value\n    cost_usd: $value\n    attempts_per_seat: 2\n    max_active_seats: 3\n"
            val doc = parsed(yaml)
            assertEquals(RunBudget(2, 3), doc.runs?.budgets, "value $value: only the caps are kept")
            assertEquals(emptyList(), doc.errors, "value $value: reading stored config never rejects it")
            for (key in listOf("tokens", "cost_usd")) {
                val findings = doc.warningViolations.filter { it.path == "/runs/budgets/$key" }
                assertEquals(1, findings.size, "value $value, key $key: ${doc.warningViolations}")
                assertRemovedRunBudgetKeyReason(key, findings.single().reason)
            }
        }
        val onlyRemoved = parsed(base + "runs:\n  budgets:\n    tokens: 9000000000\n    cost_usd: 12.5\n")
        assertNull(onlyRemoved.runs?.budgets, "nothing left of the budget: no ceiling")
    }

    @Test
    fun `S8 a document without a runs key has runs null, which is distinct from a present empty block`() {
        assertNull(parsed(base).runs, "absent key reads null (null means the key is absent)")

        val empty = assertNotNull(parsed(base + "runs: {}\n").runs, "a present empty block is not folded to absent")
        assertNull(empty.stallAfterSeconds)
        assertEquals(noCeilings, ceilings(empty.budgets))
    }

    @Test
    fun `S8 a block with only stall_after sets no ceiling and a block with only one ceiling leaves stall_after unset`() {
        val onlyStall = assertNotNull(parsed(base + "runs:\n  stall_after: 45\n").runs)
        assertEquals(45, onlyStall.stallAfterSeconds)
        assertEquals(noCeilings, ceilings(onlyStall.budgets), "no ceiling is invented")

        val onlyAttempts = assertNotNull(parsed(base + "runs:\n  budgets:\n    attempts_per_seat: 7\n").runs)
        assertNull(onlyAttempts.stallAfterSeconds, "stall_after is not defaulted at parse time; resolution supplies the default")
        assertEquals(listOf<Number?>(7, null), ceilings(onlyAttempts.budgets))
    }

    @Test
    fun `S8 an unknown key under runs or runs budgets is ignored with a warning naming the dotted key`() {
        val topLevel = parsed(base + "runs:\n  stall_after: 60\n  foo: 1\n")
        assertTrue(topLevel.warnings.any { it.contains("runs.foo") }, "warnings: ${topLevel.warnings}")
        assertEquals(60, topLevel.runs?.stallAfterSeconds, "the known key is still read")

        val nested = parsed(base + "runs:\n  budgets:\n    attempts_per_seat: 5\n    bar: 1\n")
        assertTrue(nested.warnings.any { it.contains("runs.budgets.bar") }, "warnings: ${nested.warnings}")
        assertEquals(5, nested.runs?.budgets?.attemptsPerSeat)

        val clean = parsed(StrictConfigCases.resource("/config/runs-valid.yaml"))
        assertTrue(clean.warnings.none { it.contains("runs") }, "control: the valid fixture produces no runs warning: ${clean.warnings}")
    }

    // ---------------------------------------------------------------------------------------------
    // S8 - layered resolution, per field
    // ---------------------------------------------------------------------------------------------

    private fun layered(
        server: RunsConfig?,
        perRoot: RunsConfig?
    ): LayeredConfig {
        val serverDoc = ConfigDocument(workItemSchemas = emptyMap(), traits = emptyMap(), runs = server)
        val rootDoc = ConfigDocument(workItemSchemas = emptyMap(), traits = emptyMap(), runs = perRoot)
        return LayeredConfig(
            UUID.randomUUID(),
            ConfigLayer(rootDoc, "pr-fp", ConfigSource.PER_ROOT),
            LayerBackedGlobalLookup(ConfigLayer(serverDoc, "global-fp", ConfigSource.GLOBAL))
        )
    }

    @Test
    fun `S8 with no runs block anywhere stall_after is 600 and every ceiling is null`() {
        val resolved = layered(server = null, perRoot = null).runsConfig()

        assertEquals(600, resolved.stallAfterSeconds)
        assertEquals(noCeilings, ceilings(resolved.budgets), "the server never invents a cap")
    }

    @Test
    fun `S8 the server value applies when the per-root document has no runs block`() {
        val server = RunsConfig(300, RunBudget(2, 3))

        val resolved = layered(server = server, perRoot = null).runsConfig()

        assertEquals(300, resolved.stallAfterSeconds)
        assertEquals(listOf<Number?>(2, 3), ceilings(resolved.budgets))
    }

    @Test
    fun `S8 each field resolves independently - per-root value, else server value, else default`() {
        val server = RunsConfig(300, RunBudget(attemptsPerSeat = 2, maxActiveSeats = 4))
        val perRoot = RunsConfig(null, RunBudget(attemptsPerSeat = 5))

        val resolved = layered(server = server, perRoot = perRoot).runsConfig()

        assertEquals(300, resolved.stallAfterSeconds, "per-root has no stall_after, so the server's applies")
        assertEquals(
            listOf<Number?>(5, 4),
            ceilings(resolved.budgets),
            "attempts_per_seat from per-root, max_active_seats falls through to the server"
        )
    }

    @Test
    fun `S8 a per-root stall_after wins over the server stall_after and leaves the server ceilings in force`() {
        val server = RunsConfig(300, RunBudget(attemptsPerSeat = 1_000))
        val perRoot = RunsConfig(120, null)

        val resolved = layered(server = server, perRoot = perRoot).runsConfig()

        assertEquals(120, resolved.stallAfterSeconds)
        assertEquals(listOf<Number?>(1_000, null), ceilings(resolved.budgets))
    }

    @Test
    fun `S8 the shared resolver returns the server runs block when the root has no per-root config`(): Unit =
        runBlocking {
            val server = RunsConfig(90, RunBudget(maxActiveSeats = 250))
            val resolver = TestConfigResolver.resolver(ConfigDocument(workItemSchemas = emptyMap(), traits = emptyMap(), runs = server))

            for (rootId in listOf<UUID?>(null, UUID.randomUUID())) {
                val resolved = resolver.resolveRunsConfig(rootId)
                assertEquals(90, resolved.stallAfterSeconds, "root $rootId")
                assertEquals(listOf<Number?>(null, 250), ceilings(resolved.budgets), "root $rootId")
            }

            val bare = TestConfigResolver.resolver(ConfigDocument.EMPTY).resolveRunsConfig(null)
            assertEquals(600, bare.stallAfterSeconds)
            assertEquals(noCeilings, ceilings(bare.budgets))
        }

    // ---------------------------------------------------------------------------------------------
    // S16 - validation
    // ---------------------------------------------------------------------------------------------

    @Test
    fun `S16 the valid fixture is admitted at both ROOT and SERVER scope with no errors`() {
        val yaml = StrictConfigCases.resource("/config/runs-valid.yaml")

        for (scope in listOf(ConfigScope.ROOT, ConfigScope.SERVER)) {
            val result = validate(yaml, scope)
            assertEquals(emptyList(), result.errors, "runs: is allowed in a $scope document")
            assertTrue(result.isValid, "scope $scope")
        }
    }

    @Test
    fun `S16 the invalid fixture is rejected at the pointer of each defective key`() {
        val result = validate(StrictConfigCases.resource("/config/runs-invalid.yaml"))

        assertFalse(result.isValid)
        assertTrue(result.hasErrorAt("/runs/stall_after", within = false), "errors: ${result.errors}")
        assertTrue(result.hasErrorAt("/runs/budgets/attempts_per_seat", within = false), "errors: ${result.errors}")
        assertTrue(result.hasErrorAt("/runs/budgets/max_active_seats", within = false), "errors: ${result.errors}")
        assertTrue(result.hasErrorAt("/runs", within = true), "the unknown key foo is reported at or under /runs: ${result.errors}")
    }

    private data class Defect(
        val name: String,
        val runsBlock: String,
        val errorPath: String,
        val fixedRunsBlock: String,
        val within: Boolean = false
    )

    private val defects =
        listOf(
            Defect("stall_after 0", "runs:\n  stall_after: 0\n", "/runs/stall_after", "runs:\n  stall_after: 1\n"),
            Defect("stall_after negative", "runs:\n  stall_after: -1\n", "/runs/stall_after", "runs:\n  stall_after: 1\n"),
            Defect("stall_after as a string", "runs:\n  stall_after: \"600\"\n", "/runs/stall_after", "runs:\n  stall_after: 600\n"),
            Defect("stall_after fractional", "runs:\n  stall_after: 1.5\n", "/runs/stall_after", "runs:\n  stall_after: 2\n"),
            Defect("stall_after boolean", "runs:\n  stall_after: true\n", "/runs/stall_after", "runs:\n  stall_after: 1\n"),
            Defect(
                "stall_after one past the integer maximum",
                "runs:\n  stall_after: 2147483648\n",
                "/runs/stall_after",
                "runs:\n  stall_after: 2147483647\n"
            ),
            Defect(
                "attempts_per_seat 0",
                "runs:\n  budgets:\n    attempts_per_seat: 0\n",
                "/runs/budgets/attempts_per_seat",
                "runs:\n  budgets:\n    attempts_per_seat: 1\n"
            ),
            Defect(
                "attempts_per_seat one past the integer maximum",
                "runs:\n  budgets:\n    attempts_per_seat: 2147483648\n",
                "/runs/budgets/attempts_per_seat",
                "runs:\n  budgets:\n    attempts_per_seat: 2147483647\n"
            ),
            Defect(
                "max_active_seats 0",
                "runs:\n  budgets:\n    max_active_seats: 0\n",
                "/runs/budgets/max_active_seats",
                "runs:\n  budgets:\n    max_active_seats: 1\n"
            ),
            Defect(
                "max_active_seats fractional",
                "runs:\n  budgets:\n    max_active_seats: 1.5\n",
                "/runs/budgets/max_active_seats",
                "runs:\n  budgets:\n    max_active_seats: 2\n"
            ),
            Defect("budgets not a mapping", "runs:\n  budgets: 3\n", "/runs/budgets", "runs:\n  budgets:\n    attempts_per_seat: 3\n"),
            Defect("runs not a mapping", "runs: 7\n", "/runs", "runs:\n  stall_after: 7\n"),
            Defect("unknown runs key", "runs:\n  foo: 1\n", "/runs", "runs:\n  stall_after: 1\n", within = true),
            Defect(
                "unknown budgets key",
                "runs:\n  budgets:\n    bar: 1\n",
                "/runs/budgets",
                "runs:\n  budgets:\n    attempts_per_seat: 1\n",
                within = true
            ),
            Defect(
                "wrong-case key Stall_After",
                "runs:\n  Stall_After: 5\n",
                "/runs",
                "runs:\n  stall_after: 5\n",
                within = true
            )
        )

    @TestFactory
    fun `S16 each defect is rejected at its pointer and its repaired twin is admitted`(): List<DynamicTest> =
        defects.map { defect ->
            dynamicTest(defect.name) {
                val broken = validate(base + defect.runsBlock)
                assertFalse(broken.isValid, "the defect document must be rejected: ${defect.runsBlock}")
                assertTrue(
                    broken.hasErrorAt(defect.errorPath, defect.within),
                    "expected an error at ${defect.errorPath}${if (defect.within) " (or beneath it)" else ""}, got ${broken.errors}"
                )

                val fixed = validate(base + defect.fixedRunsBlock)
                assertEquals(emptyList(), fixed.errors, "the repaired twin must be admitted: ${defect.fixedRunsBlock}")
            }
        }

    @Test
    fun `S16 the declared boundaries are admitted - the largest integers`() {
        val yaml =
            base + "runs:\n  stall_after: 2147483647\n  budgets:\n    attempts_per_seat: 2147483647\n    max_active_seats: 2147483647\n"

        assertEquals(emptyList(), validate(yaml).errors)
        assertEquals(2147483647, parsed(yaml).runs?.budgets?.attemptsPerSeat)
    }

    @Test
    fun `S16 a push still carrying the 4_0_0 tokens or cost_usd key is refused at its pointer, at both scopes`() {
        for (scope in listOf(ConfigScope.ROOT, ConfigScope.SERVER)) {
            for (key in listOf("tokens", "cost_usd")) {
                val result = validate(base + "runs:\n  budgets:\n    attempts_per_seat: 2\n    $key: 5\n", scope)
                assertFalse(result.isValid, "scope $scope key $key")
                assertEquals(
                    listOf("/runs/budgets/$key"),
                    result.errors.map { it.path },
                    "scope $scope key $key: one error, no second generic one for the same key: ${result.errors}"
                )
                assertRemovedRunBudgetKeyReason(key, result.errors.single().reason)
                assertTrue(validate(base + "runs:\n  budgets:\n    attempts_per_seat: 2\n", scope).isValid, "control: scope $scope")
            }
        }
    }

    @Test
    fun `S16 any other unknown runs budgets key keeps the generic unknown-key error`() {
        val result = validate(base + "runs:\n  budgets:\n    attempts_per_seat: 2\n    bogus: 5\n")

        assertEquals(listOf("/runs/budgets/bogus"), result.errors.map { it.path }, "errors: ${result.errors}")
        val reason = result.errors.single().reason
        assertFalse(reason.contains("removed in 5.0"), "reason: $reason")
    }

    /**
     * The finding for a removed 4.0.0 key (oracle: the fix-pass ruling on review Obs 5): it names the key, says it was
     * removed in 5.0, and names the two ceilings a run still has, never the generic unknown-key text.
     */
    private fun assertRemovedRunBudgetKeyReason(
        key: String,
        reason: String
    ) {
        assertTrue(reason.contains("runs.budgets.$key"), "names the key: $reason")
        assertTrue(reason.contains("removed in 5.0"), "says it was removed: $reason")
        assertTrue(reason.contains("attempts_per_seat") && reason.contains("max_active_seats"), "names the ceilings: $reason")
        assertFalse(reason.startsWith("Unknown key"), "not the generic unknown-key text: $reason")
    }

    @Test
    fun `S16 a document with no runs key and a document with an empty runs block are both valid`() {
        assertEquals(emptyList(), validate(base).errors, "absent")
        assertEquals(emptyList(), validate(base + "runs: {}\n").errors, "present and empty")
        assertEquals(emptyList(), validate(base + "runs:\n  budgets: {}\n").errors, "empty budgets")
    }

    @Test
    fun `S16 two defects in one document are both reported and the list is stable across runs`() {
        val yaml = base + "runs:\n  stall_after: 0\n  budgets:\n    attempts_per_seat: 0\n"

        val runs = (1..3).map { validate(yaml) }

        assertTrue(runs[0].hasErrorAt("/runs/stall_after", within = false), "errors: ${runs[0].errors}")
        assertTrue(runs[0].hasErrorAt("/runs/budgets/attempts_per_seat", within = false), "errors: ${runs[0].errors}")
        assertEquals(runs[0].errors, runs[1].errors)
        assertEquals(runs[0].errors, runs[2].errors)
    }
}
