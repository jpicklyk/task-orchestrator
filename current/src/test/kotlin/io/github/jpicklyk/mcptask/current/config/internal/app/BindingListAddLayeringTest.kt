package io.github.jpicklyk.mcptask.current.config.internal.app

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ConfigDocumentParser
import io.github.jpicklyk.mcptask.current.config.ConfigLayer
import io.github.jpicklyk.mcptask.current.config.ConfigSource
import io.github.jpicklyk.mcptask.current.config.LayerBackedGlobalLookup
import io.github.jpicklyk.mcptask.current.config.OrchestratorBinding
import io.github.jpicklyk.mcptask.current.config.ParseMode
import io.github.jpicklyk.mcptask.current.config.internal.wire.YamlConfigDocumentParser
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.model.schema.BindingListMode
import io.github.jpicklyk.mcptask.current.model.schema.SeatDefinition
import io.github.jpicklyk.mcptask.current.model.schema.WorkItemSchema
import java.util.UUID
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull

/**
 * Independent tests (test-author seat, item 78418939) for layering the `{ add: [..] }` binding-list form on the root
 * orchestrator binding: scenarios S3, S4 and S5 of the frozen test-plan, plus the layering probes.
 *
 * Oracles (never read from a run): task-scope D4, per field, per-root L over server S: L absent -> S as declared; L a plain
 * list -> L; L an add list over no server list -> L still an add list; L an add list over a server plain list -> a plain list
 * (S entries first, then L entries, duplicates dropped, first occurrence kept); L an add list over a server add list -> an add
 * list (S entries first, then L, deduped). Acceptance criterion 3 pins the order (`[a, x]`, never `[x, a]`) and the dedupe.
 * The served JSON of these bindings is asserted in `BindingListAddServingTest`.
 *
 * Negative-assertion conditions: every order or dedupe assertion uses entries chosen so the opposite order, or the undeduped
 * result, differs from the expected list (`x` sorts after `a`, `b`; `a` is repeated across layers); each mode assertion has a
 * twin differing only in the lower layer's form.
 *
 * Domain invariants satisfied by construction: documents are parsed from YAML text and the parse helper asserts Parsed with no
 * errors under STRICT; the trait-merge fixture follows `SeatRulesConfigTest`'s shape (one entering seat in the base schema, an
 * entering trait seat in the same phase).
 *
 * Forbidden-construct declaration: none.
 */
class BindingListAddLayeringTest {
    private fun yaml(vararg lines: String): String = lines.joinToString("\n") + "\n"

    private fun parse(text: String): ConfigDocument {
        val outcome = YamlConfigDocumentParser.parse(text, warnOnMissingSchemas = false, mode = ParseMode.STRICT)
        val parsed = assertIs<ConfigDocumentParser.Outcome.Parsed>(outcome, "fixture must parse: $outcome").document
        assertEquals(emptyList(), parsed.errors, "fixture must be STRICT-clean")
        return parsed
    }

    private fun layered(
        serverYaml: String,
        perRootYaml: String? = null
    ): LayeredConfig =
        LayeredConfig(
            UUID.randomUUID(),
            perRootYaml?.let { ConfigLayer(parse(it), "per-root-fp", ConfigSource.PER_ROOT) },
            LayerBackedGlobalLookup(ConfigLayer(parse(serverYaml), "server-fp", ConfigSource.GLOBAL))
        )

    private val plainServer = yaml("work_item_schemas:", "  x:", "    notes: []")

    private fun block(vararg lines: String): String = yaml("orchestrator:", *lines)

    private fun binding(
        rules: List<String>? = null,
        skills: List<String>? = null,
        rulesMode: BindingListMode = BindingListMode.REPLACE,
        skillsMode: BindingListMode = BindingListMode.REPLACE
    ) = OrchestratorBinding(rules, skills, rulesMode, skillsMode)

    // ------------------------------------------------------------------ S3 (AC3)

    @Test
    fun `S3 with no per-root layer the server lists resolve exactly as declared, plain and add`() {
        val resolved = layered(block("  rules: [a]", "  skills: {add: [s]}")).orchestratorBinding()
        assertEquals(
            binding(rules = listOf("a"), skills = listOf("s"), skillsMode = BindingListMode.ADD),
            resolved
        )
    }

    @Test
    fun `S3 a per-root layer without an orchestrator block leaves the server add list as declared`() {
        val resolved = layered(block("  rules: {add: [a]}"), plainServer).orchestratorBinding()
        assertEquals(binding(rules = listOf("a"), rulesMode = BindingListMode.ADD), resolved)
    }

    @Test
    fun `S3 the global lookup serves the server block with its modes`() {
        val lookup =
            LayerBackedGlobalLookup(
                ConfigLayer(parse(block("  rules: [a]", "  skills: {add: [s]}")), "server-fp", ConfigSource.GLOBAL)
            )
        assertEquals(
            binding(rules = listOf("a"), skills = listOf("s"), skillsMode = BindingListMode.ADD),
            lookup.orchestratorBinding()
        )
    }

    // ------------------------------------------------------------------ S4 (AC3)

    @Test
    fun `S4 a per-root add composes on a server plain list, server entries first, and resolves to a plain list`() {
        val resolved =
            layered(block("  rules: [a, b]"), block("  rules: {add: [x, a]}")).orchestratorBinding()
        assertEquals(binding(rules = listOf("a", "b", "x")), resolved)
    }

    @Test
    fun `S4 the same composition for skills is independent of the rules field`() {
        val resolved =
            layered(
                block("  rules: [r1]", "  skills: [a, b]"),
                block("  skills: {add: [x, a]}")
            ).orchestratorBinding()
        assertEquals(binding(rules = listOf("r1"), skills = listOf("a", "b", "x")), resolved)
    }

    @Test
    fun `S4 twin - a per-root plain list over the same server list replaces it`() {
        val resolved = layered(block("  rules: [a, b]"), block("  rules: [x, a]")).orchestratorBinding()
        assertEquals(binding(rules = listOf("x", "a")), resolved, "a plain list replaces and keeps its own order")
    }

    // ------------------------------------------------------------------ S5 (AC3)

    @Test
    fun `S5 a per-root add with no server list stays an add list`() {
        assertEquals(
            binding(skills = listOf("x"), skillsMode = BindingListMode.ADD),
            layered(plainServer, block("  skills: {add: [x]}")).orchestratorBinding()
        )
        val otherField = layered(block("  rules: [unrelated]"), block("  skills: {add: [x]}")).orchestratorBinding()
        assertEquals(
            binding(rules = listOf("unrelated"), skills = listOf("x"), skillsMode = BindingListMode.ADD),
            otherField,
            "a server block that does not declare the field is no server list for it"
        )
    }

    @Test
    fun `S5 a per-root add over a server add composes into one add list, server entries first, deduped`() {
        val resolved = layered(block("  skills: {add: [a]}"), block("  skills: {add: [x, a]}")).orchestratorBinding()
        assertEquals(binding(skills = listOf("a", "x"), skillsMode = BindingListMode.ADD), resolved)
    }

    @Test
    fun `S5 a per-root plain list over a server plain list replaces it`() {
        val resolved = layered(block("  skills: [a]"), block("  skills: [y]")).orchestratorBinding()
        assertEquals(binding(skills = listOf("y")), resolved)
    }

    @Test
    fun `S5 a per-root plain list over a server add list replaces it as a plain list`() {
        val resolved = layered(block("  skills: {add: [a]}"), block("  skills: [y]")).orchestratorBinding()
        assertEquals(binding(skills = listOf("y")), resolved)
    }

    // ------------------------------------------------------------------ probes

    @Test
    fun `probe a per-root empty add list over a server plain list leaves the server list`() {
        val resolved = layered(block("  rules: [a, b]"), block("  rules: {add: []}")).orchestratorBinding()
        assertEquals(binding(rules = listOf("a", "b")), resolved)
    }

    @Test
    fun `probe a per-root add over a server empty plain list is the add entries as a plain list`() {
        val resolved = layered(block("  rules: []"), block("  rules: {add: [x]}")).orchestratorBinding()
        assertEquals(binding(rules = listOf("x")), resolved)
    }

    @Test
    fun `probe duplicates inside the per-root add collapse to the first position`() {
        val resolved = layered(block("  rules: [a]"), block("  rules: {add: [x, y, x]}")).orchestratorBinding()
        assertEquals(binding(rules = listOf("a", "x", "y")), resolved)
    }

    @Test
    fun `probe the two fields resolve independently with different modes at once`() {
        val resolved =
            layered(
                block("  rules: [a]", "  skills: {add: [s]}"),
                block("  rules: {add: [x]}", "  skills: {add: [t]}")
            ).orchestratorBinding()
        assertEquals(
            binding(
                rules = listOf("a", "x"),
                skills = listOf("s", "t"),
                rulesMode = BindingListMode.REPLACE,
                skillsMode = BindingListMode.ADD
            ),
            resolved
        )
    }

    @Test
    fun `probe the same per-root add resolves differently over a plain list and over an add list`() {
        val perRoot = block("  rules: {add: [x]}")
        val overPlain = layered(block("  rules: [a]"), perRoot).orchestratorBinding()
        val overAdd = layered(block("  rules: {add: [a]}"), perRoot).orchestratorBinding()
        assertEquals(binding(rules = listOf("a", "x")), overPlain)
        assertEquals(binding(rules = listOf("a", "x"), rulesMode = BindingListMode.ADD), overAdd)
    }

    @Test
    fun `probe with no layer declaring a block both fields stay null in replace mode`() {
        val resolved = layered(plainServer, plainServer).orchestratorBinding()
        assertEquals(binding(), resolved)
        assertNull(resolved.rules)
    }

    @Test
    fun `probe a trait seat in add mode keeps its mode when a second entering seat in the phase is demoted`() {
        val base = WorkItemSchema(type = "bug-fix", seats = listOf(SeatDefinition("implementer", Role.WORK, enters = true)))
        val traitDoc =
            ConfigDocument(
                workItemSchemas = mapOf("bug-fix" to base),
                traits = mapOf("t1" to emptyList()),
                traitSeats =
                    mapOf(
                        "t1" to
                            listOf(
                                SeatDefinition(
                                    "z",
                                    Role.WORK,
                                    enters = true,
                                    rules = listOf("x-rule"),
                                    skills = listOf("plugin:y"),
                                    rulesMode = BindingListMode.ADD,
                                    skillsMode = BindingListMode.ADD
                                )
                            )
                    )
            )
        val config =
            LayeredConfig(UUID.randomUUID(), null, LayerBackedGlobalLookup(ConfigLayer(traitDoc, "global-fp", ConfigSource.GLOBAL)))
        val item = WorkItem(title = "probe item", type = "bug-fix", role = Role.WORK, depth = 0, traits = listOf("t1"))

        val merged = TraitResolver(config).mergeSchema(base, item.traits, item.id)

        val z = merged.seats.single { it.name == "z" }
        assertEquals(false, z.enters, "the second entering seat in the phase is demoted (existing rule)")
        assertEquals(listOf("x-rule"), z.rules)
        assertEquals(BindingListMode.ADD, z.rulesMode, "the demotion must not turn an add list into a replacing one")
        assertEquals(listOf("plugin:y"), z.skills)
        assertEquals(BindingListMode.ADD, z.skillsMode)
        assertEquals(BindingListMode.REPLACE, merged.seats.single { it.name == "implementer" }.rulesMode)
    }
}
