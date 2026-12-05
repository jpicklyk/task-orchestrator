package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.config.GlobalConfigSource
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.Paths

/**
 * Guards the config examples the project ships to users: every fenced `yaml` block in the manage-schemas skill's
 * references (the example schemas, the workflow-pattern profiles, the create and delete workflows, the format
 * reference) and in the two config guides that declares `work_item_schemas:` or `traits:` at its top level must pass
 * [ConfigValidator] at ROOT scope against the live floor with no error. A template that a user copies and the server
 * then refuses is the failure this prevents; decision 0009 says templates ship "validated in CI".
 *
 * A block that is deliberately not a valid document (a fragment, or a wrong example shown to be corrected) is listed in
 * [NOT_A_DOCUMENT] with its reason. The ratchet runs both ways: a listed block that now passes fails the test, so the
 * list cannot outlive the reason for it.
 */
@Tag("repo-read")
class ShippedConfigExamplesTest {
    @Test
    fun `every shipped config example validates at ROOT scope against the live floor`() {
        val blocks = shippedBlocks()
        val failures =
            blocks
                .filterNot { it.id in NOT_A_DOCUMENT }
                .mapNotNull { block -> problemsOf(block, blocks).takeIf { it.isNotEmpty() }?.let { "${block.id}: $it" } }

        assertTrue(failures.isEmpty(), "Shipped config examples the server would refuse:\n" + failures.joinToString("\n"))
    }

    @Test
    fun `a listed non-document block still fails, so the list holds no stale row`() {
        val blocks = shippedBlocks()
        val byId = blocks.associateBy { it.id }
        val stale = NOT_A_DOCUMENT.keys.filter { id -> byId[id]?.let { problemsOf(it, blocks).isEmpty() } ?: true }

        assertTrue(stale.isEmpty(), "NOT_A_DOCUMENT rows that pass or no longer exist (delete them): $stale")
    }

    @Test
    fun `the scan reaches the example schemas and every workflow-pattern profile`() {
        val files = shippedBlocks().map { it.id.substringBefore('#') }.toSet()
        val profiles =
            Files
                .list(repoRoot().resolve(SKILL_REFERENCES).resolve("profiles"))
                .use { stream ->
                    stream.map { "$SKILL_REFERENCES/profiles/${it.fileName}" }.toList()
                }.filterNot { it.substringAfterLast('/') in SERVER_FILE_PROFILES }

        assertTrue("$SKILL_REFERENCES/example-schemas.md" in files, "example-schemas.md contributes no block: $files")
        for (profile in profiles) {
            assertTrue(profile in files, "profile contributes no config block (a renamed fence would hide it): $profile")
        }
    }

    @Test
    fun `the check is not vacuous - an unknown note role and an unknown top-level key are both refused`() {
        val badRole =
            """
            work_item_schemas:
              demo:
                lifecycle: auto
                notes:
                  - key: n
                    role: queued
                    required: true
            """.trimIndent()
        val badKey = "work_item_schemas:\n  demo:\n    lifecycle: auto\nbogus_section: 1\n"

        assertFalse(problemsOf(Block("bad-role", badRole), emptyList()).isEmpty(), "an invalid note role must be refused")
        assertFalse(problemsOf(Block("bad-key", badKey), emptyList()).isEmpty(), "an unknown top-level key must be refused")
    }

    private data class Block(
        val id: String,
        val text: String
    )

    /**
     * The errors the server would give [block], less two classes that are the example's documented shape and not a
     * defect: a trait resource key the server file registers (the text says the registry lives in the server file), and
     * a default trait the same file defines in another of its blocks.
     */
    private fun problemsOf(
        block: Block,
        all: List<Block>
    ): List<String> {
        val file = block.id.substringBefore('#')
        val siblings = all.filter { it.id.substringBefore('#') == file }
        val result = floorValidator().validate(block.text, YamlConfigDocumentParser, ConfigScope.ROOT)
        return result.errors
            .filterNot { it.reason.contains("is not declared in the server resource registry") }
            .filterNot { error ->
                val trait = DEFAULT_TRAIT_UNDEFINED.find(error.reason)?.groupValues?.get(1)
                trait != null &&
                    siblings.any { Regex("^ {2}" + Regex.escape(trait) + ":[ ]*$", RegexOption.MULTILINE).containsMatchIn(it.text) }
            }.map { "${it.path}: ${it.reason}" }
    }

    private fun shippedBlocks(): List<Block> {
        val root = repoRoot()
        val files =
            Files.walk(root.resolve(SKILL_REFERENCES)).use { stream ->
                stream.filter { it.toString().endsWith(".md") }.toList()
            } + SHIPPED_GUIDES.map { root.resolve(it) }
        return files.sorted().flatMap { file ->
            val relative = root.relativize(file).toString().replace(java.io.File.separatorChar, '/')
            yamlFences(String(Files.readAllBytes(file), Charsets.UTF_8))
                .withIndex()
                .filter { (_, text) -> CONFIG_TOP_LEVEL.containsMatchIn(text) }
                .map { (index, text) -> Block("$relative#${index + 1}", text) }
        }
    }

    /** The bodies of the ```yaml fences of [markdown], in order. The ordinal counts every yaml fence in the file. */
    private fun yamlFences(markdown: String): List<String> {
        val fence = "`".repeat(3)
        val blocks = mutableListOf<String>()
        var current: StringBuilder? = null
        for (line in markdown.replace("\r\n", "\n").split('\n')) {
            val trimmed = line.trim()
            if (current == null) {
                if (trimmed == "${fence}yaml" || trimmed == "${fence}yml") current = StringBuilder()
            } else if (trimmed == fence) {
                blocks.add(current.toString())
                current = null
            } else {
                current.appendLine(line)
            }
        }
        return blocks
    }

    private fun floorValidator(): ConfigValidator {
        val layer =
            GlobalConfigFile(repoRoot().resolve("deploy/global-config/.taskorchestrator/config.yaml")).layer()
                ?: throw AssertionError("the live floor must load")
        return ConfigValidator(NetworkntConfigStructuralValidator(), GlobalConfigSource { layer })
    }

    private fun repoRoot(): Path {
        var dir: Path? = Paths.get(System.getProperty("user.dir")).toAbsolutePath()
        while (dir != null) {
            if (Files.isDirectory(dir.resolve("claude-plugins")) && Files.isDirectory(dir.resolve("current"))) {
                return dir
            }
            dir = dir.parent
        }
        throw AssertionError("could not locate repo root (looking for a dir containing both 'claude-plugins/' and 'current/')")
    }

    private companion object {
        const val SKILL_REFERENCES = "claude-plugins/task-orchestrator/skills/manage-schemas/references"
        val SHIPPED_GUIDES = listOf("current/docs/config-reference.md", "current/docs/integration-guides/note-schemas.md")
        val CONFIG_TOP_LEVEL = Regex("^(work_item_schemas|traits):", RegexOption.MULTILINE)
        val DEFAULT_TRAIT_UNDEFINED = Regex("default trait '([^']+)' is not defined")

        /** Profiles whose YAML is the server file (the `resources:` registry), not a per-root document. */
        val SERVER_FILE_PROFILES = setOf("multi-project.md")

        /** Block id (`<file>#<ordinal among the file's yaml fences>`) to why it is not a complete valid document. */
        val NOT_A_DOCUMENT: Map<String, String> =
            mapOf(
                "$SKILL_REFERENCES/config-format.md#4" to "placeholder template: effort is written <effort>",
                "$SKILL_REFERENCES/config-format.md#6" to "shows two schemas' shape with key '...' and no role",
                "$SKILL_REFERENCES/config-format.md#7" to "project block plus an empty work_item_schemas: # ... stub",
                "$SKILL_REFERENCES/example-schemas.md#4" to "indented seats fragment with <model> and <effort> placeholders",
                "$SKILL_REFERENCES/example-schemas.md#8" to "seat with the placeholder effort <implementation effort>"
            )
    }
}
