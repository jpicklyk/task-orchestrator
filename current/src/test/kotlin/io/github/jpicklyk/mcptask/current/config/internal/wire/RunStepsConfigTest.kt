package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ConfigDocumentParser
import io.github.jpicklyk.mcptask.current.config.ConfigValidationResult
import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.config.GlobalConfigSource
import io.github.jpicklyk.mcptask.current.config.ParseMode
import io.github.jpicklyk.mcptask.current.config.ServerFeatures
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import io.github.jpicklyk.mcptask.current.parity.str
import io.github.jpicklyk.mcptask.current.test.EventLogRig
import io.github.jpicklyk.mcptask.current.test.errorAt
import io.github.jpicklyk.mcptask.current.test.okResult
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.api.DynamicTest
import org.junit.jupiter.api.DynamicTest.dynamicTest
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.TestFactory
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.extension.RegisterExtension
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Path
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Item 4a266179: the top-level `run_steps:` list. The good and bad values come from `config/run-steps-cases.json`, which
 * the plugin's own validator tests may read too.
 */
@Timeout(value = 300, unit = TimeUnit.SECONDS)
class RunStepsConfigTest {
    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod()

    @TempDir
    lateinit var dir: Path

    private val cases: JsonObject =
        Json
            .parseToJsonElement(checkNotNull(javaClass.getResource("/config/run-steps-cases.json")).readText())
            .jsonObject

    private fun cases(group: String): List<JsonObject> = cases.getValue(group).jsonArray.map { it.jsonObject }

    /** The case's value as a document: JSON is a YAML flow value. */
    private fun yaml(case: JsonObject): String = "run_steps: ${case.getValue("steps")}\n"

    private fun JsonObject.pointer(): String =
        listOfNotNull("/run_steps", this["index"]?.jsonPrimitive?.int, this["field"]?.jsonPrimitive?.content).joinToString("/")

    private fun parsed(
        yaml: String,
        mode: ParseMode
    ): ConfigDocument {
        val outcome = YamlConfigDocumentParser.parse(yaml, warnOnMissingSchemas = false, mode = mode)
        return assertIs<ConfigDocumentParser.Outcome.Parsed>(outcome, "expected Parsed: $outcome").document
    }

    private fun validate(
        yaml: String,
        scope: ConfigScope
    ): ConfigValidationResult =
        ConfigValidator(NetworkntConfigStructuralValidator(), GlobalConfigSource { null }).validate(yaml, YamlConfigDocumentParser, scope)

    // R2 ----------------------------------------------------------------------------------------

    @TestFactory
    fun `R2 a good value is admitted in both scopes`(): List<DynamicTest> =
        cases("valid").map { case ->
            dynamicTest(case.str("name")) {
                for (scope in listOf(ConfigScope.ROOT, ConfigScope.SERVER)) {
                    assertEquals(emptyList(), validate(yaml(case), scope).errors, "$scope")
                }
                val entries = checkNotNull(parsed(yaml(case), ParseMode.STRICT).runSteps) { "a declared list is not null" }
                assertEquals(case.getValue("steps").jsonArray.size, entries.size)
            }
        }

    @TestFactory
    fun `R2 a bad value is refused at its path`(): List<DynamicTest> =
        cases("invalid").map { case ->
            dynamicTest(case.str("name")) {
                val path = case.pointer()
                // The parser's own findings, so the structural schema cannot satisfy this alone.
                val strict = parsed(yaml(case), ParseMode.STRICT).errors
                assertTrue(strict.any { it.path == path }, "expected $path in parser errors $strict")
                for (scope in listOf(ConfigScope.ROOT, ConfigScope.SERVER)) {
                    val errors = validate(yaml(case), scope).errors
                    // Once: the parser and the value rules word a violation alike, so the two merge.
                    assertEquals(1, errors.count { it.path == path }, "expected $path once in $scope errors $errors")
                }
            }
        }

    @Test
    fun `R2 a refused command states why`() {
        val case = cases("invalid").single { it.str("name") == "command" }
        val errors = validate(yaml(case), ConfigScope.ROOT).errors
        assertTrue(
            errors.any { it.path == "/run_steps/0/command" && it.reason == "a step's command stays in the checkout" },
            "$errors"
        )
    }

    @Test
    fun `R2 push and validate refuse a command and push stores nothing`(): Unit =
        runBlocking {
            val kit = CfgKit(EventLogRig.build(db.db, dir))
            val root = kit.root("r").id
            val bad = yaml(cases("invalid").single { it.str("name") == "command" })

            val refused = kit.call(pushOp(root, bad)).errorAt()
            assertEquals("config_invalid", refused.str("code"))
            assertTrue(refused.violations().any { it.first == "/run_steps/0/command" }, "${refused.violations()}")
            assertEquals(0, kit.versions(root))

            val validated = kit.call(validateOp(root, bad)).okResult()
            assertFalse(validated.bool("valid"))
            assertTrue(validated.list("errors").any { it.str("path") == "/run_steps/0/command" }, "$validated")
        }

    @Test
    fun `R2 migration reading drops an invalid entry and keeps one with only an ignored key`() {
        val document =
            parsed(
                "run_steps:\n" +
                    "  - { step: ok, when: accept, rule: r, command: x }\n" +
                    "  - { step: widened, when: accept, rule: r, applies_to: [] }\n" +
                    "  - { step: ok, when: post-run, rule: r }\n",
                ParseMode.MIGRATION
            )
        assertEquals(listOf("ok" to "accept"), document.runSteps?.map { it.step to it.runWhen })
        assertEquals(emptyList(), document.errors)
        assertNull(parsed("run_steps: yes\n", ParseMode.MIGRATION).runSteps, "a non-list reads as not declared")
    }

    // R1 and R3 ---------------------------------------------------------------------------------

    private fun steps(vararg names: String): String =
        if (names.isEmpty()) {
            "run_steps: []\n"
        } else {
            "run_steps:\n" + names.joinToString("") { "  - { step: $it, when: post-run, rule: r }\n" }
        }

    private fun JsonObject.stepNames(): List<String>? = this["runSteps"]?.jsonArray?.map { it.jsonObject.str("step") }

    @Test
    fun `R1 effective serves two full entries in order with appliesTo`(): Unit =
        runBlocking {
            val kit = CfgKit(EventLogRig.build(db.db, dir))
            val root = kit.root("r").id
            kit.call(pushOp(root, yaml(cases("valid").single { it.str("name") == "two full entries" }))).okResult()

            val served: JsonElement = kit.call(effectiveOp(root)).okResult().getValue("runSteps")

            val expected =
                Json.parseToJsonElement(
                    """[
                    {"step":"live-acceptance","when":"post-merge","skill":"plugin:verify","rule":"live-checks",
                     "appliesTo":["current/**","./claude-plugins/**"]},
                    {"step":"docs.sweep_1","when":"accept","rule":"docs-sweep"}
                    ]"""
                )
            assertEquals(expected, served)
        }

    @Test
    fun `R3 a root list replaces the server list whole and a silent root inherits it`(): Unit =
        runBlocking {
            val kit = CfgKit(EventLogRig.build(db.db, dir, steps("a")))
            val root = kit.root("r").id

            suspend fun served(): List<String>? = kit.call(effectiveOp(root)).okResult().stepNames()

            assertEquals(listOf("a"), kit.call(effectiveOp()).okResult().stepNames(), "the server file accepts the key")
            assertEquals(listOf("a"), served(), "no per-root config")
            kit.call(pushOp(root, CfgYaml.rev(1))).okResult()
            assertEquals(listOf("a"), served(), "a per-root config silent on the key")
            kit.call(pushOp(root, steps("b"))).okResult()
            assertEquals(listOf("b"), served(), "replaced whole")
            kit.call(pushOp(root, steps())).okResult()
            assertEquals(emptyList(), served(), "declared empty")
        }

    @Test
    fun `R3 the member is absent when no layer declares the key`(): Unit =
        runBlocking {
            val kit = CfgKit(EventLogRig.build(db.db, dir))
            val root = kit.root("r").id
            kit.call(pushOp(root, CfgYaml.rev(1))).okResult()

            assertFalse("runSteps" in kit.call(effectiveOp(root)).okResult())
            assertFalse("runSteps" in kit.call(effectiveOp()).okResult())
        }

    // R4 ----------------------------------------------------------------------------------------

    @Test
    fun `R4 runSteps is advertised once, directly before refusalLog`() {
        assertEquals("runSteps", ServerFeatures.ADVERTISED.single { it == "runSteps" })
        assertEquals("refusalLog", ServerFeatures.ADVERTISED.last(), "refusalLog is the newest and last")
        assertEquals(ServerFeatures.ADVERTISED.indexOf("runSteps") + 1, ServerFeatures.ADVERTISED.indexOf("refusalLog"))
    }
}
