package io.github.jpicklyk.mcptask.current.config.internal.app

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ConfigDocumentParser
import io.github.jpicklyk.mcptask.current.config.ConfigLayer
import io.github.jpicklyk.mcptask.current.config.ConfigSource
import io.github.jpicklyk.mcptask.current.config.ConfigValidationResult
import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.config.GlobalConfigSource
import io.github.jpicklyk.mcptask.current.config.LayerBackedGlobalLookup
import io.github.jpicklyk.mcptask.current.config.ParseMode
import io.github.jpicklyk.mcptask.current.config.internal.wire.ConfigKeyCatalog
import io.github.jpicklyk.mcptask.current.config.internal.wire.NetworkntConfigStructuralValidator
import io.github.jpicklyk.mcptask.current.config.internal.wire.YamlConfigDocumentParser
import io.github.jpicklyk.mcptask.current.lifecycle.internal.app.buildSeatsJson
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import io.github.jpicklyk.mcptask.current.model.error.ConfigViolation
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.schema.SeatDefinition
import io.github.jpicklyk.mcptask.current.model.schema.WorkItemSchema
import io.github.jpicklyk.mcptask.current.test.seatRulesByTrait
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.util.UUID
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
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
            doc.seatRulesByTrait()
        )
        val seats = doc.traits.getValue("t").seatRules
        assertEquals(listOf("implementer", "reviewer"), seats.keys.toList())
        assertEquals(emptyList(), validate(text).errors)
        assertEquals(emptyList(), parse(text, ParseMode.STRICT).errors)
        // twin: a trait without the key is absent from the map
        assertEquals(emptyMap(), parse(yaml("traits:", "  t:", "    description: x")).seatRulesByTrait())
    }

    @Test
    fun `T2 a non-mapping value is one finding at the key, a warning in MIGRATION and an error in STRICT`() {
        val text = yaml("traits:", "  t:", "    seat_rules: [implementer]")
        val migration = parse(text)
        assertEquals(emptyMap(), migration.seatRulesByTrait())
        assertTrue(migration.warnings.any { "seat_rules" in it && "'t'" in it }, "${migration.warnings}")
        val strict = parse(text, ParseMode.STRICT)
        assertEquals(listOf("/traits/t/seat_rules"), strict.errors.map { it.path })
        assertTrue("mapping" in strict.errors.single().reason, strict.errors.single().reason)
        assertEquals(emptyMap(), strict.seatRulesByTrait())
        assertTrue(validate(text).errors.isNotEmpty())
    }

    @Test
    fun `T3 a bad rule key is a finding at its index and the valid keys are kept`() {
        val text = traitText("      implementer: [good-one, Bad Key, good-two, good-one]")
        val strict = parse(text, ParseMode.STRICT)
        assertEquals(listOf("/traits/t/seat_rules/implementer/1"), strict.errors.map { it.path })
        assertEquals(mapOf("t" to mapOf("implementer" to listOf("good-one", "good-two"))), strict.seatRulesByTrait())
        val migration = parse(text)
        assertTrue(migration.warnings.any { "Bad Key" in it }, "${migration.warnings}")
        assertEquals(strict.seatRulesByTrait(), migration.seatRulesByTrait())
        // twin: the same list without the bad element has no finding
        assertEquals(emptyList(), parse(traitText("      implementer: [good-one, good-two]"), ParseMode.STRICT).errors)
    }

    @Test
    fun `T4 a reserved seat name is a finding at its own pointer and is ignored`() {
        for (reserved in listOf("orchestrator", "director", "unowned")) {
            val text = traitText("      implementer: [keep-me]", "      $reserved: [x]")
            val strict = parse(text, ParseMode.STRICT)
            assertEquals(listOf("/traits/t/seat_rules/$reserved"), strict.errors.map { it.path }, reserved)
            assertEquals(mapOf("t" to mapOf("implementer" to listOf("keep-me"))), strict.seatRulesByTrait(), reserved)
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

    // ------------------------------------------------------------------ resolve side (T5-T10)

    private val featureTask =
        WorkItemSchema(
            type = "feature-task",
            notes = emptyList(),
            seats =
                listOf(
                    SeatDefinition("planner", Role.QUEUE, rules = listOf("p-rule")),
                    SeatDefinition("implementer", Role.WORK, enters = true, rules = listOf("own-1", "own-2"))
                )
        )

    private fun layered(
        server: ConfigDocument,
        perRoot: ConfigDocument? = null
    ): LayeredConfig =
        LayeredConfig(
            UUID.randomUUID(),
            perRoot?.let { ConfigLayer(it, "root-fp", ConfigSource.PER_ROOT) },
            LayerBackedGlobalLookup(ConfigLayer(server, "global-fp", ConfigSource.GLOBAL))
        )

    private fun docOf(vararg lines: String): ConfigDocument = parse(yaml(*lines), ParseMode.STRICT)

    private val testTrait =
        arrayOf(
            "traits:",
            "  needs-test:",
            "    notes:",
            "      - key: tn",
            "        role: queue",
            "    seat_rules:",
            "      implementer: [own-2, trait-1, trait-2]"
        )

    private fun merged(
        config: LayeredConfig,
        vararg traits: String
    ): WorkItemSchema = TraitResolver(config).mergeSchema(featureTask, traits.toList())

    private fun WorkItemSchema.rulesOf(seat: String): List<String>? = seats.single { it.name == seat }.rules

    @Test
    fun `T5 the served implementer rules are its own list then the trait keys, in order`() {
        val schema = merged(layered(docOf(*testTrait)), "needs-test")
        assertEquals(listOf("own-1", "own-2", "trait-1", "trait-2"), schema.rulesOf("implementer"))
        val served = assertNotNull(buildSeatsJson(schema.seats))
        val implementer = served.map { it.jsonObject }.single { it.getValue("name").jsonPrimitive.content == "implementer" }
        assertEquals(
            listOf("own-1", "own-2", "trait-1", "trait-2"),
            implementer.getValue("rules").jsonArray.map { it.jsonPrimitive.content }
        )
        assertEquals(listOf("p-rule"), schema.rulesOf("planner"), "a seat the trait does not name is unchanged")
    }

    @Test
    fun `T6 a key already in the seat's list keeps its first position and is not duplicated`() {
        val schema = merged(layered(docOf(*testTrait)), "needs-test")
        assertEquals(1, schema.rulesOf("implementer")!!.count { it == "own-2" })
        // twin: a trait naming only new keys adds each of them
        val twin =
            docOf(
                "traits:",
                "  t2:",
                "    notes:",
                "      - key: tn",
                "        role: queue",
                "    seat_rules:",
                "      implementer: [fresh]"
            )
        assertEquals(listOf("own-1", "own-2", "fresh"), merged(layered(twin), "t2").rulesOf("implementer"))
    }

    @Test
    fun `T6b a seat that declares no list takes exactly the trait keys`() {
        val base = featureTask.copy(seats = listOf(SeatDefinition("implementer", Role.WORK, enters = true)))
        val config = layered(docOf(*testTrait))
        assertNull(base.seats.single().rules)
        val schema = TraitResolver(config).mergeSchema(base, listOf("needs-test"))
        assertEquals(listOf("own-2", "trait-1", "trait-2"), schema.rulesOf("implementer"))
    }

    @Test
    fun `T7 a seat added by a later trait receives the keys of an earlier trait`() {
        val doc =
            docOf(
                "traits:",
                "  early:",
                "    notes:",
                "      - key: en",
                "        role: queue",
                "    seat_rules:",
                "      reviewer: [early-key]",
                "  late:",
                "    notes:",
                "      - key: ln",
                "        role: queue",
                "    seats:",
                "      - name: reviewer",
                "        phase: review",
                "        rules: [rev-own]"
            )
        val schema = merged(layered(doc), "early", "late")
        assertEquals(listOf("rev-own", "early-key"), schema.rulesOf("reviewer"))
    }

    @Test
    fun `T8 a seat not on the item is skipped, no other seat changes and nothing throws`() {
        val doc =
            docOf(
                "traits:",
                "  t:",
                "    notes:",
                "      - key: tn",
                "        role: queue",
                "    seat_rules:",
                "      ghost: [x]",
                "      implementer: [kept]"
            )
        val schema = merged(layered(doc), "t")
        assertEquals(featureTask.seats.map { it.name }, schema.seats.map { it.name })
        assertEquals(listOf("p-rule"), schema.rulesOf("planner"))
        assertEquals(listOf("own-1", "own-2", "kept"), schema.rulesOf("implementer"))
        // a trait carrying only seat_rules (no notes, no seats) still applies
        val only = docOf("traits:", "  o:", "    description: d", "    seat_rules:", "      implementer: [solo]")
        assertEquals(listOf("own-1", "own-2", "solo"), merged(layered(only), "o").rulesOf("implementer"))
    }

    @Test
    fun `T9 an item without the trait is unchanged`() {
        val config = layered(docOf(*testTrait))
        assertEquals(featureTask, merged(config))
        assertEquals(listOf("own-1", "own-2"), merged(config, "unknown-trait").rulesOf("implementer"))
    }

    @Test
    fun `T10 a per-root trait without seat_rules shadows the server trait that has them`() {
        val perRoot = docOf("traits:", "  needs-test:", "    notes:", "      - key: tn", "        role: queue")
        val config = layered(docOf(*testTrait), perRoot)
        assertEquals(emptyMap(), config.traitSeatRules("needs-test"))
        assertEquals(listOf("own-1", "own-2"), merged(config, "needs-test").rulesOf("implementer"))
        // twin: with no per-root declaration the server's keys apply
        assertEquals(
            mapOf("implementer" to listOf("own-2", "trait-1", "trait-2")),
            layered(docOf(*testTrait)).traitSeatRules("needs-test")
        )
    }
}
