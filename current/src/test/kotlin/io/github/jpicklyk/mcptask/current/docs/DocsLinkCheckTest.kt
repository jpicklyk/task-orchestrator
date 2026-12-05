package io.github.jpicklyk.mcptask.current.docs

import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.Paths
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.test.fail

/**
 * Every relative link in `current/docs` resolves to a file in the repository, and every `#anchor`
 * names a heading that exists in the target file. The docs are mirrored into the GitHub wiki by
 * `.github/workflows/sync-wiki.yml`, which tests only its own link transform, so a dangling link
 * or a renamed heading otherwise ships unseen.
 *
 * A relative link may not leave `current/docs`: the wiki mirror has no files above it. Links inside fenced code blocks and external (`scheme:`) links are not checked.
 */
@Tag("repo-read")
class DocsLinkCheckTest {
    private val linkPattern = Regex("""\[[^\]]*]\(([^)\s]+)(?:\s+"[^"]*")?\)""")
    private val headingPattern = Regex("""^(#{1,6})\s+(.*?)\s*#*\s*$""")

    private fun repoRoot(): Path {
        var dir: Path? = Paths.get(System.getProperty("user.dir")).toAbsolutePath()
        while (dir != null) {
            if (Files.isDirectory(dir.resolve("claude-plugins")) && Files.isDirectory(dir.resolve("current"))) return dir
            dir = dir.parent
        }
        fail("could not locate repo root")
    }

    /** Lines outside fenced code blocks, as (1-based line number, text). */
    private fun proseLines(text: String): List<Pair<Int, String>> {
        var fenced = false
        val out = mutableListOf<Pair<Int, String>>()
        text.lines().forEachIndexed { i, line ->
            if (line.trimStart().startsWith("```") || line.trimStart().startsWith("~~~")) {
                fenced = !fenced
            } else if (!fenced) {
                out += (i + 1) to line
            }
        }
        return out
    }

    /** GitHub's heading slug: lowercase, drop punctuation except hyphen, spaces to hyphens. */
    internal fun slug(heading: String): String =
        heading
            .replace(Regex("""[`*]"""), "")
            .replace(Regex("""\[([^\]]*)]\([^)]*\)"""), "$1")
            .lowercase()
            .replace(Regex("""[^\p{L}\p{N}\s_-]"""), "")
            .replace(Regex("""\s"""), "-")

    private fun anchorsOf(file: Path): Set<String> {
        val seen = mutableMapOf<String, Int>()
        val anchors = mutableSetOf<String>()
        for ((_, line) in proseLines(Files.readString(file))) {
            val m = headingPattern.find(line) ?: continue
            val base = slug(m.groupValues[2])
            val n = seen.merge(base, 1, Int::plus)!! - 1
            anchors += if (n == 0) base else "$base-$n"
        }
        return anchors
    }

    @Test
    fun `slug follows the GitHub heading rule`() {
        assertEquals("what-is-new-in-40", slug("What is New in 4.0?"))
        assertEquals("call-log-and-reqid", slug("Call log and `reqId`"))
        assertEquals("skills--hooks", slug("Skills & Hooks"))
    }

    @Test
    fun `every relative link and anchor in current docs resolves`() {
        val docs = repoRoot().resolve("current/docs")
        val files = Files.walk(docs).use { s -> s.filter { it.toString().endsWith(".md") }.toList() }
        assertTrue(files.isNotEmpty(), "no markdown files under $docs")
        val anchorCache = mutableMapOf<Path, Set<String>>()
        val broken = mutableListOf<String>()

        for (file in files) {
            val rel = repoRoot().relativize(file).toString().replace('\\', '/')
            for ((lineNo, line) in proseLines(Files.readString(file))) {
                for (m in linkPattern.findAll(line)) {
                    val target = m.groupValues[1]
                    if (Regex("""^[a-zA-Z][a-zA-Z0-9+.-]*:""").containsMatchIn(target)) continue
                    val pathPart = target.substringBefore('#')
                    val anchor = target.substringAfter('#', "")
                    val resolved = if (pathPart.isEmpty()) file else file.parent.resolve(pathPart).normalize()
                    if (!resolved.startsWith(docs)) {
                        broken += "$rel:$lineNo -> $target (leaves current/docs; the wiki cannot resolve it, use an absolute URL)"
                        continue
                    }
                    if (!Files.exists(resolved)) {
                        broken += "$rel:$lineNo -> $target (no such file)"
                        continue
                    }
                    if (anchor.isNotEmpty() && resolved.toString().endsWith(".md")) {
                        val anchors = anchorCache.getOrPut(resolved) { anchorsOf(resolved) }
                        if (anchor.lowercase() !in anchors) broken += "$rel:$lineNo -> $target (no such heading)"
                    }
                }
            }
        }
        assertTrue(broken.isEmpty(), "broken links in current/docs:\n" + broken.joinToString("\n"))
    }
}
