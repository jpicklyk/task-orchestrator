package io.github.jpicklyk.mcptask.current.run.internal.wire

import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.parity.ParityToken
import io.github.jpicklyk.mcptask.current.platform.call.ApiCapability
import io.github.jpicklyk.mcptask.current.platform.call.PrincipalKind
import io.github.jpicklyk.mcptask.current.platform.calltelemetry.CallLogRecord
import io.github.jpicklyk.mcptask.current.telemetry.internal.sqlite.SqliteCallLogStore
import io.github.jpicklyk.mcptask.current.telemetry.internal.wire.CallLogWriter
import io.github.jpicklyk.mcptask.current.test.SettableClock
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import io.github.jpicklyk.mcptask.current.test.testReqId
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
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
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.hours

/**
 * Tests for run caps (attempts per seat and active seats) and the removed token and cost budgets, driven through the real MCP
 * adapter and the production dispatcher over the real composition and SQLite (the `SeatWorld` rig), plus the call-log writer for
 * the observed-token counter. Originally the R27 scenarios S1 to S15 of the frozen test-plan; 4.0.1 (item e74ff75e) removed token
 * and cost budgets, heartbeat usage and the answer `amount`; 5.0 removed the 4.0.0 `run-budget` decision state the S5, S6, S11
 * and S14 scenarios were seeded with, so S6, S11 and S14 now run on an attempt-cap pause and S5 (`extend`) is gone.
 *
 * Oracles (never read from a run): task-scope R27 as amended by 4.0.1. The writer only adds `response_tokens_est` into
 * `runs.observed_tokens`, never pauses and never raises a decision (the figure enforces nothing); the (cap+1)th assign is refused
 * `run_paused`, pauses the run for `attempts` and raises `attempt-cap` (dedupe `attempts:<runId>:<itemId>:<seat>:<attempt>`); `allow_one`
 * and `skip_item` effects; `stop` closes the run `budget_exhausted` with the full close cascade; `run_at_capacity{runId, active, max}`
 * beyond `maxActiveSeats`, the coordinator not counted. A removed request field is `unknown_parameter` (`/budget/tokens`, `/budget/costUsd`,
 * `/amount`), and the run view shows `usage {observedTokens}` and no token or cost budget.
 *
 * Negative-assertion fixture conditions: every "not paused / not refused" assertion is paired with the same call crossing the single
 * input it turns on (one more attempt, one more seat); every refusal asserts the code and its detail.
 *
 * Domain invariants satisfied by construction: runs are opened through the tool itself with items that are children of the root;
 * every pause is the server's own attempt-cap pause.
 *
 * Forbidden-construct declaration: none. No assumeTrue, no @Disabled, no swallowed assertions.
 */
@Timeout(value = 1_800, unit = TimeUnit.SECONDS)
class RunsBudgetsCapsTest {
    private val clock = SettableClock(Instant.parse("2026-10-10T12:00:00Z"))

    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod(clock = clock)

    @TempDir
    lateinit var dir: Path

    private fun world(
        config: String = SEAT_WORLD_CONFIG,
        block: suspend (SeatWorld) -> Unit
    ) = runBlocking {
        val w = SeatWorld.create(db.db, dir, clock, config)
        try {
            block(w)
        } finally {
            w.shutdown()
        }
    }

    private val director =
        ParityToken("budget-dir", setOf(ApiCapability.RUNS, ApiCapability.READ, ApiCapability.DECIDE), kind = PrincipalKind.HUMAN)

    /** The opener principal of `SeatWorld.orch` with the decide capability, so its coordinator token is presented by its holder. */
    private val orchDecide =
        ParityToken(
            "seat-orch",
            setOf(ApiCapability.RUNS, ApiCapability.READ, ApiCapability.ADVANCE, ApiCapability.DECIDE)
        )

    // ------------------------------------------------------------------ helpers

    private suspend fun open(
        w: SeatWorld,
        budget: String
    ): Opened = w.open(extra = ""","budget":$budget""")

    private suspend fun seatUp(
        w: SeatWorld,
        run: Opened,
        item: WorkItem,
        seat: String = "builder"
    ): Assigned {
        val assigned = w.assignOk(run, item, seat)
        assertTrue(w.claim(item, assigned.token).ok(), "the seat claims its item")
        return assigned
    }

    private suspend fun remove(
        w: SeatWorld,
        run: Opened,
        item: WorkItem,
        extra: String = ""
    ): Reply =
        w.ops(
            "runs_write",
            """{"op":"update","runId":"${run.runId}","removeItems":["${item.id}"]$extra}""",
            token = run.coordinatorToken
        )

    private suspend fun view(
        w: SeatWorld,
        run: Opened
    ): Reply = w.select("get", ""","runId":"${run.runId}"""").also { assertTrue(it.ok(), it.toString()) }

    private suspend fun status(
        w: SeatWorld,
        run: Opened
    ): String? = view(w, run).find("status")

    private fun decisions(
        w: SeatWorld,
        run: Opened
    ): List<Map<String, Any?>> =
        w.rows("SELECT * FROM decision_requests WHERE run_id = ? ORDER BY raised_at, dedupe_key", UUID.fromString(run.runId))

    private fun optionKeys(row: Map<String, Any?>): List<String> =
        Json.parseToJsonElement(row["options"] as String).jsonArray.map {
            it.jsonObject
                .getValue("key")
                .jsonPrimitive.content
        }

    private suspend fun answer(
        w: SeatWorld,
        decisionId: String,
        option: String,
        extra: String = "",
        token: String? = null,
        by: ParityToken = director
    ): Reply =
        w.director(
            "decisions_write",
            "{" + (if (token != null) """"seatToken":"$token",""" else "") +
                """"ops":[{"op":"answer","decisionId":"$decisionId","option":"$option"$extra}]}""",
            by
        )

    /**
     * A run seated on [w]'s `m1` (the seat claims it) and then paused on the attempt cap by a second assign of the same seat, which
     * is refused and leaves the first seat active. Returns the run, the active seat and the decision id.
     */
    private suspend fun seatedThenCapped(w: SeatWorld): Triple<Opened, Assigned, String> {
        val run = open(w, """{"attemptsPerSeat":1}""")
        val seat = seatUp(w, run, w.m1)
        val refused = w.assign(run, w.m1, "builder").reply
        assertEquals("run_paused", refused.code(), "fixture: the second attempt over a cap of 1 pauses the run: $refused")
        assertEquals("attempts", view(w, run).find("pauseReason"), "fixture: on the attempts reason")
        return Triple(run, seat, assertNotNull(refused.find("pauseDecisionId", refused.error())))
    }

    /** A run paused on the attempt cap: returns the run and the decision id the refusal names. */
    private suspend fun attemptsPaused(
        w: SeatWorld,
        cap: Int = 1
    ): Pair<Opened, String> {
        val run = open(w, """{"attemptsPerSeat":$cap}""")
        repeat(cap) { w.assignOk(run, w.m1, "builder") }
        val refused = w.assign(run, w.m1, "builder").reply
        assertEquals("run_paused", refused.code(), refused.toString())
        return run to assertNotNull(refused.find("pauseDecisionId", refused.error()))
    }

    private suspend fun eventTypesAfter(
        w: SeatWorld,
        mark: Long
    ): List<String> = w.rig.rowsAfter(mark).map { it.type }

    private fun writerFor(w: SeatWorld): CallLogWriter =
        CallLogWriter(
            w.rig.composition.unitOfWork,
            SqliteCallLogStore(w.database.databaseManager),
            flushInterval = 1.hours,
            runStore = w.rig.raw.runStore()
        )

    private var reqCounter = 0

    private fun record(
        runId: String?,
        est: Long?
    ): CallLogRecord =
        CallLogRecord(
            reqId = testReqId(reqCounter++),
            at = Instant.parse("2026-10-10T12:00:00Z"),
            runId = runId?.let(UUID::fromString),
            surface = CallLogRecord.SURFACE_MCP,
            tool = "advance",
            outcome = CallLogRecord.OUTCOME_OK,
            latencyMs = 1,
            responseTokensEst = est
        )

    private suspend fun transition(
        w: SeatWorld,
        item: WorkItem,
        trigger: String,
        token: String?,
        by: ParityToken = w.orch
    ): Reply = w.ops("advance", """{"op":"transition","itemId":"${item.id}","trigger":"$trigger"}""", token = token, by = by)

    // ------------------------------------------------------------------ S1 the removed fields

    @Test
    fun `S1 a removed budget field is unknown_parameter on open and update, and the answer amount is unknown_parameter`(): Unit =
        world { w ->
            for ((field, value) in listOf("tokens" to "100", "costUsd" to "1.5")) {
                val open =
                    w.ops("runs_write", """{"op":"open","rootId":"${w.root.id}","items":[${w.ids(w.m1)}],"budget":{"$field":$value}}""")
                assertEquals("unknown_parameter", open.code(), "open with $field: $open")
                assertTrue(open.parameters().any { it.endsWith("/budget/$field") }, "parameters: ${open.parameters()} in $open")
            }
            assertEquals(0, w.rows("SELECT id FROM runs").size, "a refused open stores nothing")

            val run = open(w, """{"attemptsPerSeat":3}""")
            val update =
                w.ops(
                    "runs_write",
                    """{"op":"update","runId":"${run.runId}","budget":{"tokens":50}}""",
                    token = run.coordinatorToken
                )
            assertEquals("unknown_parameter", update.code(), update.toString())
            assertTrue(update.parameters().any { it.endsWith("/budget/tokens") }, update.toString())

            assertTrue(w.close(run, "cancelled", run.coordinatorToken).ok(), "the members are free again")
            val (_, decisionId) = attemptsPaused(w)
            val amount = answer(w, decisionId, "allow_one", extra = ""","amount":50""")
            assertEquals("unknown_parameter", amount.code(), amount.toString())
            assertTrue(amount.parameters().any { it.endsWith("/amount") }, amount.toString())
            assertTrue(answer(w, decisionId, "allow_one").ok(), "control: the same answer without amount works")
        }

    @Test
    fun `S1 the run view shows usage observedTokens only and no token, cost or reported member`(): Unit =
        world { w ->
            val run = open(w, """{"attemptsPerSeat":3,"maxActiveSeats":2}""")
            val v = view(w, run)

            assertEquals("0", v.find("observedTokens"))
            assertEquals("3", v.find("attemptsPerSeat"))
            for (gone in listOf("tokens", "costUsd", "reportedTokens", "reportedCostUsd")) {
                assertNull(v.findElement(gone), "no $gone member in the run view: $v")
            }
            val seats = w.seats(run)
            assertTrue(seats.ok(), seats.toString())
            assertNull(seats.findElement("usage"), "no usage member on a seat row: $seats")
        }

    // ------------------------------------------------------------------ S2 the writer adds observed tokens and never checks

    @Test
    fun `S2 the call-log writer adds response_tokens_est per run into observed tokens and does not touch the run`(): Unit =
        world { w ->
            val run = open(w, """{"attemptsPerSeat":5}""")
            val versionBefore = view(w, run).find("version")
            val marker = w.rig.maxSeq()
            val writer = writerFor(w)
            writer.submit(record(run.runId, 10))
            writer.submit(record(run.runId, 20))
            writer.submit(record(run.runId, 30))
            writer.submit(record(null, 99))
            assertEquals(4, writer.flushNow(), "all four rows are written")

            val after = view(w, run)
            assertEquals("60", after.find("observedTokens"), "10 + 20 + 30; the row without a run id adds nothing (test-plan S2)")
            assertEquals("open", after.find("status"), "the observed figure enforces nothing")
            assertEquals(versionBefore, after.find("version"), "the counter write does not bump the run version")
            assertEquals(0, decisions(w, run).size, "no decision is raised by the writer")
            assertEquals(emptyList(), eventTypesAfter(w, marker).filter { it.startsWith("run.") || it.startsWith("decision.") })
        }

    @Test
    fun `S2 probe rows for a closed run are added and rows for an unknown run are ignored without failing the batch`(): Unit =
        world { w ->
            val closed = w.open(members = listOf(w.e), rootItem = w.root2)
            assertTrue(w.close(closed, "cancelled", closed.coordinatorToken).ok())
            val live = w.open()
            val writer = writerFor(w)
            writer.submit(record(closed.runId, 7))
            writer.submit(record(UUID.randomUUID().toString(), 500))
            writer.submit(record(live.runId, 3))
            writer.flushNow()

            assertEquals("7", view(w, closed).find("observedTokens"), "a closed run still counts")
            assertEquals("3", view(w, live).find("observedTokens"), "the other rows of the batch are not lost")
            assertEquals(0L, writer.failed, "an unknown run id does not fail the batch")
        }

    @Test
    fun `S2 observed tokens far over any figure pause nothing, not even on the next seat-token write`(): Unit =
        world { w ->
            val run = open(w, """{"attemptsPerSeat":5}""")
            val seat = seatUp(w, run, w.m1)
            val writer = writerFor(w)
            writer.submit(record(run.runId, 1_000_000))
            writer.flushNow()

            val beat = w.heartbeat(w.m1, seat.token)

            assertTrue(beat.ok(), beat.toString())
            assertNull(beat.findElement("paused"), "no pause member: $beat")
            assertEquals("open", status(w, run))
            assertEquals(0, decisions(w, run).size)
        }

    // ------------------------------------------------------------------ S6 stop closes

    @Test
    fun `S6 the director's stop of an attempt-cap decision closes the run budget_exhausted with the full cascade`(): Unit =
        world { w ->
            val (run, _, decisionId) = seatedThenCapped(w)
            val held = w.claim(w.m1, null, by = w.other)
            assertEquals("claim_held", held.code(), "control: before the stop the seat's claim holds the item: $held")
            val mark = w.rig.maxSeq()

            val reply = answer(w, decisionId, "stop")

            assertTrue(reply.ok(), reply.toString())
            val v = view(w, run)
            assertEquals("closed", v.find("status"))
            assertEquals("budget_exhausted", v.find("terminalReason"))
            val seats = w.seatsOfRun(run.runId)
            assertTrue(
                seats.isNotEmpty() && seats.all { it["status"] == "ended" && it["outcome"] == "run_closed" },
                "every seat ends run_closed: $seats"
            )
            assertTrue(w.claim(w.m1, null, by = w.other).ok(), "the assignee's claim is cleared, so another principal can take the item")
            assertTrue("run.ended" in eventTypesAfter(w, mark), "run.ended is recorded")
        }

    // ------------------------------------------------------------------ S7 / S8 attempt cap

    @Test
    fun `S7 the assign past attemptsPerSeat is refused run_paused and pauses the run on an attempt-cap decision`(): Unit =
        world { w ->
            val run = open(w, """{"attemptsPerSeat":2}""")
            assertEquals(1, w.assignOk(run, w.m1, "builder").attempt)
            assertEquals(2, w.assignOk(run, w.m1, "builder").attempt)
            val rowsBefore = w.seatsOfRun(run.runId).size
            val mark = w.rig.maxSeq()

            val refused = w.assign(run, w.m1, "builder").reply

            assertEquals("run_paused", refused.code(), refused.toString())
            val err = refused.error()
            assertEquals(run.runId, refused.find("runId", err))
            assertEquals("attempts", refused.find("pauseReason", err))
            val d = decisions(w, run).single()
            assertEquals(w.uuidOf(d["id"]).toString(), refused.find("pauseDecisionId", err))
            assertEquals("attempt-cap", d["class"])
            assertEquals("attempts:${run.runId}:${w.m1.id}:builder:3", d["dedupe_key"])
            assertEquals(listOf("allow_one", "skip_item", "stop"), optionKeys(d))
            val v = view(w, run)
            assertEquals("paused", v.find("status"), "the pause is committed although the assign failed")
            assertEquals("attempts", v.find("pauseReason"))
            assertEquals(rowsBefore, w.seatsOfRun(run.runId).size, "no third attempt row")
            val types = eventTypesAfter(w, mark)
            assertTrue("run.paused" in types && "decision.raised" in types, "pause and decision events committed: $types")
        }

    @Test
    fun `S8 allow_one gives that seat one more attempt and resumes, then the next assign is refused with a new decision`(): Unit =
        world { w ->
            val run = open(w, """{"attemptsPerSeat":2}""")
            w.assignOk(run, w.m1, "builder")
            w.assignOk(run, w.m1, "builder")
            assertEquals("run_paused", w.assign(run, w.m1, "builder").reply.code())
            val first = decisions(w, run).single()

            val reply = answer(w, w.uuidOf(first["id"]).toString(), "allow_one")

            assertTrue(reply.ok(), reply.toString())
            assertEquals("open", status(w, run))
            val third = w.assign(run, w.m1, "builder")
            assertTrue(third.reply.ok(), "the allowed third attempt is issued: ${third.reply}")
            assertEquals(3, third.attempt)
            val fourth = w.assign(run, w.m1, "builder")
            assertEquals("run_paused", fourth.reply.code(), "the allowance was for one attempt: ${fourth.reply}")
            val rows = decisions(w, run)
            assertEquals(2, rows.size, "a new decision is raised for the next refusal")
            assertTrue(rows.any { it["dedupe_key"] == "attempts:${run.runId}:${w.m1.id}:builder:4" }, "the new key names attempt 4: $rows")
        }

    @Test
    fun `S8 skip_item removes the item from the run and resumes it`(): Unit =
        world { w ->
            val run = open(w, """{"attemptsPerSeat":1}""")
            w.assignOk(run, w.m1, "builder")
            assertEquals("run_paused", w.assign(run, w.m1, "builder").reply.code())
            val decision = decisions(w, run).single()
            val membersBefore = w.rows("SELECT * FROM run_items WHERE run_id = ?", UUID.fromString(run.runId)).size

            val reply = answer(w, w.uuidOf(decision["id"]).toString(), "skip_item")

            assertTrue(reply.ok(), reply.toString())
            assertEquals("open", status(w, run))
            val members = w.rows("SELECT * FROM run_items WHERE run_id = ?", UUID.fromString(run.runId))
            assertEquals(membersBefore - 1, members.size, "one member removed")
            assertTrue(members.none { w.uuidOf(it["item_id"]) == w.m1.id }, "the skipped item is no longer a member")
        }

    @Test
    fun `S8 skip_item ends the skipped item's seat, so its slot is free and only the other seats stay active`(): Unit =
        world { w ->
            val run = open(w, """{"attemptsPerSeat":1,"maxActiveSeats":2}""")
            val skipped = seatUp(w, run, w.m1)
            val other = seatUp(w, run, w.m2, "implementer")
            val capped = w.assign(run, w.m1, "builder").reply
            assertEquals("run_paused", capped.code(), capped.toString())
            val decisionId = assertNotNull(capped.find("pauseDecisionId", capped.error()))
            val mark = w.rig.maxSeq()

            assertTrue(answer(w, decisionId, "skip_item").ok())

            assertEquals("abandoned", w.seatById(assertNotNull(skipped.assignmentId))["outcome"])
            assertNull(w.itemRow(w.m1)["claimed_by"], "the ended seat's claim is released")
            assertEquals(1, eventTypesAfter(w, mark).count { it == "seat.ended" }, "one seat ended: ${eventTypesAfter(w, mark)}")
            assertTrue(w.heartbeat(w.m2, other.token).ok(), "the other item's seat still holds its claim")
            val next = w.assign(run, w.m3, "implementer")
            assertTrue(next.reply.ok(), "the freed slot takes a seat: ${next.reply}")
        }

    @Test
    fun `removeItems ends the removed item's seat before run updated, releases its claim, kills its token and frees the slot`(): Unit =
        world { w ->
            val run = open(w, """{"maxActiveSeats":2}""")
            val removed = seatUp(w, run, w.m1)
            val other = seatUp(w, run, w.m2, "implementer")
            val mark = w.rig.maxSeq()

            val reply = remove(w, run, w.m1)

            assertTrue(reply.ok(), reply.toString())
            assertEquals("abandoned", w.seatById(assertNotNull(removed.assignmentId))["outcome"])
            assertNull(w.itemRow(w.m1)["claimed_by"], "the ended seat's claim is released")
            assertEquals(
                listOf("seat.ended", "run.updated"),
                eventTypesAfter(w, mark).filter { it == "seat.ended" || it.startsWith("run.") }
            )
            assertEquals("unauthenticated", w.endSeat(removed.token).code(), "the ended seat's token is refused")
            assertTrue(w.heartbeat(w.m2, other.token).ok(), "the other item's seat still holds its claim")
            assertTrue(w.assign(run, w.m3, "implementer").reply.ok(), "the run token still works and the slot is free")
        }

    @Test
    fun `a run whose only active seat was on a removed item closes completed`(): Unit =
        world { w ->
            val run = w.open()
            w.assignOk(run, w.m1, "builder")
            assertFalse(w.close(run, "completed", run.coordinatorToken).ok(), "control: an active seat refuses completed")

            assertTrue(remove(w, run, w.m1).ok())

            val closed = w.close(run, "completed", run.coordinatorToken)
            assertTrue(closed.ok(), closed.toString())
        }

    @Test
    fun `removing an item with no active seat ends no seat`(): Unit =
        world { w ->
            val run = w.open()
            assertTrue(w.endSeat(w.assignOk(run, w.m1, "builder").token).ok())
            val mark = w.rig.maxSeq()

            assertTrue(remove(w, run, w.m1).ok())
            assertTrue(remove(w, run, w.m2).ok())

            assertEquals(listOf("run.updated", "run.updated"), eventTypesAfter(w, mark))
        }

    @Test
    fun `a refused update ends no seat`(): Unit =
        world { w ->
            val run = w.open()
            val seat = seatUp(w, run, w.m1)

            val refused = remove(w, run, w.m1, extra = ""","expectedVersion":99""")

            assertEquals("version_conflict", refused.code(), refused.toString())
            assertTrue(w.heartbeat(w.m1, seat.token).ok(), "the seat is still active and holds its claim")
        }

    // ------------------------------------------------------------------ S9 active-seat cap

    @Test
    fun `S9 an assign beyond maxActiveSeats is run_at_capacity with no pause, decision or row, and works after a seat ends`(): Unit =
        world { w ->
            val run = open(w, """{"maxActiveSeats":2}""")
            val a = seatUp(w, run, w.m1)
            w.assignOk(run, w.m2, "implementer")
            val rowsBefore = w.seatsOfRun(run.runId).size

            val refused = w.assign(run, w.m3, "implementer").reply

            assertEquals("run_at_capacity", refused.code(), refused.toString())
            val err = refused.error()
            assertEquals(run.runId, refused.find("runId", err))
            assertEquals("2", refused.find("active", err), "two member seats active; the coordinator is not counted (D6)")
            assertEquals("2", refused.find("max", err))
            assertEquals("open", status(w, run), "no pause")
            assertEquals(0, decisions(w, run).size, "no decision")
            assertEquals(rowsBefore, w.seatsOfRun(run.runId).size, "no row")

            assertTrue(w.endSeat(a.token).ok())
            val retry = w.assign(run, w.m3, "implementer")
            assertTrue(retry.reply.ok(), "after a seat ends the same assign succeeds: ${retry.reply}")
        }

    @Test
    fun `S9 probe superseding an active seat at capacity is allowed`(): Unit =
        world { w ->
            val run = open(w, """{"maxActiveSeats":1}""")
            w.assignOk(run, w.m1, "builder")
            val again = w.assign(run, w.m1, "builder")
            assertTrue(again.reply.ok(), "a supersede does not add an active seat: ${again.reply}")
            assertEquals(2, again.attempt)
        }

    @Test
    fun `S9 probe the attempt cap wins over the capacity when one assign breaks both`(): Unit =
        world { w ->
            val run = open(w, """{"attemptsPerSeat":1,"maxActiveSeats":1}""")
            val first = w.assignOk(run, w.m1, "builder")
            assertTrue(w.endSeat(first.token).ok())
            w.assignOk(run, w.m2, "implementer")

            val refused = w.assign(run, w.m1, "builder")

            assertEquals("run_paused", refused.reply.code(), "cap wins (frozen test-plan probe): ${refused.reply}")
            assertEquals("paused", status(w, run))
        }

    // ------------------------------------------------------------------ S10 while paused

    @Test
    @Suppress("ktlint:standard:max-line-length")
    fun `S10 while paused for a limit assign, a seat-token start and update are run_paused and a manual resume is invalid_run_state`(): Unit =
        world { w ->
            val run = open(w, """{"attemptsPerSeat":1}""")
            seatUp(w, run, w.m1)
            val b = seatUp(w, run, w.m2, "implementer")
            val capped = w.assign(run, w.m1, "builder").reply
            assertEquals("run_paused", capped.code(), capped.toString())
            val decisionId = assertNotNull(capped.find("pauseDecisionId", capped.error()))

            val assign = w.assign(run, w.m3, "implementer").reply
            assertEquals("run_paused", assign.code(), assign.toString())
            assertEquals(decisionId, assign.find("pauseDecisionId", assign.error()))
            assertEquals("attempts", assign.find("pauseReason", assign.error()))

            val start = transition(w, w.m2, "start", b.token)
            assertEquals("run_paused", start.code(), "a seat-token start is refused: $start")
            assertEquals(decisionId, start.find("pauseDecisionId", start.error()))

            val update = w.ops("runs_write", """{"op":"update","runId":"${run.runId}","hints":{"k":"v"}}""", token = run.coordinatorToken)
            assertEquals("run_paused", update.code(), update.toString())

            val resume = w.director("runs_write", """{"ops":[{"op":"resume","runId":"${run.runId}"}]}""", director)
            assertEquals("invalid_run_state", resume.code(), resume.toString())
            assertTrue("close" in resume.toString(), "the allowed transitions name close: $resume")
            assertEquals("paused", status(w, run), "still paused")

            // probe: a human start (no seat token) on the same paused run is allowed
            val human = transition(w, w.m3, "start", null, by = w.human)
            assertTrue(human.ok(), "a start without a seat token is not refused: $human")
        }

    // ------------------------------------------------------------------ S11 answer permissions

    @Test
    fun `S11 an answer under a seat token is forbidden principal_kind, and the director's answer is accepted`(): Unit =
        world { w ->
            val (run, decisionId) = attemptsPaused(w)

            val coordinator = answer(w, decisionId, "allow_one", token = run.coordinatorToken, by = orchDecide)
            assertEquals("forbidden", coordinator.code(), coordinator.toString())
            assertEquals("principal_kind", coordinator.find("scope", coordinator.error()), coordinator.toString())
            assertEquals("paused", status(w, run), "the coordinator cannot lift its own cap")
            assertEquals("open", decisions(w, run).single()["status"], "a rejected answer leaves the decision open")

            val good = answer(w, decisionId, "allow_one")
            assertTrue(good.ok(), "control: the director's answer is accepted: $good")
            assertEquals("open", status(w, run))
        }

    @Test
    fun `S11 probe answering the same decision twice is decision_closed`(): Unit =
        world { w ->
            val (run, decisionId) = attemptsPaused(w)
            assertTrue(answer(w, decisionId, "allow_one").ok())

            val second = answer(w, decisionId, "stop")

            assertEquals("decision_closed", second.code(), second.toString())
            assertEquals("open", status(w, run), "the second answer changed nothing")
        }

    // ------------------------------------------------------------------ S12 ceilings (open may only lower)

    @Test
    fun `S12 open above a configured attempt ceiling is invalid_request on the budget field`(): Unit =
        world(config = SEAT_WORLD_CONFIG + "\nruns:\n  budgets:\n    attempts_per_seat: 3\n") { w ->
            val over =
                w.ops("runs_write", """{"op":"open","rootId":"${w.root.id}","items":[${w.ids(w.m1)}],"budget":{"attemptsPerSeat":4}}""")
            assertEquals("invalid_request", over.code(), over.toString())
            assertTrue(over.pointers().any { it.endsWith("/budget/attemptsPerSeat") }, "pointer names /budget/attemptsPerSeat: $over")

            val run = open(w, """{"attemptsPerSeat":3}""")
            assertEquals("3", view(w, run).find("attemptsPerSeat"), "the ceiling itself is accepted")
        }

    // ------------------------------------------------------------------ S14 while paused

    @Test
    fun `S14 while paused the seat's other writes continue and no write raises a second decision or pause`(): Unit =
        world { w ->
            val run = open(w, """{"attemptsPerSeat":1}""")
            val seat = seatUp(w, run, w.m1)
            assertTrue(
                transition(w, w.m3, "start", run.coordinatorToken).ok(),
                "the coordinator starts a second item while the run is open"
            )
            val capped = w.assign(run, w.m1, "builder").reply
            assertEquals("run_paused", capped.code(), "fixture: the second attempt pauses the run: $capped")
            val decisionId = assertNotNull(capped.find("pauseDecisionId", capped.error()))
            val mark = w.rig.maxSeq()

            val again = w.heartbeat(w.m1, seat.token)
            assertTrue(again.ok(), "a heartbeat continues: $again")
            assertNull(again.findElement("paused"), "and carries no pause member: $again")
            assertTrue(w.noteUpsert(w.m1, "build-notes", seat.token).ok(), "a note write continues")
            val complete = transition(w, w.m3, "complete", run.coordinatorToken)
            assertTrue(complete.ok(), "a complete continues: $complete")
            assertTrue(w.endSeat(seat.token).ok(), "end_seat continues")

            assertEquals(1, decisions(w, run).size, "still the one attempt-cap decision $decisionId")
            assertEquals(0, eventTypesAfter(w, mark).count { it == "run.paused" }, "no run.paused is recorded")
            assertEquals("paused", status(w, run))
        }
}
