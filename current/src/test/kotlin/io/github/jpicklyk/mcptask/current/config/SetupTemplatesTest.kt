package io.github.jpicklyk.mcptask.current.config

import io.github.jpicklyk.mcptask.current.config.internal.wire.GlobalConfigFile
import io.github.jpicklyk.mcptask.current.config.internal.wire.NetworkntConfigStructuralValidator
import io.github.jpicklyk.mcptask.current.config.internal.wire.YamlConfigDocumentParser
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.Paths
import kotlin.io.path.extension
import kotlin.io.path.listDirectoryEntries
import kotlin.io.path.name
import kotlin.io.path.readText
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

/** The setup templates `init` applies are clean per-root documents, with the shipped server config and without one. */
@Tag("repo-read")
class SetupTemplatesTest {
    private val root = repoRoot()
    private val floor =
        GlobalConfigFile(root.resolve("deploy/global-config/.taskorchestrator/config.yaml")).layer()
            ?: throw AssertionError("the shipped server config must load")
    private val validator = ConfigValidator(NetworkntConfigStructuralValidator(), GlobalConfigSource { null })

    // The manifest is a flat object: each key maps to its list of hashes.
    private val servedRuleKeys =
        Regex("\"([^\"]+)\"\\s*:")
            .findAll(root.resolve("claude-plugins/task-orchestrator/bundled-rules/manifest.json").readText())
            .map { it.groupValues[1] }
            .toSet()

    private val templates =
        root
            .resolve("claude-plugins/task-orchestrator/skills/manage-schemas/references/templates")
            .listDirectoryEntries()
            .filter { it.extension == "yaml" }
            .sortedBy { it.name }

    private fun parsed(text: String): ConfigDocumentParser.Outcome.Parsed {
        val outcome = YamlConfigDocumentParser.parse(text, warnOnMissingSchemas = false, mode = ParseMode.STRICT)
        val p = assertIs<ConfigDocumentParser.Outcome.Parsed>(outcome, "template must parse under STRICT: $outcome")
        assertEquals(emptyList(), p.document.errors, "template must be STRICT-clean")
        return p
    }

    @Test
    fun `every setup template validates and lints clean`() {
        assertEquals(
            listOf("knowledge-base.yaml", "light-tracking.yaml", "software-delivery-engineering.yaml", "software-delivery.yaml"),
            templates.map { it.name },
        )
        assertTrue("seat-conduct" in servedRuleKeys, "the manifest keys must have been read")
        for (template in templates) {
            val p = parsed(template.readText())
            for (server in listOf(floor, null)) {
                val on = "${template.name}, ${if (server == null) "no server config" else "shipped server config"}"
                // The validator's own server layer is empty, so a null argument means no server config at all.
                val result = validator.validate(p, ConfigScope.ROOT, server)
                assertEquals(emptyList(), result.errors, "$on: errors")
                assertEquals(emptyList(), result.warnings, "$on: warnings")
            }
            assertEquals(emptyList(), validator.lint(p, null, servedRuleKeys), "${template.name} lint")
            // Against the shipped server config the only findings are the restated traits, which must stay identical,
            // and for the knowledge base its per-root `project`, which the server declares permanent.
            val expected =
                when (template.name) {
                    "knowledge-base.yaml" -> listOf(KNOWLEDGE_PROJECT_FINDING)
                    "light-tracking.yaml" -> emptyList()
                    else ->
                        listOf("delegated", "reviewed", "session-tracked")
                            .map { "per-root trait '$it' shadows an identical server trait" }
                }
            assertEquals(
                expected,
                validator.lint(p, floor, servedRuleKeys).map { it.reason },
                "${template.name} lint against the shipped server config",
            )
        }
    }

    @Test
    fun `lint reports a template rule the root does not serve`() {
        val template = templates.single { it.name == "software-delivery.yaml" }

        val findings = validator.lint(parsed(template.readText()), null, servedRuleKeys - "seat-conduct")

        assertTrue(findings.isNotEmpty(), "lint must fire")
        for (finding in findings) {
            assertTrue(finding.reason.contains("names rule 'seat-conduct', which this root does not serve"), finding.reason)
        }
    }

    @Test
    fun `a story note without its seat draws the unowned-required warning`() {
        val seated = templates.filter { it.name.startsWith("software-delivery") }
        assertEquals(2, seated.size)
        for (template in seated) {
            val text = template.readText().replace("\r\n", "\n")
            val story = text.indexOf("\n  story:\n")
            val note = text.indexOf("- key: implementation-notes", story)
            val line = "        seat: implementer\n"
            val at = text.indexOf(line, note)
            assertTrue(story >= 0 && note > story && at > note, "${template.name} must hold the story note")

            val warnings = validator.validate(parsed(text.removeRange(at, at + line.length)), ConfigScope.ROOT, floor).warnings

            assertEquals(listOf("/work_item_schemas/story"), warnings.map { it.path }, "${template.name} warnings")
            assertTrue(
                warnings.single().reason.contains("required note 'implementation-notes' (role 'work') is not owned"),
                warnings.single().reason,
            )
        }
    }

    private companion object {
        const val KNOWLEDGE_PROJECT_FINDING = "per-root type 'project' shadows the server type; differs in: lifecycle"
    }

    private fun repoRoot(): Path {
        var dir: Path? = Paths.get(System.getProperty("user.dir")).toAbsolutePath()
        while (dir != null) {
            if (Files.isDirectory(dir.resolve("claude-plugins")) && Files.isDirectory(dir.resolve("current"))) {
                return dir
            }
            dir = dir.parent
        }
        throw AssertionError("repo root not found")
    }
}
