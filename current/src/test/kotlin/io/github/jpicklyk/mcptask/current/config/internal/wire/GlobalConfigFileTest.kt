package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ConfigSource
import io.github.jpicklyk.mcptask.current.config.LayerBackedGlobalLookup
import io.github.jpicklyk.mcptask.current.config.NoOpStatusLabelService
import io.github.jpicklyk.mcptask.current.platform.security.configFingerprint
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.io.File
import java.nio.file.Path
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Independently authored against the frozen `test-plan` note on item `df7d579a` (scenarios
 * S1-S3, S9). [GlobalConfigFile] is the single lazy, cached read of the global
 * `.taskorchestrator/config.yaml`; these tests check its own `layer()` contract (S1, S9), the
 * `note_limits` mode read from it (S2) and the status labels [LayerBackedGlobalLookup] serves
 * from it (S3), per #331's fail-closed semantics.
 */
class GlobalConfigFileTest {
    @TempDir
    lateinit var tempDir: Path

    private fun writeConfig(content: String): Path {
        val configDir = File(tempDir.toFile(), ".taskorchestrator")
        configDir.mkdirs()
        val configFile = File(configDir, "config.yaml")
        configFile.writeText(content)
        return configFile.toPath()
    }

    private fun absentConfigPath(): Path = tempDir.resolve(".taskorchestrator/config.yaml")

    // ──────────────────────────────────────────────
    // S1 — layer() over absent / empty / comment-only files
    // ──────────────────────────────────────────────

    @Test
    fun `S1 layer returns null when the config file is absent`() {
        val gcf = GlobalConfigFile(absentConfigPath())
        assertNull(gcf.layer())
    }

    @Test
    fun `S1 layer over an empty file yields EMPTY document, GLOBAL source, and a fingerprint of the bytes`() {
        val configPath = writeConfig("")
        val gcf = GlobalConfigFile(configPath)

        val layer = gcf.layer()
        assertNotNull(layer)
        assertEquals(ConfigSource.GLOBAL, layer.source)
        assertEquals(ConfigDocument.EMPTY, layer.document)
        assertEquals(configFingerprint(""), layer.fingerprint)
    }

    @Test
    fun `S1 layer over a comment-only file yields EMPTY document, GLOBAL source, and a fingerprint of the bytes`() {
        val content = "# just a comment\n"
        val configPath = writeConfig(content)
        val gcf = GlobalConfigFile(configPath)

        val layer = gcf.layer()
        assertNotNull(layer)
        assertEquals(ConfigSource.GLOBAL, layer.source)
        assertEquals(ConfigDocument.EMPTY, layer.document)
        assertEquals(configFingerprint(content), layer.fingerprint)
    }

    // ──────────────────────────────────────────────
    // S9 — fail-closed: malformed / non-map global config
    // ──────────────────────────────────────────────

    @Test
    fun `S9 layer throws IAE naming the config path for malformed YAML`() {
        val configPath = writeConfig("{{{{invalid yaml!!!")
        val gcf = GlobalConfigFile(configPath)

        val ex = assertFailsWith<IllegalArgumentException> { gcf.layer() }
        assertTrue(ex.message?.contains(configPath.toString()) == true, "Expected the config path in: ${ex.message}")
    }

    @Test
    fun `S9 layer throws IAE naming the config path when the yaml root is a list`() {
        val configPath = writeConfig("- a\n- b\n")
        val gcf = GlobalConfigFile(configPath)

        val ex = assertFailsWith<IllegalArgumentException> { gcf.layer() }
        assertTrue(ex.message?.contains(configPath.toString()) == true, "Expected the config path in: ${ex.message}")
    }

    @Test
    fun `S9 layer throws IAE naming the config path when the yaml root is a scalar`() {
        val configPath = writeConfig("just-a-string")
        val gcf = GlobalConfigFile(configPath)

        val ex = assertFailsWith<IllegalArgumentException> { gcf.layer() }
        assertTrue(ex.message?.contains(configPath.toString()) == true, "Expected the config path in: ${ex.message}")
    }

    @Test
    fun `S9 layer throws IAE naming the config path for a disallowed yaml tag`() {
        val configPath = writeConfig("value: !!javax.script.ScriptEngineManager {}")
        val gcf = GlobalConfigFile(configPath)

        val ex = assertFailsWith<IllegalArgumentException> { gcf.layer() }
        assertTrue(ex.message?.contains(configPath.toString()) == true, "Expected the config path in: ${ex.message}")
    }

    @Test
    fun `S2 note_limits mode is warn via GlobalConfigFile when note_limits is absent`() {
        val configPath = writeConfig("work_item_schemas:\n  default:\n    notes: []\n")

        assertEquals("warn", LayerBackedGlobalLookup(GlobalConfigFile(configPath).layer()).noteLimitsMode())
    }

    // ──────────────────────────────────────────────
    // S3 — status labels served from the global file's layer
    // ──────────────────────────────────────────────

    private fun statusLabels(configPath: Path) = LayerBackedGlobalLookup(GlobalConfigFile(configPath).layer())

    @Test
    fun `S3 default labels resolve start, complete, block, cancel and cascade, and null for resume, reopen and unknown triggers`() {
        val labels = NoOpStatusLabelService
        assertEquals("in-progress", labels.resolveLabel("start"))
        assertEquals("done", labels.resolveLabel("complete"))
        assertEquals("blocked", labels.resolveLabel("block"))
        assertEquals("cancelled", labels.resolveLabel("cancel"))
        assertEquals("done", labels.resolveLabel("cascade"))
        assertNull(labels.resolveLabel("resume"))
        assertNull(labels.resolveLabel("reopen"))
        assertNull(labels.resolveLabel("unknown"))
    }

    @Test
    fun `S3 status labels - absent config file falls back to the defaults`() {
        val labels = statusLabels(absentConfigPath())

        assertEquals("in-progress", labels.statusLabel("start"))
        assertNull(labels.statusLabel("zzz"))
    }

    @Test
    fun `S3 status labels - empty file falls back to the defaults`() {
        assertEquals("in-progress", statusLabels(writeConfig("")).statusLabel("start"))
    }

    @Test
    fun `S3 status labels - no status_labels section falls back to the defaults`() {
        val labels = statusLabels(writeConfig("work_item_schemas:\n  default:\n    notes: []\n"))

        assertEquals("in-progress", labels.statusLabel("start"))
    }

    @Test
    fun `S3 status labels - status_labels as an empty map returns null for every trigger`() {
        assertNull(statusLabels(writeConfig("status_labels: {}\n")).statusLabel("start"))
    }

    @Test
    fun `S3 status labels - an explicit null trigger value is a present key mapped to null`() {
        val labels = statusLabels(writeConfig("status_labels:\n  start: null\n"))

        assertNull(labels.statusLabel("start"))
        assertNull(labels.statusLabel("complete"), "a trigger absent from the map must also resolve to null")
    }

    @Test
    fun `S3 status labels - a partial override leaves unmapped triggers null`() {
        val labels = statusLabels(writeConfig("status_labels:\n  start: \"root-started\"\n"))

        assertEquals("root-started", labels.statusLabel("start"))
        assertNull(labels.statusLabel("complete"))
    }

    @Test
    fun `S3 status labels - custom status_labels override the defaults`() {
        val labels =
            statusLabels(
                writeConfig(
                    """
                    status_labels:
                      start: "working"
                      complete: "finished"
                      block: "on-hold"
                      cancel: "abandoned"
                      cascade: "auto-done"
                    """.trimIndent()
                )
            )

        assertEquals("working", labels.statusLabel("start"))
        assertEquals("finished", labels.statusLabel("complete"))
        assertEquals("on-hold", labels.statusLabel("block"))
        assertEquals("abandoned", labels.statusLabel("cancel"))
        assertEquals("auto-done", labels.statusLabel("cascade"))
    }

    @Test
    fun `S3 status labels - status_labels as a scalar falls back to the defaults`() {
        assertEquals("in-progress", statusLabels(writeConfig("status_labels: \"oops\"\n")).statusLabel("start"))
    }

    @Test
    fun `S3 status labels - an explicit null for the whole key falls back to the defaults`() {
        assertEquals("in-progress", statusLabels(writeConfig("status_labels: ~\n")).statusLabel("start"))
    }
}
