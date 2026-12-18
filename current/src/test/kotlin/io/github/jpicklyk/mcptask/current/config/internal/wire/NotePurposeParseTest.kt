package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ConfigDocumentParser
import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.config.GlobalConfigSource
import io.github.jpicklyk.mcptask.current.config.ParseMode
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.schema.NotePurpose
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Parsing and validating the `purpose` of a note entry (item cbe6345d, decision 0015).
 *
 * Oracle: the twelve values (0015, plus ship-record from record 0026) are the only accepted ones, matched exactly. Absent or null is no purpose and no finding.
 * Anything else (an unknown string, a different case, a list, a number, a map) is one soft finding at `<entry>/purpose`: an
 * error under STRICT (without the lenient "; ignoring"), a warning under MIGRATION, with the entry kept and no purpose.
 */
class NotePurposeParseTest {
    private val values =
        listOf(
            "closure-record",
            "dispatch-provenance",
            "findings-register",
            "finding-dispositions",
            "fix-cycle-rulings",
            "test-plan",
            "carry-in-dispositions",
            "run-pointer",
            "ship-record",
            "goal",
            "finding",
            "ruling"
        )

    private fun document(
        yaml: String,
        mode: ParseMode
    ): ConfigDocument =
        assertIs<ConfigDocumentParser.Outcome.Parsed>(
            YamlConfigDocumentParser.parse(yaml, warnOnMissingSchemas = false, mode = mode),
            "expected Parsed for $mode"
        ).document

    private class Place(
        val name: String,
        val pointer: String,
        private val wrap: (String) -> String,
        private val pick: (ConfigDocument) -> List<NoteSchemaEntry>
    ) {
        fun yaml(vararg entries: String): String = wrap(entries.joinToString("") { "      - $it\n" })

        fun entries(doc: ConfigDocument): List<NoteSchemaEntry> = pick(doc)
    }

    private val places =
        listOf(
            Place(
                "schema",
                "/work_item_schemas/t/notes/0",
                { "work_item_schemas:\n  t:\n    notes:\n$it" },
                { it.workItemSchemas.getValue("t").notes }
            ),
            Place("trait", "/traits/t1/notes/0", { "traits:\n  t1:\n    notes:\n$it" }, { it.traits.getValue("t1").notes })
        )

    private fun entry(purpose: String?): String = "{ key: n, role: work" + (purpose?.let { ", purpose: $it" } ?: "") + " }"

    @Test
    fun `S1 the twelve values parse on schema and trait entries, STRICT with no finding`() {
        assertEquals(values, NotePurpose.entries.map { it.wire })
        for (p in places) {
            for (value in values) {
                val doc = document(p.yaml(entry(value)), ParseMode.STRICT)

                assertEquals(emptyList(), doc.errors.map { it.path }, "${p.name} $value")
                assertEquals(NotePurpose.fromConfigString(value), p.entries(doc).single().purpose, "${p.name} $value")
                assertEquals(
                    value,
                    p
                        .entries(doc)
                        .single()
                        .purpose
                        ?.wire,
                    "${p.name} $value"
                )
            }
        }
    }

    @Test
    fun `S2 an unknown value is one STRICT error without the lenient suffix and one MIGRATION warning, the entry kept`() {
        for (p in places) {
            val strict = document(p.yaml(entry("acceptance-claims"), entry("goal")), ParseMode.STRICT)
            assertEquals(listOf("${p.pointer}/purpose"), strict.errors.map { it.path }, p.name)
            assertTrue(
                !strict.errors
                    .single()
                    .reason
                    .endsWith("ignoring"),
                strict.errors.single().reason
            )
            assertNull(p.entries(strict)[0].purpose, p.name)
            assertEquals(NotePurpose.GOAL, p.entries(strict)[1].purpose, p.name)

            val migration = document(p.yaml(entry("acceptance-claims")), ParseMode.MIGRATION)
            assertEquals(emptyList(), migration.errors, p.name)
            assertEquals(listOf("${p.pointer}/purpose"), migration.warningViolations.map { it.path }, p.name)
            assertEquals("n", p.entries(migration).single().key, p.name)
            assertNull(p.entries(migration).single().purpose, p.name)
        }
    }

    @Test
    fun `S3 a list, a number, a map and a wrong case behave as an unknown value`() {
        for (p in places) {
            for (raw in listOf("[goal]", "7", "{ a: b }", "Closure-Record")) {
                val strict = document(p.yaml(entry(raw)), ParseMode.STRICT)
                val migration = document(p.yaml(entry(raw)), ParseMode.MIGRATION)

                assertEquals(listOf("${p.pointer}/purpose"), strict.errors.map { it.path }, "${p.name} $raw")
                assertEquals(listOf("${p.pointer}/purpose"), migration.warningViolations.map { it.path }, "${p.name} $raw")
                assertNull(p.entries(migration).single().purpose, "${p.name} $raw")
            }
        }
    }

    @Test
    fun `S4 absent or null purpose is none with no finding, next to a declared one`() {
        for (p in places) {
            for (mode in ParseMode.values()) {
                val doc = document(p.yaml(entry(null), entry("~"), entry("goal")), mode)

                assertEquals(listOf(null, null, NotePurpose.GOAL), p.entries(doc).map { it.purpose }, "${p.name} $mode")
                assertEquals(emptyList(), doc.errors.map { it.path }, "${p.name} $mode")
                assertEquals(emptyList(), doc.warningViolations.map { it.path }, "${p.name} $mode")
            }
        }
    }

    @Test
    fun `S5 validate gives exactly one error at the purpose path for an unknown value`() {
        val validator = ConfigValidator(NetworkntConfigStructuralValidator(), GlobalConfigSource { null })
        for (p in places) {
            val result = validator.validate(p.yaml(entry("acceptance-claims")), YamlConfigDocumentParser, ConfigScope.ROOT)

            assertEquals(listOf("${p.pointer}/purpose"), result.errors.map { it.path }, "${p.name}: ${result.errors}")
            val ok = validator.validate(p.yaml(entry("goal")), YamlConfigDocumentParser, ConfigScope.ROOT)
            assertEquals(emptyList(), ok.errors, p.name)
        }
    }

    @Test
    fun `S6 the JSON Schema purpose enum equals the NotePurpose wire set`() {
        val text = NotePurposeParseTest::class.java.getResource("/config/config.schema.json")!!.readText()
        val purpose =
            Json
                .parseToJsonElement(text)
                .jsonObject
                .getValue("\$defs")
                .jsonObject
                .getValue("noteEntry")
                .jsonObject
                .getValue("properties")
                .jsonObject
                .getValue("purpose")
                .jsonObject
        assertEquals(NotePurpose.entries.map { it.wire }, purpose.getValue("enum").jsonArray.map { it.jsonPrimitive.content })
    }
}
