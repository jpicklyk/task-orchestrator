package io.github.jpicklyk.mcptask.current.interfaces.mcp

import io.github.jpicklyk.mcptask.current.application.api.ToolExecutionContext
import io.github.jpicklyk.mcptask.current.bootstrap.buildProfileServer
import io.github.jpicklyk.mcptask.current.bootstrap.installMcpStreamableHttp
import io.github.jpicklyk.mcptask.current.identity.internal.app.McpAuthMode
import io.github.jpicklyk.mcptask.current.infrastructure.sqlite.repository.DefaultRepositoryProvider
import io.github.jpicklyk.mcptask.current.interfaces.shared.tools.ToolRegistry
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.platform.request.Doc
import io.github.jpicklyk.mcptask.current.platform.settings.AppConfig
import io.github.jpicklyk.mcptask.current.platform.sqlite.DatabaseManager
import io.github.jpicklyk.mcptask.current.platform.sqlite.OutsideUnitPolicy
import io.github.jpicklyk.mcptask.current.platform.sqlite.repository.readTx
import io.github.jpicklyk.mcptask.current.platform.tool.SelectSpec
import io.github.jpicklyk.mcptask.current.platform.tool.SelectToolSpec
import io.github.jpicklyk.mcptask.current.platform.tool.ToolProfile
import io.github.jpicklyk.mcptask.current.platform.tool.knowledge
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import io.github.jpicklyk.mcptask.current.test.tools.FixtureToolServices
import io.github.jpicklyk.mcptask.current.test.tools.testToolDispatcher
import io.ktor.client.HttpClient
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.server.testing.testApplication
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.serializer
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.extension.RegisterExtension
import java.util.concurrent.TimeUnit
import kotlin.system.measureNanoTime
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Concurrency of blocking tool calls over the real HTTP `/mcp` transport (full wiring: Ktor, `installMcpStreamableHttp`,
 * the SDK server, [McpOperationAdapter], the dispatcher). The handlers the SDK runs are scheduled on its default
 * dispatcher, a pool sized to the core count, while SQLite work blocks its thread. A test-only select (`blocking_probe.hold`)
 * stands in for a DB wait that lasts long enough to see: it opens a real reader transaction (a real pooled connection, a real
 * query) and holds it for `holdMs` with `Thread.sleep`, because no production call blocks for tens of milliseconds.
 *
 * The test records throughput and the slowest call for N calls below and above the core count, and asserts only a
 * structural property: every call completes and none fails. Timing is printed, never asserted. Without the
 * `Dispatchers.IO` hop in [McpOperationAdapter] the slowest call grew past one hold time once N exceeded the core
 * count (about 2x at 2x cores, measured by repeating the rounds); with the hop it stayed near one hold time.
 */
@Timeout(value = 120, unit = TimeUnit.SECONDS)
class McpBlockingCallsConcurrencyTest {
    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod()

    @Serializable
    data class HoldReq(
        @Doc("Milliseconds to hold the reader transaction open.") val holdMs: Long = 0
    )

    private fun probeTool(manager: DatabaseManager): SelectToolSpec =
        SelectToolSpec(
            "blocking_probe",
            "Holds a reader transaction open.",
            listOf(
                SelectSpec.Single<ToolExecutionContext, HoldReq, String>(
                    name = "hold",
                    doc = "Hold a reader transaction.",
                    profiles = knowledge(),
                    services = ToolExecutionContext::class,
                    request = serializer<HoldReq>(),
                    handler = { _, _, req ->
                        manager.readTx {
                            exec("SELECT 1")
                            Thread.sleep(req.holdMs)
                        }
                        Outcome.Ok("held")
                    },
                    data = { JsonPrimitive(it) }
                )
            )
        )

    private class Round(
        val calls: Int,
        val elapsedMs: Long,
        val slowestMs: Long,
        val failures: Int
    )

    private suspend fun HttpClient.rpc(
        body: String,
        session: String? = null
    ): HttpResponse =
        post("/mcp") {
            header(HttpHeaders.Accept, "application/json, text/event-stream")
            if (session != null) header("mcp-session-id", session)
            contentType(ContentType.Application.Json)
            setBody(body)
        }

    private fun succeeded(text: String): Boolean {
        val payload =
            text
                .lineSequence()
                .firstOrNull { it.startsWith("data:") }
                ?.removePrefix("data:")
                ?.trim() ?: text.trim()
        val result = Json.parseToJsonElement(payload).jsonObject["result"] as? JsonObject ?: return false
        return result["isError"]?.jsonPrimitive?.booleanOrNull != true
    }

    private suspend fun HttpClient.round(
        session: String,
        calls: Int,
        holdMs: Long
    ): Round {
        val latencies = LongArray(calls)
        val failures =
            java.util.concurrent.atomic
                .AtomicInteger()
        val elapsedNs =
            measureNanoTime {
                coroutineScope {
                    (0 until calls)
                        .map { i ->
                            async {
                                val body =
                                    """{"jsonrpc":"2.0","id":${100 + i},"method":"tools/call","params":{"name":"blocking_probe",""" +
                                        """"arguments":{"select":"hold","holdMs":$holdMs}}}"""
                                val started = System.nanoTime()
                                val response = rpc(body, session)
                                val text = response.bodyAsText()
                                latencies[i] = (System.nanoTime() - started) / NANOS_PER_MS
                                if (response.status != HttpStatusCode.OK || !succeeded(text)) failures.incrementAndGet()
                            }
                        }.awaitAll()
                }
            }
        return Round(calls, elapsedNs / NANOS_PER_MS, latencies.max(), failures.get())
    }

    @Test
    fun `blocking calls above the core count all complete over the HTTP transport`() {
        val cores = Runtime.getRuntime().availableProcessors()
        // A reader pool of its maximum, so the connection pool is never what limits the calls.
        val manager =
            DatabaseManager(
                appConfig = AppConfig.fromEnv(mapOf("DATABASE_MAX_CONNECTIONS" to "64")::get),
                outsideUnitPolicy = OutsideUnitPolicy.IMPLICIT
            )
        check(manager.initialize(db.jdbcUrl)) { "DatabaseManager.initialize failed" }
        try {
            val env =
                ToolExecutionContext(
                    repositoryProvider = DefaultRepositoryProvider(manager, db.db.clock),
                    unitOfWork = db.unitOfWork()
                )
            val registry = ToolRegistry(listOf(probeTool(manager)))
            val adapter = McpOperationAdapter(testToolDispatcher(env, registry, FixtureToolServices(env)))
            val server =
                buildProfileServer(
                    profile = ToolProfile.ORCHESTRATION,
                    serverName = "blocking-http-test",
                    version = "1.0.0",
                    registry = registry,
                    operationAdapter = adapter
                )
            val above = minOf(cores * 2, MAX_CALLS)
            testApplication {
                application { installMcpStreamableHttp(server, AppConfig.fromEnv { null }, mcpAuth = McpAuthMode.Local) }
                val init =
                    client.rpc(
                        """{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26",""" +
                            """"capabilities":{},"clientInfo":{"name":"blocking-http-test","version":"1.0"}}}"""
                    )
                val session = checkNotNull(init.headers["mcp-session-id"]) { "initialize assigned no session id" }
                client.rpc("""{"jsonrpc":"2.0","method":"notifications/initialized"}""", session)

                val rounds = listOf(1, minOf(cores, MAX_CALLS), above).map { client.round(session, it, HOLD_MS) }
                for (r in rounds) {
                    println(
                        "BLOCKING-PROBE cores=$cores holdMs=$HOLD_MS calls=${r.calls} elapsedMs=${r.elapsedMs} " +
                            "slowestMs=${r.slowestMs} callsPerSec=${r.calls * 1000L / maxOf(r.elapsedMs, 1L)} failures=${r.failures}"
                    )
                    assertEquals(0, r.failures, "every blocking call must succeed (calls=${r.calls})")
                }
                assertTrue(rounds.last().calls > cores, "the last round must run more calls than cores")
            }
        } finally {
            manager.shutdown()
        }
    }

    private companion object {
        const val HOLD_MS = 200L
        const val MAX_CALLS = 64
        const val NANOS_PER_MS = 1_000_000L
    }
}
