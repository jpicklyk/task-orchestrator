package io.github.jpicklyk.mcptask.current.server.rest

import io.github.jpicklyk.mcptask.current.identity.ApiAuthConfig
import io.github.jpicklyk.mcptask.current.identity.BearerTokenStore
import io.github.jpicklyk.mcptask.current.identity.HashBytes
import io.github.jpicklyk.mcptask.current.model.event.DomainEvent
import io.github.jpicklyk.mcptask.current.parity.DecisionsParityScenarios
import io.github.jpicklyk.mcptask.current.parity.PARITY_CLOCK
import io.github.jpicklyk.mcptask.current.parity.ParityHarness
import io.github.jpicklyk.mcptask.current.parity.ParitySeeder
import io.github.jpicklyk.mcptask.current.parity.ParityToken
import io.github.jpicklyk.mcptask.current.parity.RunsParityScenarios
import io.github.jpicklyk.mcptask.current.parity.installParityRestApp
import io.github.jpicklyk.mcptask.current.server.tool.ToolRegistry
import io.github.jpicklyk.mcptask.current.server.tool.buildToolSpecs
import io.github.jpicklyk.mcptask.current.test.EventLogRig
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import io.ktor.client.HttpClient
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.contentType
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.extension.RegisterExtension
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Path
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * The one anchor resolution of `decisions_write raise` and `runs_write log` (item 23b55ba3): a call under a run's seat token
 * that names neither a run nor an item. `raise` falls back to the token's run, so a `rootId` of another root disagrees with it;
 * `log` does not, so the same `rootId` is accepted and the row lands on that root. Expected values are literals chosen here.
 *
 * Forbidden-construct declaration: none.
 */
@Timeout(value = 900, unit = TimeUnit.SECONDS)
class RunAnchorFallbackTest {
    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod()

    @TempDir
    lateinit var dir: Path

    private val registry = ToolRegistry(buildToolSpecs())
    private val runs = RunsParityScenarios
    private val coord = RunsParityScenarios.coord
    private val r1 = RunsParityScenarios.r1
    private val r2 = RunsParityScenarios.r2

    private val auth =
        ApiAuthConfig.Bearer(
            tokens =
                listOf(coord).associate { t ->
                    HashBytes(sha256(t.raw)) to BearerTokenStore.TokenEntry(t.principal(), expiresAt = null)
                }
        )

    private fun withApp(block: suspend ApplicationTestBuilder.() -> Unit) =
        testApplication {
            val rig = EventLogRig.build(db.db, dir, clock = PARITY_CLOCK)
            val provider = db.db.repositoryProvider()
            ParitySeeder(provider.workItemRepository(), provider.dependencyRepository(), provider, db.db.unitOfWork())
                .let { seeder -> RunsParityScenarios.tree.invoke(seeder) }
            application { installParityRestApp(rig, auth, registry) }
            block()
        }

    private suspend fun HttpClient.call(
        tool: String,
        body: String,
        token: ParityToken = coord
    ): HttpResponse =
        post("/api/v1/ops/$tool") {
            header(HttpHeaders.Authorization, "Bearer ${token.raw}")
            contentType(ContentType.Application.Json)
            setBody(body)
        }

    /** Opens a run on [root]; returns its id and the orchestrator token. */
    private suspend fun HttpClient.openRunWithToken(root: UUID): Pair<String, String> {
        val body = call("runs_write", runs.ops(runs.open(root))).bodyAsText()
        val runId = checkNotNull(Regex("\"runId\":\"([0-9a-f-]{36})\"").find(body)).groupValues[1]
        val token = checkNotNull(Regex("\"orchestratorToken\":\"([^\"]+)\"").find(body)).groupValues[1]
        return runId to token
    }

    private fun top(token: String) = ""","seatToken":"$token""""

    private fun hex(id: String) = id.replace("-", "")

    @Test
    fun `raise under a seat token with no run, item or root falls back to the token's run`(): Unit =
        withApp {
            val (runId, token) = client.openRunWithToken(r1)

            val response =
                client.call("decisions_write", DecisionsParityScenarios.ops(DecisionsParityScenarios.raise("fallback"), top = top(token)))

            assertEquals(200, response.status.value, response.bodyAsText())
            assertTrue("\"existing\":false" in response.bodyAsText(), response.bodyAsText())
            assertTrue(runId in response.bodyAsText(), "the decision carries the token's run: ${response.bodyAsText()}")
        }

    @Test
    fun `raise under a seat token for root r1 refuses a rootId of root r2 because the token's run is the anchor`(): Unit =
        withApp {
            val (_, token) = client.openRunWithToken(r1)

            val response =
                client.call(
                    "decisions_write",
                    DecisionsParityScenarios.ops(DecisionsParityScenarios.raise("other-root", ""","rootId":"$r2""""), top = top(token))
                )

            assertTrue("\"code\":\"invalid_request\"" in response.bodyAsText(), response.bodyAsText())
            assertTrue("does not match the root" in response.bodyAsText(), response.bodyAsText())
        }

    @Test
    fun `log under the same seat token does not fall back to its run, so a rootId of root r2 is the anchor`(): Unit =
        withApp {
            val (runId, token) = client.openRunWithToken(r1)
            val guard =
                """{"op":"log","event":"guard.refused","point":"dispatch","check":"no-seat",""" +
                    """"agentType":"task-orchestrator:implementer","sessionId":"sess-a","rootId":"$r2"}"""

            val response = client.call("runs_write", runs.ops(guard, top = top(token)))

            assertEquals(200, response.status.value, response.bodyAsText())
            assertTrue("\"recorded\":true" in response.bodyAsText(), response.bodyAsText())
            val row = ParityHarness.rawTables(db.db.jdbcUrl).getValue("events").single { it["type"] == DomainEvent.GUARD_REFUSED }
            assertEquals(hex(r2.toString()), row["root_id"], "the row is anchored on the named root, not the token's run root")
            assertEquals(hex(runId), row["run_id"], "the stamp still comes from the token")
        }
}
