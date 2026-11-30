package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ConfigDocumentParser
import io.github.jpicklyk.mcptask.current.config.ConfigLayer
import io.github.jpicklyk.mcptask.current.config.ConfigSource
import io.github.jpicklyk.mcptask.current.config.ConfigValidationResult
import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.config.ConfigViolation
import io.github.jpicklyk.mcptask.current.config.GlobalConfigSource
import io.github.jpicklyk.mcptask.current.config.LayerBackedGlobalLookup
import io.github.jpicklyk.mcptask.current.config.OrchestratorBinding
import io.github.jpicklyk.mcptask.current.config.ParseMode
import io.github.jpicklyk.mcptask.current.config.RuleService
import io.github.jpicklyk.mcptask.current.config.internal.app.LayeredConfig
import io.github.jpicklyk.mcptask.current.config.internal.app.TraitResolver
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.util.UUID
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Independent tests (test-author seat, item d6d52a41) for the `orchestrator:` block at config root and on a trait:
 * scenarios S1-S7 and S12 of the frozen test-plan, plus the probes the plan lists.
 *
 * Oracles (never read from a run): task-scope D1/D2 (OrchestratorBinding(rules, skills) and the two ConfigDocument members:
 * null/absent when undeclared or not a map), D3 (key catalog), D4 (list semantics: absent = null, [] = none, a bad element is a
 * soft finding at `<block>/<list>/<i>` and is dropped, duplicates collapse to the first position, a non-list is one finding at
 * `<block>/<list>`, a non-map block is one finding at the block, an unknown key is one finding at `<block>/<key>`; a warning in
 * MIGRATION, an error in STRICT), D5 (schema def), AC1-AC5 and AC10, and RuleService.KEY_PATTERN for the rule-key shape.
 *
 * Fixtures: every YAML document is a valid config by construction (traits and schemas carry only keys the format defines);
 * the rule keys used as valid values match `^[a-z0-9][a-z0-9._-]{0,99}$`.
 *
 * Forbidden-construct declaration: none.
 */
class OrchestratorBindingParseTest {
    private fun yaml(vararg lines: String): String = lines.joinToString("\n") + "\n"

    private fun doc(
        yaml: String,
        mode: ParseMode = ParseMode.MIGRATION
    ): ConfigDocument {
        val outcome = YamlConfigDocumentParser.parse(yaml, warnOnMissingSchemas = false, mode = mode)
        return assertIs<ConfigDocumentParser.Outcome.Parsed>(outcome, "expected Parsed: $outcome").document
    }

    private fun validate(yaml: String): ConfigValidationResult =
        ConfigValidator(NetworkntConfigStructuralValidator(), GlobalConfigSource { null })
            .validate(yaml, YamlConfigDocumentParser, ConfigScope.ROOT)

    private fun errorAt(
        result: ConfigValidationResult,
        pointer: String
    ): Boolean = result.errors.any { it.path == pointer || it.path.startsWith("$pointer/") }

    private fun List<ConfigViolation>.under(prefix: String): Set<String> =
        map { it.path }.filter { it == prefix || it.startsWith("$prefix/") }.toSet()

    private fun rootBlock(vararg lines: String): String = yaml("orchestrator:", *lines)

    private fun traitBlock(vararg lines: String): String = yaml("traits:", "  t:", "    orchestrator:", *lines)

    // ------------------------------------------------------------------ S1 (AC1)

    @Test
    fun `S1 a root block and a trait block validate with no errors and parse clean under STRICT`() {
        val root = rootBlock("  rules: [a, b.c]", "  skills: [\"p:s\", z]")
        assertEquals(emptyList(), validate(root).errors)
        assertEquals(emptyList(), doc(root, ParseMode.STRICT).errors)

        val trait = traitBlock("      rules: [a, b.c]", "      skills: [\"p:s\", z]")
        assertEquals(emptyList(), validate(trait).errors)
        assertEquals(emptyList(), doc(trait, ParseMode.STRICT).errors)
    }

    // ------------------------------------------------------------------ S2 (D1, D2)

    @Test
    fun `S2 root and trait blocks parse to bindings with lists in declared order`() {
        val expected = OrchestratorBinding(listOf("a", "b.c"), listOf("p:s", "z"))
        val d =
            doc(
                yaml(
                    "orchestrator:",
                    "  rules: [a, b.c]",
                    "  skills: [\"p:s\", z]",
                    "traits:",
                    "  t:",
                    "    orchestrator:",
                    "      rules: [a, b.c]",
                    "      skills: [\"p:s\", z]"
                ),
                ParseMode.STRICT
            )
        assertEquals(expected, d.orchestrator)
        assertEquals(mapOf("t" to expected), d.traitOrchestrator)
    }

    @Test
    fun `S2 list order is declared order, not sorted`() {
        val d = doc(rootBlock("  rules: [zeta, alpha, mid]", "  skills: [y, b, m]"))
        assertEquals(OrchestratorBinding(listOf("zeta", "alpha", "mid"), listOf("y", "b", "m")), d.orchestrator)
    }

    // ------------------------------------------------------------------ S3 (AC2)

    @Test
    fun `S3 absent, empty block and empty list are three distinct states`() {
        val absent = doc(yaml("traits:", "  t:", "    builds: false"))
        assertNull(absent.orchestrator)
        assertEquals(emptyMap(), absent.traitOrchestrator)

        val emptyBlock = doc(yaml("orchestrator: {}", "traits:", "  t:", "    orchestrator: {}"))
        assertEquals(OrchestratorBinding(null, null), emptyBlock.orchestrator)
        assertEquals(mapOf("t" to OrchestratorBinding(null, null)), emptyBlock.traitOrchestrator)

        val emptyRules = doc(rootBlock("  rules: []"))
        assertEquals(OrchestratorBinding(emptyList(), null), emptyRules.orchestrator)
        val emptySkills = doc(rootBlock("  skills: []"))
        assertEquals(OrchestratorBinding(null, emptyList()), emptySkills.orchestrator)
    }

    @Test
    fun `S3 a trait without a block is absent from the map while a sibling with one is present`() {
        val d =
            doc(
                yaml(
                    "traits:",
                    "  with:",
                    "    orchestrator:",
                    "      rules: [a]",
                    "  without:",
                    "    builds: false"
                )
            )
        assertEquals(setOf("with"), d.traitOrchestrator.keys)
    }

    // ------------------------------------------------------------------ S4 (D4, AC3)

    @Test
    fun `S4 bad elements are dropped with one finding each at the element pointer, a warning in MIGRATION`() {
        val text = rootBlock("  rules: [ok, Bad, 5, ok2, ok]", "  skills: [\"\", \"  \", s]")
        val d = doc(text)
        assertEquals(OrchestratorBinding(listOf("ok", "ok2"), listOf("s")), d.orchestrator)
        assertEquals(
            setOf("/orchestrator/rules/1", "/orchestrator/rules/2", "/orchestrator/skills/0", "/orchestrator/skills/1"),
            d.warningViolations.under("/orchestrator")
        )
        assertEquals(emptyList(), d.errors, "MIGRATION reports the findings as warnings only")
    }

    @Test
    fun `S4 the same findings are errors under STRICT`() {
        val text = rootBlock("  rules: [ok, Bad, 5, ok2, ok]", "  skills: [\"\", \"  \", s]")
        val strict = doc(text, ParseMode.STRICT)
        assertEquals(
            setOf("/orchestrator/rules/1", "/orchestrator/rules/2", "/orchestrator/skills/0", "/orchestrator/skills/1"),
            strict.errors.under("/orchestrator")
        )
    }

    @Test
    fun `S4 trait twin reports at the trait pointer and keeps the valid element`() {
        val text = traitBlock("      rules: [Bad, good]", "      skills: [\" \", k]")
        val d = doc(text)
        assertEquals(mapOf("t" to OrchestratorBinding(listOf("good"), listOf("k"))), d.traitOrchestrator)
        assertEquals(
            setOf("/traits/t/orchestrator/rules/0", "/traits/t/orchestrator/skills/0"),
            d.warningViolations.under("/traits/t/orchestrator")
        )
        assertEquals(
            setOf("/traits/t/orchestrator/rules/0", "/traits/t/orchestrator/skills/0"),
            doc(text, ParseMode.STRICT).errors.under("/traits/t/orchestrator")
        )
    }

    // ------------------------------------------------------------------ S5 (D4)

    @Test
    fun `S5 a non-map root block is one finding at the block and yields no binding`() {
        for (block in listOf("[a]", "~", "\"x\"")) {
            val text = yaml("orchestrator: $block")
            val d = doc(text)
            assertNull(d.orchestrator, "block $block")
            assertEquals(setOf("/orchestrator"), d.warningViolations.under("/orchestrator"), "block $block")
            assertEquals(setOf("/orchestrator"), doc(text, ParseMode.STRICT).errors.under("/orchestrator"), "strict block $block")
        }
    }

    @Test
    fun `S5 a non-map trait block is one finding at the block and the trait is absent from the map`() {
        for (block in listOf("[a]", "~", "\"x\"")) {
            val text = yaml("traits:", "  t:", "    orchestrator: $block")
            val d = doc(text)
            assertEquals(emptyMap(), d.traitOrchestrator, "block $block")
            assertEquals(setOf("/traits/t/orchestrator"), d.warningViolations.under("/traits/t/orchestrator"), "block $block")
            assertEquals(
                setOf("/traits/t/orchestrator"),
                doc(text, ParseMode.STRICT).errors.under("/traits/t/orchestrator"),
                "strict block $block"
            )
        }
    }

    @Test
    fun `S5 a non-list rules or skills field is one finding at the field and reads as not set`() {
        val rules = doc(rootBlock("  rules: a", "  skills: [s]"))
        assertNull(rules.orchestrator?.rules)
        assertEquals(listOf("s"), rules.orchestrator?.skills, "the sibling list is kept")
        assertEquals(setOf("/orchestrator/rules"), rules.warningViolations.under("/orchestrator"))

        val skills = doc(rootBlock("  rules: [a]", "  skills: b"))
        assertNull(skills.orchestrator?.skills)
        assertEquals(listOf("a"), skills.orchestrator?.rules)
        assertEquals(setOf("/orchestrator/skills"), skills.warningViolations.under("/orchestrator"))

        val trait = doc(traitBlock("      rules: a"))
        assertNull(trait.traitOrchestrator["t"]?.rules)
        assertEquals(setOf("/traits/t/orchestrator/rules"), trait.warningViolations.under("/traits/t/orchestrator"))
        assertEquals(setOf("/orchestrator/rules"), doc(rootBlock("  rules: a"), ParseMode.STRICT).errors.under("/orchestrator"))
    }

    @Test
    fun `S5 an unknown key in the block is one finding at the key and the known lists are kept`() {
        val text = rootBlock("  rules: [a]", "  agents: [x]")
        val d = doc(text)
        assertEquals(listOf("a"), d.orchestrator?.rules)
        assertEquals(setOf("/orchestrator/agents"), d.warningViolations.under("/orchestrator"))
        assertEquals(setOf("/orchestrator/agents"), doc(text, ParseMode.STRICT).errors.under("/orchestrator"))

        val trait = doc(traitBlock("      rules: [a]", "      agents: [x]"))
        assertEquals(listOf("a"), trait.traitOrchestrator["t"]?.rules)
        assertEquals(setOf("/traits/t/orchestrator/agents"), trait.warningViolations.under("/traits/t/orchestrator"))
    }

    // ------------------------------------------------------------------ S6 (AC4)

    @Test
    fun `S6 a block under a schema is a STRICT error at the schema pointer and yields no binding, the root twin is clean`() {
        val atSchema =
            yaml(
                "work_item_schemas:",
                "  x:",
                "    notes: []",
                "    orchestrator:",
                "      rules: [a]"
            )
        val strict = doc(atSchema, ParseMode.STRICT)
        assertTrue(strict.errors.any { it.path == "/work_item_schemas/x/orchestrator" }, "${strict.errors}")
        assertTrue(errorAt(validate(atSchema), "/work_item_schemas/x/orchestrator"), "${validate(atSchema).errors}")
        val migrated = doc(atSchema)
        assertNull(migrated.orchestrator)
        assertEquals(emptyMap(), migrated.traitOrchestrator)

        val twin =
            yaml(
                "work_item_schemas:",
                "  x:",
                "    notes: []",
                "orchestrator:",
                "  rules: [a]"
            )
        assertEquals(emptyList(), doc(twin, ParseMode.STRICT).errors)
        assertEquals(emptyList(), validate(twin).errors)
    }

    // ------------------------------------------------------------------ S7 (AC5)

    @Test
    fun `S7 a block-only trait in a seat-less type's default traits adds no seats`() {
        val text =
            yaml(
                "work_item_schemas:",
                "  x:",
                "    default_traits: [t]",
                "    notes: []",
                "traits:",
                "  t:",
                "    orchestrator:",
                "      rules: [a]"
            )
        val parsed = doc(text, ParseMode.STRICT)
        assertEquals(emptyList(), parsed.errors)
        val config =
            LayeredConfig(
                UUID.randomUUID(),
                null,
                LayerBackedGlobalLookup(ConfigLayer(parsed, "global-fp", ConfigSource.GLOBAL))
            )
        val base = checkNotNull(config.resolveTypeSchema("x")) { "type x resolves" }.schema
        val merged = TraitResolver(config).mergeSchema(base, emptyList())
        assertEquals(emptyList(), merged.seats.map { it.name })
        assertEquals(emptyList(), base.seats.map { it.name }, "control: the base type is seat-less too")
    }

    // ------------------------------------------------------------------ S12 (D3, D5)

    @Test
    fun `S12 the key catalog holds orchestrator at root and trait level only`() {
        assertTrue("orchestrator" in ConfigKeyCatalog.TOP_LEVEL)
        assertTrue("orchestrator" in ConfigKeyCatalog.TRAIT_LEVEL)
        assertTrue("orchestrator" !in ConfigKeyCatalog.SCHEMA_LEVEL)
        assertEquals(setOf("rules", "skills"), ConfigKeyCatalog.ORCHESTRATOR_BINDING)
    }

    @Test
    fun `S12 the schema binding def is closed, equals the catalog and is referenced at root and trait level`() {
        val schema = Json.parseToJsonElement(ConfigJsonSchema.text).jsonObject
        val def =
            schema
                .getValue("\$defs")
                .jsonObject
                .getValue("orchestratorBinding")
                .jsonObject
        assertEquals("object", def.getValue("type").jsonPrimitive.content)
        assertEquals(JsonPrimitive(false), def["additionalProperties"])
        val properties = def.getValue("properties").jsonObject
        assertEquals(ConfigKeyCatalog.ORCHESTRATOR_BINDING, properties.keys)

        val rulesProp = properties.getValue("rules").jsonObject
        val rulesAlternatives = rulesProp.getValue("oneOf").jsonArray
        assertEquals(2, rulesAlternatives.size, "rules is a list or an { add } object: $rulesProp")
        val rules = rulesAlternatives[0].jsonObject
        assertAddForm(rulesAlternatives[1].jsonObject, rules)
        assertEquals("array", rules.getValue("type").jsonPrimitive.content)
        val ruleItems = rules.getValue("items").jsonObject
        assertEquals("string", ruleItems.getValue("type").jsonPrimitive.content)
        assertEquals(RuleService.KEY_PATTERN.pattern, ruleItems.getValue("pattern").jsonPrimitive.content)

        val skillsProp = properties.getValue("skills").jsonObject
        val skillsAlternatives = skillsProp.getValue("oneOf").jsonArray
        assertEquals(2, skillsAlternatives.size, "skills is a list or an { add } object: $skillsProp")
        val skills = skillsAlternatives[0].jsonObject
        assertAddForm(skillsAlternatives[1].jsonObject, skills)
        assertEquals("array", skills.getValue("type").jsonPrimitive.content)
        val skillItems = skills.getValue("items").jsonObject
        assertEquals("string", skillItems.getValue("type").jsonPrimitive.content)
        assertEquals("1", skillItems.getValue("minLength").jsonPrimitive.content)

        val refs = countRefs(schema, "#/\$defs/orchestratorBinding")
        assertEquals(2, refs, "exactly the root property and the trait property reference the def")
    }

    private fun assertAddForm(
        addForm: JsonObject,
        list: JsonObject
    ) {
        assertEquals("object", addForm.getValue("type").jsonPrimitive.content)
        assertEquals(JsonPrimitive(false), addForm["additionalProperties"], "the add form is closed")
        assertEquals(listOf("add"), addForm.getValue("required").jsonArray.map { it.jsonPrimitive.content })
        assertEquals(setOf("add"), addForm.getValue("properties").jsonObject.keys)
        assertEquals(list, addForm.getValue("properties").jsonObject.getValue("add"), "add holds the same array rule")
    }

    private fun countRefs(
        node: Any?,
        target: String
    ): Int =
        when (node) {
            is JsonObject ->
                node.entries.sumOf { (key, value) ->
                    val own = if (key == "\$ref" && (value as? JsonPrimitive)?.contentOrNull == target) 1 else 0
                    own + countRefs(value, target)
                }
            is JsonArray -> node.sumOf { countRefs(it, target) }
            else -> 0
        }

    // ------------------------------------------------------------------ probes

    @Test
    fun `probe rule key length boundary, case, trailing space, null element and duplicates`() {
        val k100 = "a" + "b".repeat(99)
        val k101 = k100 + "b"
        val boundary = doc(rootBlock("  rules: [$k100, $k101]"))
        assertEquals(listOf(k100), boundary.orchestrator?.rules)
        assertEquals(setOf("/orchestrator/rules/1"), boundary.warningViolations.under("/orchestrator"))

        val shape = doc(rootBlock("  rules: [\"A.b\", \"a \", a.b]"))
        assertEquals(listOf("a.b"), shape.orchestrator?.rules)
        assertEquals(setOf("/orchestrator/rules/0", "/orchestrator/rules/1"), shape.warningViolations.under("/orchestrator"))

        val nullElement = doc(rootBlock("  rules: [a, ~, b]"))
        assertEquals(listOf("a", "b"), nullElement.orchestrator?.rules)
        assertEquals(setOf("/orchestrator/rules/1"), nullElement.warningViolations.under("/orchestrator"))

        assertEquals(listOf("a", "b"), doc(rootBlock("  rules: [a, a, b]")).orchestrator?.rules)
        assertEquals(listOf("s", "t"), doc(rootBlock("  skills: [s, s, t]")).orchestrator?.skills)
    }
}
