package io.github.jpicklyk.mcptask.current.interfaces.api.v1.routes

import io.github.jpicklyk.mcptask.current.interfaces.api.v1.events.EventLogRig
import io.github.jpicklyk.mcptask.current.interfaces.api.v1.ops.opsRoutes
import io.github.jpicklyk.mcptask.current.interfaces.shared.tools.ToolRegistry
import io.github.jpicklyk.mcptask.current.interfaces.shared.tools.buildToolSpecs
import io.github.jpicklyk.mcptask.current.test.okResult
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import io.github.jpicklyk.mcptask.current.test.tools.testToolDispatcher
import io.ktor.client.HttpClient
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.server.testing.testApplication
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.extension.RegisterExtension
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Path
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertFalse

/**
 * The REST ops surface serves `satisfiedBy` in the same shape as MCP (item 9187b8b9): `POST /api/v1/ops/items_read`
 * `select: schema` and `POST /api/v1/ops/config` op `effective`.
 */
@Timeout(value = 300, unit = TimeUnit.SECONDS)
class SatisfiedByRestTest {
    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod()

    private val config =
        "work_item_schemas:\n" +
            "  typed:\n" +
            "    notes:\n" +
            "      - { key: sign-off, role: review, required: true, " +
            "satisfied_by: { decision_class: acceptance, options: [accept], conditional_options: [accept-on-green] } }\n" +
            "      - { key: bare, role: work, required: true }\n"

    private val expected =
        Json.parseToJsonElement("""{"decisionClass":"acceptance","options":["accept"],"conditionalOptions":["accept-on-green"]}""")

    private suspend fun HttpClient.ops(
        tool: String,
        body: String
    ): JsonObject {
        val response =
            post("/api/v1/ops/$tool") {
                header("Authorization", "Bearer $WRITE_TOKEN")
                contentType(ContentType.Application.Json)
                setBody(body)
            }
        assertEquals(HttpStatusCode.OK, response.status, response.bodyAsText())
        return Json.parseToJsonElement(response.bodyAsText()).jsonObject
    }

    private fun notes(view: JsonObject): Map<String, JsonObject> =
        view
            .getValue("notes")
            .jsonArray
            .map { it.jsonObject }
            .associateBy { it.getValue("key").jsonPrimitive.content }

    private fun assertShape(notes: Map<String, JsonObject>) {
        assertEquals<JsonElement?>(expected, notes.getValue("sign-off")["satisfiedBy"], "$notes")
        assertFalse(notes.getValue("bare").containsKey("satisfiedBy"), "$notes")
    }

    @Test
    fun `S4 the REST schema read and effective op serve satisfiedBy`(
        @TempDir dir: Path
    ): Unit =
        testApplication {
            val ctx = EventLogRig.build(db.db, dir, config).ctx
            application {
                configureTestApp(makeWriteAuthConfig()) { opsRoutes(ToolRegistry(buildToolSpecs()), testToolDispatcher(ctx)) }
            }

            val schema = client.ops("items_read", """{"select":"schema","type":"typed"}""").getValue("data").jsonObject
            assertShape(notes(schema))

            val effective = client.ops("config", """{"ops":[{"op":"effective"}]}""").okResult()
            val typed =
                effective
                    .getValue("schemas")
                    .jsonArray
                    .map { it.jsonObject }
                    .single { it.getValue("type").jsonPrimitive.content == "typed" }
            assertShape(notes(typed))
        }
}
