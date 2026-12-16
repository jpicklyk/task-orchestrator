package io.github.jpicklyk.mcptask.current.docs

import io.github.jpicklyk.mcptask.current.platform.settings.AppConfig
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.Paths
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.test.fail

/**
 * A static, presence-only check on the repo-root `Dockerfile` text (no container is built or run):
 * the image carries no `HEALTHCHECK` instruction, and still sets `ENV READINESS_FILE` to the
 * default the server uses, so readiness is checked with `<runtime> exec <container> test -f`.
 *
 * Podman silently drops `HEALTHCHECK` from OCI-format builds, so the readiness marker is the one
 * signal that works on Docker and Podman, and on stdio, which has no HTTP endpoint.
 *
 * Backslash line-continuations are joined into one logical line before matching.
 */
@Tag("repo-read")
class DockerfileReadinessTest {
    private fun dockerfileLogicalText(): String {
        val dockerfile = repoRoot().resolve("Dockerfile")
        if (!Files.isRegularFile(dockerfile)) fail("Dockerfile not found at $dockerfile")
        val raw = Files.readString(dockerfile)
        // Join "...\<newline>   continuation" into a single logical line.
        return raw.replace(Regex("\\\\\\s*\\r?\\n\\s*"), " ")
    }

    @Test
    fun `Dockerfile declares no HEALTHCHECK instruction`() {
        val match = Regex("(?im)^\\s*HEALTHCHECK\\b.*").find(dockerfileLogicalText())
        assertTrue(match == null, "Dockerfile must not declare a HEALTHCHECK (Podman drops it): ${match?.value}")
    }

    @Test
    fun `Dockerfile READINESS_FILE default equals the server default`() {
        val match = Regex("(?m)^\\s*ENV\\s+READINESS_FILE=(\\S+)").find(dockerfileLogicalText())
        if (match == null) fail("Dockerfile must declare an ENV READINESS_FILE=<default> line")
        assertEquals(AppConfig.DEFAULT_READINESS_FILE, match.groupValues[1])
    }

    /** Walk up from the test working directory until the repo root (contains both marker dirs). */
    private fun repoRoot(): Path {
        var dir: Path? = Paths.get(System.getProperty("user.dir")).toAbsolutePath()
        while (dir != null) {
            if (Files.isDirectory(dir.resolve("claude-plugins")) && Files.isDirectory(dir.resolve("current"))) {
                return dir
            }
            dir = dir.parent
        }
        fail("could not locate repo root (looking for a dir containing both 'claude-plugins/' and 'current/')")
    }
}
