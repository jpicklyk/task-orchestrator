package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ConfigDocumentParser
import io.github.jpicklyk.mcptask.current.config.ParseMode
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequest
import io.github.jpicklyk.mcptask.current.model.schema.SatisfiedBy
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Parsing a note entry's `satisfied_by` (item 9187b8b9, decision 0012).
 *
 * Oracle: `{decision_class, options, conditional_options?}` on a `required: true` entry. A decision class matches
 * [DecisionRequest.CLASS_NAME], an option key [DecisionRequest.OPTION_KEY]; each list given is non-empty and no key
 * appears twice within or across the lists. Anything else is a soft finding at the most specific path (an error under
 * STRICT, a warning under MIGRATION) with the entry kept and no `satisfiedBy`.
 */
class SatisfiedByParseTest {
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
        fun yaml(entry: String): String = wrap("      - $entry\n")

        fun entry(doc: ConfigDocument): NoteSchemaEntry = pick(doc).single()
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

    private fun entry(
        satisfiedBy: String,
        required: String? = "true"
    ): String = "{ key: n, role: review" + (required?.let { ", required: $it" } ?: "") + ", satisfied_by: $satisfiedBy }"

    /** [raw] is the offending value; [suffix] the finding's path below the entry. */
    private fun assertRefused(
        raw: String,
        suffix: String,
        required: String? = "true"
    ) {
        for (p in places) {
            val yaml = p.yaml(entry(raw, required))
            val label = "${p.name} required=$required $raw"

            val strict = document(yaml, ParseMode.STRICT)
            assertEquals(listOf("${p.pointer}$suffix"), strict.errors.map { it.path }, label)
            assertTrue(
                !strict.errors
                    .single()
                    .reason
                    .endsWith("ignoring"),
                label
            )
            assertNull(p.entry(strict).satisfiedBy, label)

            val migration = document(yaml, ParseMode.MIGRATION)
            assertEquals(emptyList(), migration.errors, label)
            assertEquals(listOf("${p.pointer}$suffix"), migration.warningViolations.map { it.path }, label)
            assertEquals("n", p.entry(migration).key, label)
            assertNull(p.entry(migration).satisfiedBy, label)
        }
    }

    @Test
    fun `S1 a declared satisfied_by parses on schema and trait entries, with and without conditional options`() {
        for (p in places) {
            val full =
                document(
                    p.yaml(entry("{ decision_class: acceptance, options: [accept], conditional_options: [accept-on-green] }")),
                    ParseMode.STRICT
                )
            assertEquals(emptyList(), full.errors.map { it.path }, p.name)
            assertEquals(SatisfiedBy("acceptance", listOf("accept"), listOf("accept-on-green")), p.entry(full).satisfiedBy, p.name)

            val bare = document(p.yaml(entry("{ decision_class: acceptance, options: [accept] }")), ParseMode.STRICT)
            assertEquals(emptyList(), bare.errors.map { it.path }, p.name)
            assertEquals(SatisfiedBy("acceptance", listOf("accept")), p.entry(bare).satisfiedBy, p.name)
        }
    }

    @Test
    fun `absent or null satisfied_by is none with no finding`() {
        for (p in places) {
            for (mode in ParseMode.values()) {
                for (yaml in listOf(p.yaml("{ key: n, role: review }"), p.yaml(entry("~")))) {
                    val doc = document(yaml, mode)
                    assertNull(p.entry(doc).satisfiedBy, "${p.name} $mode")
                    assertEquals(emptyList(), doc.errors.map { it.path }, "${p.name} $mode")
                    assertEquals(emptyList(), doc.warningViolations.map { it.path }, "${p.name} $mode")
                }
            }
        }
    }

    @Test
    fun `S6 a bad or missing decision class is refused at decision_class`() {
        for (value in listOf("Acceptance", "''", "5", "a${"b".repeat(64)}")) {
            assertRefused("{ decision_class: $value, options: [accept] }", "/satisfied_by/decision_class")
        }
        assertRefused("{ options: [accept] }", "/satisfied_by/decision_class")
    }

    @Test
    fun `S7 a bad option key is refused at its index in either list`() {
        for (bad in listOf("Accept", "1x", "a".repeat(33), "7")) {
            assertRefused("{ decision_class: c, options: [ok, $bad] }", "/satisfied_by/options/1")
            assertRefused(
                "{ decision_class: c, options: [ok], conditional_options: [$bad] }",
                "/satisfied_by/conditional_options/0"
            )
        }
    }

    @Test
    fun `S8 a missing, empty or non-list options value is refused`() {
        assertRefused("{ decision_class: c }", "/satisfied_by/options")
        assertRefused("{ decision_class: c, options: [] }", "/satisfied_by/options")
        assertRefused("{ decision_class: c, options: accept }", "/satisfied_by/options")
        assertRefused("{ decision_class: c, options: [ok], conditional_options: [] }", "/satisfied_by/conditional_options")
        assertRefused("{ decision_class: c, options: [ok], conditional_options: x }", "/satisfied_by/conditional_options")
    }

    @Test
    fun `S9 a key listed twice within or across the lists is refused at its second place`() {
        assertRefused("{ decision_class: c, options: [accept, accept] }", "/satisfied_by/options/1")
        assertRefused(
            "{ decision_class: c, options: [accept], conditional_options: [accept] }",
            "/satisfied_by/conditional_options/0"
        )
        assertRefused(
            "{ decision_class: c, options: [a], conditional_options: [b, b] }",
            "/satisfied_by/conditional_options/1"
        )
    }

    @Test
    fun `S10 satisfied_by needs required true`() {
        val valid = "{ decision_class: c, options: [accept] }"
        assertRefused(valid, "/satisfied_by", required = "false")
        assertRefused(valid, "/satisfied_by", required = null)
    }

    @Test
    fun `S11 an unknown sub-key and a non-map value are refused`() {
        assertRefused("{ class: c, options: [accept] }", "/satisfied_by/class")
        assertRefused("{ decision_class: c, options: [accept], extra: 1 }", "/satisfied_by/extra")
        assertRefused("x", "/satisfied_by")
    }

    @Test
    fun `S14 the JSON Schema matches the parser's key set and the decision patterns`() {
        val text = SatisfiedByParseTest::class.java.getResource("/config/config.schema.json")!!.readText()
        val schema =
            Json
                .parseToJsonElement(text)
                .jsonObject
                .getValue("\$defs")
                .jsonObject
                .getValue("noteEntry")
                .jsonObject
                .getValue("properties")
                .jsonObject
                .getValue("satisfied_by")
                .jsonObject

        fun JsonObject.at(name: String) = getValue(name).jsonObject

        fun JsonObject.text(name: String) = getValue(name).jsonPrimitive.content

        val properties = schema.at("properties")
        assertEquals(ConfigKeyCatalog.NOTE_SATISFIED_BY, properties.keys)
        assertEquals(false, schema.getValue("additionalProperties").jsonPrimitive.boolean)
        assertEquals(listOf("decision_class", "options"), schema.getValue("required").jsonArray.map { it.jsonPrimitive.content })
        assertEquals(DecisionRequest.CLASS_NAME.pattern, properties.at("decision_class").text("pattern"))
        for (list in listOf("options", "conditional_options")) {
            val node = properties.at(list)
            assertEquals(DecisionRequest.OPTION_KEY.pattern, node.at("items").text("pattern"), list)
            assertEquals(1, node.getValue("minItems").jsonPrimitive.int, list)
            assertEquals(true, node.getValue("uniqueItems").jsonPrimitive.boolean, list)
        }
    }
}
