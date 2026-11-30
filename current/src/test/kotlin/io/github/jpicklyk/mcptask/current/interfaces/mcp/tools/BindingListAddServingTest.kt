package io.github.jpicklyk.mcptask.current.interfaces.mcp.tools

import io.github.jpicklyk.mcptask.current.config.internal.wire.CfgKit
import io.github.jpicklyk.mcptask.current.config.internal.wire.effectiveOp
import io.github.jpicklyk.mcptask.current.config.internal.wire.pushOp
import io.github.jpicklyk.mcptask.current.config.internal.wire.violations
import io.github.jpicklyk.mcptask.current.interfaces.shared.tools.items.IrClient
import io.github.jpicklyk.mcptask.current.interfaces.shared.tools.items.irApp
import io.github.jpicklyk.mcptask.current.interfaces.shared.tools.items.make
import io.github.jpicklyk.mcptask.current.interfaces.shared.tools.items.str
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.test.errorAt
import io.github.jpicklyk.mcptask.current.test.okResult
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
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
 * Independent tests (test-author seat, item 78418939) for serving the `{ add: [..] }` binding-list form: scenarios S1 (serve
 * half), S2, S3, S4, S5 (served), S6 and S7 (refused on push, as a STRICT error) and S8 of the frozen test-plan, through the production REST topology
 * (real composition, real dispatcher, real SQLite) the `items_read` and `config` `effective` tests share.
 *
 * Oracles (never read from a run): decision 0022 and task-scope "Served shape": a seat's `skills`/`rules` is served exactly as
 * declared, a plain list as a JSON array and the add form as `{"add": [..]}`, in `items_read` `schema`; the root orchestrator
 * `rules`/`skills` composes a per-root add on the server list (server entries first, then the add entries, duplicates dropped,
 * first occurrence kept) and serves a plain list, serves `{"add": [..]}` when no server list exists, and serves one
 * `{"add": [..]}` (server adds first) over a server add; a plain per-root list replaces; `config` `effective` and `items_read`
 * `schema` agree; a trait orchestrator add object is a finding, a STRICT error on push (so never served), as is a defective
 * seat object; the `features` list of `items_read` `schema` and `GET /api/v1/info` ends with `bindingListAdd`, once (D8, AC6); absent serves no member, `[]` is
 * served as `[]`.
 *
 * Negative-assertion conditions: the seat with no list is served beside seats with lists in the same response, so a server that
 * serves nothing fails the neighbours and one that serves a member for every seat fails the absence; every refused push has a
 * valid twin that differs only in the defect and is stored.
 *
 * Domain invariants satisfied by construction: items are seeded through the rig as children of their root (depth and root
 * derived from the parent); the per-root documents are pushed through the `config` tool and are valid by construction (only
 * keys the format defines); at most one entering seat per phase.
 *
 * Forbidden-construct declaration: none.
 */
@Timeout(value = 300, unit = TimeUnit.SECONDS)
class BindingListAddServingTest {
    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod()

    @TempDir
    lateinit var dir: Path

    private val r1 = UUID.fromString("a1000001-0000-4000-8000-0000000000a1")

    private fun json(text: String): JsonElement = Json.parseToJsonElement(text)

    private fun schema(extra: String) = """{"select":"schema"$extra}"""

    private fun seatsByName(data: JsonObject): Map<String, JsonObject> =
        data
            .getValue("seats")
            .jsonArray
            .map { it.jsonObject }
            .associateBy { it.str("name") }

    private val perRootFiller = "work_item_schemas:\n  feature-task:\n    notes: []\n"

    private val seatServer =
        "work_item_schemas:\n" +
            "  seated:\n" +
            "    seats:\n" +
            "      - { name: addseat, phase: work, enters: true, skills: {add: [repo-architecture]}, rules: {add: [r1]} }\n" +
            "      - { name: listseat, phase: work, skills: [x], rules: [y] }\n" +
            "      - { name: emptyseat, phase: work, skills: [], rules: [] }\n" +
            "      - { name: bareseat, phase: work }\n" +
            "      - { name: emptyadd, phase: work, skills: {add: []}, rules: {add: []} }\n" +
            "      - { name: dupadd, phase: work, skills: {add: [x, x]}, rules: {add: [x, y, x]} }\n" +
            "    notes: []\n"

    // ------------------------------------------------------------------ S1 serve, S2, probes (seat lists)

    @Test
    fun `S1 items_read schema serves a seat's add lists as add objects`(): Unit =
        irApp(db.db, dir, yaml = seatServer) { _ ->
            val seats = seatsByName(select(schema(""","type":"seated"""")).data)
            val seat = seats.getValue("addseat")
            assertEquals(json("""{"add":["repo-architecture"]}"""), seat["skills"])
            assertEquals(json("""{"add":["r1"]}"""), seat["rules"])
        }

    @Test
    fun `S2 plain lists are served as arrays, an empty list as an empty array and an absent list as no member`(): Unit =
        irApp(db.db, dir, yaml = seatServer) { _ ->
            val seats = seatsByName(select(schema(""","type":"seated"""")).data)
            assertEquals(json("""["x"]"""), seats.getValue("listseat")["skills"])
            assertEquals(json("""["y"]"""), seats.getValue("listseat")["rules"])
            assertEquals(json("[]"), seats.getValue("emptyseat")["skills"])
            assertEquals(json("[]"), seats.getValue("emptyseat")["rules"])
            assertFalse("skills" in seats.getValue("bareseat"), "${seats.getValue("bareseat")}")
            assertFalse("rules" in seats.getValue("bareseat"), "${seats.getValue("bareseat")}")
        }

    @Test
    fun `probe an empty add list is served as an add object with an empty array, distinct from an empty plain list`(): Unit =
        irApp(db.db, dir, yaml = seatServer) { _ ->
            val seats = seatsByName(select(schema(""","type":"seated"""")).data)
            assertEquals(json("""{"add":[]}"""), seats.getValue("emptyadd")["skills"])
            assertEquals(json("""{"add":[]}"""), seats.getValue("emptyadd")["rules"])
            assertEquals(json("[]"), seats.getValue("emptyseat")["skills"], "control: the plain empty list")
        }

    @Test
    fun `probe duplicate add entries are served once at their first position`(): Unit =
        irApp(db.db, dir, yaml = seatServer) { _ ->
            val seats = seatsByName(select(schema(""","type":"seated"""")).data)
            assertEquals(json("""{"add":["x"]}"""), seats.getValue("dupadd")["skills"])
            assertEquals(json("""{"add":["x","y"]}"""), seats.getValue("dupadd")["rules"])
        }

    @Test
    fun `S1 items_read context serves the add form on the seat too`(): Unit =
        irApp(db.db, dir, yaml = seatServer) { rig ->
            val item = rig.make("Seated", type = "seated", role = Role.WORK)
            val context = select("""{"select":"context","itemId":"${item.id}"}""")
            val seat = seatsByName(context.data).getValue("addseat")
            assertEquals(json("""{"add":["repo-architecture"]}"""), seat["skills"])
            assertEquals(json("""{"add":["r1"]}"""), seat["rules"])
            assertEquals(json("""["x"]"""), seatsByName(context.data).getValue("listseat")["skills"], "control: a plain list")
        }

    // ------------------------------------------------------------------ S3 (server lists, no per-root)

    private suspend fun IrClient.rootOrchestrator(rootId: UUID? = null): JsonObject {
        val extra = if (rootId == null) "" else ""","rootId":"$rootId""""
        return select(schema(extra)).data.getValue("orchestrator").jsonObject
    }

    @Test
    fun `S3 with no per-root config the server lists are served as declared by config effective and items_read schema`(): Unit =
        irApp(
            db.db,
            dir,
            yaml = "orchestrator:\n  rules: [a]\n  skills: {add: [s]}\n" + perRootFiller
        ) { rig ->
            val k = CfgKit(rig)
            k.root("R1", r1)
            val server =
                k
                    .call(effectiveOp())
                    .okResult()
                    .getValue("orchestrator")
                    .jsonObject
            assertEquals(json("""["a"]"""), server["rules"], "effective, server set")
            assertEquals(json("""{"add":["s"]}"""), server["skills"], "effective, server set")
            val perRoot =
                k
                    .call(effectiveOp(r1))
                    .okResult()
                    .getValue("orchestrator")
                    .jsonObject
            assertEquals(json("""["a"]"""), perRoot["rules"], "effective, root without a per-root document")
            assertEquals(json("""{"add":["s"]}"""), perRoot["skills"], "effective, root without a per-root document")
            val viaSchema = rootOrchestrator()
            assertEquals(json("""["a"]"""), viaSchema["rules"], "items_read schema")
            assertEquals(json("""{"add":["s"]}"""), viaSchema["skills"], "items_read schema")
        }

    // ------------------------------------------------------------------ S4 (per-root add over a server plain list)

    @Test
    fun `S4 a per-root rules add composes on the server list in both config effective and items_read schema`(): Unit =
        irApp(db.db, dir, yaml = "orchestrator:\n  rules: [a, b]\n" + perRootFiller) { rig ->
            val k = CfgKit(rig)
            val root = k.root("R1", r1)
            k.call(pushOp(r1, "orchestrator:\n  rules: {add: [x, a]}\n" + perRootFiller)).okResult()
            val effective =
                k
                    .call(effectiveOp(r1))
                    .okResult()
                    .getValue("orchestrator")
                    .jsonObject
            assertEquals(json("""["a","b","x"]"""), effective["rules"], "config effective")
            val byRoot = rootOrchestrator(r1)
            assertEquals(json("""["a","b","x"]"""), byRoot["rules"], "items_read schema by rootId")
            val child = rig.make("Child of R1", parent = root)
            val byItem = select(schema(""","itemId":"${child.id}"""")).data.getValue("orchestrator").jsonObject
            assertEquals(json("""["a","b","x"]"""), byItem["rules"], "items_read schema by itemId")
            val server =
                k
                    .call(effectiveOp())
                    .okResult()
                    .getValue("orchestrator")
                    .jsonObject
            assertEquals(json("""["a","b"]"""), server["rules"], "control: the server set is not composed")
        }

    // ------------------------------------------------------------------ S5 (no server list, add over add, plain over plain)

    @Test
    fun `S5 a per-root skills add with no server list is served as an add object`(): Unit =
        irApp(db.db, dir, yaml = perRootFiller) { rig ->
            val k = CfgKit(rig)
            k.root("R1", r1)
            k.call(pushOp(r1, "orchestrator:\n  skills: {add: [x]}\n" + perRootFiller)).okResult()
            val effective =
                k
                    .call(effectiveOp(r1))
                    .okResult()
                    .getValue("orchestrator")
                    .jsonObject
            assertEquals(json("""{"add":["x"]}"""), effective["skills"], "config effective")
            assertFalse("rules" in effective, "no rules declared anywhere: $effective")
            assertEquals(json("""{"add":["x"]}"""), rootOrchestrator(r1)["skills"], "items_read schema")
        }

    @Test
    fun `S5 a per-root add over a server add is served as one add object, server entries first`(): Unit =
        irApp(db.db, dir, yaml = "orchestrator:\n  skills: {add: [a]}\n" + perRootFiller) { rig ->
            val k = CfgKit(rig)
            k.root("R1", r1)
            k.call(pushOp(r1, "orchestrator:\n  skills: {add: [x, a]}\n" + perRootFiller)).okResult()
            val effective =
                k
                    .call(effectiveOp(r1))
                    .okResult()
                    .getValue("orchestrator")
                    .jsonObject
            assertEquals(json("""{"add":["a","x"]}"""), effective["skills"], "config effective")
            assertEquals(json("""{"add":["a","x"]}"""), rootOrchestrator(r1)["skills"], "items_read schema")
        }

    @Test
    fun `S5 a per-root plain list over a server plain list replaces it`(): Unit =
        irApp(db.db, dir, yaml = "orchestrator:\n  skills: [a]\n" + perRootFiller) { rig ->
            val k = CfgKit(rig)
            k.root("R1", r1)
            k.call(pushOp(r1, "orchestrator:\n  skills: [y]\n" + perRootFiller)).okResult()
            val effective =
                k
                    .call(effectiveOp(r1))
                    .okResult()
                    .getValue("orchestrator")
                    .jsonObject
            assertEquals(json("""["y"]"""), effective["skills"], "config effective")
            assertEquals(json("""["y"]"""), rootOrchestrator(r1)["skills"], "items_read schema")
        }

    // ------------------------------------------------------------------ S6, S7 (defective shapes are refused, never served)

    private suspend fun pushError(
        k: CfgKit,
        document: String
    ): JsonObject {
        val err = k.call(pushOp(r1, document)).errorAt()
        assertEquals("config_invalid", err.str("code"), "$err")
        return err
    }

    @Test
    fun `S6 a trait orchestrator add object is refused on push at the field while the plain-list twin is stored`(): Unit =
        irApp(db.db, dir, yaml = perRootFiller) { rig ->
            val k = CfgKit(rig)
            k.root("R1", r1)
            val bad = perRootFiller + "traits:\n  t:\n    notes: []\n    orchestrator:\n      rules: {add: [x]}\n"
            assertTrue(
                pushError(k, bad).violations().any { it.first == "/traits/t/orchestrator/rules" },
                "violations name the trait field"
            )
            val twin = perRootFiller + "traits:\n  t:\n    notes: []\n    orchestrator:\n      rules: [x]\n"
            k.call(pushOp(r1, twin)).okResult()
        }

    @Test
    fun `S7 defective seat objects are refused on push under the seat field and the valid twin is stored`(): Unit =
        irApp(db.db, dir, yaml = perRootFiller) { rig ->
            val k = CfgKit(rig)
            k.root("R1", r1)
            val seatField = "/work_item_schemas/defects/seats/0/rules"

            fun doc(rulesValue: String) =
                "work_item_schemas:\n  defects:\n    seats:\n" +
                    "      - { name: s, phase: work, enters: true, rules: $rulesValue }\n    notes: []\n"
            for (defect in listOf("{add: [a], other: 1}", "{remove: [a]}", "{add: x}", "{}", "{add: [good, \"Bad Key!\"]}")) {
                assertTrue(
                    pushError(k, doc(defect)).violations().any { it.first == seatField || it.first.startsWith("$seatField/") },
                    "$defect is refused under $seatField"
                )
            }
            k.call(pushOp(r1, doc("{add: [good]}"))).okResult()
        }

    // ------------------------------------------------------------------ S8 (features)

    @Test
    fun `S8 the items_read schema features and GET api v1 info list bindingListAdd once, last`(): Unit =
        irApp(db.db, dir, yaml = seatServer) { _ ->
            val fromSchema =
                select(schema(""))
                    .data
                    .getValue("features")
                    .jsonArray
                    .map { it.jsonPrimitive.content }
            assertEquals(1, fromSchema.count { it == "bindingListAdd" }, "$fromSchema")
            assertEquals("bindingListAdd", fromSchema.last(), "$fromSchema")

            val info = get("/info")
            val fromInfo =
                assertNotNull(info.data["features"], "GET /api/v1/info carries features: ${info.raw}")
                    .jsonArray
                    .map { it.jsonPrimitive.content }
            assertEquals(1, fromInfo.count { it == "bindingListAdd" }, "$fromInfo")
            assertEquals("bindingListAdd", fromInfo.last(), "$fromInfo")
            assertEquals(fromSchema, fromInfo, "both surfaces advertise the same list")
        }
}
