package io.github.jpicklyk.mcptask.current.architecture

import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Role-writer confinement: only one slice moves an existing item's role. Two textual rules over lexed production code,
 * each on the TOP-LEVEL arguments of a call:
 * - C1: every `copy(` naming `role` or `previousRole` lies in one single slice, and none lies in the shared model, the
 *   platform or the host. The slice is derived from the sites themselves, never named here.
 * - C2: a `WorkItem(` naming them lies only under a SQLite layer folder or `platform/sqlite/` (row mapping); everything
 *   else creates an item with the constructor's default role.
 * C1 cannot see the receiver's type, so a `copy(role = ..)` on any data class with a `role` field is flagged too.
 */
internal class RoleWriteConfinementTest {
    companion object {
        private val COPY = Regex("""(?<![\w])(?<!fun )copy\s*\(""")
        private val CONSTRUCTOR = Regex("""(?<![\w])(?<!class )WorkItem\s*\(""")
        private val ROLE_ARGUMENT = Regex("""^\s*(?:role|previousRole)\s*=(?!=)""")

        /** The top-level arguments of the call whose opening parenthesis sits at [open] in [code]. */
        private fun arguments(
            code: String,
            open: Int
        ): List<String> {
            val result = mutableListOf<String>()
            var depth = 0
            var start = open + 1
            for (i in open until code.length) {
                when (code[i]) {
                    '(', '[', '{' -> depth++
                    ')', ']', '}' -> {
                        depth--
                        if (depth == 0) return result + code.substring(start, i)
                    }
                    ',' ->
                        if (depth == 1) {
                            result += code.substring(start, i)
                            start = i + 1
                        }
                }
            }
            return result + code.substring(start)
        }

        /** The 1-based lines of the calls matched by [call] that name a role argument. */
        private fun roleCalls(
            text: String,
            call: Regex
        ): List<Int> {
            val code = GuardSupport.lex(text).code
            return call
                .findAll(code)
                .filter { m -> arguments(code, m.range.last).any { ROLE_ARGUMENT.containsMatchIn(it) } }
                .map { m -> code.substring(0, m.range.first).count { it == '\n' } + 1 }
                .toList()
        }

        /** C1 and C2 breaches in [sources], one message each. */
        fun violations(sources: List<GuardSupport.Source>): List<String> {
            val copies = sources.flatMap { s -> roleCalls(s.text, COPY).map { s.path to it } }
            val writerSlices = copies.mapNotNull { GuardSupport.sliceOf(it.first) }.toSortedSet()
            val badCopies =
                copies
                    .filter { writerSlices.size > 1 || GuardSupport.sliceOf(it.first) == null }
                    .map { (path, line) ->
                        "$path:$line copy( names role or previousRole: only one slice may (found in $writerSlices; " +
                            "the check is textual, so any data class with a role field counts)"
                    }
            val badConstructors =
                sources
                    .filterNot { DialectNeutralityTest.isExempt(it.path) }
                    .flatMap { s ->
                        roleCalls(s.text, CONSTRUCTOR).map {
                            "${s.path}:$it WorkItem( names role or previousRole outside SQLite row mapping: use the default"
                        }
                    }
            return badCopies + badConstructors
        }

        fun roleCopySites(sources: List<GuardSupport.Source>): Int = sources.sumOf { roleCalls(it.text, COPY).size }

        fun roleConstructorSites(sources: List<GuardSupport.Source>): Int = sources.sumOf { roleCalls(it.text, CONSTRUCTOR).size }
    }

    private fun source(
        path: String,
        text: String
    ) = GuardSupport.Source(path, text)

    private fun flaggedPaths(vararg sources: GuardSupport.Source) = violations(sources.toList()).map { it.substringBefore(':') }

    private val multiLineCopy = "fun f(i: Item) =\n    i.copy(\n        title = \"a\",\n        role = Role.WORK\n    )"

    @Test
    fun `production code writes an item's role from one slice only and never through the constructor`() {
        val sources = GuardSupport.productionSources()
        assertTrue(roleCopySites(sources) > 0, "vacuity: the tree has role copy sites")
        assertTrue(roleConstructorSites(sources) > 0, "vacuity: the row mapping constructs an item with a role")
        assertEquals(emptyList(), violations(sources))
    }

    @Test
    fun `a role copy in two slices is flagged in both`() {
        assertEquals(
            listOf("zqa/A.kt", "zqb/internal/app/B.kt"),
            flaggedPaths(source("zqa/A.kt", multiLineCopy), source("zqb/internal/app/B.kt", multiLineCopy))
        )
    }

    @Test
    fun `a role copy in the model, the platform or the host is flagged and one slice alone is clean`() {
        for (path in listOf("model/item/A.kt", "platform/support/A.kt", "server/A.kt", "CurrentMain.kt")) {
            assertEquals(listOf(path), flaggedPaths(source(path, "val x = i.copy(role = Role.WORK)")), path)
        }
        assertEquals(listOf("platform/call/A.kt"), flaggedPaths(source("platform/call/A.kt", "fun f() = copy(previousRole = null)")))
        assertEquals(emptyList(), flaggedPaths(source("zqa/A.kt", multiLineCopy), source("zqa/internal/app/B.kt", multiLineCopy)))
    }

    @Test
    fun `a WorkItem construction naming a role is flagged outside a SQLite layer folder`() {
        val build = "val x =\n    WorkItem(\n        title = \"a\",\n        role = Role.QUEUE\n    )"
        for (path in listOf("zqa/internal/app/A.kt", "zqa/A.kt", "platform/support/A.kt", "model/item/A.kt")) {
            assertEquals(listOf(path), flaggedPaths(source(path, build)), path)
        }
        assertEquals(emptyList(), flaggedPaths(source("zqa/internal/sqlite/A.kt", build), source("platform/sqlite/A.kt", build)))
    }

    @Test
    fun `other arguments, nested expressions, declarations and comments are clean`() {
        val clean =
            listOf(
                "val a = i.copy(roleChangedAt = now)",
                "val b = i.copy(tags = other.filter { role == it })",
                "val c = i.copy(title = name(role = 1))",
                "data class WorkItem(\n    val role: Role? = Role.QUEUE\n)",
                "/** Never `copy(role = x)` or `WorkItem(role = x)`. */\nclass A",
                "val d = \"copy(role = x)\"",
                "val e = WorkItem(title = \"a\", roleChangedAt = now)"
            )
        for (text in clean) {
            assertEquals(emptyList(), flaggedPaths(source("platform/support/A.kt", text)), text)
        }
    }
}
