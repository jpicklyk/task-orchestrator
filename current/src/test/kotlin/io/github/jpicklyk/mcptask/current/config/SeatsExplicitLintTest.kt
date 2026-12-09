package io.github.jpicklyk.mcptask.current.config

import io.github.jpicklyk.mcptask.current.config.internal.wire.NetworkntConfigStructuralValidator
import io.github.jpicklyk.mcptask.current.config.internal.wire.YamlConfigDocumentParser
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import io.github.jpicklyk.mcptask.current.model.error.ConfigViolation
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

/**
 * Decision 0024's `config validate` advisories, both warning-only lint findings: a declared seat that declares no `skills`,
 * and a seat of a type whose dispatch resolves without a model or an effort. The dispatch is its type's `default_traits`
 * dispatch for the seat (the seat override over the phase profile), each field that leaves unset, or clears with an
 * explicit `null`, taking the seat entry's value: a trait clear removes only the traits' value.
 */
class SeatsExplicitLintTest {
    private val validator = ConfigValidator(NetworkntConfigStructuralValidator(), GlobalConfigSource { null })

    private fun yaml(vararg lines: String): String = lines.joinToString("\n") + "\n"

    private fun lint(text: String): List<ConfigViolation> {
        val outcome = YamlConfigDocumentParser.parse(text, warnOnMissingSchemas = false, mode = ParseMode.STRICT)
        val p = assertIs<ConfigDocumentParser.Outcome.Parsed>(outcome, "fixture must parse: $outcome")
        val validation = validator.validate(p, ConfigScope.ROOT, null)
        assertEquals(emptyList(), validation.errors, "fixture must validate")
        assertTrue(validation.warnings.none { "skills" in it.reason || "dispatch" in it.reason }, "advisories are lint only")
        return validator.lint(p, null, emptySet())
    }

    private fun noSkills(findings: List<ConfigViolation>): List<String> =
        findings.filter { "declares no skills" in it.reason }.map { it.path }

    private fun noDispatch(findings: List<ConfigViolation>): List<ConfigViolation> =
        findings.filter { "resolves its dispatch without" in it.reason }

    private fun typeDoc(
        seatKeys: String,
        vararg rest: String
    ): String =
        yaml(
            "work_item_schemas:",
            "  x:",
            *rest,
            "    seats:",
            "      - { name: implementer, phase: work, enters: true$seatKeys }",
            "    notes:",
            "      - { key: n, role: work, required: true, seat: implementer }"
        )

    @Test
    fun `a seat that declares no skills is flagged, an empty or a declared list is not`() {
        assertEquals(listOf("/work_item_schemas/x/seats/0"), noSkills(lint(typeDoc(", model: m, effort: low"))))
        assertEquals(emptyList(), noSkills(lint(typeDoc(", skills: [], model: m, effort: low"))))
        assertEquals(emptyList(), noSkills(lint(typeDoc(", skills: [s1], model: m, effort: low"))))
    }

    @Test
    fun `a trait seat that declares no skills is flagged at the trait seat`() {
        val text =
            yaml(
                "traits:",
                "  t:",
                "    applies_when: always",
                "    seats:",
                "      - { name: checker, phase: work }",
                "    notes:",
                "      - { key: c, role: work, required: true, seat: checker }"
            )
        assertEquals(listOf("/traits/t/seats/0"), noSkills(lint(text)))
    }

    @Test
    fun `a seat with a model and an effort on its entry is not flagged, one missing either is, naming what is missing`() {
        assertEquals(emptyList(), noDispatch(lint(typeDoc(", skills: [s], model: m, effort: low"))))
        val missingEffort = noDispatch(lint(typeDoc(", skills: [s], model: m")))
        assertEquals(listOf("/work_item_schemas/x/seats/0"), missingEffort.map { it.path })
        assertTrue("without effort" in missingEffort.single().reason, missingEffort.single().reason)
        val missingBoth = noDispatch(lint(typeDoc(", skills: [s]")))
        assertTrue("without model or effort" in missingBoth.single().reason, missingBoth.single().reason)
    }

    @Test
    fun `a default trait's phase dispatch supplies a field the seat lacks`() {
        val traits =
            arrayOf(
                "traits:",
                "  d:",
                "    applies_when: always",
                "    notes: []",
                "    dispatch:",
                "      work: { effort: high }"
            )
        val text = typeDoc(", skills: [s], model: m", "    default_traits: [d]") + yaml(*traits)
        assertEquals(emptyList(), noDispatch(lint(text)))
    }

    @Test
    fun `a default trait's seat override that clears a field clears only the traits' value, so the seat entry's applies`() {
        val traits =
            arrayOf(
                "traits:",
                "  d:",
                "    applies_when: always",
                "    notes: []",
                "    dispatch:",
                "      work:",
                "        seats:",
                "          implementer: { effort: null, agent: a }"
            )
        assertEquals(
            emptyList(),
            noDispatch(lint(typeDoc(", skills: [s], model: m, effort: low", "    default_traits: [d]") + yaml(*traits)))
        )
        val findings = noDispatch(lint(typeDoc(", skills: [s], model: m", "    default_traits: [d]") + yaml(*traits)))
        assertEquals(listOf("/work_item_schemas/x/seats/0"), findings.map { it.path }, "control: no seat effort to fall back to")
        assertTrue("without effort" in findings.single().reason, findings.single().reason)
    }

    @Test
    fun `a trait phase dispatch that clears nothing still lets the seat entry supply the rest`() {
        val traits =
            arrayOf(
                "traits:",
                "  d:",
                "    applies_when: always",
                "    notes: []",
                "    dispatch:",
                "      work: { agent: a }"
            )
        assertEquals(
            emptyList(),
            noDispatch(lint(typeDoc(", skills: [s], model: m, effort: low", "    default_traits: [d]") + yaml(*traits)))
        )
    }

    @Test
    fun `a seat a default trait brings is checked for the type and reported at the default_traits entry`() {
        val text =
            yaml(
                "work_item_schemas:",
                "  x:",
                "    default_traits: [other, t]",
                "    notes: []",
                "traits:",
                "  other:",
                "    applies_when: always",
                "    notes: []",
                "  t:",
                "    applies_when: always",
                "    seats:",
                "      - { name: checker, phase: work, skills: [s], model: m }",
                "    notes:",
                "      - { key: c, role: work, required: true, seat: checker }"
            )
        val findings = noDispatch(lint(text))
        assertEquals(listOf("/work_item_schemas/x/default_traits/1"), findings.map { it.path })
        assertTrue("from trait 't'" in findings.single().reason, findings.single().reason)
    }

    @Test
    fun `a type that declares no seats draws no dispatch advisory`() {
        val text = yaml("work_item_schemas:", "  x:", "    notes:", "      - { key: n, role: work, required: true }")
        assertEquals(emptyList(), noDispatch(lint(text)))
    }
}
