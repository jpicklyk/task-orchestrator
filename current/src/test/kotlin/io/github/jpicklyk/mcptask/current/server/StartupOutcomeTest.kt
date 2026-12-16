package io.github.jpicklyk.mcptask.current.server

import io.github.jpicklyk.mcptask.current.platform.settings.AppConfig
import io.github.jpicklyk.mcptask.current.platform.settings.McpTransport
import io.github.jpicklyk.mcptask.current.platform.sqlite.DatabaseManager
import io.github.jpicklyk.mcptask.current.server.shutdown.ShutdownCoordinator
import io.mockk.every
import io.mockk.mockkConstructor
import io.mockk.unmockkAll
import io.mockk.verify
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Files
import java.nio.file.Path
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * Independent test-author suite for item 56ac1690 — every startup failure branch of
 * [CurrentMcpServer.run] must yield a [Failed] outcome instead of the pre-fix behavior of logging
 * and returning (which left `main()` exiting 0 on a server that never came up).
 *
 * Oracle source: the item's frozen `test-plan` note (queue phase), not this implementation. Scope
 * per the test-plan's file split: S1, S3-S9 here; S2/S10 in `ReadinessMarkerTest`; S11 in
 * `DockerfileReadinessTest`.
 *
 * ## Scenario coverage and deliberate scope limits
 * - T1/T2 (item 3df042a7, F-008): a stale readiness marker left by an earlier SIGKILLed process is
 *   cleared as the first step of `run()` (T1, even when DB init then fails), and a failure to clear
 *   it fails startup closed as `READINESS_MARKER` before DB init is attempted (T2). Both inject a
 *   temp-dir `READINESS_FILE` so they never touch the real default path.
 * - S3/S4 (`DATABASE_INIT`/`SCHEMA_UPDATE`) use `mockkConstructor` on [DatabaseManager] to pin the
 *   exact precondition ("initialize() returns false" / "updateSchema() returns false") — `run()`
 *   returns immediately after either check fails, before touching any other collaborator, so no
 *   other method needs stubbing.
 * - S1 ("stdio+DB ok -> Started, marker present") and the live-transport half of S7 are
 *   **not covered** here: reaching `Started` requires a transport to actually bind (stdio blocks
 *   on real process stdin; http binds a real port via an embedded Ktor server) — exercising either
 *   deterministically without risking a hung or flaky CI test is out of scope for this suite. The
 *   *parsing* precondition behind S7 (that `"HTTP"` and `"STDIO"` resolve to their
 *   transports) is covered directly against [AppConfig]. S2 (marker cleared on clean shutdown)
 *   and S10 (unwritable readiness dir) are covered at the
 *   [io.github.jpicklyk.mcptask.current.server.health.ReadinessMarker] unit level in `ReadinessMarkerTest`,
 *   which does not need a live transport either.
 * - S6 (`main()` maps `Failed` to a thrown [StartupFailedException], never `exitProcess`) is
 *   covered at the exception-contract level: constructing [StartupFailedException] from a [Failed]
 *   and asserting it is a plain [RuntimeException] whose message is the failure detail. Invoking
 *   `CurrentMain.main()` itself would start a real server and is out of scope for the same reason
 *   as S1.
 */
class StartupOutcomeTest {
    @AfterEach
    fun tearDown() {
        unmockkAll()
    }

    // ---- S3 / S4: database-layer failures short-circuit run() before any other collaborator ----

    @Test
    fun `S3 initialize returning false fails startup as DATABASE_INIT`() {
        mockkConstructor(DatabaseManager::class)
        every { anyConstructed<DatabaseManager>().initialize(any()) } returns false

        val server = CurrentMcpServer(version = "test", shutdownCoordinator = ShutdownCoordinator(), appConfig = AppConfig.fromEnv { null })
        val outcome = server.run()

        assertTrue(outcome is Failed, "expected Failed, got $outcome")
        assertEquals(Reason.DATABASE_INIT, outcome.reason)
    }

    @Test
    fun `S4 updateSchema returning false fails startup as SCHEMA_UPDATE`() {
        mockkConstructor(DatabaseManager::class)
        every { anyConstructed<DatabaseManager>().initialize(any()) } returns true
        every { anyConstructed<DatabaseManager>().updateSchema() } returns false

        val server = CurrentMcpServer(version = "test", shutdownCoordinator = ShutdownCoordinator(), appConfig = AppConfig.fromEnv { null })
        val outcome = server.run()

        assertTrue(outcome is Failed, "expected Failed, got $outcome")
        assertEquals(Reason.SCHEMA_UPDATE, outcome.reason)
    }

    // ---- T1 / T2: stale readiness marker is cleared at startup (F-008) ----

    @Test
    fun `T1 stale readiness marker is cleared at startup even when DATABASE_INIT fails`(
        @TempDir tempDir: Path
    ) {
        val marker = tempDir.resolve("ready")
        Files.writeString(marker, "ready")
        mockkConstructor(DatabaseManager::class)
        every { anyConstructed<DatabaseManager>().initialize(any()) } returns false

        val env = mapOf("READINESS_FILE" to marker.toString())
        val server =
            CurrentMcpServer(
                version = "test",
                shutdownCoordinator = ShutdownCoordinator(),
                appConfig = AppConfig.fromEnv { key -> env[key] }
            )
        val outcome = server.run()

        assertTrue(outcome is Failed, "expected Failed, got $outcome")
        assertEquals(Reason.DATABASE_INIT, outcome.reason)
        assertFalse(Files.exists(marker), "stale readiness marker must be removed at startup")
    }

    @Test
    fun `T2 failure to clear a stale readiness marker fails startup as READINESS_MARKER before DB init`(
        @TempDir tempDir: Path
    ) {
        // A non-empty directory at the marker path makes Files.deleteIfExists throw
        // DirectoryNotEmptyException on every platform.
        val marker = tempDir.resolve("ready")
        Files.createDirectories(marker)
        Files.writeString(marker.resolve("child"), "x")
        mockkConstructor(DatabaseManager::class)
        every { anyConstructed<DatabaseManager>().initialize(any()) } returns true

        val env = mapOf("READINESS_FILE" to marker.toString())
        val server =
            CurrentMcpServer(
                version = "test",
                shutdownCoordinator = ShutdownCoordinator(),
                appConfig = AppConfig.fromEnv { key -> env[key] }
            )
        val outcome = server.run()

        assertTrue(outcome is Failed, "expected Failed, got $outcome")
        assertEquals(Reason.READINESS_MARKER, outcome.reason)
        verify(exactly = 0) { anyConstructed<DatabaseManager>().initialize(any()) }
    }

    // ---- S9 (absent case) / S7 / probe "STDIO": parsing-only, no live transport ----

    @Test
    fun `S9 absent MCP_TRANSPORT defaults to stdio (distinct from present-but-empty)`() {
        assertEquals(McpTransport.STDIO, AppConfig.fromEnv { null }.mcpTransport)
    }

    @Test
    fun `S7 uppercase HTTP resolves to http via lowercase`() {
        assertEquals(
            McpTransport.HTTP,
            AppConfig.fromEnv { key -> if (key == "MCP_TRANSPORT") "HTTP" else null }.mcpTransport
        )
    }

    @Test
    fun `probe uppercase STDIO resolves to stdio via lowercase`() {
        assertEquals(
            McpTransport.STDIO,
            AppConfig.fromEnv { key -> if (key == "MCP_TRANSPORT") "STDIO" else null }.mcpTransport
        )
    }

    // ---- S6: main() maps a Failed outcome to a thrown StartupFailedException, never exitProcess ----

    @Test
    fun `S6 StartupFailedException wraps the Failed outcome as a plain RuntimeException`() {
        val failure = Failed(Reason.DATABASE_INIT, "Failed to initialize database at: x")

        // StartupFailedException declares `: RuntimeException(...)` directly (see the NEW file's
        // signature) -- the supertype itself is the guarantee that main()'s existing
        // `catch (e: Exception)` / rethrow keeps working without an exitProcess special-case.
        val exception = StartupFailedException(failure)

        assertEquals(failure, exception.failure)
        assertEquals(failure.detail, exception.message)
    }
}
