package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ConfigDocumentParser
import io.github.jpicklyk.mcptask.current.config.ConfigValidationResult
import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.config.GlobalConfigSource
import io.github.jpicklyk.mcptask.current.config.OrchestratorBinding
import io.github.jpicklyk.mcptask.current.config.ParseMode
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.schema.BindingListMode
import io.github.jpicklyk.mcptask.current.model.schema.SeatDefinition
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Independent tests (test-author seat, item 78418939) for parsing the `{ add: [..] }` binding-list object form: scenarios S1
 * (parse half), S2 (parse half), S6, S7, S10 and S11 of the frozen test-plan, plus the probes the plan lists.
 *
 * Oracles (never read from a run): decision 0022 (a seat's or the root orchestrator's `rules`/`skills` is a plain list or an
 * object whose only key is `add`), task-scope D1 (a null list with mode ADD cannot be constructed), D2 (a list parses as before;
 * an object: each key other than `add` is one finding at `<field>/<key>`, `add` holding a list parses with its element checks
 * at `<field>/add/<i>`, `add` not a list is one finding at `<field>/add` with the field absent, no `add` key leaves the field
 * absent, `{}` is one finding at `<field>`; every finding is a warning in MIGRATION and an error in STRICT), D3 (an object on a
 * trait's orchestrator list is one finding at `/traits/<t>/orchestrator/<field>` and the field reads absent; the root block
 * accepts the object form), D6 (the config JSON schema admits the object on seats and the shared binding def), AC1, AC2, AC4,
 * AC5, D2 element rules (rule keys match `^[a-z0-9][a-z0-9._-]{0,99}$`, a skill name is a non-blank string, duplicates keep the
 * first position).
 *
 * Negative-assertion conditions: every rejected shape has a valid twin in the same test that differs only in the defect (the
 * `add` key spelled right, a list as its value, no extra key), so a parser that rejects every object form fails the twins and a
 * parser that accepts every form fails the findings.
 *
 * Domain invariants satisfied by construction: each document has one seat in the queue phase with `notes: []` (the shape
 * `SeatRulesConfigTest` validates clean); trait documents carry only keys the format defines.
 *
 * Forbidden-construct declaration: none.
 */
class BindingListAddParseTest {
    private fun yaml(vararg lines: String): String = lines.joinToString("\n") + "\n"

    private fun doc(
        text: String,
        mode: ParseMode = ParseMode.MIGRATION
    ): ConfigDocument {
        val outcome = YamlConfigDocumentParser.parse(text, warnOnMissingSchemas = false, mode = mode)
        return assertIs<ConfigDocumentParser.Outcome.Parsed>(outcome, "expected Parsed: $outcome").document
    }

    private fun validate(text: String): ConfigValidationResult =
        ConfigValidator(NetworkntConfigStructuralValidator(), GlobalConfigSource { null })
            .validate(text, YamlConfigDocumentParser, ConfigScope.ROOT)

    private fun errorAt(
        result: ConfigValidationResult,
        pointer: String
    ): Boolean = result.errors.any { it.path == pointer || it.path.startsWith("$pointer/") }

    private val seatPath = "/work_item_schemas/x/seats/0"

    /** One queue seat carrying [line] (a `rules:` or `skills:` entry at seat-key indent). */
    private fun seatDoc(vararg lines: String): String =
        yaml(
            "work_item_schemas:",
            "  x:",
            "    seats:",
            "      - name: planner",
            "        phase: queue",
            *lines.map { "        $it" }.toTypedArray(),
            "    notes: []"
        )

    private fun seatOf(d: ConfigDocument): SeatDefinition =
        d.workItemSchemas
            .getValue("x")
            .seats
            .single()

    private fun ConfigDocument.warnPaths(prefix: String): List<String> =
        warningViolations.map { it.path }.filter { it == prefix || it.startsWith("$prefix/") }

    private fun ConfigDocument.errorPaths(prefix: String): List<String> =
        errors.map { it.path }.filter { it == prefix || it.startsWith("$prefix/") }

    private fun rootBlock(vararg lines: String): String = yaml("orchestrator:", *lines)

    private fun traitBlock(vararg lines: String): String = yaml("traits:", "  t:", "    orchestrator:", *lines)

    private val fields = listOf("rules", "skills")

    // ------------------------------------------------------------------ S1 (AC1, parse half)

    @Test
    fun `S1 a seat with skills add and rules add parses with no finding in MIGRATION and STRICT and validates clean`() {
        val text = seatDoc("skills: {add: [repo-architecture]}", "rules: {add: [r1]}")
        for (mode in ParseMode.values()) {
            val d = doc(text, mode)
            assertEquals(emptyList(), d.errors, "$mode errors")
            assertEquals(emptyList(), d.warningViolations, "$mode warnings")
            val seat = seatOf(d)
            assertEquals(listOf("repo-architecture"), seat.skills, "$mode skills")
            assertEquals(BindingListMode.ADD, seat.skillsMode, "$mode skills mode")
            assertEquals(listOf("r1"), seat.rules, "$mode rules")
            assertEquals(BindingListMode.ADD, seat.rulesMode, "$mode rules mode")
        }
        assertEquals(emptyList(), validate(text).errors)
    }

    @Test
    fun `S1 the add form keeps the declared order of its entries`() {
        val seat = seatOf(doc(seatDoc("rules: {add: [zeta, alpha, mid]}", "skills: {add: [\"p:z\", \"p:a\"]}")))
        assertEquals(listOf("zeta", "alpha", "mid"), seat.rules)
        assertEquals(listOf("p:z", "p:a"), seat.skills)
    }

    @Test
    fun `S1 the root orchestrator block accepts the object form with no finding`() {
        val text = rootBlock("  rules: {add: [x]}", "  skills: {add: [\"p:s\"]}")
        for (mode in ParseMode.values()) {
            val d = doc(text, mode)
            assertEquals(emptyList(), d.errors, "$mode errors")
            assertEquals(emptyList(), d.warningViolations, "$mode warnings")
            assertEquals(
                OrchestratorBinding(listOf("x"), listOf("p:s"), BindingListMode.ADD, BindingListMode.ADD),
                d.orchestrator,
                "$mode"
            )
        }
        assertEquals(emptyList(), validate(text).errors)
    }

    // ------------------------------------------------------------------ S2 (AC2, parse half)

    @Test
    fun `S2 a plain list parses as REPLACE, an empty list is a declaration and an absent list is null`() {
        val listed = seatOf(doc(seatDoc("rules: [x]", "skills: [y]")))
        assertEquals(listOf("x"), listed.rules)
        assertEquals(BindingListMode.REPLACE, listed.rulesMode)
        assertEquals(listOf("y"), listed.skills)
        assertEquals(BindingListMode.REPLACE, listed.skillsMode)

        val empty = seatOf(doc(seatDoc("rules: []", "skills: []")))
        assertEquals(emptyList(), empty.rules)
        assertEquals(emptyList(), empty.skills)
        assertEquals(BindingListMode.REPLACE, empty.rulesMode)

        val absent = seatOf(doc(seatDoc()))
        assertNull(absent.rules)
        assertNull(absent.skills)
        assertEquals(BindingListMode.REPLACE, absent.rulesMode)
        assertEquals(BindingListMode.REPLACE, absent.skillsMode)
    }

    @Test
    fun `S2 a plain list in the root block parses as REPLACE`() {
        val d = doc(rootBlock("  rules: [a]", "  skills: [s]"), ParseMode.STRICT)
        assertEquals(OrchestratorBinding(listOf("a"), listOf("s"), BindingListMode.REPLACE, BindingListMode.REPLACE), d.orchestrator)
        assertEquals(emptyList(), d.errors)
    }

    // ------------------------------------------------------------------ S6 (AC4)

    @Test
    fun `S6 an add object on a trait orchestrator list is one finding at the field, a warning in MIGRATION and an error in STRICT`() {
        for (field in fields) {
            val text = traitBlock("      $field: {add: [x]}")
            val pointer = "/traits/t/orchestrator/$field"
            val migration = doc(text)
            assertEquals(listOf(pointer), migration.warnPaths("/traits/t/orchestrator"), "$field MIGRATION warnings")
            assertEquals(emptyList(), migration.errors, "$field MIGRATION errors")
            assertNull(
                migration.traitOrchestrator["t"]?.let { if (field == "rules") it.rules else it.skills },
                "$field reads as absent"
            )

            val strict = doc(text, ParseMode.STRICT)
            assertEquals(listOf(pointer), strict.errorPaths("/traits/t/orchestrator"), "$field STRICT errors")
            assertTrue(errorAt(validate(text), pointer), "$field validate: ${validate(text).errors}")
        }
    }

    @Test
    fun `S6 the plain-list twin on a trait is clean and keeps the list`() {
        val twin = doc(traitBlock("      rules: [x]", "      skills: [y]"), ParseMode.STRICT)
        assertEquals(emptyList(), twin.errors)
        assertEquals(listOf("x"), twin.traitOrchestrator["t"]?.rules)
        assertEquals(listOf("y"), twin.traitOrchestrator["t"]?.skills)
    }

    @Test
    fun `S6 a trait object on one field leaves the sibling list intact`() {
        val d = doc(traitBlock("      rules: {add: [x]}", "      skills: [y]"))
        assertNull(d.traitOrchestrator["t"]?.rules)
        assertEquals(listOf("y"), d.traitOrchestrator["t"]?.skills)
        assertEquals(listOf("/traits/t/orchestrator/rules"), d.warnPaths("/traits/t/orchestrator"))
    }

    // ------------------------------------------------------------------ S7 (AC5)

    @Test
    fun `S7 remove key is one finding at the key and the field is absent`() {
        for (field in fields) {
            val text = seatDoc("$field: {remove: [a]}")
            val d = doc(text)
            val seat = seatOf(d)
            assertNull(if (field == "rules") seat.rules else seat.skills, "$field absent")
            assertEquals(listOf("$seatPath/$field/remove"), d.warnPaths("$seatPath/$field"), "$field MIGRATION warning")
            assertEquals(emptyList(), d.errors, "$field MIGRATION has no error")
            assertEquals(
                listOf("$seatPath/$field/remove"),
                doc(text, ParseMode.STRICT).errorPaths("$seatPath/$field"),
                "$field STRICT error"
            )
        }
    }

    @Test
    fun `S7 add holding a scalar is one finding at the add pointer and the field is absent`() {
        for (field in fields) {
            val d = doc(seatDoc("$field: {add: x}"))
            val seat = seatOf(d)
            assertNull(if (field == "rules") seat.rules else seat.skills, "$field absent")
            assertEquals(listOf("$seatPath/$field/add"), d.warnPaths("$seatPath/$field"), field)
            assertEquals(
                listOf("$seatPath/$field/add"),
                doc(seatDoc("$field: {add: x}"), ParseMode.STRICT).errorPaths("$seatPath/$field"),
                "$field STRICT"
            )
        }
    }

    @Test
    fun `S7 an unknown key beside add is one finding at the key and the add list is kept`() {
        for (field in fields) {
            val text = seatDoc("$field: {add: [a], other: 1}")
            val d = doc(text)
            val seat = seatOf(d)
            assertEquals(listOf("a"), if (field == "rules") seat.rules else seat.skills, "$field keeps the add list")
            assertEquals(
                BindingListMode.ADD,
                if (field == "rules") seat.rulesMode else seat.skillsMode,
                "$field stays in add mode"
            )
            assertEquals(listOf("$seatPath/$field/other"), d.warnPaths("$seatPath/$field"), field)
            assertEquals(
                listOf("$seatPath/$field/other"),
                doc(text, ParseMode.STRICT).errorPaths("$seatPath/$field"),
                "$field STRICT"
            )
        }
    }

    @Test
    fun `S7 an empty mapping is one finding at the field and the field is absent`() {
        for (field in fields) {
            val text = seatDoc("$field: {}")
            val d = doc(text)
            val seat = seatOf(d)
            assertNull(if (field == "rules") seat.rules else seat.skills, "$field absent")
            assertEquals(listOf("$seatPath/$field"), d.warnPaths("$seatPath/$field"), field)
            assertEquals(listOf("$seatPath/$field"), doc(text, ParseMode.STRICT).errorPaths("$seatPath/$field"), "$field STRICT")
        }
    }

    @Test
    fun `S7 a bad element in the add list is one finding at its index and the valid elements are kept`() {
        val rules = doc(seatDoc("rules: {add: [good, \"Bad Key!\"]}"))
        assertEquals(listOf("good"), seatOf(rules).rules)
        assertEquals(BindingListMode.ADD, seatOf(rules).rulesMode)
        assertEquals(listOf("$seatPath/rules/add/1"), rules.warnPaths("$seatPath/rules"))
        assertEquals(
            listOf("$seatPath/rules/add/1"),
            doc(seatDoc("rules: {add: [good, \"Bad Key!\"]}"), ParseMode.STRICT).errorPaths("$seatPath/rules")
        )

        val skills = doc(seatDoc("skills: {add: [good, \"\"]}"))
        assertEquals(listOf("good"), seatOf(skills).skills)
        assertEquals(listOf("$seatPath/skills/add/1"), skills.warnPaths("$seatPath/skills"))
    }

    @Test
    fun `S7 the valid twin of every rejected shape is clean`() {
        for (field in fields) {
            val d = doc(seatDoc("$field: {add: [a]}"), ParseMode.STRICT)
            assertEquals(emptyList(), d.errors, field)
            assertEquals(emptyList(), d.warningViolations, field)
        }
    }

    @Test
    fun `S7 the same defects on the root orchestrator block point at the orchestrator fields`() {
        val remove = doc(rootBlock("  rules: {remove: [a]}"))
        assertNull(remove.orchestrator?.rules)
        assertEquals(listOf("/orchestrator/rules/remove"), remove.warnPaths("/orchestrator"))

        val scalar = doc(rootBlock("  skills: {add: x}"))
        assertNull(scalar.orchestrator?.skills)
        assertEquals(listOf("/orchestrator/skills/add"), scalar.warnPaths("/orchestrator"))

        val extra = doc(rootBlock("  rules: {add: [a], other: 1}"))
        assertEquals(listOf("a"), extra.orchestrator?.rules)
        assertEquals(BindingListMode.ADD, extra.orchestrator?.rulesMode)
        assertEquals(listOf("/orchestrator/rules/other"), extra.warnPaths("/orchestrator"))

        val empty = doc(rootBlock("  rules: {}"))
        assertNull(empty.orchestrator?.rules)
        assertEquals(listOf("/orchestrator/rules"), empty.warnPaths("/orchestrator"))

        val element = doc(rootBlock("  rules: {add: [good, \"Bad Key!\"]}"))
        assertEquals(listOf("good"), element.orchestrator?.rules)
        assertEquals(listOf("/orchestrator/rules/add/1"), element.warnPaths("/orchestrator"))
        assertEquals(
            listOf("/orchestrator/rules/add/1"),
            doc(rootBlock("  rules: {add: [good, \"Bad Key!\"]}"), ParseMode.STRICT).errorPaths("/orchestrator")
        )
    }

    // ------------------------------------------------------------------ S10 (D6, AC1)

    @Test
    fun `S10 a seat rules add and a root skills add validate with no error`() {
        val text =
            yaml(
                "orchestrator:",
                "  skills: {add: [s]}",
                "work_item_schemas:",
                "  x:",
                "    seats:",
                "      - name: planner",
                "        phase: queue",
                "        rules: {add: [a]}",
                "    notes: []"
            )
        assertEquals(emptyList(), validate(text).errors)
    }

    @Test
    fun `S10 a seat rules add with an extra key is a validation error under the rules pointer and its twin is clean`() {
        val bad = seatDoc("rules: {add: [a], x: 1}")
        assertTrue(errorAt(validate(bad), "$seatPath/rules"), "errors: ${validate(bad).errors}")
        val twin = seatDoc("rules: {add: [a]}")
        assertEquals(emptyList(), validate(twin).errors, "control: the twin without the extra key")
    }

    @Test
    fun `S10 a seat skills object without add and a root rules object with an extra key are validation errors`() {
        val noAdd = seatDoc("skills: {remove: [a]}")
        assertTrue(errorAt(validate(noAdd), "$seatPath/skills"), "errors: ${validate(noAdd).errors}")
        val root = rootBlock("  rules: {add: [a], x: 1}")
        assertTrue(errorAt(validate(root), "/orchestrator/rules"), "errors: ${validate(root).errors}")
        assertEquals(emptyList(), validate(rootBlock("  rules: {add: [a]}")).errors, "control")
    }

    // ------------------------------------------------------------------ S11 (D1)

    @Test
    fun `S11 a SeatDefinition in ADD mode with a null list throws for rules and for skills`() {
        val rulesFailure =
            assertFailsWith<IllegalArgumentException> {
                SeatDefinition("planner", Role.QUEUE, rules = null, rulesMode = BindingListMode.ADD)
            }
        assertTrue("rulesMode ADD needs a rules list" in rulesFailure.message.orEmpty(), "${rulesFailure.message}")
        val skillsFailure =
            assertFailsWith<IllegalArgumentException> {
                SeatDefinition("planner", Role.QUEUE, skills = null, skillsMode = BindingListMode.ADD)
            }
        assertTrue("skillsMode ADD needs a skills list" in skillsFailure.message.orEmpty(), "${skillsFailure.message}")
    }

    @Test
    fun `S11 an OrchestratorBinding in ADD mode with a null list throws for rules and for skills`() {
        assertFailsWith<IllegalArgumentException> { OrchestratorBinding(rules = null, rulesMode = BindingListMode.ADD) }
        assertFailsWith<IllegalArgumentException> { OrchestratorBinding(skills = null, skillsMode = BindingListMode.ADD) }
    }

    @Test
    fun `S11 control - ADD with a list, an empty list, and REPLACE with null all construct`() {
        assertEquals(listOf("a"), SeatDefinition("planner", Role.QUEUE, rules = listOf("a"), rulesMode = BindingListMode.ADD).rules)
        assertEquals(emptyList(), SeatDefinition("planner", Role.QUEUE, skills = emptyList(), skillsMode = BindingListMode.ADD).skills)
        assertNull(SeatDefinition("planner", Role.QUEUE).rules)
        assertEquals(BindingListMode.REPLACE, SeatDefinition("planner", Role.QUEUE).rulesMode)
        assertEquals(listOf("a"), OrchestratorBinding(rules = listOf("a"), rulesMode = BindingListMode.ADD).rules)
        assertNull(OrchestratorBinding().rules)
        assertEquals(BindingListMode.REPLACE, OrchestratorBinding().skillsMode)
    }

    // ------------------------------------------------------------------ probes

    @Test
    fun `probe an empty add list is a declaration in add mode with no finding`() {
        val seat = seatOf(doc(seatDoc("rules: {add: []}", "skills: {add: []}"), ParseMode.STRICT))
        assertEquals(emptyList(), seat.rules)
        assertEquals(BindingListMode.ADD, seat.rulesMode)
        assertEquals(emptyList(), seat.skills)
        assertEquals(BindingListMode.ADD, seat.skillsMode)

        val root = doc(rootBlock("  rules: {add: []}"), ParseMode.STRICT)
        assertEquals(emptyList(), root.errors)
        assertFalse(checkNotNull(root.orchestrator).isEmpty, "an empty add list is a declaration, not an absent block")
    }

    @Test
    fun `probe duplicate entries in an add list collapse to the first position`() {
        val seat = seatOf(doc(seatDoc("rules: {add: [x, y, x]}", "skills: {add: [s, s, t]}")))
        assertEquals(listOf("x", "y"), seat.rules)
        assertEquals(listOf("s", "t"), seat.skills)
    }

    @Test
    fun `probe the key spelled in upper case is not add`() {
        val d = doc(seatDoc("rules: {ADD: [x]}"))
        assertNull(seatOf(d).rules)
        assertEquals(listOf("$seatPath/rules/ADD"), d.warnPaths("$seatPath/rules"))
        val control = doc(seatDoc("rules: {add: [x]}"))
        assertEquals(listOf("x"), seatOf(control).rules, "control: lower case")
        assertEquals(emptyList(), control.warnPaths("$seatPath/rules"))
    }

    @Test
    fun `probe add holding null is one finding at the add pointer and the field is absent`() {
        for (field in fields) {
            val d = doc(seatDoc("$field: {add: ~}"))
            val seat = seatOf(d)
            assertNull(if (field == "rules") seat.rules else seat.skills, "$field absent")
            assertEquals(listOf("$seatPath/$field/add"), d.warnPaths("$seatPath/$field"), field)
        }
    }

    @Test
    fun `probe a scalar or null seat field is still one finding at the field`() {
        for (field in fields) {
            for (value in listOf("x", "~")) {
                val d = doc(seatDoc("$field: $value"))
                val seat = seatOf(d)
                assertNull(if (field == "rules") seat.rules else seat.skills, "$field: $value absent")
                assertEquals(listOf("$seatPath/$field"), d.warnPaths("$seatPath/$field"), "$field: $value")
            }
        }
    }

    @Test
    fun `probe the add element rules match the plain list element rules`() {
        val k100 = "a" + "b".repeat(99)
        val k101 = k100 + "b"
        val rules = doc(seatDoc("rules: {add: [$k100, $k101, \"A.b\", \"a \"]}"))
        assertEquals(listOf(k100), seatOf(rules).rules)
        assertEquals(
            listOf("$seatPath/rules/add/1", "$seatPath/rules/add/2", "$seatPath/rules/add/3"),
            rules.warnPaths("$seatPath/rules")
        )
        val plain = doc(seatDoc("rules: [$k100, $k101, \"A.b\", \"a \"]"))
        assertEquals(listOf(k100), seatOf(plain).rules, "the plain list drops the same elements")
        assertEquals(
            listOf("$seatPath/rules/1", "$seatPath/rules/2", "$seatPath/rules/3"),
            plain.warnPaths("$seatPath/rules")
        )
    }
}
