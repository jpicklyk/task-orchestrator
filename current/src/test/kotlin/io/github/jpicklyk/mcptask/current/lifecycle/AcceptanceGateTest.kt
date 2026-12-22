package io.github.jpicklyk.mcptask.current.lifecycle

import io.github.jpicklyk.mcptask.current.config.ConfigPushResult
import io.github.jpicklyk.mcptask.current.config.internal.wire.CfgKit
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.model.note.Note
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequest
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestAnswer
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestAnswerers
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestOption
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestSeverity
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestStatus
import io.github.jpicklyk.mcptask.current.model.run.RunSeatLink
import io.github.jpicklyk.mcptask.current.parity.IW_ACTOR
import io.github.jpicklyk.mcptask.current.parity.IwKit
import io.github.jpicklyk.mcptask.current.parity.make
import io.github.jpicklyk.mcptask.current.parity.str
import io.github.jpicklyk.mcptask.current.platform.port.EventRecord
import io.github.jpicklyk.mcptask.current.run.DecisionRaiseCommand
import io.github.jpicklyk.mcptask.current.run.DecisionRaiseResult
import io.github.jpicklyk.mcptask.current.run.RunToolServices
import io.github.jpicklyk.mcptask.current.server.ToolServiceRegistry
import io.github.jpicklyk.mcptask.current.test.EventLogRig
import io.github.jpicklyk.mcptask.current.test.advanceTool
import io.github.jpicklyk.mcptask.current.test.callTool
import io.github.jpicklyk.mcptask.current.test.errorAt
import io.github.jpicklyk.mcptask.current.test.okResult
import io.github.jpicklyk.mcptask.current.test.payload
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import io.github.jpicklyk.mcptask.current.test.str
import io.github.jpicklyk.mcptask.current.test.transitionOp
import io.github.jpicklyk.mcptask.current.test.updateOp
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
import java.time.Instant
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertTrue

/**
 * The acceptance gate (items 878c41a5 and fbcd23e0, decision 0012; record 0021 answer 5): a note entry with
 * `satisfied_by` is filled by an answered decision with its claims, never by a body, and is checked only on a transition
 * into terminal; the item's decisions follow it through cancel, reopen and re-raise, and a gated parent is not completed
 * over open children. Every transition and read goes through the real dispatcher on the SQLite fixture; decisions are
 * seeded in the store.
 */
@Timeout(value = 300, unit = TimeUnit.SECONDS)
class AcceptanceGateTest {
    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod()

    @TempDir
    lateinit var dir: Path

    private val satisfiedBy =
        "satisfied_by: { decision_class: acceptance, options: [accept], conditional_options: [accept-on-green] }"

    private val config =
        """
        work_item_schemas:
          reviewed:
            notes:
              - { key: acceptance, role: review, required: true, guidance: "Point at the decision.", $satisfiedBy }
              - { key: report, role: review, required: true }
          flow:
            notes:
              - { key: acceptance, role: work, required: true, $satisfiedBy }
          work-gated:
            notes:
              - { key: acceptance, role: work, required: true, $satisfiedBy }
              - { key: report, role: review, required: true }
          queue-gated:
            notes:
              - { key: acceptance, role: queue, required: true, $satisfiedBy }
          leaf:
            notes: []
          page:
            lifecycle: none
            notes: []
        traits:
          t-one:
            notes: []
        decision_classes:
          acceptance:
            answerers: director-or-human
        """.trimIndent() + "\n"

    private val claims = "Verify: ./gradlew test green\nFindings: 0 of 0 disposed"

    private inner class Fixture(
        val rig: EventLogRig,
        val root: WorkItem
    ) {
        suspend fun item(
            type: String,
            role: Role,
            parent: WorkItem = root
        ): WorkItem = rig.make("item-$type-${UUID.randomUUID()}", parent = parent, role = role, type = type)

        /** A review item whose other review note is filled and whose gated note has a body. */
        suspend fun reviewItem(): WorkItem {
            val item = item("reviewed", Role.REVIEW)
            body(item, "report", "done")
            body(item, "acceptance", "see the decision")
            return item
        }

        suspend fun body(
            item: WorkItem,
            key: String,
            text: String
        ) {
            rig.raw.noteRepository().upsert(Note(itemId = item.id, key = key, role = "review", body = text))
        }

        suspend fun decision(
            item: WorkItem,
            option: String? = "accept",
            context: String? = claims,
            links: List<RunSeatLink> = listOf(RunSeatLink("commit", "abc1234")),
            answeredAt: Instant = Instant.now().minusSeconds(60),
            decisionClass: String = "acceptance",
            status: DecisionRequestStatus = DecisionRequestStatus.ANSWERED,
            dedupeKey: String = UUID.randomUUID().toString()
        ): DecisionRequest {
            val request =
                DecisionRequest(
                    rootId = root.id,
                    itemId = item.id,
                    decisionClass = decisionClass,
                    answerers = DecisionRequestAnswerers.DIRECTOR_OR_HUMAN,
                    severity = DecisionRequestSeverity.NORMAL,
                    status = status,
                    dedupeKey = dedupeKey,
                    scopeKey = item.id.toString(),
                    question = "Accept?",
                    options = listOf("accept", "accept-on-green", "send-back").map { DecisionRequestOption(it, it) },
                    links = links,
                    context = context,
                    raisedById = "agent",
                    raisedByKind = "external",
                    raisedAt = answeredAt.minusSeconds(60),
                    answer = if (status == DecisionRequestStatus.ANSWERED) answer(option, answeredAt) else null
                )
            return rig.inUnit { rig.provider.decisionRequestStore().create(request) }
        }

        fun answer(
            option: String?,
            at: Instant
        ) = DecisionRequestAnswer(
            option = option,
            answeredById = "user",
            answeredByKind = "user",
            answeredByProof = "none",
            answeredAt = at
        )

        suspend fun settle(decision: DecisionRequest) {
            rig.inUnit {
                rig.provider.decisionRequestStore().update(
                    decision.copy(status = DecisionRequestStatus.ANSWERED, answer = answer("accept", Instant.now())),
                    decision.version
                )
            }
        }

        suspend fun status(decision: DecisionRequest): DecisionRequestStatus =
            checkNotNull(rig.provider.decisionRequestStore().getById(decision.id)).status

        suspend fun role(item: WorkItem): Role? = checkNotNull(rig.raw.workItemRepository().getById(item.id)).role

        /** The single cascade [trigger] on [item] reports. */
        suspend fun cascade(
            item: WorkItem,
            trigger: String
        ): JsonObject =
            this
                .trigger(item, trigger)
                .okResult()
                .getValue("cascades")
                .jsonArray
                .single()
                .jsonObject

        /** Raises the request [decision] seeds, through the decision service the tools use. */
        suspend fun raise(
            item: WorkItem,
            dedupeKey: String
        ): Outcome<DecisionRaiseResult> =
            ToolServiceRegistry(rig.ctx).get(RunToolServices::class).decisionService.raise(
                DecisionRaiseCommand(
                    rootId = root.id,
                    itemId = item.id,
                    decisionClass = "acceptance",
                    question = "Accept?",
                    options = listOf("accept", "accept-on-green", "send-back").map { DecisionRequestOption(it, it) },
                    dedupeKey = dedupeKey,
                    raisedById = "agent",
                    raisedByKind = "external"
                )
            )

        suspend fun write(op: JsonObject) {
            IwKit(rig)
                .call(op, actor = IW_ACTOR)
                .envelope.body
                .okResult()
        }

        suspend fun changeType(
            item: WorkItem,
            type: String
        ) = write(updateOp(item.id, "type" to JsonPrimitive(type)))

        /** The one `item.pinned` row [block] writes for [item]. */
        suspend fun pinRow(
            item: WorkItem,
            block: suspend () -> Unit
        ): EventRecord = rig.written(block).second.single { it.type == "item.pinned" && it.entityId == item.id }

        suspend fun context(item: WorkItem): JsonObject {
            val body =
                rig.ctx.callTool(
                    "items_read",
                    buildJsonObject {
                        put("select", "context")
                        put("itemId", item.id.toString())
                    }
                )
            assertTrue(body["ok"]!!.jsonPrimitive.boolean, "context failed: $body")
            return body["data"]!!.jsonObject
        }

        suspend fun trigger(
            item: WorkItem,
            trigger: String
        ): JsonObject = rig.ctx.advanceTool(transitionOp(item.id, trigger))

        /** Context and advance agree that [item] cannot reach terminal because of the acceptance note (AC 6). */
        suspend fun assertRefused(
            item: WorkItem,
            why: String
        ) {
            val view = context(item)
            val gate = view.getValue("gateStatus").jsonObject
            assertFalse(gate.getValue("canAdvance").jsonPrimitive.boolean, "$why: $view")
            assertEquals(listOf("acceptance"), missing(gate), "$why: $view")
            assertFalse(filled(view, "acceptance"), "$why: $view")
            val error = trigger(item, "start").errorAt(0)
            assertEquals("gate_blocked", error.str("code"), "$why: $error")
            val named =
                error
                    .getValue("detail")
                    .jsonObject
                    .getValue("missing")
                    .jsonArray
            assertEquals(listOf("acceptance"), named.map { it.jsonObject.str("key") }, "$why: $error")
        }

        /** Context and advance agree that [item] can reach terminal (AC 6). */
        suspend fun assertAccepted(
            item: WorkItem,
            why: String
        ) {
            val view = context(item)
            val gate = view.getValue("gateStatus").jsonObject
            assertTrue(gate.getValue("canAdvance").jsonPrimitive.boolean, "$why: $view")
            assertEquals(emptyList(), missing(gate), "$why: $view")
            assertTrue(filled(view, "acceptance"), "$why: $view")
            val result = trigger(item, "start").okResult()
            assertEquals("terminal", result.str("newRole"), "$why: $result")
        }

        private fun missing(gate: JsonObject): List<String> = gate.getValue("missing").jsonArray.map { it.jsonPrimitive.content }

        private fun filled(
            view: JsonObject,
            key: String
        ): Boolean =
            view
                .getValue("schema")
                .jsonArray
                .map { it.jsonObject }
                .single { it.str("key") == key }
                .getValue("filled")
                .jsonPrimitive.boolean

        suspend fun stalledMissing(item: WorkItem): List<String>? {
            val body =
                rig.ctx.callTool(
                    "items_read",
                    buildJsonObject {
                        put("select", "context")
                        put("ancestorId", root.id.toString())
                    }
                )
            assertTrue(body["ok"]!!.jsonPrimitive.boolean, "health failed: $body")
            val data = body["data"]!!.jsonObject
            val active =
                data
                    .getValue("active")
                    .jsonObject
                    .getValue("items")
                    .jsonArray
                    .map { it.jsonObject }
            assertTrue(active.any { item.id.toString().startsWith(it.str("id")) }, "the item is in the view: $body")
            val stalled = data.getValue("stalled").jsonArray.map { it.jsonObject }
            return stalled
                .singleOrNull { item.id.toString().startsWith(it.str("id")) }
                ?.getValue("missing")
                ?.jsonArray
                ?.map { it.jsonPrimitive.content }
        }
    }

    private suspend fun fixture(): Fixture {
        val rig = EventLogRig.build(db.db, dir, config)
        return Fixture(rig, CfgKit(rig).root("R", UUID.fromString("a3000001-0000-4000-8000-000000000003")))
    }

    @Test
    fun `T1 a body does not fill the note and an accepted decision does`(): Unit =
        runBlocking {
            val f = fixture()
            val item = f.reviewItem()

            f.assertRefused(item, "no decision")
            f.decision(item)
            f.assertAccepted(item, "accepted with claims")
        }

    @Test
    fun `T2 an accept without its claims does not fill the note`(): Unit =
        runBlocking {
            val f = fixture()
            val item = f.reviewItem()
            f.decision(item, context = "Verify: green")

            f.assertRefused(item, "no Findings line")
        }

    @Test
    fun `T2 a later send-back overrides an accept`(): Unit =
        runBlocking {
            val f = fixture()
            val item = f.reviewItem()
            f.decision(item, answeredAt = Instant.now().minusSeconds(120))
            f.decision(item, option = "send-back")

            f.assertRefused(item, "latest answer sends back")
        }

    @Test
    fun `T3 an answer given before the item last left terminal does not fill it`(): Unit =
        runBlocking {
            val f = fixture()
            val item = f.reviewItem()
            f.decision(item)
            f.assertAccepted(item, "first acceptance")
            assertEquals("queue", f.trigger(item, "reopen").okResult().str("newRole"))
            assertEquals("work", f.trigger(item, "start").okResult().str("newRole"))
            assertEquals("review", f.trigger(item, "start").okResult().str("newRole"))

            f.assertRefused(item, "answered before the reopen")
            f.decision(item, answeredAt = Instant.now().plusSeconds(5))
            f.assertAccepted(item, "answered after the reopen")
        }

    @Test
    fun `T4 a conditional option waits for every pending decision in the subtree`(): Unit =
        runBlocking {
            val f = fixture()
            val item = f.reviewItem()
            val child = f.item("leaf", Role.TERMINAL, parent = item)
            f.decision(item, option = "accept-on-green")
            val onChild = f.decision(child, decisionClass = "question", status = DecisionRequestStatus.OPEN)

            f.assertRefused(item, "a decision is open on a child")
            f.settle(onChild)
            val onItem = f.decision(item, decisionClass = "question", status = DecisionRequestStatus.OPEN)
            f.assertRefused(item, "a decision is open on the item")
            f.settle(onItem)
            f.assertAccepted(item, "nothing pending")
        }

    @Test
    fun `T5 no other phase gate checks the note`(): Unit =
        runBlocking {
            val f = fixture()
            // The unfilled entry is a work-role one: an ordinary note would block this move.
            val gatedAtWork = f.item("work-gated", Role.WORK)
            assertEquals("review", f.trigger(gatedAtWork, "start").okResult().str("newRole"))

            val queued = f.item("queue-gated", Role.QUEUE)
            assertEquals("work", f.trigger(queued, "start").okResult().str("newRole"))
            f.assertRefused(queued, "a queue entry is checked on the way into terminal")
        }

    @Test
    fun `T6 without a review phase a conditional accept saying so fills the note`(): Unit =
        runBlocking {
            val f = fixture()
            val noReview = "Verify: ./gradlew test green\nFindings: no review phase"
            val accepted = f.item("flow", Role.WORK)
            f.decision(accepted, option = "accept-on-green", context = noReview)
            f.assertAccepted(accepted, "nothing pending")

            val waiting = f.item("flow", Role.WORK)
            val child = f.item("leaf", Role.TERMINAL, parent = waiting)
            f.decision(waiting, option = "accept-on-green", context = noReview)
            f.decision(child, decisionClass = "question", status = DecisionRequestStatus.OPEN)
            f.assertRefused(waiting, "a child decision is pending")
        }

    @Test
    fun `T7 the health view and a transition into review report the gated note`(): Unit =
        runBlocking {
            val f = fixture()
            val item = f.item("reviewed", Role.WORK)
            val entered = f.trigger(item, "start").okResult()
            assertEquals("acceptance", entered.str("guidanceKey"), "$entered")
            f.body(item, "report", "done")

            assertEquals(listOf("acceptance"), f.stalledMissing(item))
            f.decision(item)
            assertEquals(null, f.stalledMissing(item))
        }

    @Test
    fun `T8 a terminal cascade and a complete are gated too`(): Unit =
        runBlocking {
            val f = fixture()
            val parent = f.item("flow", Role.WORK)
            f.body(parent, "acceptance", "see the decision")
            val child = f.item("leaf", Role.WORK, parent = parent)
            val suppressed =
                f
                    .trigger(child, "complete")
                    .okResult()
                    .getValue("cascades")
                    .jsonArray
                    .single()
                    .jsonObject
            assertEquals("gate", suppressed.str("blocked"), "$suppressed")
            val named = suppressed.getValue("missing").jsonArray.map { it.jsonObject.str("key") }
            assertEquals(listOf("acceptance"), named, "$suppressed")

            val accepted = f.item("flow", Role.WORK)
            val lastChild = f.item("leaf", Role.WORK, parent = accepted)
            f.decision(accepted)
            val applied =
                f
                    .trigger(lastChild, "complete")
                    .okResult()
                    .getValue("cascades")
                    .jsonArray
                    .single()
                    .jsonObject
            assertTrue(applied.getValue("applied").jsonPrimitive.boolean, "$applied")

            val alone = f.item("flow", Role.WORK)
            f.body(alone, "acceptance", "see the decision")
            assertEquals("gate_blocked", f.trigger(alone, "complete").errorAt(0).str("code"))
            f.decision(alone)
            assertEquals("terminal", f.trigger(alone, "complete").okResult().str("newRole"))
        }

    @Test
    fun `T9 an answer given before a type change flipped the item out of terminal does not fill it`(): Unit =
        runBlocking {
            val f = fixture()
            f.item("leaf", Role.WORK) // keeps the root open, so the flip back is allowed
            val item = f.reviewItem()
            f.decision(item)
            f.assertAccepted(item, "first acceptance")
            f.changeType(item, "page")
            f.changeType(item, "reviewed")
            assertEquals("work", f.trigger(item, "start").okResult().str("newRole"))
            assertEquals("review", f.trigger(item, "start").okResult().str("newRole"))

            f.assertRefused(item, "answered before the flip")
            f.decision(item, answeredAt = Instant.now().plusSeconds(5))
            f.assertAccepted(item, "answered after the flip back")
        }

    @Test
    fun `T10 a repin flip records its roles and stales the answer and a trait change records none`(): Unit =
        runBlocking {
            val f = fixture()
            f.item("leaf", Role.WORK) // keeps the root open, so the flip back is allowed
            val item = f.reviewItem()
            f.decision(item)
            f.assertAccepted(item, "first acceptance")
            val none = "work_item_schemas:\n  reviewed:\n    lifecycle: none\n    notes: []\n"
            assertIs<ConfigPushResult.Success>(checkNotNull(f.rig.ctx.configService).push(f.root.id, none))

            val repin =
                buildJsonObject {
                    put("op", "repin")
                    put("id", item.id.toString())
                }
            val out = f.pinRow(item) { f.write(repin) }
            assertEquals("repin", out.str("reason"), out.data)
            assertEquals("terminal", out.str("fromRole"), out.data)
            assertEquals("none", out.str("toRole"), out.data)

            val back = f.pinRow(item) { f.changeType(item, "flow") }
            assertEquals("none", back.str("fromRole"), back.data)
            assertEquals("queue", back.str("toRole"), back.data)
            assertEquals("work", f.trigger(item, "start").okResult().str("newRole"))
            f.assertRefused(item, "answered before the repin flip")
            f.decision(item, answeredAt = Instant.now().plusSeconds(5))
            f.assertAccepted(item, "answered after the flip back")

            val traited = f.item("flow", Role.WORK)
            val traits = JsonArray(listOf(JsonPrimitive("t-one")))
            val plain = f.pinRow(traited) { f.write(updateOp(traited.id, "traits" to traits)) }
            assertEquals("trait_change", plain.str("reason"), plain.data)
            assertFalse("fromRole" in plain.payload(), plain.data)
            assertFalse("toRole" in plain.payload(), plain.data)
        }

    @Test
    fun `T11 a cascade reopen makes an earlier answer stale`(): Unit =
        runBlocking {
            val f = fixture()
            f.item("leaf", Role.WORK) // keeps the root open, so no cascade reaches it
            val parent = f.item("flow", Role.WORK)
            val child = f.item("leaf", Role.WORK, parent = parent)
            f.decision(parent)
            assertTrue(
                f
                    .cascade(child, "complete")
                    .getValue("applied")
                    .jsonPrimitive.boolean
            )

            assertTrue(
                f
                    .cascade(child, "reopen")
                    .getValue("applied")
                    .jsonPrimitive.boolean
            )
            assertEquals(Role.WORK, f.role(parent))
            assertEquals("work", f.trigger(child, "start").okResult().str("newRole"))
            val suppressed = f.cascade(child, "complete")
            assertEquals("gate", suppressed.str("blocked"), "$suppressed")
            val refused = f.trigger(parent, "complete").errorAt(0)
            assertEquals("gate_blocked", refused.str("code"), "$refused")

            f.decision(parent, answeredAt = Instant.now().plusSeconds(5))
            assertEquals("terminal", f.trigger(parent, "complete").okResult().str("newRole"))
        }

    @Test
    fun `C1 cancel withdraws the item's pending acceptance decisions and nothing else`(): Unit =
        runBlocking {
            val f = fixture()
            val item = f.item("flow", Role.WORK)
            val other = f.item("flow", Role.WORK)
            val open = f.decision(item, status = DecisionRequestStatus.OPEN)
            val acknowledged = f.decision(item, status = DecisionRequestStatus.ACKNOWLEDGED)
            val question = f.decision(item, decisionClass = "question", status = DecisionRequestStatus.OPEN)
            val elsewhere = f.decision(other, status = DecisionRequestStatus.OPEN)
            val answered = f.decision(item)

            val events = f.rig.written { f.trigger(item, "cancel").okResult() }.second

            assertEquals(DecisionRequestStatus.WITHDRAWN, f.status(open))
            assertEquals(DecisionRequestStatus.WITHDRAWN, f.status(acknowledged))
            assertEquals(DecisionRequestStatus.OPEN, f.status(question))
            assertEquals(DecisionRequestStatus.OPEN, f.status(elsewhere))
            assertEquals(DecisionRequestStatus.ANSWERED, f.status(answered))
            assertEquals(
                setOf(open.id, acknowledged.id),
                events.filter { it.type == "decision.withdrawn" }.map { it.entityId }.toSet()
            )
        }

    @Test
    fun `C2 reopen leaves the item's pending decisions`(): Unit =
        runBlocking {
            val f = fixture()
            f.item("leaf", Role.WORK) // keeps the root open
            val item = f.item("flow", Role.WORK)
            f.trigger(item, "cancel").okResult()
            val open = f.decision(item, status = DecisionRequestStatus.OPEN)

            f.trigger(item, "reopen").okResult()

            assertEquals(DecisionRequestStatus.OPEN, f.status(open))
        }

    @Test
    fun `C3 cancel of an ungated item changes no decision`(): Unit =
        runBlocking {
            val f = fixture()
            val item = f.item("leaf", Role.WORK)
            val open = f.decision(item, status = DecisionRequestStatus.OPEN)

            f.trigger(item, "cancel").okResult()

            assertEquals(DecisionRequestStatus.OPEN, f.status(open))
        }

    @Test
    fun `C4 cancelling the last child still checks the parent's acceptance note`(): Unit =
        runBlocking {
            val f = fixture()
            f.item("leaf", Role.WORK) // keeps the root open, so no cascade reaches it
            val gated = f.item("flow", Role.WORK)
            f.body(gated, "acceptance", "see the decision")
            val suppressed = f.cascade(f.item("leaf", Role.WORK, parent = gated), "cancel")
            assertEquals("gate", suppressed.str("blocked"), "$suppressed")
            val named = suppressed.getValue("missing").jsonArray.map { it.jsonObject.str("key") }
            assertEquals(listOf("acceptance"), named, "$suppressed")
            assertEquals(Role.WORK, f.role(gated))

            val ungated = f.item("leaf", Role.WORK)
            val applied = f.cascade(f.item("leaf", Role.WORK, parent = ungated), "cancel")
            assertTrue(applied.getValue("applied").jsonPrimitive.boolean, "$applied")
            assertEquals(Role.TERMINAL, f.role(ungated))
        }

    @Test
    fun `C5 an accepted parent closes when its last child is cancelled`(): Unit =
        runBlocking {
            val f = fixture()
            f.item("leaf", Role.WORK) // keeps the root open, so no cascade reaches it
            val accepted = f.item("flow", Role.WORK)
            f.decision(accepted)
            val applied = f.cascade(f.item("leaf", Role.WORK, parent = accepted), "cancel")
            assertTrue(applied.getValue("applied").jsonPrimitive.boolean, "$applied")

            // The cancelled child's acceptance request is withdrawn before the parent's conditional accept is judged.
            val conditional = f.item("flow", Role.WORK)
            val child = f.item("flow", Role.WORK, parent = conditional)
            f.decision(conditional, option = "accept-on-green")
            f.decision(child, status = DecisionRequestStatus.OPEN)
            val closed = f.cascade(child, "cancel")
            assertTrue(closed.getValue("applied").jsonPrimitive.boolean, "$closed")
        }

    @Test
    fun `C6 complete on a gated parent with an open child is refused`(): Unit =
        runBlocking {
            val f = fixture()
            f.item("leaf", Role.WORK) // keeps the root open, so no cascade reaches it
            val parent = f.item("flow", Role.WORK)
            val child = f.item("leaf", Role.WORK, parent = parent)
            val refused = f.trigger(parent, "complete").errorAt(0)
            assertEquals("gate_blocked", refused.str("code"), "$refused")
            val violations =
                refused
                    .getValue("detail")
                    .jsonObject
                    .getValue("violations")
                    .jsonArray
            assertEquals(listOf("open-children"), violations.map { it.jsonObject.str("gate") }, "$refused")

            f.trigger(child, "complete").okResult()
            f.decision(parent)
            assertEquals("terminal", f.trigger(parent, "complete").okResult().str("newRole"))

            val ungated = f.item("leaf", Role.WORK)
            f.item("leaf", Role.WORK, parent = ungated)
            assertEquals("terminal", f.trigger(ungated, "complete").okResult().str("newRole"))

            val cancelled = f.item("flow", Role.WORK)
            f.item("leaf", Role.WORK, parent = cancelled)
            assertEquals("terminal", f.trigger(cancelled, "cancel").okResult().str("newRole"))
        }

    @Test
    fun `C6 start into terminal on a gated parent with an open child is refused`(): Unit =
        runBlocking {
            val f = fixture()
            f.item("leaf", Role.WORK) // keeps the root open, so no cascade reaches it
            for (parent in listOf(f.item("flow", Role.WORK), f.reviewItem())) {
                f.decision(parent)
                val child = f.item("leaf", Role.WORK, parent = parent)

                val refused = f.trigger(parent, "start").errorAt(0)
                assertEquals("gate_blocked", refused.str("code"), "$refused")
                val violations =
                    refused
                        .getValue("detail")
                        .jsonObject
                        .getValue("violations")
                        .jsonArray
                assertEquals(listOf("open-children"), violations.map { it.jsonObject.str("gate") }, "$refused")
                val gate = f.context(parent).getValue("gateStatus").jsonObject
                assertEquals("false", gate.str("canAdvance"), "context agrees with advance: $gate")
                assertEquals("open_children", gate.str("blockedBy"), "$gate")

                f.trigger(child, "cancel").okResult()
                // the cascade closes the accepted work parent; one in review waits for its own start
                if (parent.role == Role.REVIEW) {
                    assertEquals("terminal", f.trigger(parent, "start").okResult().str("newRole"))
                }
                val after = f.context(parent).getValue("item").jsonObject
                assertEquals("terminal", after.str("role"), "$after")
            }

            val ungated = f.item("leaf", Role.WORK)
            f.item("leaf", Role.WORK, parent = ungated)
            assertEquals("terminal", f.trigger(ungated, "start").okResult().str("newRole"))
        }

    @Test
    fun `C6 an open child does not hold a gated parent's start into review`(): Unit =
        runBlocking {
            val f = fixture()
            val parent = f.item("reviewed", Role.WORK)
            f.item("leaf", Role.WORK, parent = parent)
            assertEquals("review", f.trigger(parent, "start").okResult().str("newRole"))
        }

    @Test
    fun `C7 a raise that matches an answer from before the item last left terminal is refused`(): Unit =
        runBlocking {
            val f = fixture()
            f.item("leaf", Role.WORK) // keeps the root open
            val item = f.item("flow", Role.WORK)
            f.decision(item, dedupeKey = "accept-1")
            assertTrue(assertIs<Outcome.Ok<DecisionRaiseResult>>(f.raise(item, "accept-1")).value.existing, "never terminal")

            f.trigger(item, "complete").okResult()
            f.trigger(item, "reopen").okResult()

            val refused = assertIs<Outcome.Err>(f.raise(item, "accept-1"))
            assertEquals(ErrorCode.IDEMPOTENCY_MISMATCH, refused.error.code)
            val fresh = assertIs<Outcome.Ok<DecisionRaiseResult>>(f.raise(item, "accept-2")).value
            assertFalse(fresh.existing)

            f.trigger(item, "start").okResult()
            f.trigger(item, "complete").errorAt(0)
            f.decision(item, status = DecisionRequestStatus.OPEN, dedupeKey = "pending")
            assertTrue(assertIs<Outcome.Ok<DecisionRaiseResult>>(f.raise(item, "pending")).value.existing, "pending is reused")
        }
}
