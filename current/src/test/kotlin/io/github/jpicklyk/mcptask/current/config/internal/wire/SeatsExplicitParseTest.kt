package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ConfigDocumentParser
import io.github.jpicklyk.mcptask.current.config.ConfigLayer
import io.github.jpicklyk.mcptask.current.config.ConfigSource
import io.github.jpicklyk.mcptask.current.config.ConfigValidationResult
import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.config.GlobalConfigSource
import io.github.jpicklyk.mcptask.current.config.LayerBackedGlobalLookup
import io.github.jpicklyk.mcptask.current.config.OrchestratorBinding
import io.github.jpicklyk.mcptask.current.config.ParseMode
import io.github.jpicklyk.mcptask.current.config.internal.app.LayeredConfig
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import io.github.jpicklyk.mcptask.current.model.schema.SeatDefinition
import java.util.UUID
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Decision 0024 at the parser and the layers: the `{ add: [..] }` binding-list form is removed (a new document carrying it
 * is refused with a finding that names the removal; a stored document still loads, its entries read as the whole list),
 * every list is inherited or replaced whole across the server and per-root layers, and a seat entry carries its own
 * `agent`, `model` and `effort`, parsed like a trait's phase dispatch profile.
 */
class SeatsExplicitParseTest {
    private fun yaml(vararg lines: String): String = lines.joinToString("\n") + "\n"

    private fun doc(
        text: String,
        mode: ParseMode
    ): ConfigDocument {
        val outcome = YamlConfigDocumentParser.parse(text, warnOnMissingSchemas = false, mode = mode)
        return assertIs<ConfigDocumentParser.Outcome.Parsed>(outcome, "expected Parsed: $outcome").document
    }

    private fun validate(text: String): ConfigValidationResult =
        ConfigValidator(NetworkntConfigStructuralValidator(), GlobalConfigSource { null })
            .validate(text, YamlConfigDocumentParser, ConfigScope.ROOT)

    private fun seatDoc(vararg keys: String): String =
        yaml(
            "work_item_schemas:",
            "  x:",
            "    seats:",
            "      - { name: implementer, phase: work, enters: true${keys.joinToString("") { ", $it" }} }",
            "    notes: []"
        )

    private fun seatOf(d: ConfigDocument): SeatDefinition =
        d.workItemSchemas
            .getValue("x")
            .seats
            .single()

    private val seatPath = "/work_item_schemas/x/seats/0"

    // ------------------------------------------------------------------ the add form is removed

    @Test
    fun `a seat add list is a validation error that names the removal, at the field`() {
        for (field in listOf("rules", "skills")) {
            val result = validate(seatDoc("$field: {add: [a1]}"))
            val error = result.errors.singleOrNull { it.path == "$seatPath/$field" }
            assertTrue(error != null, "$field: one error at the field: ${result.errors}")
            assertTrue("decision 0024" in error.reason && "whole list" in error.reason, error.reason)
            assertTrue(validate(seatDoc("$field: [a1]")).isValid, "control: the plain list validates")
        }
    }

    @Test
    fun `a root and a trait orchestrator add list are validation errors that name the removal`() {
        val root = validate(yaml("orchestrator:", "  rules: {add: [a1]}", "  skills: {add: [s]}"))
        assertTrue(root.errors.any { it.path == "/orchestrator/rules" && "decision 0024" in it.reason }, "${root.errors}")
        assertTrue(root.errors.any { it.path == "/orchestrator/skills" && "decision 0024" in it.reason }, "${root.errors}")
        val trait = validate(yaml("traits:", "  t:", "    notes: []", "    orchestrator:", "      rules: {add: [a1]}"))
        assertTrue(trait.errors.any { it.path == "/traits/t/orchestrator/rules" && "decision 0024" in it.reason }, "${trait.errors}")
        assertTrue(validate(yaml("orchestrator:", "  rules: [a1]")).isValid, "control: the plain list validates")
    }

    @Test
    fun `a stored add-form document still loads in migration mode, its entries read as the whole list`() {
        val text =
            yaml(
                "orchestrator:",
                "  rules: {add: [a1, b1, a1]}",
                "work_item_schemas:",
                "  x:",
                "    seats:",
                "      - { name: implementer, phase: work, enters: true, skills: {add: [repo-architecture]}, rules: {add: [r1]} }",
                "    notes: []",
                "traits:",
                "  t:",
                "    notes: []",
                "    orchestrator:",
                "      skills: {add: [s]}"
            )
        val d = doc(text, ParseMode.MIGRATION)
        assertEquals(emptyList(), d.errors)
        assertEquals(OrchestratorBinding(rules = listOf("a1", "b1")), d.orchestrator)
        assertEquals(OrchestratorBinding(skills = listOf("s")), d.traits["t"]?.orchestrator)
        val seat = seatOf(d)
        assertEquals(listOf("repo-architecture"), seat.skills)
        assertEquals(listOf("r1"), seat.rules)
        assertTrue(d.warningViolations.any { it.path == "/orchestrator/rules" && "decision 0024" in it.reason }, "${d.warningViolations}")
    }

    @Test
    fun `a mapping with no add list reads as absent`() {
        val d = doc(seatDoc("rules: {remove: [a1]}"), ParseMode.MIGRATION)
        assertNull(seatOf(d).rules)
        assertTrue(d.warningViolations.any { it.path == "$seatPath/rules" && "'remove'" in it.reason }, "${d.warningViolations}")
    }

    @Test
    fun `a stored mapping names the keys other than add that it ignores`() {
        val d = doc(seatDoc("rules: {add: [a1], other: 1}"), ParseMode.MIGRATION)
        assertEquals(listOf("a1"), seatOf(d).rules)
        val finding = d.warningViolations.single { it.path == "$seatPath/rules" }
        assertTrue("ignoring key(s) 'other'" in finding.reason, finding.reason)
    }

    // ------------------------------------------------------------------ whole-field inheritance across layers

    private fun parseStrict(text: String): ConfigDocument {
        val d = doc(text, ParseMode.STRICT)
        assertEquals(emptyList(), d.errors, "fixture must be STRICT-clean")
        return d
    }

    private fun layered(
        serverYaml: String,
        perRootYaml: String?
    ): LayeredConfig =
        LayeredConfig(
            UUID.randomUUID(),
            perRootYaml?.let { ConfigLayer(parseStrict(it), "per-root-fp", ConfigSource.PER_ROOT) },
            LayerBackedGlobalLookup(ConfigLayer(parseStrict(serverYaml), "server-fp", ConfigSource.GLOBAL))
        )

    @Test
    fun `a per-root config silent on a list inherits the server list whole and a declared one replaces it`() {
        val server = yaml("orchestrator:", "  rules: [a1, b1]", "  skills: [s1]")
        assertEquals(
            OrchestratorBinding(rules = listOf("a1", "b1"), skills = listOf("s1")),
            layered(server, yaml("work_item_schemas:", "  x:", "    notes: []")).orchestratorBinding(),
            "no orchestrator block: both lists inherited"
        )
        assertEquals(
            OrchestratorBinding(rules = listOf("x1"), skills = listOf("s1")),
            layered(server, yaml("orchestrator:", "  rules: [x1]")).orchestratorBinding(),
            "rules declared: replaced whole, never composed; skills silent: inherited"
        )
        assertEquals(
            OrchestratorBinding(rules = emptyList(), skills = listOf("s1")),
            layered(server, yaml("orchestrator:", "  rules: []")).orchestratorBinding(),
            "an empty declared list binds nothing"
        )
    }

    // ------------------------------------------------------------------ seat dispatch keys

    @Test
    fun `a seat entry carries agent model and effort and validates clean`() {
        val text = seatDoc("agent: task-orchestrator:implementer", "model: sonnet", "effort: high")
        for (mode in ParseMode.entries) {
            val d = doc(text, mode)
            assertEquals(emptyList(), d.errors, "$mode errors")
            assertEquals(emptyList(), d.warningViolations, "$mode warnings")
            val seat = seatOf(d)
            assertEquals("task-orchestrator:implementer", seat.agent)
            assertEquals("sonnet", seat.model)
            assertEquals("high", seat.effort)
        }
        assertTrue(validate(text).isValid, "${validate(text).errors}")
    }

    @Test
    fun `a seat with no dispatch keys has none and an invalid value is an error at its own key, never stored`() {
        val bare = seatOf(doc(seatDoc(), ParseMode.STRICT))
        assertNull(bare.agent)
        assertNull(bare.model)
        assertNull(bare.effort)
        val cases =
            mapOf(
                "effort: HIGH" to "effort",
                "effort: turbo" to "effort",
                "model: \"\"" to "model",
                "agent: null" to "agent",
                "model: 3" to "model"
            )
        for ((key, field) in cases) {
            val d = doc(seatDoc(key), ParseMode.MIGRATION)
            val seat = seatOf(d)
            assertNull(seat.agent, key)
            assertNull(seat.model, key)
            assertNull(seat.effort, key)
            assertTrue(d.warningViolations.any { it.path == "$seatPath/$field" }, "$key: ${d.warningViolations}")
            assertTrue(validate(seatDoc(key)).errors.any { it.path == "$seatPath/$field" }, "$key is a STRICT error")
        }
    }
}
