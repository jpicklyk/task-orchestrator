package io.github.jpicklyk.mcptask.current.itemwrite.internal.wire

import io.github.jpicklyk.mcptask.current.parity.IW_CONFIG
import io.github.jpicklyk.mcptask.current.parity.IwKit
import io.github.jpicklyk.mcptask.current.parity.detail
import io.github.jpicklyk.mcptask.current.parity.jstr
import io.github.jpicklyk.mcptask.current.parity.make
import io.github.jpicklyk.mcptask.current.test.EventLogRig
import io.github.jpicklyk.mcptask.current.test.TEST_ITEM_TYPE
import io.github.jpicklyk.mcptask.current.test.createOp
import io.github.jpicklyk.mcptask.current.test.deleteOp
import io.github.jpicklyk.mcptask.current.test.errorAt
import io.github.jpicklyk.mcptask.current.test.okId
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import kotlinx.coroutines.runBlocking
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
import kotlin.test.assertNotNull
import kotlin.test.assertNull

/**
 * `items_write` `create` with an `id`: a root recorded elsewhere (a config's `project.rootId` on a new database) is recreated
 * under that id. Only a root create takes one, only as a full UUID; an id an item holds is `duplicate`, and an id the event
 * log shows an item was created under before is refused, so a deleted root's history never joins a new one. Every refusal
 * writes nothing, paired with a control through the same call shape that does write.
 */
@Timeout(value = 180, unit = TimeUnit.SECONDS)
class CreateRootWithIdTest {
    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod()

    @TempDir
    lateinit var dir: Path

    private val chosen = UUID.fromString("ce064d2c-7c03-4eac-ae7d-89a14c2ba273")

    private fun kit() = IwKit(EventLogRig.build(db.db, dir, IW_CONFIG))

    private fun rootWithId(
        title: String,
        id: String
    ): JsonObject = createOp(title, null, TEST_ITEM_TYPE, "id" to jstr(id))

    private fun JsonObject.fieldReason(): Pair<String, String> {
        val field =
            errorAt()
                .detail()
                .getValue("fields")
                .jsonArray[0]
                .jsonObject
        return field.getValue("field").jsonPrimitive.content to field.getValue("reason").jsonPrimitive.content
    }

    @Test
    fun `a root create with a full UUID stores the root under that id as its own root`(): Unit =
        runBlocking {
            val k = kit()
            val body = k.call(rootWithId("Recreated", chosen.toString())).envelope.body
            assertEquals(chosen, body.okId())
            val row = assertNotNull(k.item(chosen))
            assertEquals(chosen, row.rootId, "a root is its own root")
            assertEquals(0, row.depth)
            assertNull(row.parentId)
            assertEquals("Recreated", row.title)
        }

    @Test
    fun `an upper-case UUID names the same id`(): Unit =
        runBlocking {
            val k = kit()
            assertEquals(
                chosen,
                k
                    .call(rootWithId("Upper", chosen.toString().uppercase()))
                    .envelope.body
                    .okId()
            )
        }

    @Test
    fun `id with a parentId is invalid_request on id and writes nothing`(): Unit =
        runBlocking {
            val k = kit()
            val parent = k.make("Parent")
            val before = k.snapshot()
            val body = k.call(createOp("Child", parent.id, TEST_ITEM_TYPE, "id" to jstr(chosen.toString()))).envelope.body
            assertEquals(
                "invalid_request",
                body
                    .errorAt()
                    .getValue("code")
                    .jsonPrimitive.content
            )
            assertEquals("/ops/0/id" to "only a root create takes id; omit parentId", body.fieldReason())
            assertEquals(before, k.snapshot())
            assertNull(k.item(chosen))

            // control: the same child create without id writes
            assertEquals(
                parent.id,
                assertNotNull(
                    k.item(
                        k
                            .call(createOp("Child", parent.id))
                            .envelope.body
                            .okId()
                    )
                ).parentId
            )
        }

    @Test
    fun `a hex prefix is not a full UUID on create`(): Unit =
        runBlocking {
            val k = kit()
            val before = k.snapshot()
            val body = k.call(rootWithId("Short", "ce064d2c")).envelope.body
            assertEquals(
                "invalid_request",
                body
                    .errorAt()
                    .getValue("code")
                    .jsonPrimitive.content
            )
            assertEquals("/ops/0/id" to "must be a full UUID on create", body.fieldReason())
            assertEquals(before, k.snapshot())
        }

    @Test
    fun `an id an item already holds is duplicate naming that item`(): Unit =
        runBlocking {
            val k = kit()
            val root = k.make("Existing", id = chosen)
            val child = k.make("Child", root)
            val before = k.snapshot()
            for (taken in listOf(chosen, child.id)) {
                val error =
                    k
                        .call(rootWithId("Again", taken.toString()))
                        .envelope.body
                        .errorAt()
                assertEquals("duplicate", error.getValue("code").jsonPrimitive.content)
                assertEquals(
                    "item",
                    error
                        .detail()
                        .getValue("kind")
                        .jsonPrimitive.content
                )
                assertEquals(
                    taken.toString(),
                    error
                        .detail()
                        .getValue("existingId")
                        .jsonPrimitive.content
                )
            }
            assertEquals(before, k.snapshot(), "no duplicate create wrote a row")
        }

    @Test
    fun `an id a deleted item held on this server is refused, a never-used id is not`(): Unit =
        runBlocking {
            val k = kit()
            k.make("Gone", id = chosen)
            k
                .call(deleteOp(chosen))
                .envelope.body
                .okId()
            assertNull(k.item(chosen))
            val before = k.snapshot()
            val body = k.call(rootWithId("Reborn", chosen.toString())).envelope.body
            assertEquals(
                "invalid_request",
                body
                    .errorAt()
                    .getValue("code")
                    .jsonPrimitive.content
            )
            assertEquals("/ops/0/id" to "was used by an item this server deleted; an id is never reused", body.fieldReason())
            assertEquals(before, k.snapshot())
            assertNull(k.item(chosen))

            // control: a fresh id on the same server is accepted
            val fresh = UUID.fromString("ce064d2c-7c03-4eac-ae7d-89a14c2ba274")
            assertEquals(
                fresh,
                k
                    .call(rootWithId("Fresh", fresh.toString()))
                    .envelope.body
                    .okId()
            )
        }
}
