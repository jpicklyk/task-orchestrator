package io.github.jpicklyk.mcptask.current.config.internal.app

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ConfigDocumentParser
import io.github.jpicklyk.mcptask.current.config.ConfigLayer
import io.github.jpicklyk.mcptask.current.config.ConfigSource
import io.github.jpicklyk.mcptask.current.config.ConfigValidationResult
import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.config.GlobalConfigSource
import io.github.jpicklyk.mcptask.current.config.ParseMode
import io.github.jpicklyk.mcptask.current.config.internal.wire.ConfigKeyCatalog
import io.github.jpicklyk.mcptask.current.config.internal.wire.NetworkntConfigStructuralValidator
import io.github.jpicklyk.mcptask.current.config.internal.wire.YamlConfigDocumentParser
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import io.github.jpicklyk.mcptask.current.model.error.ConfigViolation
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

/**
 * Plan c2fe1d46 tests T1-T4 and T11: the trait-level `seat_rules` key, a mapping from a seat name to the rule keys a
 * trait adds to that seat. Parse and lint side only; the merge into a served seat is T5-T10.
 *
 * Oracle: plan decision D1. The list parses as a seat's `rules:` list does (an invalid element is a finding and the valid
 * ones are kept, duplicates collapse). A non-mapping value is a finding at `/traits/<t>/seat_rules` and is ignored. A seat
 * name that is reserved (`orchestrator`, `director`, `unowned`) is a finding at its own pointer and is ignored. A finding is
 * a warning in MIGRATION and an error in STRICT. Each negative has a twin that differs only in the faulty value.
 */
class TraitSeatRulesConfigTest {
    private fun yaml(vararg lines: String): String = lines.joinToString("\n") + "\n"

    private fun parse(
        text: String,
        mode: ParseMode = ParseMode.MIGRATION
    ): ConfigDocument {
        val outcome = YamlConfigDocumentParser.parse(text, warnOnMissingSchemas = false, mode = mode)
        return assertIs<ConfigDocumentParser.Outcome.Parsed>(outcome, "fixture must parse: $outcome").document
    }

    private val validator = ConfigValidator(NetworkntConfigStructuralValidator(), GlobalConfigSource { null })

    private fun validate(text: String): ConfigValidationResult = validator.validate(text, YamlConfigDocumentParser, ConfigScope.ROOT)

    private fun traitText(vararg seatRulesLines: String): String = yaml("traits:", "  t:", "    seat_rules:", *seatRulesLines)

    @Test
    fun `T1 seat_rules parses in declared order and the twin validates clean in STRICT`() {
        val text = traitText("      implementer: [b-rule, a-rule]", "      reviewer: [c-rule]")
        val doc = parse(text)
        assertEquals(
            mapOf("t" to mapOf("implementer" to listOf("b-rule", "a-rule"), "reviewer" to listOf("c-rule"))),
            doc.traitSeatRules
        )
        val seats = doc.traitSeatRules.getValue("t")
        assertEquals(listOf("implementer", "reviewer"), seats.keys.toList())
        assertEquals(emptyList(), validate(text).errors)
        assertEquals(emptyList(), parse(text, ParseMode.STRICT).errors)
        // twin: a trait without the key is absent from the map
        assertEquals(emptyMap(), parse(yaml("traits:", "  t:", "    description: x")).traitSeatRules)
    }

    @Test
    fun `T2 a non-mapping value is one finding at the key, a warning in MIGRATION and an error in STRICT`() {
        val text = yaml("traits:", "  t:", "    seat_rules: [implementer]")
        val migration = parse(text)
        assertEquals(emptyMap(), migration.traitSeatRules)
        assertTrue(migration.warnings.any { "seat_rules" in it && "'t'" in it }, "${migration.warnings}")
        val strict = parse(text, ParseMode.STRICT)
        assertEquals(listOf("/traits/t/seat_rules"), strict.errors.map { it.path })
        assertTrue("mapping" in strict.errors.single().reason, strict.errors.single().reason)
        assertEquals(emptyMap(), strict.traitSeatRules)
        assertTrue(validate(text).errors.isNotEmpty())
    }

    @Test
    fun `T3 a bad rule key is a finding at its index and the valid keys are kept`() {
        val text = traitText("      implementer: [good-one, Bad Key, good-two, good-one]")
        val strict = parse(text, ParseMode.STRICT)
        assertEquals(listOf("/traits/t/seat_rules/implementer/1"), strict.errors.map { it.path })
        assertEquals(mapOf("t" to mapOf("implementer" to listOf("good-one", "good-two"))), strict.traitSeatRules)
        val migration = parse(text)
        assertTrue(migration.warnings.any { "Bad Key" in it }, "${migration.warnings}")
        assertEquals(strict.traitSeatRules, migration.traitSeatRules)
        // twin: the same list without the bad element has no finding
        assertEquals(emptyList(), parse(traitText("      implementer: [good-one, good-two]"), ParseMode.STRICT).errors)
    }

    @Test
    fun `T4 a reserved seat name is a finding at its own pointer and is ignored`() {
        for (reserved in listOf("orchestrator", "director", "unowned")) {
            val text = traitText("      implementer: [keep-me]", "      $reserved: [x]")
            val strict = parse(text, ParseMode.STRICT)
            assertEquals(listOf("/traits/t/seat_rules/$reserved"), strict.errors.map { it.path }, reserved)
            assertEquals(mapOf("t" to mapOf("implementer" to listOf("keep-me"))), strict.traitSeatRules, reserved)
        }
        val orchestrator = parse(traitText("      orchestrator: [x]"), ParseMode.STRICT).errors.single()
        assertTrue("orchestrator:" in orchestrator.reason, orchestrator.reason)
        // twin: a non-reserved name raises nothing
        assertEquals(emptyList(), parse(traitText("      implementer: [x]"), ParseMode.STRICT).errors)
    }

    private fun lintFindings(
        text: String,
        server: String
    ): List<ConfigViolation> {
        val strict = YamlConfigDocumentParser.parse(text, warnOnMissingSchemas = false, mode = ParseMode.STRICT)
        val parsed = assertIs<ConfigDocumentParser.Outcome.Parsed>(strict, "fixture must parse under STRICT: $strict")
        assertEquals(emptyList(), parsed.document.errors, "fixture must be STRICT-clean")
        val layer = ConfigLayer(parse(server, ParseMode.STRICT), "server-fp", ConfigSource.GLOBAL)
        return validator.lint(parsed, layer, emptySet()).filter { it.path == "/traits/t" }
    }

    @Test
    fun `T11 the catalog names seat_rules and the L5 lint lists it as what differs`() {
        assertTrue("seat_rules" in ConfigKeyCatalog.TRAIT_LEVEL)
        val body = arrayOf("    notes:", "      - key: n", "        role: queue")
        val withKeys = yaml("traits:", "  t:", *body, "    seat_rules:", "      implementer: [a]")
        val withOther = yaml("traits:", "  t:", *body, "    seat_rules:", "      implementer: [b]")
        val without = yaml("traits:", "  t:", *body)
        val differs = lintFindings(withKeys, without)
        assertTrue(differs.any { "differs in: seat_rules" in it.reason }, "$differs")
        assertTrue(lintFindings(withKeys, withOther).any { "differs in: seat_rules" in it.reason })
        // twin: equal traits shadow an identical server trait and name no difference
        val same = lintFindings(withKeys, withKeys)
        assertTrue(same.any { "shadows an identical server trait" in it.reason }, "$same")
        assertTrue(same.none { "differs in" in it.reason }, "$same")
    }
}
