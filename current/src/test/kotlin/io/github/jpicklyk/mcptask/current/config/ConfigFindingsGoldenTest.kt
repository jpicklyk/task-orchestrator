package io.github.jpicklyk.mcptask.current.config

import io.github.jpicklyk.mcptask.current.config.internal.wire.NetworkntConfigStructuralValidator
import io.github.jpicklyk.mcptask.current.config.internal.wire.YamlConfigDocumentParser
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import io.github.jpicklyk.mcptask.current.model.error.ConfigViolation
import io.github.jpicklyk.mcptask.current.test.StrictConfigCases
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

/**
 * Pins what `config validate` and `push` report for invalid documents: every finding's pointer and exact text, in order,
 * for the existing invalid-config fixtures plus one fixture per value block. The golden was recorded before the parser
 * took over the value facts from the validator, so a refactor that drops or doubles a finding, or rewords one, fails
 * here. Each case also asserts that no finding is listed twice, so the output needs no de-duplication.
 *
 * The golden is `src/test/resources/golden/config-findings.txt`. Edit it by hand, line by line, for exactly the
 * wording change you intend; never paste the failing assertion's printed text over it, which would accept a dropped,
 * doubled or reworded finding unseen.
 */
class ConfigFindingsGoldenTest {
    private class Case(
        val name: String,
        val yaml: String,
        val scope: ConfigScope = ConfigScope.ROOT,
        val serverYaml: String? = null,
        val lint: Boolean = false
    )

    private val validator = ConfigValidator(NetworkntConfigStructuralValidator(), GlobalConfigSource { null })

    private val base = StrictConfigCases.VALID_ROOT_YAML

    private val cases: List<Case> =
        StrictConfigCases.ROOT_CASES.map { Case("strict-case: ${it.name}", it.yaml) } +
            listOf(
                Case("runs-invalid fixture", StrictConfigCases.resource("/config/runs-invalid.yaml")),
                Case("runs not a mapping", "runs: 5\n$base"),
                Case("runs budgets not a mapping", "runs:\n  budgets: [1]\n$base"),
                Case(
                    "runs removed and unknown budget keys",
                    "runs:\n  stall_after: -3\n  budgets:\n    tokens: 5\n    cost_usd: 1\n    bogus: 2\n    attempts_per_seat: x\n$base"
                ),
                Case("runs valid", "runs:\n  stall_after: 30\n  budgets:\n    attempts_per_seat: 2\n$base"),
                Case("decision_classes not a mapping", "decision_classes: [a]\n$base"),
                Case(
                    "decision_classes every defect",
                    "decision_classes:\n" +
                        "  Bad_Name: { answerers: any-actor }\n" +
                        "  not-a-map: 3\n" +
                        "  attempt-cap: { answerers: any-actor, severity: urgent, expires_after: 0, on_expiry: ignore, " +
                        "freeform: maybe, autonomy: sometimes }\n" +
                        "  humans: { answerers: human-only, autonomy: answer }\n" +
                        "  odd: { answerers: [x], mystery: 1, expires_after: 1.5 }\n$base"
                ),
                Case("run_steps not a list", "run_steps: nope\n$base"),
                Case("run_steps null", "run_steps:\n$base"),
                Case(
                    "run_steps every defect",
                    "run_steps:\n" +
                        "  - just-a-string\n" +
                        "  - { when: accept, rule: r }\n" +
                        "  - { step: Live, when: now, rule: r }\n" +
                        "  - { step: a, when: accept }\n" +
                        "  - { step: b, when: accept, skill: '', rule: Bad Rule, applies_to: [] }\n" +
                        "  - { step: a, when: post-run, skill: s, applies_to: ['/abs', '../up', 'C:/x', 5], command: " +
                        "'rm -rf', extra: 1 }\n" +
                        "  - { step: ok, when: post-merge, skill: s, applies_to: ['src/**'] }\n$base"
                ),
                Case("both schema styles", "note_schemas:\n  x: []\n$base"),
                Case("server-only key in a root document", "resources:\n  db-cred: { description: d }\n$base"),
                Case(
                    "lifecycle none declares seats and a required note",
                    "work_item_schemas:\n  log:\n    lifecycle: none\n    seats:\n      - { name: a, phase: work, enters: true }\n" +
                        "    notes:\n      - { key: n, role: work, required: true }\n      - { key: m, role: work }\n"
                ),
                Case(
                    "unknown default trait",
                    "work_item_schemas:\n  t:\n    default_traits: [ghost, ghost]\n    notes: []\n"
                ),
                Case(
                    "undeclared trait resource, no server layer",
                    "traits:\n  locked:\n    resources: [db-cred, { key: other-cred, mode: weird, ttlSeconds: x }, 5, { " +
                        "mode: exclusive }, BAD]\n"
                ),
                Case(
                    "trait resource against a server registry",
                    "traits:\n  locked:\n    resources: [db-cred, nope-cred]\n",
                    serverYaml = "resources:\n  db-cred: { description: d }\n"
                ),
                Case(
                    "server registry defects",
                    "resources:\n  Bad Key: { description: d }\n  not-a-map: 3\n  two: { maxHolders: 2 }\n" +
                        "  zero: { maxHolders: 0, defaultTtlSeconds: 999999, budgetLimit: 1 }\n  text: { maxHolders: x, " +
                        "defaultTtlSeconds: y }\n",
                    scope = ConfigScope.SERVER
                ),
                Case(
                    "server document with runs and decision_classes defects",
                    "runs: { stall_after: 0 }\ndecision_classes:\n  Bad: {}\nrun_steps: x\n",
                    scope = ConfigScope.SERVER
                ),
                Case(
                    "dispatch defects",
                    "traits:\n  t:\n    dispatch:\n      bogus: { agent: a }\n      work: { agent: 5, model: ' ', " +
                        "effort: HIGH, extra: 1 }\n" +
                        "      review: x\n      queue: { seats: { s1: { effort: max, agent: null }, s2: nope, s3: {}, " +
                        "s4: { extra: 1 } } }\n      work2: {}\n"
                ),
                Case(
                    "trait and schema block defects",
                    "traits:\n  t:\n    builds: maybe\n    description: 5\n    applies_when: [x]\n    orchestrator: { " +
                        "rules: [Bad Rule], skills: ['', 5], extra: 1 }\n    extra: 1\n" +
                        "work_item_schemas:\n  s:\n    builds: 1\n    extra: 1\n    seats:\n" +
                        "      - { name: a, phase: bogus }\n      - { phase: work }\n      - 7\n" +
                        "      - { name: c, phase: work, enters: maybe, after: x, reads_exclude: 3, transitions: " +
                        "[start, complete, 4], writes: 1, rules: { add: [r], other: 1 }, skills: [x, '', x], effort: ultra }\n" +
                        "      - { name: coordinator, phase: review }\n      - { name: orchestrator, phase: review }\n" +
                        "    notes:\n      - { role: work }\n      - { key: k }\n      - { key: k2, role: nope }\n"
                ),
                Case(
                    "note entry defects",
                    "work_item_schemas:\n  s:\n    notes:\n" +
                        "      - { key: a, role: work, required: x, maxLength: y, shared: z, independent_of: q, " +
                        "skill_mode: bogus, purpose: nope, lane: { output: x } }\n" +
                        "      - { key: b, role: review, lane: { output: bad, after: [b, c, c, ''], zz: 1 }, skill: [x, " +
                        "x, ''], skill_mode: invoke }\n" +
                        "      - { key: c, role: review, lane: 3, skill: [] }\n" +
                        "      - { key: d, role: review, lane: { after: 5 }, skill: 7 }\n" +
                        "      - { key: e, role: work, required: true, skill_mode: method-on-diff, satisfied_by: { " +
                        "decision_class: question, options: [a, a] } }\n" +
                        "      - { key: f, role: work, satisfied_by: { decision_class: question, options: [a] } }\n" +
                        "      - { key: g, role: work, required: true, satisfied_by: { decision_class: Bad, options: [a] } }\n" +
                        "      - { key: h, role: work, required: true, satisfied_by: { decision_class: question, options: [A] } }\n" +
                        "      - { key: i, role: work, required: true, satisfied_by: { decision_class: question, " +
                        "options: [a], conditional_options: [] } }\n" +
                        "      - { key: j, role: work, required: true, satisfied_by: { decision_class: question, " +
                        "options: [a], zz: 1 } }\n" +
                        "      - { key: k, role: work, required: true, satisfied_by: 3 }\n" +
                        "      - { key: l, role: work, lane: {} }\n"
                ),
                Case(
                    "policy blocks defects",
                    "note_limits: { mode: loud }\nindependence: { mode: false, require_verified: yes, zz: 1 }\nstatus_labels: 3\n$base"
                ),
                Case("independence not a mapping", "independence: 3\nnote_limits: 4\n$base"),
                Case(
                    "orchestrator block not a mapping",
                    "orchestrator: 3\n$base"
                ),
                Case("unknown top-level sections", "bogus: 1\nretrospective: {}\n$base"),
                Case(
                    "several blocks at once",
                    "runs: { stall_after: 0 }\ndecision_classes: { Bad: {} }\nrun_steps: [{ step: a }]\nbogus: 1\n" +
                        "work_item_schemas:\n  feature-task:\n    lifecycle: bogus\n    notes: [{ key: spec }]\n"
                ),
                Case(
                    "satisfied_by two notes and an undeclared class",
                    "work_item_schemas:\n  s:\n    seats:\n      - { name: a, phase: work, enters: true, skills: [], " +
                        "agent: x, model: m, effort: low }\n" +
                        "    notes:\n      - { key: x, role: work, seat: a, required: true, satisfied_by: { " +
                        "decision_class: ghost, options: [go] } }\n" +
                        "      - { key: y, role: work, seat: a, required: true, satisfied_by: { decision_class: " +
                        "question, options: [go] } }\n"
                ),
                Case(
                    "unowned required note and a purpose duplicate",
                    "work_item_schemas:\n  s:\n    seats:\n      - { name: a, phase: work, enters: true, skills: [], " +
                        "agent: x, model: m, effort: low }\n" +
                        "    notes:\n      - { key: x, role: work, required: true, seat: nobody, purpose: test-plan }\n" +
                        "      - { key: y, role: work, required: true, seat: a, purpose: test-plan }\n" +
                        "      - { key: z, role: work, required: true, seat: a, purpose: test-plan }\n"
                ),
                Case(
                    "duplicated note entry with an unowned required note",
                    "work_item_schemas:\n  s:\n    seats:\n      - { name: a, phase: work, enters: true, skills: [], " +
                        "agent: x, model: m, effort: low }\n" +
                        "    notes:\n      - { key: x, role: work, required: true, seat: nobody }\n" +
                        "      - { key: x, role: work, required: true, seat: nobody }\n"
                ),
                Case(
                    "duplicated satisfied_by entry on an undeclared class",
                    "work_item_schemas:\n  s:\n    notes:\n" +
                        "      - { key: x, role: work, required: true, satisfied_by: { decision_class: ghost, options: [go] } }\n" +
                        "      - { key: x, role: work, required: true, satisfied_by: { decision_class: ghost, options: [go] } }\n"
                ),
                Case(
                    "default trait order",
                    "traits:\n  first:\n    dispatch: { work: { seats: { a: { agent: x } } } }\n  second:\n    " +
                        "dispatch: { work: { seats: { a: { model: m } } } }\n" +
                        "work_item_schemas:\n  s:\n    default_traits: [first, second]\n    notes: []\n"
                ),
                Case("fan-out and no schemas", "traits:\n  a: { resources: [r] }\n  b: { resources: [r] }\n  c: { resources: [r] }\n"),
                Case(
                    "lint findings",
                    "traits:\n  t:\n    notes:\n      - { key: n, role: work, guidance: same, skill: some-rule }\n" +
                        "work_item_schemas:\n  s:\n    seats:\n      - { name: a, phase: work, enters: true, rules: " +
                        "[missing-rule], skills: [some-rule], after: [ghost] }\n" +
                        "      - { name: b, phase: review }\n" +
                        "    notes:\n      - { key: x, role: work, guidance: same, independent_of: [zed] }\n      - { " +
                        "key: y, role: queue }\n",
                    lint = true
                )
            )

    private fun render(case: Case): String {
        val out = StringBuilder("== ${case.name} [${case.scope.wire}${if (case.lint) ", lint" else ""}]\n")
        val outcome = YamlConfigDocumentParser.parse(case.yaml, warnOnMissingSchemas = false, mode = ParseMode.STRICT)
        val errors: List<ConfigViolation>
        val warnings: List<ConfigViolation>
        when (outcome) {
            is ConfigDocumentParser.Outcome.Failed -> {
                errors = outcome.violations.ifEmpty { listOf(ConfigViolation("", outcome.detail)) }
                warnings = emptyList()
            }
            is ConfigDocumentParser.Outcome.Parsed -> {
                val serverLayer = case.serverYaml?.let { ConfigLayer(parsedDocument(it), null, ConfigSource.GLOBAL) }
                val result = validator.validate(outcome, case.scope, serverLayer)
                errors = result.errors
                warnings = result.warnings
                if (case.lint) {
                    val lint = validator.lint(outcome, serverLayer, setOf("some-rule"))
                    assertEquals(lint.distinct(), lint, "${case.name}: a lint finding is listed twice")
                    lint.forEach { out.append("L ${it.path} | ${it.reason}\n") }
                }
            }
        }
        assertEquals(errors.distinct(), errors, "${case.name}: an error is listed twice")
        assertEquals(warnings.distinct(), warnings, "${case.name}: a warning is listed twice")
        errors.forEach { out.append("E ${it.path} | ${it.reason}\n") }
        warnings.forEach { out.append("W ${it.path} | ${it.reason}\n") }
        return out.toString()
    }

    private fun parsedDocument(yaml: String): ConfigDocument {
        val outcome = YamlConfigDocumentParser.parse(yaml, warnOnMissingSchemas = false, mode = ParseMode.STRICT)
        return assertIs<ConfigDocumentParser.Outcome.Parsed>(outcome).document
    }

    @Test
    fun `every invalid-config fixture reports the same findings once each`() {
        val actual = cases.joinToString("") { render(it) }
        val golden = StrictConfigCases.resource("/golden/config-findings.txt").replace("\r\n", "\n")
        assertTrue(actual.isNotEmpty())
        assertEquals(golden, actual, "findings drifted; if intended, replace the golden with:\n$actual")
    }
}
