package io.github.jpicklyk.mcptask.current.interfaces.mcp.tools

import io.github.jpicklyk.mcptask.current.config.internal.wire.CfgKit
import io.github.jpicklyk.mcptask.current.config.internal.wire.effectiveOp
import io.github.jpicklyk.mcptask.current.config.internal.wire.pushOp
import io.github.jpicklyk.mcptask.current.config.internal.wire.violations
import io.github.jpicklyk.mcptask.current.interfaces.api.v1.events.orFail
import io.github.jpicklyk.mcptask.current.interfaces.shared.tools.items.irApp
import io.github.jpicklyk.mcptask.current.interfaces.shared.tools.items.make
import io.github.jpicklyk.mcptask.current.interfaces.shared.tools.items.str
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.test.createCommand
import io.github.jpicklyk.mcptask.current.test.errorAt
import io.github.jpicklyk.mcptask.current.test.okResult
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import io.github.jpicklyk.mcptask.current.test.upsert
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
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

/**
 * Decision 0024 served through the production REST topology (real composition, real dispatcher, real SQLite): a seat's own
 * `agent`, `model` and `effort`; plain `rules`/`skills` lists everywhere; the server's default seats on a seat-less or
 * schema-free item's `items_read` `schema` read (`defaultSeats`, each `declared: false`); the `seatDispatch` feature in
 * place of `bindingListAdd`; a push carrying the removed add form refused; and a stored add-form document that still
 * resolves for an item pinned to it.
 */
@Timeout(value = 300, unit = TimeUnit.SECONDS)
class SeatDispatchServingTest {
    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod()

    @TempDir
    lateinit var dir: Path

    private val r1 = UUID.fromString("a1000001-0000-4000-8000-0000000000b2")

    private fun json(text: String): JsonElement = Json.parseToJsonElement(text)

    private fun schema(extra: String) = """{"select":"schema"$extra}"""

    private fun JsonObject.byName(member: String): Map<String, JsonObject> =
        getValue(member)
            .jsonArray
            .map { it.jsonObject }
            .associateBy { it.str("name") }

    private fun JsonObject.features(): List<String> = getValue("features").jsonArray.map { it.jsonPrimitive.content }

    private val server =
        "work_item_schemas:\n" +
            "  seated:\n" +
            "    seats:\n" +
            "      - { name: implementer, phase: work, enters: true, skills: [s1], rules: [r1],\n" +
            "          agent: task-orchestrator:implementer, model: sonnet, effort: high }\n" +
            "      - { name: checker, phase: work, skills: [s2] }\n" +
            "    notes: []\n" +
            "  plain:\n" +
            "    notes:\n" +
            "      - { key: spec, role: queue, required: true }\n" +
            "  reviewed:\n" +
            "    notes:\n" +
            "      - { key: check, role: review, required: true }\n" +
            "  page:\n" +
            "    lifecycle: none\n" +
            "    notes: []\n" +
            "  traited:\n" +
            "    default_traits: [brings-seats]\n" +
            "    notes: []\n" +
            "  review-traited:\n" +
            "    default_traits: [brings-review]\n" +
            "    notes: []\n" +
            "traits:\n" +
            "  brings-seats:\n" +
            "    seats:\n" +
            "      - { name: implementer, phase: work, enters: true, skills: [s1] }\n" +
            "    notes:\n" +
            "      - { key: impl, role: work, required: true, seat: implementer }\n" +
            "  brings-review:\n" +
            "    notes:\n" +
            "      - { key: rv, role: review, required: true }\n"

    @Test
    fun `a type whose seats come from its default traits is not served the default seats, by type or by item`(): Unit =
        irApp(db.db, dir, yaml = server) { rig ->
            val byType = select(schema(""","type":"traited"""")).data
            assertFalse("defaultSeats" in byType, "the default-trait seats make the type seat-aware: $byType")
            val item = rig.make("Traited", type = "traited")
            val byItem = select(schema(""","itemId":"${item.id}"""")).data
            assertFalse("defaultSeats" in byItem, "$byItem")
            assertEquals(listOf("implementer"), byItem.byName("seats").keys.toList(), "$byItem")

            val reviewByType = select(schema(""","type":"review-traited"""")).data.byName("defaultSeats")
            assertEquals(listOf("planner", "implementer", "reviewer"), reviewByType.keys.toList(), "a default trait's review note counts")
        }

    @Test
    fun `a seat serves its declared agent model and effort, and a seat that declares none serves no such member`(): Unit =
        irApp(db.db, dir, yaml = server) { rig ->
            val seats = select(schema(""","type":"seated"""")).data.byName("seats")
            val implementer = seats.getValue("implementer")
            assertEquals("task-orchestrator:implementer", implementer.str("agent"))
            assertEquals("sonnet", implementer.str("model"))
            assertEquals("high", implementer.str("effort"))
            assertEquals(json("""["s1"]"""), implementer["skills"])
            assertEquals(json("""["r1"]"""), implementer["rules"])
            val checker = seats.getValue("checker")
            for (member in listOf("agent", "model", "effort", "declared")) assertFalse(member in checker, "$member: $checker")

            val item = rig.make("Seated", type = "seated", role = Role.WORK)
            val context = select("""{"select":"context","itemId":"${item.id}"}""").data
            assertEquals("sonnet", context.byName("seats").getValue("implementer").str("model"), "items_read context too")
        }

    @Test
    fun `a seat-less schema serves the default seats as defaultSeats, never as seats`(): Unit =
        irApp(db.db, dir, yaml = server) { rig ->
            val plain = select(schema(""","type":"plain"""")).data
            assertFalse("seats" in plain, "a seat-less schema stays seat-less: $plain")
            assertEquals(
                json(
                    """[{"name":"planner","phase":"queue","writes":false,"declared":false},""" +
                        """{"name":"implementer","phase":"work","enters":true,"writes":true,"declared":false}]"""
                ),
                plain["defaultSeats"]
            )
            val reviewed = select(schema(""","type":"reviewed"""")).data.byName("defaultSeats")
            assertEquals(listOf("planner", "implementer", "reviewer"), reviewed.keys.toList(), "reviewer joins with a review phase")
            assertEquals(json("""{"name":"reviewer","phase":"review","writes":false,"declared":false}"""), reviewed.getValue("reviewer"))

            val item = rig.make("Plain item", type = "plain")
            assertEquals(plain["defaultSeats"], select(schema(""","itemId":"${item.id}"""")).data["defaultSeats"], "by item too")

            assertFalse("defaultSeats" in select(schema(""","type":"seated"""")).data, "a seat-aware schema serves none")
            assertFalse("defaultSeats" in select(schema(""","type":"page"""")).data, "a lifecycle-free schema serves none")
        }

    @Test
    fun `a schema-free item and type serve the default seats and the features`(): Unit =
        irApp(db.db, dir, yaml = server) { rig ->
            val item = rig.make("Free", type = "no-such-type")
            for (data in listOf(select(schema(""","itemId":"${item.id}"""")).data, select(schema(""","type":"no-such-type"""")).data)) {
                assertEquals(json("true"), data["schemaFree"], "$data")
                assertEquals(listOf("planner", "implementer"), data.byName("defaultSeats").keys.toList(), "$data")
                assertTrue("seatDispatch" in data.features(), "$data")
            }
        }

    @Test
    fun `items_read schema and GET info advertise seatDispatch once and no longer bindingListAdd`(): Unit =
        irApp(db.db, dir, yaml = server) { _ ->
            val fromSchema = select(schema("")).data.features()
            assertEquals(1, fromSchema.count { it == "seatDispatch" }, "$fromSchema")
            assertFalse("bindingListAdd" in fromSchema, "$fromSchema")
            val fromInfo =
                assertNotNull(get("/info").data["features"])
                    .jsonArray
                    .map { it.jsonPrimitive.content }
            assertEquals(fromSchema, fromInfo, "both surfaces advertise the same list")
        }

    @Test
    fun `a push carrying the add form is refused at the field and its plain-list twin is stored`(): Unit =
        irApp(db.db, dir, yaml = server) { rig ->
            val k = CfgKit(rig)
            k.root("R1", r1)
            val bad = "orchestrator:\n  rules: {add: [a1]}\nwork_item_schemas:\n  plain:\n    notes: []\n"
            val err = k.call(pushOp(r1, bad)).errorAt()
            assertEquals("config_invalid", err.str("code"), "$err")
            assertTrue(err.violations().any { it.first == "/orchestrator/rules" }, "${err.violations()}")
            k.call(pushOp(r1, bad.replace("{add: [a1]}", "[a1]"))).okResult()
        }

    @Test
    fun `config effective and items_read schema serve the orchestrator lists as plain lists, inherited or replaced whole`(): Unit =
        irApp(db.db, dir, yaml = "orchestrator:\n  rules: [a1, b1]\n  skills: [s1]\n$server") { rig ->
            val k = CfgKit(rig)
            k.root("R1", r1)
            k.call(pushOp(r1, "orchestrator:\n  rules: [x1]\nwork_item_schemas:\n  plain:\n    notes: []\n")).okResult()
            val effective =
                k
                    .call(effectiveOp(r1))
                    .okResult()
                    .getValue("orchestrator")
                    .jsonObject
            assertEquals(json("""["x1"]"""), effective["rules"], "declared per-root: replaced whole")
            assertEquals(json("""["s1"]"""), effective["skills"], "silent per-root: inherited whole")
            val viaSchema = select(schema(""","rootId":"$r1"""")).data.getValue("orchestrator").jsonObject
            assertEquals(effective["rules"], viaSchema["rules"])
            assertEquals(effective["skills"], viaSchema["skills"])
        }

    @Test
    fun `a stored add-form version still resolves for an item pinned to it, its entries read as the whole list`(): Unit =
        irApp(db.db, dir, yaml = server) { rig ->
            val root = rig.make("R1", id = r1, type = "project")
            val stored =
                "orchestrator:\n  rules: {add: [a1, b1]}\n" +
                    "work_item_schemas:\n  stored:\n    seats:\n" +
                    "      - { name: implementer, phase: work, enters: true, skills: {add: [repo-architecture]}, rules: {add: [r1]} }\n" +
                    "    notes: []\n"
            rig.raw.configStore().upsert(root.id, stored)
            val item =
                rig.ctx.itemCommandService
                    .create(createCommand(title = "Pinned", parentId = root.id, type = "stored"))
                    .orFail()
            val atHead = select(schema(""","rootId":"$r1"""")).data
            assertEquals(json("""["a1","b1"]"""), atHead.getValue("orchestrator").jsonObject["rules"], "$atHead")

            // A later valid push moves the head; the item stays pinned to the stored add-form version.
            CfgKit(rig).call(pushOp(r1, "work_item_schemas:\n  stored:\n    notes: []\n")).okResult()
            val data = select(schema(""","itemId":"${item.id}"""")).data
            assertTrue("schemaVersion" in data, "the read is the pinned one: $data")
            val seat = data.byName("seats").getValue("implementer")
            assertEquals(json("""["repo-architecture"]"""), seat["skills"], "$data")
            assertEquals(json("""["r1"]"""), seat["rules"], "$data")
        }
}
