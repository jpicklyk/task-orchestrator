package io.github.jpicklyk.mcptask.current.report.internal.app

import io.github.jpicklyk.mcptask.current.model.item.BlockedReason
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequest
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestAnswerers
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestSeverity
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestStatus
import io.github.jpicklyk.mcptask.current.model.run.DecisionWaitingOn
import io.github.jpicklyk.mcptask.current.model.run.Run
import io.github.jpicklyk.mcptask.current.model.run.RunPauseReason
import io.github.jpicklyk.mcptask.current.model.run.RunStatus
import io.github.jpicklyk.mcptask.current.report.internal.wire.boardJson
import io.github.jpicklyk.mcptask.current.run.RunFrontierCounts
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.api.Test
import java.time.Instant
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull

/**
 * The pure `report board` assembler and its wire form. Oracle: the edge contract of the plan (`scope`, `runs`,
 * `decisions`, `blocked`, `attention`; the ten closed kinds in wire order; at most 20 runs and 10 ids per kind with true
 * counts; decision ids full, item and run ids short) and the attention predicates.
 */
class BoardAssemblerTest {
    private val now: Instant = Instant.parse("2026-10-13T12:00:00Z")
    private val root: UUID = id("a1a1a1a1")

    private fun id(
        prefix: String,
        n: Int = 1
    ): UUID = UUID.fromString(prefix + "-0000-4000-8000-" + n.toString().padStart(12, '0'))

    private fun run(
        n: Int,
        status: RunStatus = RunStatus.OPEN,
        openedAt: Instant = now.minusSeconds(n * 60L),
        seenAt: Instant? = null,
        pauseReason: RunPauseReason? = if (status == RunStatus.PAUSED) RunPauseReason.MANUAL else null,
        label: String? = null
    ): Run =
        Run(
            id = id("f6000000", n),
            rootId = root,
            label = label,
            title = "SECRET run title",
            status = status,
            pauseReason = pauseReason,
            openedAt = openedAt,
            orchestratorSeenAt = seenAt,
            stallAfterSeconds = 600
        )

    private fun decision(
        n: Int,
        waitingOn: DecisionWaitingOn? = null,
        expiresAt: Instant? = null,
        status: DecisionRequestStatus = DecisionRequestStatus.OPEN,
        runId: UUID? = null
    ): DecisionRequest =
        DecisionRequest(
            id = id("d0000000", n),
            rootId = root,
            runId = runId,
            decisionClass = "question",
            answerers = DecisionRequestAnswerers.ANY_ACTOR,
            severity = DecisionRequestSeverity.NORMAL,
            status = status,
            dedupeKey = "k$n",
            scopeKey = DecisionRequest.SCOPE_ROOT,
            question = "SECRET question?",
            options = emptyList(),
            raisedById = "api:t",
            raisedByKind = "service",
            raisedAt = now.minusSeconds(900),
            expiresAt = expiresAt,
            waitingOn = waitingOn
        )

    private fun blockedItem(
        n: Int,
        reason: BlockedReason?,
        ref: UUID? = null
    ): WorkItem {
        val itemId = id("b0000000", n)
        return WorkItem(
            id = itemId,
            title = "SECRET item title",
            role = Role.BLOCKED,
            blockedReason = reason,
            blockedRef = ref,
            rootId = itemId
        )
    }

    private fun frontier(stalled: List<UUID> = emptyList()): RunFrontierCounts =
        RunFrontierCounts(
            counts = mapOf(Role.QUEUE to 2, Role.WORK to 1, Role.REVIEW to 0, Role.BLOCKED to 0, Role.TERMINAL to 4),
            ready = 2,
            inFlight = 3,
            waiting = 1,
            stalledSeatItems = stalled
        )

    private fun parts(
        rootId: UUID? = null,
        runs: List<Run> = emptyList(),
        frontiers: Map<UUID, RunFrontierCounts?> = emptyMap(),
        pending: List<DecisionRequest> = emptyList(),
        blocked: List<WorkItem> = emptyList(),
        referenced: List<DecisionRequest> = emptyList()
    ): BoardParts = BoardParts(rootId, now, runs, frontiers, pending, blocked, blocked.size, referenced)

    private fun BoardReport.entry(kind: BoardAttentionKind): BoardAttention? = attention.firstOrNull { it.kind == kind }

    private fun JsonObject.obj(name: String): JsonObject = getValue(name).jsonObject

    private fun JsonObject.arr(name: String): JsonArray = getValue(name).jsonArray

    private fun JsonObject.str(name: String): String = getValue(name).jsonPrimitive.content

    @Test
    fun `B1 an empty board has zero counts, no run and no attention`() {
        val report = BoardAssembler.assemble(parts())

        assertEquals(0, report.runsTotal)
        assertEquals(emptyList(), report.runs)
        assertEquals(BoardDecisions(0, 0, 0, 0, 0), report.decisions)
        assertEquals(BoardBlocked(0, emptyMap()), report.blocked)
        assertEquals(emptyList(), report.attention)
        assertEquals(
            """{"scope":{},"runs":{"total":0,"items":[]},""" +
                """"decisions":{"pending":0,"unrouted":0,"waitingOnDirector":0,"waitingOnUser":0,"overdue":0},""" +
                """"blocked":{"total":0,"byReason":{}},"attention":[]}""",
            boardJson(report).toString()
        )
    }

    @Test
    fun `B2 more than ten decisions keep the true count and list the first ten full ids`() {
        val pending = (1..12).map { decision(it) }

        val report = BoardAssembler.assemble(parts(pending = pending))

        val entry =
            boardJson(report)
                .arr("attention")
                .single()
                .jsonObject
        assertEquals("decision_unrouted", entry.str("kind"))
        assertEquals("12", entry.str("count"))
        assertEquals(pending.take(10).map { it.id.toString() }, entry.arr("ids").map { it.jsonPrimitive.content })
    }

    @Test
    fun `B3 an overdue unrouted decision is in both kinds and the routed ones in their own`() {
        val overdue = decision(1, expiresAt = now)
        val director = decision(2, waitingOn = DecisionWaitingOn.DIRECTOR, expiresAt = now.plusMillis(1))
        val user = decision(3, waitingOn = DecisionWaitingOn.USER, status = DecisionRequestStatus.ACKNOWLEDGED)

        val report = BoardAssembler.assemble(parts(pending = listOf(overdue, director, user)))

        assertEquals(BoardDecisions(pending = 3, unrouted = 1, waitingOnDirector = 1, waitingOnUser = 1, overdue = 1), report.decisions)
        assertEquals(listOf(overdue.id), report.entry(BoardAttentionKind.DECISION_UNROUTED)?.ids)
        assertEquals(listOf(overdue.id), report.entry(BoardAttentionKind.DECISION_OVERDUE)?.ids)
        assertEquals(listOf(director.id), report.entry(BoardAttentionKind.DECISION_WAITING_DIRECTOR)?.ids)
        assertEquals(listOf(user.id), report.entry(BoardAttentionKind.DECISION_WAITING_USER)?.ids)
    }

    @Test
    fun `B4 the newest twenty runs are listed while paused and silent kinds cover every run`() {
        // run n opened n minutes ago, so 1 is the newest and 21..25 fall outside the list
        val runs =
            (1..25).map { n ->
                when (n) {
                    23 -> run(n, status = RunStatus.PAUSED, seenAt = now.minusSeconds(9_000))
                    24 -> run(n, seenAt = now.minusSeconds(601))
                    25 -> run(n, seenAt = now.minusSeconds(600))
                    else -> run(n)
                }
            }

        val report = BoardAssembler.assemble(parts(runs = runs.shuffled(kotlin.random.Random(7))))

        assertEquals(25, report.runsTotal)
        assertEquals((1..20).map { id("f6000000", it) }, report.runs.map { it.runId })
        assertEquals(listOf(id("f6000000", 23)), report.entry(BoardAttentionKind.RUN_PAUSED)?.ids)
        // strictly longer than the threshold: run 24 is silent, run 25 is not; a paused run is never silent
        assertEquals(listOf(id("f6000000", 24)), report.entry(BoardAttentionKind.ORCHESTRATOR_SILENT)?.ids)
    }

    @Test
    fun `B5 a dependency block is only counted and a legacy block with no reason is manual`() {
        val pendingRef = decision(1)
        val answeredRef = id("d0000000", 2)
        val blocked =
            listOf(
                blockedItem(1, BlockedReason.DEPENDENCY),
                blockedItem(2, null),
                blockedItem(3, BlockedReason.MANUAL),
                blockedItem(4, BlockedReason.RESOURCE),
                blockedItem(5, BlockedReason.AWAITING_DECISION, pendingRef.id),
                blockedItem(6, BlockedReason.AWAITING_DECISION, answeredRef)
            )

        val report = BoardAssembler.assemble(parts(blocked = blocked, referenced = listOf(pendingRef)))

        assertEquals(6, report.blocked.total)
        assertEquals(
            listOf("awaiting_decision" to 2, "dependency" to 1, "manual" to 2, "resource" to 1),
            report.blocked.byReason.map { it.key to it.value }
        )
        assertEquals(listOf(blocked[1].id, blocked[2].id), report.entry(BoardAttentionKind.BLOCKED_MANUAL)?.ids)
        assertEquals(listOf(blocked[3].id), report.entry(BoardAttentionKind.BLOCKED_RESOURCE)?.ids)
        assertEquals(listOf(blocked[5].id), report.entry(BoardAttentionKind.RESUMABLE)?.ids)
        assertFalse(report.attention.any { blocked[0].id in it.ids }, "a dependency block is no attention kind")
    }

    @Test
    fun `B6 a run without frontier counts omits the five members it would feed`() {
        val tracked = run(1)
        val untracked = run(2)

        val report =
            BoardAssembler.assemble(
                parts(runs = listOf(tracked, untracked), frontiers = mapOf(tracked.id to frontier(), untracked.id to null))
            )

        val items = boardJson(report).obj("runs").arr("items").map { it.jsonObject }
        assertEquals(
            listOf("runId", "status", "counts", "ready", "inFlight", "waiting", "silentSeats", "orchestratorSilent", "decisionsOpen"),
            items[0].keys.toList()
        )
        assertEquals(listOf("runId", "status", "orchestratorSilent", "decisionsOpen"), items[1].keys.toList())
        assertEquals("""{"queue":2,"work":1,"terminal":4}""", items[0].obj("counts").toString())
        assertNull(report.runs[1].frontier)
    }

    @Test
    fun `B7 the wire has the declared member order, ids only and no title or question`() {
        val paused = run(1, status = RunStatus.PAUSED, label = "wave")

        val report =
            BoardAssembler.assemble(
                parts(
                    rootId = root,
                    runs = listOf(paused),
                    frontiers = mapOf(paused.id to frontier()),
                    pending = listOf(decision(1, runId = paused.id), decision(2)),
                    blocked = listOf(blockedItem(1, BlockedReason.MANUAL))
                )
            )
        val json = boardJson(report)

        assertEquals(listOf("scope", "runs", "decisions", "blocked", "attention"), json.keys.toList())
        assertEquals("""{"rootId":"a1a1a1a1"}""", json.obj("scope").toString())
        val item =
            json
                .obj("runs")
                .arr("items")
                .single()
                .jsonObject
        assertEquals(
            listOf("runId", "status", "pauseReason", "label", "counts"),
            item.keys.toList().take(5)
        )
        assertEquals("f6000000", item.str("runId"))
        assertEquals("manual", item.str("pauseReason"))
        assertEquals("wave", item.str("label"))
        assertEquals("1", item.str("decisionsOpen"))
        val text = json.toString()
        assertFalse("SECRET" in text, "no title or question text: $text")
        assertFalse("\"title\"" in text)
    }

    @Test
    fun `B8 all ten kinds come in the contract order with full decision ids and short other ids`() {
        val silentSeatItem = id("c0000000", 1)
        val pausedRun = run(1, status = RunStatus.PAUSED)
        val silentRun = run(2, seenAt = now.minusSeconds(9_000))
        val pending =
            listOf(
                decision(1, expiresAt = now.minusSeconds(1)),
                decision(2, waitingOn = DecisionWaitingOn.USER),
                decision(3, waitingOn = DecisionWaitingOn.DIRECTOR)
            )
        val blocked =
            listOf(
                blockedItem(1, BlockedReason.AWAITING_DECISION, id("d0000000", 99)),
                blockedItem(2, BlockedReason.MANUAL),
                blockedItem(3, BlockedReason.RESOURCE)
            )

        val report =
            BoardAssembler.assemble(
                parts(
                    runs = listOf(pausedRun, silentRun),
                    // one item with two silent seats is one entry of seat_silent
                    frontiers =
                        mapOf(
                            pausedRun.id to frontier(listOf(silentSeatItem, silentSeatItem)),
                            silentRun.id to frontier()
                        ),
                    pending = pending,
                    blocked = blocked
                )
            )
        val attention = boardJson(report).arr("attention").map { it.jsonObject }

        assertEquals(
            listOf(
                "decision_unrouted",
                "decision_waiting_user",
                "decision_waiting_director",
                "decision_overdue",
                "resumable",
                "run_paused",
                "orchestrator_silent",
                "seat_silent",
                "blocked_manual",
                "blocked_resource"
            ),
            attention.map { it.str("kind") }
        )
        for (entry in attention) {
            assertEquals(listOf("kind", "count", "ids"), entry.keys.toList())
            val decisionKind = entry.str("kind").startsWith("decision_")
            val lengths = entry.arr("ids").map { it.jsonPrimitive.content.length }.toSet()
            assertEquals(setOf(if (decisionKind) 36 else 8), lengths, entry.str("kind"))
        }
        assertEquals("1", attention.single { it.str("kind") == "seat_silent" }.str("count"))
        assertEquals(
            2,
            report.runs[0]
                .frontier
                ?.stalledSeatItems
                ?.size,
            "silentSeats still counts both seats",
        )
    }
}
