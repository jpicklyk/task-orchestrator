package io.github.jpicklyk.mcptask.current.config

import io.github.jpicklyk.mcptask.current.config.internal.wire.NetworkntConfigStructuralValidator
import io.github.jpicklyk.mcptask.current.config.internal.wire.YamlConfigDocumentParser
import io.github.jpicklyk.mcptask.current.model.error.ConfigViolation
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.test.withoutSeatsExplicitAdvisories
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.MethodSource
import kotlin.test.assertEquals
import kotlin.test.assertIs

/**
 * Pins for the trait dimensions as one value: the per-root trait shadow lint (L5) and the parse findings of every trait
 * dimension, written against YAML and the validator API only, so they hold the same before and after the trait dimensions
 * moved into one type.
 */
class TraitDefinitionTest {
    private val validator = ConfigValidator(NetworkntConfigStructuralValidator(), GlobalConfigSource { null })

    private fun yaml(vararg lines: String): String = lines.joinToString("\n") + "\n"

    /** One trait `t`, each dimension a plain value so a case changes exactly one. A null value leaves the key out. */
    data class Fixture(
        val noteGuidance: String? = "g",
        val seat: String? = "s",
        val agent: String? = "a",
        val bySeatEffort: String? = "high",
        val resource: String? = "db-cred",
        val description: String? = "d",
        val appliesWhen: String? = "w",
        val builds: Boolean? = false,
        val orchestratorRule: String? = "o",
        val seatRule: String? = "r",
    ) {
        fun render(): String {
            val lines = mutableListOf("work_item_schemas: {}", "traits:", "  t:")
            appliesWhen?.let { lines.add("    applies_when: \"$it\"") }
            description?.let { lines.add("    description: \"$it\"") }
            builds?.let { lines.add("    builds: $it") }
            orchestratorRule?.let { lines.addAll(listOf("    orchestrator:", "      rules: [$it]")) }
            seatRule?.let { lines.addAll(listOf("    seat_rules:", "      s: [$it]")) }
            resource?.let { lines.add("    resources: [$it]") }
            if (agent != null || bySeatEffort != null) {
                val parts = listOfNotNull(agent?.let { "agent: $it" }, bySeatEffort?.let { "seats: { s: { effort: $it } }" })
                lines.addAll(listOf("    dispatch:", "      work: { ${parts.joinToString(", ")} }"))
            }
            seat?.let { lines.addAll(listOf("    seats:", "      - { name: $it, phase: work }")) }
            noteGuidance?.let {
                lines.addAll(
                    listOf("    notes:", "      - key: n", "        role: work", "        required: true", "        guidance: \"$it\"")
                )
            }
            return lines.joinToString("\n") + "\n"
        }
    }

    /** A named single-dimension difference between a per-root and a server trait. */
    data class Case(
        val label: String,
        val root: Fixture,
        val server: Fixture,
    ) {
        override fun toString(): String = label
    }

    private val registry =
        yaml("resources:", "  db-cred:", "    description: \"x\"", "  other-cred:", "    description: \"x\"")

    private fun parsed(text: String): ConfigDocumentParser.Outcome.Parsed {
        val outcome = YamlConfigDocumentParser.parse(text, warnOnMissingSchemas = false, mode = ParseMode.STRICT)
        return assertIs<ConfigDocumentParser.Outcome.Parsed>(outcome, "fixture must parse under STRICT: $outcome")
    }

    /** The L5 reason at `/traits/t` for [root] against a server layer holding [server], or null when none is reported. */
    private fun shadowReason(
        root: String,
        server: String,
    ): String? {
        val p = parsed(root)
        assertEquals(emptyList(), p.document.errors, "root fixture must be STRICT-clean")
        val layer = ConfigLayer(parsed(registry + server).document, "server-fp", ConfigSource.GLOBAL)
        val findings: List<ConfigViolation> =
            validator.lint(p, layer, emptySet()).withoutSeatsExplicitAdvisories().filter { it.path == "/traits/t" }
        return findings.singleOrNull()?.reason
    }

    @Test
    fun `S2 a per-root trait that differs in every dimension lists them all in the fixed order`() {
        val root =
            Fixture(
                noteGuidance = "root",
                seat = "s2",
                agent = "root-agent",
                bySeatEffort = "low",
                resource = "other-cred",
                description = "root",
                appliesWhen = "root when",
                builds = true,
                orchestratorRule = "o2",
                seatRule = "r2",
            )

        assertEquals(
            "per-root trait 't' shadows the server trait; differs in: notes (changed: n), seats, dispatch, resources, " +
                "description, applies_when, builds, orchestrator, seat_rules",
            shadowReason(root.render(), Fixture().render()),
        )
    }

    @ParameterizedTest(name = "S3 {0}")
    @MethodSource("oneDimension")
    fun `S3 a per-root trait differing in one dimension names only that dimension`(case: Case) {
        assertEquals(
            "per-root trait 't' shadows the server trait; differs in: ${case.label}",
            shadowReason(case.root.render(), case.server.render()),
        )
    }

    @Test
    fun `S5 a per-root copy with the notes reordered shadows an identical server trait`() {
        fun twoNotes(order: List<String>): String =
            yaml("work_item_schemas: {}", "traits:", "  t:", "    applies_when: \"w\"", "    notes:") +
                order.joinToString("") { "      - key: $it\n        role: work\n        required: true\n" }

        assertEquals(
            "per-root trait 't' shadows an identical server trait",
            shadowReason(twoNotes(listOf("b", "a")), twoNotes(listOf("a", "b"))),
        )
    }

    @Test
    fun `S6 a malformed value in each trait dimension yields the findings in the fixed parse order`() {
        val text =
            yaml(
                "traits:",
                "  t:",
                "    description: 5",
                "    builds: maybe",
                "    seat_rules: [x]",
                "    orchestrator: 3",
                "    resources: 5",
                "    dispatch: 7",
            )
        val outcome = YamlConfigDocumentParser.parse(text, warnOnMissingSchemas = false, mode = ParseMode.MIGRATION)
        val document = assertIs<ConfigDocumentParser.Outcome.Parsed>(outcome).document

        assertEquals(EXPECTED_S6_WARNINGS, document.warnings)
    }

    @Test
    fun `S1 a trait setting every key parses into one definition holding each value`() {
        val doc = (parsed(registry + Fixture().render()).document)
        val trait = doc.traits.getValue("t")

        assertEquals(listOf("n"), trait.notes.map { it.key })
        assertEquals("g", trait.notes.single().guidance)
        assertEquals(listOf("s"), trait.seats.map { it.name })
        assertEquals("a", trait.dispatch.getValue(Role.WORK).agent)
        assertEquals(
            "high",
            trait.dispatchBySeat
                .getValue(Role.WORK)
                .getValue("s")
                .effort
        )
        assertEquals(listOf("db-cred"), trait.resources.map { it.key })
        assertEquals(TraitDescriptor(description = "d", appliesWhen = "w"), trait.descriptor)
        assertEquals(false, trait.builds)
        assertEquals(OrchestratorBinding(rules = listOf("o")), trait.orchestrator)
        assertEquals(mapOf("s" to listOf("r")), trait.seatRules)
    }

    @Test
    fun `S1 a trait named with no value is present with every dimension at its default`() {
        val doc = parsed(yaml("traits:", "  t:")).document

        assertEquals(mapOf("t" to TraitDefinition()), doc.traits)
    }

    @Test
    fun `S4 every TraitDefinition field other than notes is covered by a shadow dimension`() {
        val declared =
            TraitDefinition::class.java.declaredFields
                .filter {
                    !java.lang.reflect.Modifier
                        .isStatic(it.modifiers) &&
                        !it.isSynthetic
                }.map { it.name }
                .toSet()
        val covered = TraitDefinition.SHADOW_DIMENSIONS.flatMap { it.fields }.toSet() + "notes"

        assertEquals(declared, covered)
    }

    companion object {
        private val EXPECTED_S6_WARNINGS: List<String> =
            listOf(
                "Trait 't' 'description' must be a string; ignoring",
                "Trait 't' 'builds' must be a boolean; ignoring",
                "Trait 't' seat_rules must be a mapping of seat name to rule keys; ignoring",
                "Trait 't' orchestrator block must be a mapping; ignoring",
                "Trait 't' has a malformed 'resources' section (expected a list); skipping",
                "Trait 't' has a malformed 'dispatch' section (expected a map); skipping",
            )

        @JvmStatic
        fun oneDimension(): List<Case> {
            val base = Fixture()
            return listOf(
                Case("notes (changed: n)", base.copy(noteGuidance = "other"), base),
                Case("seats", base.copy(seat = "s2"), base),
                Case("dispatch", base.copy(agent = "other"), base),
                // A difference in the by-seat overrides alone is still the dispatch dimension.
                Case("dispatch", base.copy(agent = null, bySeatEffort = "low"), base.copy(agent = null)),
                Case("resources", base.copy(resource = "other-cred"), base),
                Case("description", base.copy(description = "other"), base),
                Case("applies_when", base.copy(appliesWhen = "other"), base),
                Case("builds", base.copy(builds = true), base),
                // Set on one side and absent on the other still differs.
                Case("builds", base.copy(builds = true), base.copy(builds = null)),
                Case("orchestrator", base.copy(orchestratorRule = "other"), base),
                Case("seat_rules", base.copy(seatRule = "other"), base),
            )
        }
    }
}
