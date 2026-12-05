package io.github.jpicklyk.mcptask.current.interfaces.mcp.tools

import io.github.jpicklyk.mcptask.current.config.ServerFeatures
import io.github.jpicklyk.mcptask.current.config.internal.wire.CfgKit
import io.github.jpicklyk.mcptask.current.config.internal.wire.effectiveOp
import io.github.jpicklyk.mcptask.current.config.internal.wire.list
import io.github.jpicklyk.mcptask.current.config.internal.wire.obj
import io.github.jpicklyk.mcptask.current.interfaces.api.v1.events.EventLogRig
import io.github.jpicklyk.mcptask.current.interfaces.shared.tools.items.make
import io.github.jpicklyk.mcptask.current.interfaces.shared.tools.items.str
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.test.advanceTool
import io.github.jpicklyk.mcptask.current.test.callTool
import io.github.jpicklyk.mcptask.current.test.okResult
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import io.github.jpicklyk.mcptask.current.test.transitionOp
import kotlinx.coroutines.runBlocking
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
 * How the tool surface serves a note entry's `purpose` (item cbe6345d, decision 0015): scenarios S7 to S10.
 *
 * Oracle: `purpose` is the entry's wire value, present on a served note entry only where the config declares one, in
 * `items_read` `schema` (type and item paths, with and without `fields: ["guidance"]`) and in `config` `effective` (schema
 * and trait notes), and in no other response: `context` and an `advance` gate failure carry no `purpose`. The feature
 * list ends with `notePurpose`, once. Every call goes through the real tool dispatcher ([EventLogRig]).
 */
@Timeout(value = 300, unit = TimeUnit.SECONDS)
class NotePurposeServingTest {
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
              - key: rec
                role: work
                required: true
                purpose: closure-record
              - key: plain
                role: work
                required: false
          needs-queue:
            notes:
              - key: q
                role: queue
                required: true
                purpose: goal
          traited:
            notes: []
        traits:
          t-find:
            notes:
              - key: tf
                role: work
                purpose: finding
        """.trimIndent() + "\n"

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
        return Fixture(rig, k, k.root("R", UUID.fromString("a3000001-0000-4000-8000-000000000001")))
    }

    private suspend fun Fixture.read(args: JsonObject): JsonObject {
        val body = rig.ctx.callTool("items_read", args)
        assertTrue(body["ok"]!!.jsonPrimitive.boolean, "items_read failed: $body")
        return body["data"]!!.jsonObject
    }

    private fun JsonObject.entry(key: String): JsonObject =
        getValue("notes").jsonArray.map { it.jsonObject }.single { it.str("key") == key }

    private fun JsonObject.purposeOf(): String? = this["purpose"]?.jsonPrimitive?.content

    private fun schemaArgs(
        vararg extra: Pair<String, String>,
        withGuidance: Boolean = false
    ) = buildJsonObject {
        put("select", "schema")
        extra.forEach { (k, v) -> put(k, v) }
        if (withGuidance) put("fields", JsonArray(listOf(JsonPrimitive("guidance"))))
    }

    @Test
    fun `S7 items_read schema serves purpose where declared and omits it elsewhere, by type and by item, with and without guidance`(): Unit =
        runBlocking {
            val f = fixture()
            val item = f.item("typed", Role.QUEUE)
            for (withGuidance in listOf(false, true)) {
                val byType = f.read(schemaArgs("type" to "typed", withGuidance = withGuidance))
                val byItem = f.read(schemaArgs("itemId" to item.id.toString(), withGuidance = withGuidance))
                for (view in listOf(byType, byItem)) {
                    assertEquals("closure-record", view.entry("rec").purposeOf(), "guidance=$withGuidance: $view")
                    assertFalse(view.entry("plain").containsKey("purpose"), "guidance=$withGuidance: ${view.entry("plain")}")
                }
            }
        }

    @Test
    fun `S7 a trait note's purpose is served on the item path`(): Unit =
        runBlocking {
            val f = fixture()
            val item = f.item("traited", Role.QUEUE, traits = listOf("t-find"))

            val view = f.read(schemaArgs("itemId" to item.id.toString()))

            assertEquals("finding", view.entry("tf").purposeOf(), "$view")
        }

    @Test
    fun `S8 config effective serves purpose on schema and trait notes and omits it elsewhere`(): Unit =
        runBlocking {
            val f = fixture()
            val effective = f.k.call(effectiveOp()).okResult()

            val typed = effective.list("schemas").first { it.str("type") == "typed" }.list("notes")
            assertEquals("closure-record", typed.single { it.str("key") == "rec" }.purposeOf())
            assertFalse(typed.single { it.str("key") == "plain" }.containsKey("purpose"))
            val trait = effective.list("traits").first { it.str("name") == "t-find" }.list("notes")
            assertEquals("finding", trait.single { it.str("key") == "tf" }.purposeOf(), "$effective")
        }

    @Test
    fun `S9 context and an advance gate failure carry no purpose`(): Unit =
        runBlocking {
            val f = fixture()
            val item = f.item("needs-queue", Role.QUEUE)

            val context =
                f.read(
                    buildJsonObject {
                        put("select", "context")
                        put("itemId", item.id.toString())
                    }
                )
            val advance = f.rig.ctx.advanceTool(transitionOp(item.id, "start"))

            assertTrue(context.toString().contains("\"q\""), "the required queue note is named: $context")
            assertFalse(context.toString().contains("purpose"), "$context")
            assertTrue(advance.toString().contains("gate_blocked"), "start is refused for the missing note: $advance")
            assertFalse(advance.toString().contains("purpose"), "$advance")
        }

    @Test
    fun `S10 the feature list ends with notePurpose, once`(): Unit =
        runBlocking {
            val f = fixture()
            val features =
                f
                    .read(schemaArgs("type" to "typed"))
                    .getValue("features")
                    .jsonArray
                    .map { it.jsonPrimitive.content }

            assertEquals("notePurpose", features.last(), "$features")
            assertEquals(1, features.count { it == "notePurpose" }, "$features")
            assertEquals(ServerFeatures.ADVERTISED, features, "the schema read and the advertised list are one list")
        }
}
