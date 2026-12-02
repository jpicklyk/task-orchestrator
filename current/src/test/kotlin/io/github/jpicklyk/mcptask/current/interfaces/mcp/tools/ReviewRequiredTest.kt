package io.github.jpicklyk.mcptask.current.interfaces.mcp.tools

import io.github.jpicklyk.mcptask.current.application.api.ToolExecutionContext
import io.github.jpicklyk.mcptask.current.config.ConfigPushResult
import io.github.jpicklyk.mcptask.current.config.ServerFeatures
import io.github.jpicklyk.mcptask.current.interfaces.api.v1.events.EventLogRig
import io.github.jpicklyk.mcptask.current.interfaces.api.v1.events.orFail
import io.github.jpicklyk.mcptask.current.itemwrite.ItemCreateCommand
import io.github.jpicklyk.mcptask.current.model.item.LifecycleMode
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.model.note.Note
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.schema.WorkItemSchema
import io.github.jpicklyk.mcptask.current.platform.tool.ToolProfile
import io.github.jpicklyk.mcptask.current.test.TestConfigResolver
import io.github.jpicklyk.mcptask.current.test.advanceTool
import io.github.jpicklyk.mcptask.current.test.completeTreeOp
import io.github.jpicklyk.mcptask.current.test.itemsWrite
import io.github.jpicklyk.mcptask.current.test.okResult
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import io.github.jpicklyk.mcptask.current.test.strings
import io.github.jpicklyk.mcptask.current.test.transitionOp
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.extension.RegisterExtension
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Path
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Decision record 0025, "The phase holds the review": an item whose schema has a review phase reaches `terminal` only
 * from `review`. `complete` from `queue` or `work` is `invalid_transition` (`cancel` stays available), and the completion
 * cascade moves an `auto` parent with a review phase into `review`, not `terminal`. Through the production `advance` tool.
 */
class ReviewRequiredTest {
    @RegisterExtension
    val db = SqliteTestDatabase.perMethod()

    @TempDir
    lateinit var dir: Path

    private lateinit var context: ToolExecutionContext

    private val queueNote = NoteSchemaEntry(key = "spec", role = Role.QUEUE, required = true, description = "Spec.")
    private val workNote = NoteSchemaEntry(key = "impl", role = Role.WORK, required = true, description = "Implementation.")
    private val reviewNote = NoteSchemaEntry(key = "verdict", role = Role.REVIEW, required = true, description = "Verdict.")

    private fun schema(
        type: String,
        lifecycle: LifecycleMode,
        review: Boolean
    ) = type to
        WorkItemSchema(type = type, lifecycleMode = lifecycle, notes = listOfNotNull(queueNote, workNote, reviewNote.takeIf { review }))

    @BeforeEach
    fun setUp() {
        val document =
            TestConfigResolver.documentOf(
                mapOf(
                    schema("feature", LifecycleMode.AUTO, review = true),
                    schema("task", LifecycleMode.AUTO, review = false),
                    schema("manual-feature", LifecycleMode.MANUAL, review = true),
                    schema("permanent-feature", LifecycleMode.PERMANENT, review = true),
                    // No review note of its own: a default trait brings one.
                    "traited" to WorkItemSchema(type = "traited", notes = listOf(queueNote, workNote), defaultTraits = listOf("reviewed"))
                ),
                traits = mapOf("reviewed" to listOf(reviewNote))
            )
        context =
            ToolExecutionContext(
                db.repositoryProvider(),
                configResolver = TestConfigResolver.resolver(document),
                unitOfWork = db.unitOfWork()
            )
    }

    // ---------------------------------------------------------------- helpers

    private suspend fun create(
        type: String,
        parent: WorkItem? = null,
        traits: List<String> = emptyList()
    ): WorkItem =
        context.workItemRepository().create(
            WorkItem(title = "$type item", type = type, parentId = parent?.id, depth = parent?.let { it.depth + 1 } ?: 0, traits = traits)
        )

    private suspend fun fill(
        item: WorkItem,
        vararg entries: NoteSchemaEntry
    ) {
        for (e in entries) {
            context.repositoryProvider.noteRepository().upsert(
                Note(itemId = item.id, key = e.key, role = e.role.name.lowercase(), body = "Filled ${e.key}")
            )
        }
    }

    private suspend fun role(item: WorkItem): Role? = context.workItemRepository().getById(item.id)!!.role

    /** The single result element of an `advance` call with one transition. */
    private suspend fun send(
        item: WorkItem,
        trigger: String
    ): JsonObject =
        context
            .advanceTool(transitionOp(item.id, trigger))
            .getValue("data")
            .jsonObject
            .getValue("results")
            .jsonArray
            .single()
            .jsonObject

    private fun JsonObject.ok(): Boolean = getValue("ok").jsonPrimitive.content.toBoolean()

    private fun JsonObject.str(key: String): String = getValue(key).jsonPrimitive.content

    private fun JsonObject.error(): JsonObject = getValue("error").jsonObject

    private fun JsonObject.cascades(): List<JsonObject> = this["cascades"]?.jsonArray?.map { it.jsonObject }.orEmpty()

    /** Moves [item] to work, its queue note filled. */
    private suspend fun toWork(item: WorkItem) {
        fill(item, queueNote)
        assertTrue(send(item, "start").ok(), "start into work")
        assertEquals(Role.WORK, role(item))
    }

    /** Completes a no-review child from work, its notes filled, and returns the result element. */
    private suspend fun finishChild(child: WorkItem): JsonObject {
        fill(child, queueNote, workNote)
        assertTrue(send(child, "start").ok(), "child start")
        val r = send(child, "complete")
        assertTrue(r.ok(), "child complete: $r")
        return r
    }

    private fun assertRefusedComplete(
        r: JsonObject,
        item: WorkItem,
        from: String,
        way: String
    ) {
        assertFalse(r.ok(), "complete must be refused: $r")
        val e = r.error()
        assertEquals("invalid_transition", e.str("code"), "$e")
        val detail = e.getValue("detail").jsonObject
        assertEquals(item.id.toString(), detail.str("itemId"))
        assertEquals(from, detail.str("fromRole"))
        assertEquals("complete", detail.str("trigger"))
        assertEquals(listOf("start", "block", "hold", "cancel"), detail.getValue("allowed").jsonArray.map { it.jsonPrimitive.content })
        val message = e.str("message")
        assertTrue("review phase" in message && way in message && "cancel" in message, "message names the way into review: $message")
    }

    // ---------------------------------------------------------------- user complete

    @Test
    fun `complete from work on an item with a review phase is invalid_transition and the item stays in work`(): Unit =
        runBlocking {
            val item = create("feature")
            toWork(item)
            fill(item, workNote, reviewNote)

            assertRefusedComplete(send(item, "complete"), item, "work", "start it into review")
            assertEquals(Role.WORK, role(item))
        }

    @Test
    fun `complete from queue on an item with a review phase is invalid_transition and names the way through work`(): Unit =
        runBlocking {
            val item = create("feature")
            fill(item, queueNote, workNote, reviewNote)

            assertRefusedComplete(send(item, "complete"), item, "queue", "start it into work, then start it into review")
            assertEquals(Role.QUEUE, role(item))
        }

    @Test
    fun `cancel from work stays available on an item with a review phase`(): Unit =
        runBlocking {
            val item = create("feature")
            toWork(item)

            val r = send(item, "cancel")
            assertTrue(r.ok(), "$r")
            assertEquals("terminal", r.str("newRole"))
            assertEquals(Role.TERMINAL, role(item))
        }

    @Test
    fun `start into review then complete from review reaches terminal`(): Unit =
        runBlocking {
            val item = create("feature")
            toWork(item)
            fill(item, workNote)
            assertEquals("review", send(item, "start").str("newRole"))
            fill(item, reviewNote)

            val r = send(item, "complete")
            assertTrue(r.ok(), "$r")
            assertEquals(Role.TERMINAL, role(item))
        }

    @Test
    fun `an item with no review phase still completes from work`(): Unit =
        runBlocking {
            val item = create("task")
            toWork(item)
            fill(item, workNote)

            val r = send(item, "complete")
            assertTrue(r.ok(), "$r")
            assertEquals("terminal", r.str("newRole"))
        }

    @Test
    fun `manual and permanent lifecycles with a review phase refuse complete from work too`(): Unit =
        runBlocking {
            for (type in listOf("manual-feature", "permanent-feature")) {
                val item = create(type)
                toWork(item)
                fill(item, workNote, reviewNote)

                assertRefusedComplete(send(item, "complete"), item, "work", "start it into review")
                assertEquals(Role.WORK, role(item), type)
            }
        }

    @Test
    fun `the advertised features name terminalFromReview once`() {
        assertEquals(1, ServerFeatures.ADVERTISED.count { it == "terminalFromReview" }, "${ServerFeatures.ADVERTISED}")
    }

    // ---------------------------------------------------------------- the completion cascade

    @Test
    fun `the last child completing moves an auto parent with a review phase from work into review, and the chain stops there`(): Unit =
        runBlocking {
            val grand = create("task")
            toWork(grand)
            val parent = create("feature", grand)
            toWork(parent)
            fill(parent, workNote)
            val child = create("task", parent)

            val r = finishChild(child)

            val c = r.cascades().single()
            assertEquals(
                setOf("itemId", "previousRole", "targetRole", "applied"),
                c.keys,
                "an applied cascade carries no blocked or reason: $c"
            )
            assertEquals(parent.id.toString(), c.str("itemId"))
            assertEquals("work", c.str("previousRole"))
            assertEquals("review", c.str("targetRole"))
            assertEquals(JsonPrimitive(true), c.getValue("applied"))
            assertEquals(Role.REVIEW, role(parent))
            // A `start` into review labels the parent; the terminal `done` label would be wrong for a parent in review.
            assertEquals("in-progress", context.workItemRepository().getById(parent.id)!!.statusLabel)
            // The grandparent is not evaluated: a cascade into review is not a terminal transition.
            assertEquals(Role.WORK, role(grand))
        }

    @Test
    fun `the cascade into review checks the parent's work notes but not its review notes`(): Unit =
        runBlocking {
            val parent = create("feature")
            toWork(parent)
            val child = create("task", parent)

            val r = finishChild(child)

            val c = r.cascades().single()
            assertEquals("review", c.str("targetRole"))
            assertEquals(JsonPrimitive(false), c.getValue("applied"))
            assertEquals("gate", c.str("blocked"))
            assertEquals(listOf("impl"), c.getValue("missing").jsonArray.map { it.jsonObject.str("key") }, "only the work note: $c")
            assertEquals(Role.WORK, role(parent))

            // With the work note filled, starting the parent into review is the way on (no review note needed to enter).
            fill(parent, workNote)
            assertEquals("review", send(parent, "start").str("newRole"))
        }

    @Test
    fun `a queue parent with a review phase lands in review only with its queue and work notes filled`(): Unit =
        runBlocking {
            val parent = create("feature")
            val first = create("task", parent)
            val second = create("task", parent)
            // Complete the children straight from queue, so the parent is never start-cascaded.
            fill(first, queueNote, workNote)
            assertTrue(send(first, "complete").ok())
            assertEquals(Role.QUEUE, role(parent))
            fill(second, queueNote, workNote)

            val blocked = send(second, "complete").cascades().single()
            assertEquals("queue", blocked.str("previousRole"))
            assertEquals("review", blocked.str("targetRole"))
            assertEquals("gate", blocked.str("blocked"))
            assertEquals(
                setOf("spec", "impl"),
                blocked
                    .getValue("missing")
                    .jsonArray
                    .map { it.jsonObject.str("key") }
                    .toSet(),
                "$blocked"
            )
            assertEquals(Role.QUEUE, role(parent))

            // Reopen the second child and complete it again with the parent's queue and work notes filled.
            fill(parent, queueNote, workNote)
            assertTrue(send(second, "reopen").ok())
            fill(second, queueNote, workNote)
            val applied = send(second, "complete").cascades().single { it.str("itemId") == parent.id.toString() }
            assertEquals(JsonPrimitive(true), applied.getValue("applied"), "$applied")
            assertEquals("review", applied.str("targetRole"))
            assertEquals(Role.REVIEW, role(parent))
        }

    @Test
    fun `a cancelled last child moves the parent into review too, without the note gate`(): Unit =
        runBlocking {
            val parent = create("feature")
            toWork(parent)
            val child = create("task", parent)

            val r = send(child, "cancel")
            assertTrue(r.ok(), "$r")

            val c = r.cascades().single()
            assertEquals("review", c.str("targetRole"))
            assertEquals(JsonPrimitive(true), c.getValue("applied"), "a cancel-origin cascade skips the note gate: $c")
            assertEquals(Role.REVIEW, role(parent))
            // The parent can still be cancelled from review.
            assertTrue(send(parent, "cancel").ok())
            assertEquals(Role.TERMINAL, role(parent))
        }

    @Test
    fun `an auto parent with no review phase still cascades to terminal`(): Unit =
        runBlocking {
            val parent = create("task")
            toWork(parent)
            fill(parent, workNote)
            val child = create("task", parent)

            val c = finishChild(child).cascades().single()
            assertEquals("terminal", c.str("targetRole"))
            assertEquals(JsonPrimitive(true), c.getValue("applied"))
            assertEquals(Role.TERMINAL, role(parent))
        }

    @Test
    fun `a manual parent with a review phase is not cascaded`(): Unit =
        runBlocking {
            val parent = create("manual-feature")
            toWork(parent)
            fill(parent, workNote)
            val child = create("task", parent)

            assertNull(finishChild(child)["cascades"], "a manual parent is never cascaded")
            assertEquals(Role.WORK, role(parent))
        }

    @Test
    fun `a parent already in review is still never completed by the cascade`(): Unit =
        runBlocking {
            val parent = create("feature")
            toWork(parent)
            fill(parent, workNote, reviewNote)
            assertEquals("review", send(parent, "start").str("newRole"))
            val child = create("task", parent)

            val c = finishChild(child).cascades().single()
            assertEquals("review", c.str("previousRole"))
            assertEquals("terminal", c.str("targetRole"))
            assertEquals("review-pending", c.str("reason"))
            assertNotNull(c["blocked"])
            assertEquals(Role.REVIEW, role(parent))
        }

    // ---------------------------------------------------------------- where the review phase comes from

    @Test
    fun `a review phase a default trait brings refuses complete from work`(): Unit =
        runBlocking {
            val item = create("traited")
            toWork(item)
            fill(item, workNote, reviewNote)

            assertRefusedComplete(send(item, "complete"), item, "work", "start it into review")
            assertEquals("review", send(item, "start").str("newRole"))
        }

    @Test
    fun `a review phase an item-level trait brings refuses complete from work, and the same type without it completes`(): Unit =
        runBlocking {
            val traited = create("task", traits = listOf("reviewed"))
            toWork(traited)
            fill(traited, workNote, reviewNote)
            assertRefusedComplete(send(traited, "complete"), traited, "work", "start it into review")

            val plain = create("task")
            toWork(plain)
            fill(plain, workNote)
            assertEquals("terminal", send(plain, "complete").str("newRole"))
        }

    @Test
    fun `an item pinned to a schema version with review notes refuses complete from work after the head drops them`(): Unit =
        runBlocking {
            val rig = EventLogRig.build(db.db, dir, PIN_SERVER_YAML)
            val root =
                rig.ctx.itemCommandService
                    .create(ItemCreateCommand(parentId = null, title = "R", type = "test-item"))
                    .orFail()

            suspend fun push(yaml: String) = assertIs<ConfigPushResult.Success>(checkNotNull(rig.ctx.configService).push(root.id, yaml))
            push(PIN_V1)
            val pinned =
                rig.ctx.itemCommandService
                    .create(ItemCreateCommand(parentId = root.id, title = "P", type = "pinned"))
                    .orFail()
            push(PIN_V2)
            val fresh =
                rig.ctx.itemCommandService
                    .create(ItemCreateCommand(parentId = root.id, title = "F", type = "pinned"))
                    .orFail()

            suspend fun move(
                item: WorkItem,
                trigger: String
            ): JsonObject =
                rig.ctx
                    .advanceTool(transitionOp(item.id, trigger))
                    .getValue("data")
                    .jsonObject
                    .getValue("results")
                    .jsonArray
                    .single()
                    .jsonObject
            for (item in listOf(pinned, fresh)) {
                for ((key, role) in listOf("spec" to "queue", "impl" to "work")) {
                    rig.raw.noteRepository().upsert(Note(itemId = item.id, key = key, role = role, body = "Filled $key"))
                }
                assertTrue(move(item, "start").ok(), "start into work")
            }

            assertRefusedComplete(move(pinned, "complete"), pinned, "work", "start it into review")
            // Control: an item pinned to the head, which has no review phase, completes from work.
            assertEquals("terminal", move(fresh, "complete").str("newRole"))
        }

    // ---------------------------------------------------------------- complete_tree

    @Test
    fun `complete_tree runs a child before its parent, so a parent the cascade moved into review completes from review`(): Unit =
        runBlocking {
            val parent = create("feature")
            toWork(parent)
            fill(parent, workNote, reviewNote)
            val child = create("task", parent)
            toWork(child)
            fill(child, workNote)

            // Target order names the parent first; the child still runs first.
            val tree =
                context
                    .itemsWrite(
                        completeTreeOp(
                            "itemIds" to strings(parent.id.toString(), child.id.toString()),
                            "trigger" to JsonPrimitive("complete")
                        ),
                        profile = ToolProfile.ORCHESTRATION
                    ).okResult(0)
            val entries = tree.getValue("items").jsonArray.map { it.jsonObject }
            assertEquals(listOf(child.id.toString(), parent.id.toString()), entries.map { it.str("itemId") }, "$tree")
            val parentEntry = entries.last()
            assertEquals("applied", parentEntry.str("outcome"), "$parentEntry")
            assertEquals("review", parentEntry.str("previousRole"))
            assertEquals("terminal", parentEntry.str("newRole"))
            assertEquals(Role.TERMINAL, role(parent))
        }

    private companion object {
        const val PIN_SERVER_YAML = "work_item_schemas:\n  test-item:\n    notes: []\n"
        const val PIN_V1 =
            "work_item_schemas:\n" +
                "  pinned:\n" +
                "    notes:\n" +
                "      - key: spec\n        role: queue\n        required: true\n" +
                "      - key: impl\n        role: work\n        required: true\n" +
                "      - key: verdict\n        role: review\n        required: true\n"
        const val PIN_V2 =
            "work_item_schemas:\n" +
                "  pinned:\n" +
                "    notes:\n" +
                "      - key: spec\n        role: queue\n        required: true\n" +
                "      - key: impl\n        role: work\n        required: true\n"
    }
}
