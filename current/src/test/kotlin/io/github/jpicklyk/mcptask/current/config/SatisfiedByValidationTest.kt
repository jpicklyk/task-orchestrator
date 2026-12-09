package io.github.jpicklyk.mcptask.current.config

import io.github.jpicklyk.mcptask.current.config.internal.wire.NetworkntConfigStructuralValidator
import io.github.jpicklyk.mcptask.current.config.internal.wire.YamlConfigDocumentParser
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import io.github.jpicklyk.mcptask.current.model.error.ConfigViolation
import io.github.jpicklyk.mcptask.current.run.internal.app.DecisionClasses
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

/**
 * Validating `satisfied_by` (item 9187b8b9): a strict validation refuses an entry that is not usable and a second such
 * entry in one type, and warns when the named decision class is human-only or declared nowhere. Errors are asserted by
 * path presence: the structural pass may add findings of its own at a parent path.
 */
class SatisfiedByValidationTest {
    private fun validate(
        yaml: String,
        server: String? = null,
        scope: ConfigScope = ConfigScope.ROOT
    ): ConfigValidationResult {
        val layer =
            server?.let {
                val parsed = assertIs<ConfigDocumentParser.Outcome.Parsed>(YamlConfigDocumentParser.parse(it, false, ParseMode.STRICT))
                ConfigLayer(parsed.document, null, ConfigSource.GLOBAL)
            }
        val validator = ConfigValidator(NetworkntConfigStructuralValidator(), GlobalConfigSource { layer })
        return validator.validate(yaml, YamlConfigDocumentParser, scope)
    }

    private fun note(
        key: String,
        decisionClass: String = "question",
        options: String = "[accept]"
    ): String = "      - { key: $key, role: review, required: true, satisfied_by: { decision_class: $decisionClass, options: $options } }\n"

    private fun plain(key: String): String = "      - { key: $key, role: review, required: true }\n"

    private fun schema(
        notes: String,
        defaultTraits: String? = null
    ): String =
        "work_item_schemas:\n  t:\n" +
            (defaultTraits?.let { "    default_traits: $it\n" } ?: "") +
            "    notes:\n$notes"

    private fun trait(
        notes: String,
        name: String = "n"
    ): String = "traits:\n  $name:\n    notes:\n$notes"

    private fun classes(vararg entries: Pair<String, String>): String =
        "decision_classes:\n" + entries.joinToString("") { (name, answerers) -> "  $name: { answerers: $answerers }\n" }

    private fun ConfigValidationResult.classWarnings(): List<ConfigViolation> = warnings.filter { it.reason.contains("decision class") }

    private fun ConfigValidationResult.errorPaths(): List<String> = errors.map { it.path }

    @Test
    fun `an unusable satisfied_by is a strict validation error at its own path`() {
        val cases =
            mapOf(
                "{ decision_class: Acceptance, options: [a] }" to "/decision_class",
                "{ decision_class: c, options: [Accept] }" to "/options/0",
                "{ decision_class: c, options: [] }" to "/options",
                "{ decision_class: c, options: [a], conditional_options: [a] }" to "/conditional_options/0"
            )
        for ((value, suffix) in cases) {
            val result = validate(schema("      - { key: n, role: review, required: true, satisfied_by: $value }\n"))
            assertTrue("/work_item_schemas/t/notes/0/satisfied_by$suffix" in result.errorPaths(), "$value: ${result.errors}")
        }
        val optional = validate(schema("      - { key: n, role: review, satisfied_by: { decision_class: c, options: [a] } }\n"))
        assertTrue("/work_item_schemas/t/notes/0/satisfied_by" in optional.errorPaths(), "${optional.errors}")
    }

    @Test
    fun `S12 two satisfied_by entries in one schema are an error`() {
        val result = validate(schema(note("a") + note("b")))

        assertEquals(listOf("/work_item_schemas/t"), result.errorPaths(), "${result.errors}")
        val reason = result.errors.single().reason
        assertTrue("'a'" in reason && "'b'" in reason, reason)
        assertEquals(emptyList(), validate(schema(note("a") + plain("b"))).errors)
    }

    @Test
    fun `S12 a schema entry and a default trait entry together are an error`() {
        val document = schema(note("a"), defaultTraits = "[n]") + trait(note("b"))

        assertEquals(listOf("/work_item_schemas/t"), validate(document).errorPaths())

        val fromServer = validate(schema(note("a"), defaultTraits = "[n]"), server = trait(note("b")))
        assertEquals(listOf("/work_item_schemas/t"), fromServer.errorPaths(), "${fromServer.errors}")
    }

    @Test
    fun `S12 two entries in one trait are an error, and one key declared by schema and trait is not`() {
        assertEquals(listOf("/traits/n"), validate(trait(note("a") + note("b"))).errorPaths())

        val sameKey = validate(schema(note("a"), defaultTraits = "[n]") + trait(note("a")))
        assertEquals(emptyList(), sameKey.errors)
    }

    @Test
    fun `S15 an undeclared class warns, naming the note and the class, and does not reject`() {
        val result = validate(schema(note("sign-off", "acceptance")))

        assertTrue(result.isValid, "${result.errors}")
        val warning = result.classWarnings().single()
        assertEquals("/work_item_schemas/t", warning.path)
        assertTrue("'sign-off'" in warning.reason && "'acceptance'" in warning.reason, warning.reason)
    }

    @Test
    fun `S16 a human-only class warns wherever it is declared`() {
        val inDocument = validate(schema(note("a", "gate")) + classes("gate" to "human-only"))
        assertEquals(listOf("/work_item_schemas/t"), inDocument.classWarnings().map { it.path })

        val inServer = validate(schema(note("a", "gate")), server = classes("gate" to "human-only"))
        assertEquals(listOf("/work_item_schemas/t"), inServer.classWarnings().map { it.path })

        val builtInRaised = validate(schema(note("a", "deviation")) + classes("deviation" to "human-only"))
        assertEquals(listOf("/work_item_schemas/t"), builtInRaised.classWarnings().map { it.path })

        val onTrait = validate(trait(note("a", "gate")) + classes("gate" to "human-only"))
        assertEquals(listOf("/traits/n"), onTrait.classWarnings().map { it.path })

        val serverTrait =
            validate(
                schema(plain("p"), defaultTraits = "[n]") + classes("gate" to "human-only"),
                server = trait(note("a", "gate")) + classes("gate" to "director-or-human")
            )
        assertEquals(listOf("/work_item_schemas/t"), serverTrait.classWarnings().map { it.path })
    }

    @Test
    fun `S17 a class a director may answer draws no warning`() {
        val inServer = validate(schema(note("a", "gate")), server = classes("gate" to "director-or-human"))
        assertEquals(emptyList(), inServer.classWarnings())

        assertEquals(emptyList(), validate(schema(note("a", "question"))).classWarnings())

        val replaced =
            validate(
                schema(note("a", "gate")) + classes("gate" to "director-or-human"),
                server = classes("gate" to "human-only")
            )
        assertEquals(emptyList(), replaced.classWarnings())
    }

    @Test
    fun `a server document is checked against its own classes`() {
        val result = validate(schema(note("a", "gate")) + classes("gate" to "director-or-human"), scope = ConfigScope.SERVER)

        assertEquals(emptyList(), result.classWarnings())
    }

    @Test
    fun `S18 the validator's built-in class names are the run slice's built-in classes`() {
        assertEquals(DecisionClasses.BUILT_IN.keys, ConfigValidator.BUILT_IN_DECISION_CLASSES)
    }
}
