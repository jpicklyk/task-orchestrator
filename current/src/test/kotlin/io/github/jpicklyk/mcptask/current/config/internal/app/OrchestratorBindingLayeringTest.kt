package io.github.jpicklyk.mcptask.current.config.internal.app

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ConfigDocumentParser
import io.github.jpicklyk.mcptask.current.config.ConfigLayer
import io.github.jpicklyk.mcptask.current.config.ConfigSource
import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.config.GlobalConfigSource
import io.github.jpicklyk.mcptask.current.config.LayerBackedGlobalLookup
import io.github.jpicklyk.mcptask.current.config.OrchestratorBinding
import io.github.jpicklyk.mcptask.current.config.ParseMode
import io.github.jpicklyk.mcptask.current.config.internal.wire.NetworkntConfigStructuralValidator
import io.github.jpicklyk.mcptask.current.config.internal.wire.YamlConfigDocumentParser
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import io.github.jpicklyk.mcptask.current.model.error.ConfigViolation
import java.util.UUID
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Independent tests (test-author seat, item d6d52a41) for resolving the `orchestrator:` binding across layers:
 * scenarios S8-S11 of the frozen test-plan.
 *
 * Oracles (never read from a run): task-scope D6 (the lookup members return the server document's own block, null when
 * absent), D7 (root binding resolves per field, per-root first, then server; never null; a per-root non-map block falls
 * through; a trait's binding comes from the declaring layer, replace-whole, so a per-root trait without a block gives
 * null even when the server trait has one), D8 (TraitResolver.orchestratorBindings: each trait's own binding in trait
 * order, traits without one or unknown omitted, nothing merged), D9 (L5 differs list names `orchestrator` after the
 * other labels; an equal trait still reads as shadowing an identical server trait), AC6-AC9.
 *
 * Fixtures: every document parses with no errors (the parse helper asserts Parsed; the lint helper asserts STRICT-clean and
 * validation-clean). Each negative or absence assertion has a twin that differs only in the condition that would produce
 * the opposite result.
 *
 * Forbidden-construct declaration: none.
 */
class OrchestratorBindingLayeringTest {
    private fun yaml(vararg lines: String): String = lines.joinToString("\n") + "\n"

    private fun parse(
        text: String,
        mode: ParseMode = ParseMode.MIGRATION
    ): ConfigDocument {
        val outcome = YamlConfigDocumentParser.parse(text, warnOnMissingSchemas = false, mode = mode)
        return assertIs<ConfigDocumentParser.Outcome.Parsed>(outcome, "fixture must parse: $outcome").document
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

    // ------------------------------------------------------------------ S8 (D7, AC6)

    @Test
    fun `S8 the root binding resolves per field with per-root first`() {
        val server = yaml("orchestrator:", "  rules: [s1]", "  skills: [k1]")
        assertEquals(
            OrchestratorBinding(listOf("p1"), listOf("k1")),
            layered(server, yaml("orchestrator:", "  rules: [p1]")).orchestratorBinding()
        )
        assertEquals(
            OrchestratorBinding(listOf("s1"), listOf("p2")),
            layered(server, yaml("orchestrator:", "  skills: [p2]")).orchestratorBinding(),
            "the other field is independent"
        )
        assertEquals(
            OrchestratorBinding(listOf("p1"), listOf("p2")),
            layered(server, yaml("orchestrator:", "  rules: [p1]", "  skills: [p2]")).orchestratorBinding()
        )
    }

    @Test
    fun `S8 a per-root empty list beats the server list`() {
        val server = yaml("orchestrator:", "  rules: [s1]", "  skills: [k1]")
        assertEquals(
            OrchestratorBinding(emptyList(), listOf("k1")),
            layered(server, yaml("orchestrator:", "  rules: []")).orchestratorBinding()
        )
        assertEquals(
            OrchestratorBinding(listOf("s1"), emptyList()),
            layered(server, yaml("orchestrator:", "  skills: []")).orchestratorBinding()
        )
    }

    @Test
    fun `S8 an absent or non-map per-root block falls through to the server`() {
        val server = yaml("orchestrator:", "  rules: [s1]", "  skills: [k1]")
        val expected = OrchestratorBinding(listOf("s1"), listOf("k1"))
        assertEquals(expected, layered(server).orchestratorBinding(), "no per-root layer")
        assertEquals(expected, layered(server, plainServer).orchestratorBinding(), "per-root layer without the key")
        assertEquals(expected, layered(server, yaml("orchestrator: [a]")).orchestratorBinding(), "non-map block")
        assertEquals(expected, layered(server, yaml("orchestrator: {}")).orchestratorBinding(), "empty block sets nothing")
    }

    @Test
    fun `S8 with no layer declaring a block both fields are null`() {
        assertEquals(OrchestratorBinding(null, null), layered(plainServer).orchestratorBinding())
        assertEquals(OrchestratorBinding(null, null), layered(plainServer, plainServer).orchestratorBinding())
    }

    @Test
    fun `S8 the global lookup returns the server document's own block and null when absent`() {
        val withBlock =
            LayerBackedGlobalLookup(
                ConfigLayer(
                    parse(
                        yaml(
                            "orchestrator:",
                            "  rules: [s1]",
                            "traits:",
                            "  t:",
                            "    orchestrator:",
                            "      skills: [k]"
                        )
                    ),
                    "server-fp",
                    ConfigSource.GLOBAL
                )
            )
        assertEquals(OrchestratorBinding(listOf("s1"), null), withBlock.orchestratorBinding())
        assertEquals(OrchestratorBinding(null, listOf("k")), withBlock.traitOrchestratorBinding("t"))
        assertNull(withBlock.traitOrchestratorBinding("other"))

        val without = LayerBackedGlobalLookup(ConfigLayer(parse(plainServer), "server-fp", ConfigSource.GLOBAL))
        assertNull(without.orchestratorBinding())
        assertNull(without.traitOrchestratorBinding("t"))
    }

    // ------------------------------------------------------------------ S9 (D7, AC7)

    private val serverTrait = yaml("traits:", "  t:", "    orchestrator:", "      rules: [s]")

    @Test
    fun `S9 a trait the per-root layer does not declare follows the server`() {
        val perRoot = yaml("traits:", "  other:", "    builds: false")
        assertEquals(OrchestratorBinding(listOf("s"), null), layered(serverTrait, perRoot).traitOrchestratorBinding("t"))
        assertEquals(OrchestratorBinding(listOf("s"), null), layered(serverTrait).traitOrchestratorBinding("t"))
    }

    @Test
    fun `S9 a per-root trait without a block replaces the server trait whole and gives null`() {
        val perRoot = yaml("traits:", "  t:", "    notes:", "      - key: n", "        role: queue")
        assertNull(layered(serverTrait, perRoot).traitOrchestratorBinding("t"))
    }

    @Test
    fun `S9 a per-root trait with a block wins over the server trait`() {
        val perRoot = yaml("traits:", "  t:", "    orchestrator:", "      rules: [p]")
        assertEquals(OrchestratorBinding(listOf("p"), null), layered(serverTrait, perRoot).traitOrchestratorBinding("t"))
    }

    // ------------------------------------------------------------------ S10 (D8, AC8)

    private val threeTraits =
        yaml(
            "traits:",
            "  a:",
            "    orchestrator:",
            "      rules: [ra]",
            "  b:",
            "    orchestrator:",
            "      rules: [rb]",
            "      skills: [kb]",
            "  c:",
            "    orchestrator:",
            "      skills: []",
            "  d:",
            "    builds: false"
        )

    @Test
    fun `S10 bindings come in trait order, only traits that have one, unmerged`() {
        val resolver = TraitResolver(layered(threeTraits))
        val order = TraitResolver.order(listOf("b", "u"), listOf("a", "b", "c", "d"))
        val bindings = resolver.orchestratorBindings(order)
        assertEquals(listOf("b", "a", "c"), bindings.keys.toList())
        assertEquals(OrchestratorBinding(listOf("rb"), listOf("kb")), bindings.getValue("b"))
        assertEquals(OrchestratorBinding(listOf("ra"), null), bindings.getValue("a"))
        assertEquals(OrchestratorBinding(null, emptyList()), bindings.getValue("c"))
    }

    @Test
    fun `S10 reversing the trait order reverses the keys, so the order is the input order`() {
        val resolver = TraitResolver(layered(threeTraits))
        assertEquals(listOf("c", "a"), resolver.orchestratorBindings(listOf("c", "d", "a")).keys.toList())
        assertEquals(listOf("a", "c"), resolver.orchestratorBindings(listOf("a", "d", "c")).keys.toList())
    }

    @Test
    fun `S10 a trait named twice yields one entry and an empty or unknown-only list yields nothing`() {
        val resolver = TraitResolver(layered(threeTraits))
        assertEquals(listOf("b"), resolver.orchestratorBindings(listOf("b", "b")).keys.toList())
        assertEquals(emptyMap(), resolver.orchestratorBindings(emptyList()))
        assertEquals(emptyMap(), resolver.orchestratorBindings(listOf("u", "d")))
    }

    @Test
    fun `S10 a trait's binding comes from the declaring layer`() {
        val perRoot = yaml("traits:", "  a:", "    orchestrator:", "      rules: [pa]", "  b:", "    builds: false")
        val bindings = TraitResolver(layered(threeTraits, perRoot)).orchestratorBindings(listOf("a", "b", "c"))
        assertEquals(OrchestratorBinding(listOf("pa"), null), bindings.getValue("a"))
        assertTrue("b" !in bindings.keys, "a per-root trait without a block shadows the server's b binding")
        assertEquals(OrchestratorBinding(null, emptyList()), bindings.getValue("c"), "c is not declared per-root: server's")
    }

    // ------------------------------------------------------------------ S11 (D9, AC9)

    private val validator = ConfigValidator(NetworkntConfigStructuralValidator(), GlobalConfigSource { null })

    private fun lintFindings(
        text: String,
        server: String
    ): List<ConfigViolation> {
        val strict = YamlConfigDocumentParser.parse(text, warnOnMissingSchemas = false, mode = ParseMode.STRICT)
        val parsed = assertIs<ConfigDocumentParser.Outcome.Parsed>(strict, "fixture must parse under STRICT: $strict")
        assertEquals(emptyList(), parsed.document.errors, "fixture must be STRICT-clean")
        val serverDoc = parse(server, ParseMode.STRICT)
        assertEquals(emptyList(), serverDoc.errors, "server fixture must be STRICT-clean")
        val layer = ConfigLayer(serverDoc, "server-fp", ConfigSource.GLOBAL)
        assertEquals(emptyList(), validator.validate(parsed, ConfigScope.ROOT, layer).errors, "fixture must validate")
        return validator.lint(parsed, layer, emptySet())
    }

    private fun traitText(vararg blockLines: String): String =
        yaml("traits:", "  t:", "    notes:", "      - key: n", "        role: queue", "    orchestrator:", *blockLines)

    @Test
    fun `S11 a per-root trait equal to the server's except the block lists orchestrator as what differs`() {
        val findings =
            lintFindings(
                traitText("      rules: [p]"),
                traitText("      rules: [s]")
            ).filter { it.path == "/traits/t" }
        assertTrue(findings.any { it.reason.contains("differs in: orchestrator") }, "$findings")
        assertTrue(findings.none { it.reason.contains("shadows an identical") }, "$findings")
    }

    @Test
    fun `S11 a per-root trait equal to the server's including the block shadows an identical server trait`() {
        val findings =
            lintFindings(
                traitText("      rules: [s]"),
                traitText("      rules: [s]")
            ).filter { it.path == "/traits/t" }
        assertTrue(findings.any { it.reason.contains("shadows an identical server trait") }, "$findings")
        assertTrue(findings.none { it.reason.contains("differs in") }, "$findings")
    }

    @Test
    fun `S11 a block present on only one side also differs`() {
        val findings =
            lintFindings(
                yaml("traits:", "  t:", "    notes:", "      - key: n", "        role: queue"),
                traitText("      rules: [s]")
            ).filter { it.path == "/traits/t" }
        assertTrue(findings.any { it.reason.contains("differs in: orchestrator") }, "$findings")
    }
}
