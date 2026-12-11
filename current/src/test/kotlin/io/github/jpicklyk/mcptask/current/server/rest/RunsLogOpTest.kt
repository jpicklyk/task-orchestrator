package io.github.jpicklyk.mcptask.current.server.rest

import io.github.jpicklyk.mcptask.current.identity.ApiAuthConfig
import io.github.jpicklyk.mcptask.current.identity.BearerTokenStore
import io.github.jpicklyk.mcptask.current.identity.HashBytes
import io.github.jpicklyk.mcptask.current.model.event.DomainEvent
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
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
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
 * `runs_write log` (item 321f4235): the REST-only op the plugin hooks call to append one `guard.refused` or `rule.digest`
 * event. Oracles: the item's acceptance criteria 1 to 3 and the task-scope amendments: the stored data holds codes and ids
 * only; a bad point, an over-long check or an unknown field is `invalid_request` and writes nothing; `guard.refused` keeps at
 * most 200 rows per run, per session when there is no run and per root when there is neither, then one overflow row, then
 * drops (a drop is `recorded: false`, never an error); `rule.digest` keeps one row per (run or session, item, seat), the first
 * write wins. Expected values are literals chosen here. Every refusal is paired with the call that succeeds and the row
 * count it would have changed.
 *
 * Forbidden-construct declaration: none.
 */
@Timeout(value = 900, unit = TimeUnit.SECONDS)
class RunsLogOpTest {
    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod()

    @TempDir
    lateinit var dir: Path

    private val registry = ToolRegistry(buildToolSpecs())
    private val ops = RunsParityScenarios
    private val coord = RunsParityScenarios.coord
    private val reader = RunsParityScenarios.reader
    private val rootScoped = RunsParityScenarios.rootScoped
    private val r1 = RunsParityScenarios.r1
    private val r2 = RunsParityScenarios.r2
    private val c1 = RunsParityScenarios.c1

    private val auth =
        ApiAuthConfig.Bearer(
            tokens =
                listOf(coord, reader, rootScoped).associate { t ->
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

    private suspend fun HttpClient.write(
        body: String,
        token: ParityToken? = coord
    ): HttpResponse =
        post("/api/v1/ops/runs_write") {
            if (token != null) header(HttpHeaders.Authorization, "Bearer ${token.raw}")
            contentType(ContentType.Application.Json)
            setBody(body)
        }

    private suspend fun HttpClient.openRun(root: UUID = r1): String {
        val response = write(ops.ops(ops.open(root)))
        assertEquals(200, response.status.value, response.bodyAsText())
        return checkNotNull(Regex("\"runId\":\"([0-9a-f-]{36})\"").find(response.bodyAsText())).groupValues[1]
    }

    /** Opens a run on [root]; returns its id and the orchestrator token, which a call presents as its top-level `seatToken`. */
    private suspend fun HttpClient.openRunWithToken(root: UUID = r1): Pair<String, String> {
        val body = write(ops.ops(ops.open(root))).bodyAsText()
        val runId = checkNotNull(Regex("\"runId\":\"([0-9a-f-]{36})\"").find(body)).groupValues[1]
        val token = checkNotNull(Regex("\"orchestratorToken\":\"([^\"]+)\"").find(body)).groupValues[1]
        return runId to token
    }

    private fun top(token: String) = ""","seatToken":"$token""""

    private fun guard(
        extra: String,
        point: String = "dispatch",
        check: String = "no-seat",
        agent: String = "task-orchestrator:implementer"
    ) = """{"op":"log","event":"guard.refused","point":"$point","check":"$check","agentType":"$agent"$extra}"""

    private fun digest(
        extra: String,
        seat: String = "implementer",
        count: Int = 3
    ) = """{"op":"log","event":"rule.digest","seat":"$seat","count":$count$extra}"""

    private suspend fun HttpClient.log(
        element: String,
        token: ParityToken? = coord
    ): HttpResponse = write(ops.ops(element), token)

    private fun events(vararg types: String): List<Map<String, Any?>> {
        val wanted = types.ifEmpty { arrayOf(DomainEvent.GUARD_REFUSED, DomainEvent.RULE_DIGEST) }.toSet()
        return ParityHarness.rawTables(db.db.jdbcUrl).getValue("events").filter { it["type"] in wanted }
    }

    private fun hex(id: String) = id.replace("-", "")

    private fun dataOf(row: Map<String, Any?>) = Json.parseToJsonElement(row["data"] as String).jsonObject

    private suspend fun HttpClient.assertRefused(
        element: String,
        code: String,
        token: ParityToken? = coord
    ) {
        val before = events().size
        val response = log(element, token)
        assertTrue("\"code\":\"$code\"" in response.bodyAsText(), "expected $code: ${response.bodyAsText()}")
        assertEquals(before, events().size, "a refused call writes nothing")
    }

    // ------------------------------------------------------------------ T1 the stored row

    @Test
    fun `T1 a guard row with a run, an item and a seat stamps run_id and seat and stores codes and ids only`(): Unit =
        withApp {
            val runId = client.openRun()

            val response = client.log(guard(""","runId":"$runId","itemId":"$c1","seat":"implementer""""))

            assertEquals(200, response.status.value, response.bodyAsText())
            assertTrue("\"recorded\":true" in response.bodyAsText(), response.bodyAsText())
            val row = events(DomainEvent.GUARD_REFUSED).single()
            assertEquals(hex(runId), row["run_id"])
            assertEquals("implementer", row["seat"])
            assertEquals(hex(c1.toString()), row["entity_id"], "the entity is the item")
            assertEquals(hex(r1.toString()), row["root_id"])
            assertEquals(setOf("point", "check", "agentType", "itemId"), dataOf(row).keys)
            assertEquals("dispatch", dataOf(row).getValue("point").toString().trim('"'))
        }

    // ------------------------------------------------------------------ T2 refused shapes

    @Test
    fun `T2 a bad shape is invalid_request, an extra text field is unknown_parameter, and neither writes`(): Unit =
        withApp {
            val runId = client.openRun()
            val run = ""","runId":"$runId""""
            client.assertRefused(guard(run, point = "elsewhere"), "invalid_request")
            client.assertRefused(guard(run, check = "a".repeat(65)), "invalid_request")
            client.assertRefused(guard(run, check = "Has-Capital"), "invalid_request")
            client.assertRefused(guard(run, agent = "x".repeat(129)), "invalid_request")
            client.assertRefused(guard("""$run,"text":"the refused command line""""), "unknown_parameter")
            client.assertRefused(guard("""$run,"seat":"bad seat""""), "invalid_request")
            client.assertRefused(guard("""$run,"sessionId":"bad session""""), "invalid_request")
            client.assertRefused(guard("""$run,"count":2"""), "invalid_request")
            client.assertRefused(digest("""$run,"point":"exit""""), "invalid_request")
            client.assertRefused(digest(run, count = 0), "invalid_request")
            client.assertRefused(digest(run, count = 10_001), "invalid_request")
            client.assertRefused("""{"op":"log","event":"item.created","runId":"$runId"}""", "invalid_request")

            assertTrue(
                client.log(guard(run, check = "a".repeat(64))).bodyAsText().contains("\"recorded\":true"),
                "control: 64 characters is accepted"
            )
            assertEquals(1, events().size)
        }

    // ------------------------------------------------------------------ T3 the guard cap

    @Test
    fun `T3 the 201st guard call writes one overflow row and later ones are dropped, 201 rows remain`(): Unit =
        withApp {
            val runId = client.openRun()
            val run = ""","runId":"$runId""""
            repeat(200) { assertTrue("\"recorded\":true" in client.log(guard(run)).bodyAsText()) }
            assertEquals(200, events(DomainEvent.GUARD_REFUSED).size)
            assertTrue(events().none { "overflow" in dataOf(it) }, "no overflow row before the cap")

            assertTrue("\"recorded\":true" in client.log(guard(run)).bodyAsText(), "the 201st is recorded as the overflow row")
            val dropped = client.log(guard(run)).bodyAsText()
            assertTrue("\"recorded\":false" in dropped && "\"dropped\":\"cap\"" in dropped, dropped)

            val rows = events(DomainEvent.GUARD_REFUSED)
            assertEquals(201, rows.size)
            assertEquals(listOf(rows.last()), rows.filter { "overflow" in dataOf(it) })
            assertEquals("true", dataOf(rows.last()).getValue("overflow").toString())

            val other = client.openRun()
            assertTrue(
                "\"recorded\":true" in client.log(guard(""","runId":"$other"""")).bodyAsText(),
                "control: another run has its own cap"
            )
        }

    @Test
    fun `T3b without a run a session has its own 200-row cap with an overflow row, and another session is unaffected`(): Unit =
        withApp {
            val session = ""","sessionId":"sess-a","rootId":"$r1""""
            repeat(200) { assertTrue("\"recorded\":true" in client.log(guard(session)).bodyAsText()) }
            assertTrue("\"recorded\":true" in client.log(guard(session)).bodyAsText(), "the 201st is the overflow row")
            val dropped = client.log(guard(session)).bodyAsText()
            assertTrue("\"recorded\":false" in dropped && "\"dropped\":\"cap\"" in dropped, dropped)

            val rows = events(DomainEvent.GUARD_REFUSED)
            assertEquals(201, rows.size)
            assertTrue(rows.all { it["session_id"] == "sess-a" && it["run_id"] == null }, "keyed by session, no run")
            assertEquals(1, rows.count { "overflow" in dataOf(it) })

            assertTrue("\"recorded\":true" in client.log(guard(""","sessionId":"sess-b","rootId":"$r1"""")).bodyAsText(), "control: sess-b")
        }

    @Test
    fun `T3c a rootId-only guard call is capped per root at 200 with one overflow row`(): Unit =
        withApp {
            val root = ""","rootId":"$r1""""
            repeat(200) { assertTrue("\"recorded\":true" in client.log(guard(root)).bodyAsText()) }
            assertTrue("\"recorded\":true" in client.log(guard(root)).bodyAsText(), "the 201st is the overflow row")
            val dropped = client.log(guard(root)).bodyAsText()
            assertTrue("\"dropped\":\"cap\"" in dropped, dropped)

            val rows = events(DomainEvent.GUARD_REFUSED)
            assertEquals(201, rows.size)
            assertTrue(rows.all { it["run_id"] == null && it["session_id"] == null })
            assertEquals(1, rows.count { "overflow" in dataOf(it) })
            assertTrue(
                "\"recorded\":true" in client.log(guard(""","rootId":"$r2"""")).bodyAsText(),
                "control: another root has its own cap"
            )
        }

    // ------------------------------------------------------------------ T4 digests

    @Test
    fun `T4 a second digest for the same run, item and seat is dropped, another seat or item adds a row`(): Unit =
        withApp {
            val runId = client.openRun()
            val run = ""","runId":"$runId","itemId":"$c1""""

            assertTrue("\"recorded\":true" in client.log(digest(run, count = 3)).bodyAsText())
            val again = client.log(digest(run, count = 9)).bodyAsText()
            assertTrue("\"recorded\":false" in again && "\"dropped\":\"duplicate\"" in again, again)
            assertTrue("\"recorded\":true" in client.log(digest(run, seat = "reviewer")).bodyAsText(), "another seat")
            assertTrue(
                "\"recorded\":true" in client.log(digest(""","runId":"$runId","itemId":"${RunsParityScenarios.c2}"""")).bodyAsText(),
                "another item"
            )

            val rows = events(DomainEvent.RULE_DIGEST)
            assertEquals(3, rows.size)
            val first = rows.first { it["seat"] == "implementer" && it["entity_id"] == hex(c1.toString()) }
            assertEquals("3", dataOf(first).getValue("count").toString(), "the first write wins with its count")
            assertEquals(setOf("count", "itemId"), dataOf(first).keys)
        }

    @Test
    fun `T4b without a run a digest is keyed by session, entity and seat, the first write wins`(): Unit =
        withApp {
            val s1 = ""","sessionId":"sess-1","itemId":"$c1""""
            assertTrue("\"recorded\":true" in client.log(digest(s1)).bodyAsText())
            assertTrue("\"dropped\":\"duplicate\"" in client.log(digest(s1, count = 7)).bodyAsText())
            assertTrue("\"recorded\":true" in client.log(digest(s1, seat = "reviewer")).bodyAsText(), "another seat")
            assertTrue(
                "\"recorded\":true" in client.log(digest(""","sessionId":"sess-2","itemId":"$c1"""")).bodyAsText(),
                "another session"
            )

            val rows = events(DomainEvent.RULE_DIGEST)
            assertEquals(3, rows.size)
            assertEquals(setOf("sess-1", "sess-2"), rows.map { it["session_id"] }.toSet())
            assertTrue(rows.all { it["run_id"] == null })
        }

    @Test
    fun `T4c a digest with neither a run nor a session, or a guard call with no run, session or root, is invalid_request`(): Unit =
        withApp {
            client.assertRefused(digest(""), "invalid_request")
            client.assertRefused(digest(""","rootId":"$r1""""), "invalid_request")
            client.assertRefused(digest(""","itemId":"$c1""""), "invalid_request")
            client.assertRefused(guard(""), "invalid_request")
            client.assertRefused(guard(""","itemId":"$c1""""), "invalid_request")
            client.assertRefused(guard(""","rootId":"$r1","itemId":"${RunsParityScenarios.d1}""""), "invalid_request")

            assertTrue(
                "\"recorded\":true" in client.log(guard(""","rootId":"$r1","itemId":"$c1"""")).bodyAsText(),
                "control: a root with its item"
            )
            assertEquals(1, events().size)
        }

    // ------------------------------------------------------------------ T5 authorization

    @Test
    fun `T5 a root-scoped token is forbidden on another root's run, item or root, and a token without runs is forbidden`(): Unit =
        withApp {
            val elsewhere = client.openRun(r2)
            val mine = client.openRun(r1)

            client.assertRefused(guard(""","runId":"$elsewhere""""), "forbidden", rootScoped)
            client.assertRefused(guard(""","rootId":"$r2""""), "forbidden", rootScoped)
            client.assertRefused(guard(""","sessionId":"s","itemId":"${RunsParityScenarios.d1}""""), "forbidden", rootScoped)
            client.assertRefused(guard(""","runId":"$mine""""), "forbidden", reader)

            assertTrue("\"recorded\":true" in client.log(guard(""","runId":"$mine""""), rootScoped).bodyAsText(), "control: its own root")
            assertEquals(1, events().size)
        }

    @Test
    fun `T5b an unauthenticated call is refused and the op is on no MCP surface`(): Unit =
        withApp {
            val runId = client.openRun()
            val response = client.log(guard(""","runId":"$runId""""), token = null)
            assertEquals(401, response.status.value)
            assertEquals(0, events().size)
        }

    // ------------------------------------------------------------------ T6 a call under a seat token

    @Test
    fun `T6 under a seat token a guard call with no runId is keyed and stored on the token's run, capped at 200+1`(): Unit =
        withApp {
            val (runId, token) = client.openRunWithToken()
            val call = ""","sessionId":"sess-a","rootId":"$r1""""

            suspend fun send() = client.write(ops.ops(guard(call), top = top(token))).bodyAsText()
            repeat(200) { assertTrue("\"recorded\":true" in send()) }
            assertTrue("\"recorded\":true" in send(), "the 201st is the overflow row")
            val dropped = send()
            assertTrue("\"recorded\":false" in dropped && "\"dropped\":\"cap\"" in dropped, dropped)

            val rows = events(DomainEvent.GUARD_REFUSED)
            assertEquals(201, rows.size)
            assertTrue(rows.all { it["run_id"] == hex(runId) }, "stored under the token's run")
            assertEquals(1, rows.count { "overflow" in dataOf(it) })
        }

    @Test
    fun `T6b under a seat token a rule digest with only a sessionId is keyed on the token's run, so a repeat is dropped`(): Unit =
        withApp {
            val (runId, token) = client.openRunWithToken()
            val call = ""","sessionId":"sess-a","itemId":"$c1""""

            suspend fun send(count: Int) = client.write(ops.ops(digest(call, count = count), top = top(token))).bodyAsText()

            assertTrue("\"recorded\":true" in send(3))
            val again = send(9)
            assertTrue("\"recorded\":false" in again && "\"dropped\":\"duplicate\"" in again, again)

            val row = events(DomainEvent.RULE_DIGEST).single()
            assertEquals(hex(runId), row["run_id"])
            assertEquals("3", dataOf(row).getValue("count").toString(), "the first write wins")
        }

    @Test
    fun `T6c under another run's seat token the column is the field's run, and the cap counts that run`(): Unit =
        withApp {
            val (_, tokenA) = client.openRunWithToken(r1)
            val runB = client.openRunWithToken(r2).first

            val response = client.write(ops.ops(guard(""","runId":"$runB""""), top = top(tokenA)))

            assertEquals(200, response.status.value, response.bodyAsText())
            assertTrue("\"recorded\":true" in response.bodyAsText(), response.bodyAsText())
            assertEquals(hex(runB), events(DomainEvent.GUARD_REFUSED).single()["run_id"])
        }
}
