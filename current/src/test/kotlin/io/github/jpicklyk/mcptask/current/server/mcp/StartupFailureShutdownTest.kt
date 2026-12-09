package io.github.jpicklyk.mcptask.current.server.mcp

import io.github.jpicklyk.mcptask.current.platform.settings.AppConfig
import io.github.jpicklyk.mcptask.current.platform.shutdown.ShutdownCoordinator
import io.github.jpicklyk.mcptask.current.server.CurrentMcpServer
import io.github.jpicklyk.mcptask.current.server.Failed
import io.github.jpicklyk.mcptask.current.server.Reason
import io.github.jpicklyk.mcptask.current.server.RepairCompleted
import io.mockk.every
import io.mockk.spyk
import io.mockk.unmockkAll
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * A start that fails after the background workers started must drain the shutdown coordinator, so the
 * workers stop (LIFO, before Close Database) instead of running against closed pools; a transport
 * name that can never start is refused before the database opens.
 */
@Timeout(90, unit = TimeUnit.SECONDS)
class StartupFailureShutdownTest {
    @AfterEach
    fun tearDown() {
        unmockkAll()
    }

    private fun recordingCoordinator(names: MutableList<String>): ShutdownCoordinator {
        val spy = spyk(ShutdownCoordinator())
        every { spy.addCleanupAction(any(), any()) } answers {
            names += firstArg<String>()
            callOriginal()
        }
        return spy
    }

    private fun config(
        tempDir: Path,
        transport: String,
        extra: Map<String, String> = emptyMap()
    ): AppConfig {
        val env =
            mapOf(
                "DATABASE_PATH" to tempDir.resolve("startup-failure-${System.nanoTime()}.db").toString(),
                "MCP_TRANSPORT" to transport,
                "MCP_ALLOW_UNAUTHENTICATED" to "true",
                "MCP_HTTP_HOST" to "127.0.0.1",
                "MCP_HTTP_PORT" to "0",
                "READINESS_FILE" to tempDir.resolve("ready").toString()
            ) + extra
        return AppConfig.fromEnv { key -> env[key] }
    }

    private val workerStops = listOf("Stop Idempotency Pruner", "Stop Expiry Sweeper", "Stop Call Log Writer")

    private fun assertDrained(
        coordinator: ShutdownCoordinator,
        names: List<String>
    ) {
        assertTrue(names.containsAll(workerStops + "Close Database"), "workers and database were registered: $names")
        assertTrue(coordinator.isShutdownInitiated(), "a failed start must drain the registered cleanup actions")
        assertTrue(coordinator.awaitCompletion(0), "the drain must have run to completion before run() returns")
    }

    @Test
    fun `an http transport start failure after the workers started drains the cleanup actions`(
        @TempDir tempDir: Path
    ) {
        val names = CopyOnWriteArrayList<String>()
        val coordinator = recordingCoordinator(names)
        val server =
            CurrentMcpServer(
                version = "test",
                shutdownCoordinator = coordinator,
                appConfig = config(tempDir, "http"),
                onBeforeTransportStart = { throw IllegalStateException("bind boom") }
            )

        val outcome = server.run()

        assertTrue(outcome is Failed && outcome.reason == Reason.TRANSPORT_START, "got $outcome")
        assertDrained(coordinator, names)
    }

    @Test
    fun `a stdio transport start failure after the workers started drains the cleanup actions`(
        @TempDir tempDir: Path
    ) {
        val names = CopyOnWriteArrayList<String>()
        val coordinator = recordingCoordinator(names)
        val server =
            CurrentMcpServer(
                version = "test",
                shutdownCoordinator = coordinator,
                appConfig = config(tempDir, "stdio"),
                onBeforeTransportStart = { throw IllegalStateException("bind boom") }
            )

        val outcome = server.run()

        assertTrue(outcome is Failed && outcome.reason == Reason.TRANSPORT_START, "got $outcome")
        assertDrained(coordinator, names)
    }

    @Test
    fun `an exception escaping startup after the workers started drains the cleanup actions`(
        @TempDir tempDir: Path
    ) {
        val names = CopyOnWriteArrayList<String>()
        val coordinator = recordingCoordinator(names)
        val server =
            CurrentMcpServer(
                version = "test",
                shutdownCoordinator = coordinator,
                appConfig = config(tempDir, "http"),
                onBeforeTransportStart = { throw Error("fatal") }
            )

        assertFailsWith<Error> { server.run() }

        assertDrained(coordinator, names)
    }

    @Test
    fun `a repair-only run drains what it registered`(
        @TempDir tempDir: Path
    ) {
        val names = CopyOnWriteArrayList<String>()
        val coordinator = recordingCoordinator(names)
        val server =
            CurrentMcpServer(
                version = "test",
                shutdownCoordinator = coordinator,
                appConfig = config(tempDir, "http", mapOf("FLYWAY_REPAIR" to "true"))
            )

        assertEquals(RepairCompleted, server.run())

        assertEquals(listOf("Close Database"), names.toList())
        assertTrue(coordinator.isShutdownInitiated(), "a repair-only run must drain the registered cleanup actions")
    }

    @Test
    fun `an unknown MCP_TRANSPORT is refused before the database opens or any worker starts`(
        @TempDir tempDir: Path
    ) {
        val names = CopyOnWriteArrayList<String>()
        val appConfig = config(tempDir, "sse")
        val server =
            CurrentMcpServer(
                version = "test",
                shutdownCoordinator = recordingCoordinator(names),
                appConfig = appConfig
            )

        val outcome = server.run()

        assertTrue(outcome is Failed && outcome.reason == Reason.UNKNOWN_TRANSPORT, "got $outcome")
        assertEquals(emptyList(), names.toList(), "nothing may be registered before the transport is validated")
        assertFalse(Files.exists(Path.of(appConfig.databasePath)), "the database file must not be created")
    }
}
