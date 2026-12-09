package io.github.jpicklyk.mcptask.current.architecture

import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Context-safety guard for application code (item 9343ad8d, S10; that is each slice's public surface and its
 * `internal/app/`, the platform folders of [SCANNED_PLATFORM_FOLDERS] and the host files of [SCANNED_HOST_FILES]): it
 * must not block a thread or escape structured concurrency. A code line matching [PATTERN] is a violation. Oracle: task-scope
 * section 7 (ContextSafetyTest) and carry-in 3: two-way ratcheted baseline
 * `context-safety-baseline.txt` (`<path> <count>`), seeded from the 7 `runBlocking` bridge files that P9 deletes.
 */
class ContextSafetyTest {
    companion object {
        /** The platform folders that hold application code rather than an adapter or a process concern. */
        val SCANNED_PLATFORM_FOLDERS =
            setOf("port", "call", "calltelemetry", "eventrecording", "idempotency", "support", "request")

        /** Application code that lives in the host. */
        val SCANNED_HOST_FILES =
            setOf(
                "server/BuildInfo.kt",
                "server/RepositoryProvider.kt",
                "server/ToolExecutionContext.kt",
                "server/eventrecording/UnscopedUnitOfWork.kt",
                "server/tool/BatchRunner.kt"
            )

        fun isScanned(path: String): Boolean {
            val parts = path.split('/')
            val surfaceOrApp =
                GuardSupport.sliceOf(path) != null &&
                    (parts.size == 2 || (parts.size >= 4 && parts[1] == "internal" && parts[2] == "app"))
            val platform = parts.size > 2 && parts[0] == "platform" && parts[1] in SCANNED_PLATFORM_FOLDERS
            return surfaceOrApp || platform || path in SCANNED_HOST_FILES
        }

        val PATTERN =
            Regex(
                """\brunBlocking\s*[({]|withContext\s*\(\s*Dispatchers\.|Dispatchers\.(IO|Default|Unconfined|Main)|GlobalScope\.|CoroutineScope\("""
            )

        fun violations(text: String): Int =
            text.lineSequence().filter(GuardSupport::isCodeLine).count {
                PATTERN.containsMatchIn(GuardSupport.stripStrings(it))
            }
    }

    @Test
    fun `application code matches the ratcheted context-safety baseline`() {
        val sources = GuardSupport.productionSources().filter { isScanned(it.path) }
        assertTrue(sources.isNotEmpty(), "no application sources in scope: misrooted Konsist scope")
        val missing = SCANNED_HOST_FILES - sources.map { it.path }.toSet()
        assertTrue(missing.isEmpty(), "listed host files are not production sources (renamed or deleted?): $missing")
        val empty = SCANNED_PLATFORM_FOLDERS.filter { folder -> sources.none { it.path.startsWith("platform/$folder/") } }
        assertTrue(empty.isEmpty(), "listed platform folders hold no production source (renamed or deleted?): $empty")
        val actual = GuardSupport.countByFile(sources) { violations(it.text) }
        val message = GuardSupport.ratchet(actual, GuardSupport.readBaseline("context-safety-baseline.txt"), "context-safety-baseline.txt")
        assertNull(message, "$message\n\nActual set (for re-seeding):\n${GuardSupport.asBaselineText(actual)}")
    }

    @Test
    fun `a slice top package and its internal app folder are scanned but its wire and sqlite folders are not`() {
        assertTrue(isScanned("telemetry/A.kt"))
        assertTrue(isScanned("telemetry/internal/app/A.kt"))
        assertTrue(!isScanned("telemetry/internal/wire/A.kt"))
        assertTrue(!isScanned("telemetry/internal/sqlite/A.kt"))
        assertTrue(!isScanned("telemetry/internal/domain/A.kt"))
        assertTrue(!isScanned("telemetry/internal/A.kt"), "a misshaped slice path breaks rule S7, it is not a scanned file")
    }

    @Test
    fun `the listed platform folders are scanned and the other platform folders and the model are not`() {
        SCANNED_PLATFORM_FOLDERS.forEach { assertTrue(isScanned("platform/$it/A.kt"), it) }
        listOf("platform/sqlite/A.kt", "platform/retention/A.kt", "platform/A.kt", "model/item/A.kt", "CurrentMain.kt")
            .forEach { assertTrue(!isScanned(it), it) }
    }

    @Test
    fun `the listed host files are scanned and the rest of the host is not`() {
        SCANNED_HOST_FILES.forEach { assertTrue(isScanned(it), it) }
        assertTrue(!isScanned("server/CurrentMcpServer.kt"))
        assertTrue(!isScanned("server/tool/ToolDispatcher.kt"))
    }

    @Test
    fun `the detector flags blocking and unstructured constructs on code lines`() {
        assertEquals(1, violations("val x = runBlocking { work() }"))
        assertEquals(1, violations("fun f() = runBlocking(Dispatchers.IO) { work() }"))
        assertEquals(1, violations("withContext(Dispatchers.Default) { work() }"))
        assertEquals(1, violations("val d = Dispatchers.Unconfined"))
        assertEquals(1, violations("GlobalScope.launch { work() }"))
        assertEquals(1, violations("val scope = CoroutineScope(Job())"))
        assertEquals(2, violations("a()\nrunBlocking {\n}\nGlobalScope.async { }"))
    }

    @Test
    fun `the detector ignores comments and structured concurrency`() {
        assertEquals(0, violations("// runBlocking { work() }"))
        assertEquals(0, violations("/* GlobalScope.launch */"))
        assertEquals(0, violations(" * Dispatchers.IO is forbidden here"))
        assertEquals(0, violations("suspend fun f() = coroutineScope { launch { work() } }"))
        assertEquals(0, violations("withContext(NonCancellable) { cleanup() }"))
    }

    @Test
    fun `the ratchet fails on a new violation and on a stale baseline line and passes on equality`() {
        assertNull(GuardSupport.ratchet(mapOf("a.kt" to 2), mapOf("a.kt" to 2), "b.txt"))
        val newer = assertNotNull(GuardSupport.ratchet(mapOf("a.kt" to 3), mapOf("a.kt" to 2), "b.txt"))
        assertTrue("a.kt" in newer && "New violation" in newer, newer)
        val unlisted = assertNotNull(GuardSupport.ratchet(mapOf("new.kt" to 1), emptyMap(), "b.txt"))
        assertTrue("new.kt" in unlisted, unlisted)
        val stale = assertNotNull(GuardSupport.ratchet(emptyMap(), mapOf("a.kt" to 1), "b.txt"))
        assertTrue("fixed" in stale && "a.kt" in stale, stale)
        val lowered = assertNotNull(GuardSupport.ratchet(mapOf("a.kt" to 1), mapOf("a.kt" to 2), "b.txt"))
        assertTrue("fixed" in lowered, lowered)
    }
}
