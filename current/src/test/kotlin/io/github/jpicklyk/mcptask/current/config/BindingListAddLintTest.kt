package io.github.jpicklyk.mcptask.current.config

import io.github.jpicklyk.mcptask.current.config.internal.wire.NetworkntConfigStructuralValidator
import io.github.jpicklyk.mcptask.current.config.internal.wire.YamlConfigDocumentParser
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs

/**
 * Independent tests (test-author seat, item 78418939) for [ConfigValidator.lint] over the `{ add: [..] }` binding-list form:
 * scenario S9 of the frozen test-plan, plus the pointer probes.
 *
 * Oracles (never read from a run): task-scope D7 and acceptance criterion 7 (the warning-only `lint` checks that a seat's `rules`
 * entry is a served rule key and that a seat's `skills` entry is not a served rule; for the add form the raw list is the `add`
 * list and the pointer is `<seat>/rules/add/<j>` or `<seat>/skills/add/<j>`, `j` the position in the document as written), and the
 * plain-list pointer form `<seat>/rules/<j>` that the existing lint tests pin. Lint findings are never errors and never change
 * validity.
 *
 * Negative-assertion conditions: each absence assertion has a twin that serves or names the key so the finding would appear
 * (a served rule key makes the rules finding vanish and the skills finding appear), so a lint that ignores the add form fails
 * the positive legs and a lint that flags everything fails the controls.
 *
 * Domain invariants satisfied by construction: every document parses under STRICT with no errors and validates with no errors
 * (checked by the helper before it asks for findings); at most one `enters: true` seat per schema.
 *
 * Forbidden-construct declaration: none.
 */
class BindingListAddLintTest {
    private val validator = ConfigValidator(NetworkntConfigStructuralValidator(), GlobalConfigSource { null })

    private fun yaml(vararg lines: String): String = lines.joinToString("\n") + "\n"

    private fun parsed(text: String): ConfigDocumentParser.Outcome.Parsed {
        val outcome = YamlConfigDocumentParser.parse(text, warnOnMissingSchemas = false, mode = ParseMode.STRICT)
        val p = assertIs<ConfigDocumentParser.Outcome.Parsed>(outcome, "fixture must parse under STRICT: $outcome")
        assertEquals(emptyList(), p.document.errors, "fixture must be STRICT-clean")
        return p
    }

    private fun lint(
        text: String,
        served: Set<String> = emptySet()
    ): List<ConfigViolation> {
        val p = parsed(text)
        assertEquals(emptyList(), validator.validate(p, ConfigScope.ROOT, null).errors, "fixture must validate without errors")
        return validator.lint(p, null, served)
    }

    private fun List<ConfigViolation>.paths(re: Regex): List<String> = map { it.path }.filter { re.matches(it) }

    private val rulesRe = Regex(".*/seats/\\d+/rules(/add)?/\\d+")
    private val skillsRe = Regex(".*/seats/\\d+/skills(/add)?/\\d+")

    private fun seatDoc(vararg entries: String): String =
        yaml(
            "work_item_schemas:",
            "  x:",
            "    seats:",
            "      - { name: planner, phase: queue, ${entries.joinToString(", ")} }",
            "    notes: []"
        )

    // ------------------------------------------------------------------ S9 (D7, AC7)

    @Test
    fun `S9 a seat rules add entry that is not a served rule is flagged at the add pointer`() {
        val text = seatDoc("rules: {add: [unknown-key]}")
        assertEquals(listOf("/work_item_schemas/x/seats/0/rules/add/0"), lint(text).paths(rulesRe))
    }

    @Test
    fun `S9 the served twin of the same entry is not flagged`() {
        val text = seatDoc("rules: {add: [unknown-key]}")
        assertEquals(emptyList(), lint(text, served = setOf("unknown-key")).paths(rulesRe))
    }

    @Test
    fun `S9 only the unserved entries of an add list are flagged, at their own positions`() {
        val text = seatDoc("rules: {add: [alpha, beta, gamma]}")
        assertEquals(
            listOf("/work_item_schemas/x/seats/0/rules/add/1"),
            lint(text, served = setOf("alpha", "gamma")).paths(rulesRe)
        )
    }

    @Test
    fun `S9 a seat skills add entry that is a served rule key is flagged at the add pointer`() {
        val text = seatDoc("skills: {add: [alpha, \"plugin:x\", other]}")
        assertEquals(
            listOf("/work_item_schemas/x/seats/0/skills/add/0"),
            lint(text, served = setOf("alpha")).paths(skillsRe)
        )
        assertEquals(emptyList(), lint(text, served = emptySet()).paths(skillsRe), "control: nothing served, nothing flagged")
    }

    @Test
    fun `S9 the plain-list twin keeps the plain pointer form`() {
        val rules = seatDoc("rules: [unknown-key]")
        assertEquals(listOf("/work_item_schemas/x/seats/0/rules/0"), lint(rules).paths(rulesRe))
        val skills = seatDoc("skills: [alpha]")
        assertEquals(listOf("/work_item_schemas/x/seats/0/skills/0"), lint(skills, served = setOf("alpha")).paths(skillsRe))
    }

    @Test
    fun `S9 a pointer names the position as written when an earlier add entry is a duplicate`() {
        // Raw entries: 0 alpha (served), 1 alpha (served), 2 beta (unserved). The parser collapses the repeated alpha, so a
        // pointer built from the kept list would name add/1 (a served entry); the oracle is the document as written.
        val text = seatDoc("rules: {add: [alpha, alpha, beta]}")
        assertEquals(
            listOf("/work_item_schemas/x/seats/0/rules/add/2"),
            lint(text, served = setOf("alpha")).paths(rulesRe)
        )
    }

    @Test
    fun `S9 a trait seat is linted in the add form at the trait pointer`() {
        val text =
            yaml(
                "work_item_schemas:",
                "  x:",
                "    notes: []",
                "traits:",
                "  t:",
                "    applies_when: \"Always.\"",
                "    seats:",
                "      - { name: ts, phase: work, rules: {add: [unknown-key]}, skills: {add: [alpha]} }",
                "    notes: []"
            )
        val findings = lint(text, served = setOf("alpha"))
        assertEquals(listOf("/traits/t/seats/0/rules/add/0"), findings.paths(rulesRe))
        assertEquals(listOf("/traits/t/seats/0/skills/add/0"), findings.paths(skillsRe))
    }

    @Test
    fun `S9 an empty add list and a seat without lists give no rules or skills finding`() {
        assertEquals(emptyList(), lint(seatDoc("rules: {add: []}", "skills: {add: []}"), served = setOf("alpha")).paths(rulesRe))
        assertEquals(emptyList(), lint(seatDoc("rules: {add: []}", "skills: {add: []}"), served = setOf("alpha")).paths(skillsRe))
        val bare = yaml("work_item_schemas:", "  x:", "    seats:", "      - { name: planner, phase: queue }", "    notes: []")
        assertEquals(emptyList(), lint(bare, served = setOf("alpha")).paths(rulesRe))
    }
}
