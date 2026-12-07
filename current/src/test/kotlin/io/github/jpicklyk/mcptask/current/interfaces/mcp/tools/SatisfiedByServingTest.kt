package io.github.jpicklyk.mcptask.current.interfaces.mcp.tools

import io.github.jpicklyk.mcptask.current.config.internal.wire.CfgKit
import io.github.jpicklyk.mcptask.current.config.internal.wire.effectiveOp
import io.github.jpicklyk.mcptask.current.config.internal.wire.list
import io.github.jpicklyk.mcptask.current.interfaces.api.v1.events.EventLogRig
import io.github.jpicklyk.mcptask.current.interfaces.shared.tools.items.make
import io.github.jpicklyk.mcptask.current.interfaces.shared.tools.items.str
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.test.advanceTool
import io.github.jpicklyk.mcptask.current.test.callTool
import io.github.jpicklyk.mcptask.current.test.errorAt
import io.github.jpicklyk.mcptask.current.test.okResult
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import io.github.jpicklyk.mcptask.current.test.transitionOp
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.extension.RegisterExtension
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Path
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * How the tool surface serves a note entry's `satisfied_by` (item 9187b8b9, decision 0012).
 *
 * Oracle: `satisfiedBy: {decisionClass, options, conditionalOptions?}` on an entry that declares it, `conditionalOptions`
 * only when non-empty, in `items_read` `schema` (type and item paths, with and without `fields: ["guidance"]`) and in
 * `config` `effective` (schema and trait notes), and in no other response. Every call goes through the real dispatcher.
 */
@Timeout(value = 300, unit = TimeUnit.SECONDS)
class SatisfiedByServingTest {
    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod()

    @TempDir
    lateinit var dir: Path

    private val global =
        """
        work_item_schemas:
          typed:
            notes:
              - key: sign-off
                role: review
                required: true
                purpose: ship-record
                satisfied_by:
                  decision_class: acceptance
                  options: [accept]
                  conditional_options: [accept-on-green]
              - key: plain
                role: work
                required: true
          needs-queue:
            notes:
              - key: q
                role: queue
                required: true
                satisfied_by:
                  decision_class: question
                  options: [go]
          traited:
            notes: []
        traits:
          t-sat:
            notes:
              - key: ts
                role: review
                required: true
                satisfied_by:
                  decision_class: question
                  options: [yes-go]
        """.trimIndent() + "\n"

    private val full =
        Json.parseToJsonElement("""{"decisionClass":"acceptance","options":["accept"],"conditionalOptions":["accept-on-green"]}""")
    private val traitShape = Json.parseToJsonElement("""{"decisionClass":"question","options":["yes-go"]}""")

    private class Fixture(
        val rig: EventLogRig,
        val k: CfgKit,
        val root: WorkItem
    ) {
        suspend fun item(
            type: String,
            role: Role,
            traits: List<String> = emptyList()
        ): WorkItem = rig.make("item-$type-${UUID.randomUUID()}", parent = root, role = role, type = type, traits = traits)
    }

    private suspend fun fixture(): Fixture {
        val rig = EventLogRig.build(db.db, dir, global)
        val k = CfgKit(rig)
        return Fixture(rig, k, k.root("R", UUID.fromString("a3000001-0000-4000-8000-000000000002")))
    }

    private suspend fun Fixture.read(args: JsonObject): JsonObject {
        val body = rig.ctx.callTool("items_read", args)
        assertTrue(body["ok"]!!.jsonPrimitive.boolean, "items_read failed: $body")
        return body["data"]!!.jsonObject
    }

    private fun JsonObject.entry(key: String): JsonObject =
        getValue("notes").jsonArray.map { it.jsonObject }.single { it.str("key") == key }

    private fun schemaArgs(
        vararg extra: Pair<String, String>,
        withGuidance: Boolean = false
    ) = buildJsonObject {
        put("select", "schema")
        extra.forEach { (k, v) -> put(k, v) }
        if (withGuidance) put("fields", JsonArray(listOf(JsonPrimitive("guidance"))))
    }

    @Test
    fun `S2 items_read schema serves satisfiedBy where declared and omits it elsewhere, by type and by item`(): Unit =
        runBlocking {
            val f = fixture()
            val item = f.item("typed", Role.QUEUE)
            for (withGuidance in listOf(false, true)) {
                val byType = f.read(schemaArgs("type" to "typed", withGuidance = withGuidance))
                val byItem = f.read(schemaArgs("itemId" to item.id.toString(), withGuidance = withGuidance))
                for (view in listOf(byType, byItem)) {
                    assertEquals(full, view.entry("sign-off")["satisfiedBy"], "guidance=$withGuidance: $view")
                    assertEquals("ship-record", view.entry("sign-off").str("purpose"), "$view")
                    assertFalse(view.entry("plain").containsKey("satisfiedBy"), "guidance=$withGuidance: ${view.entry("plain")}")
                }
            }
        }

    @Test
    fun `S2 a trait note is served on the item path without conditionalOptions`(): Unit =
        runBlocking {
            val f = fixture()
            val item = f.item("traited", Role.QUEUE, traits = listOf("t-sat"))

            val view = f.read(schemaArgs("itemId" to item.id.toString()))

            assertEquals(traitShape, view.entry("ts")["satisfiedBy"], "$view")
        }

    @Test
    fun `S3 config effective serves satisfiedBy on schema and trait notes`(): Unit =
        runBlocking {
            val f = fixture()
            val effective = f.k.call(effectiveOp()).okResult()

            val typed = effective.list("schemas").first { it.str("type") == "typed" }.list("notes")
            assertEquals(full, typed.single { it.str("key") == "sign-off" }["satisfiedBy"])
            assertFalse(typed.single { it.str("key") == "plain" }.containsKey("satisfiedBy"))
            val trait = effective.list("traits").first { it.str("name") == "t-sat" }.list("notes")
            assertEquals(traitShape, trait.single { it.str("key") == "ts" }["satisfiedBy"], "$effective")
        }

    @Test
    fun `S5 context and an advance gate failure carry no satisfiedBy`(): Unit =
        runBlocking {
            val f = fixture()
            val item = f.item("needs-queue", Role.WORK)

            val context =
                f.read(
                    buildJsonObject {
                        put("select", "context")
                        put("itemId", item.id.toString())
                    }
                )
            val advance = f.rig.ctx.advanceTool(transitionOp(item.id, "start"))

            val named = context.getValue("schema").jsonArray.map { it.jsonObject.str("key") }
            assertEquals(listOf("q"), named, "the required queue note is named: $context")
            assertFalse(context.toString().contains("satisfiedBy"), "$context")
            assertEquals("gate_blocked", advance.errorAt(0).str("code"), "start into terminal is refused: $advance")
            assertFalse(advance.toString().contains("satisfiedBy"), "$advance")
        }
}
