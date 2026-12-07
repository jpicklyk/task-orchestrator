package io.github.jpicklyk.mcptask.current.report.internal.app

import io.github.jpicklyk.mcptask.current.infrastructure.sqlite.repository.P7Raw
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.ErrorDetail
import io.github.jpicklyk.mcptask.current.model.error.ForbiddenScope
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.model.run.RunStatus
import io.github.jpicklyk.mcptask.current.platform.call.CallContext
import io.github.jpicklyk.mcptask.current.platform.port.AccessScope
import io.github.jpicklyk.mcptask.current.platform.support.IdRef
import io.github.jpicklyk.mcptask.current.run.internal.app.RunFrontierQueries
import io.github.jpicklyk.mcptask.current.test.SettableClock
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.extension.RegisterExtension
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNotNull

/**
 * `ReportService.board` over the real SQLite database and the real stores, on [RunWorld]: runs Q and Q2 on root R, their
 * seats, decisions and blocked items. Oracle: the attention predicates of the plan and `runs_read frontier`.
 *
 * Hand sums on top of the [RunWorld] description: pending decisions dA dA2 dB dC d8 d11 and Q2's own (7), of which dA and
 * dC are overdue; blocked items i4..i11, XB and J2 (10): awaiting_decision 5, dependency 2, manual 2, resource 1;
 * resumable i7 (answered), i9 (withdrawn), i10 (no such decision); silent seats Q: i1 and i3, Q2: J1.
 */
@Timeout(value = 300, unit = TimeUnit.SECONDS)
class ReportBoardTest {
    private val clock = SettableClock(ReportKit.NOW)

    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod(clock = clock)

    private val fx get() = ReportFixture(db.db, clock)
    private val w = RunWorld
    private val now = ReportKit.NOW

    private suspend fun board(
        f: ReportFixture,
        rootId: UUID? = null,
        ctx: CallContext = f.ctx()
    ): Outcome<BoardReport> = f.service().board(ctx, ReportBoardRequest(rootId?.let { IdRef(it.toString()) }))

    private suspend fun ok(
        f: ReportFixture,
        rootId: UUID? = null,
        ctx: CallContext = f.ctx()
    ): BoardReport =
        when (val outcome = board(f, rootId, ctx)) {
            is Outcome.Ok -> outcome.value
            is Outcome.Err -> error("expected a board but got ${outcome.error}")
        }

    private fun err(outcome: Outcome<BoardReport>) = assertIs<Outcome.Err>(outcome).error

    private fun BoardReport.ids(kind: BoardAttentionKind): List<UUID> = attention.filter { it.kind == kind }.flatMap { it.ids }

    private fun scoped(vararg roots: UUID): AccessScope = AccessScope.principal(roots.toSet(), emptySet())

    /** Routes dB to the user and dA2 to the director, pauses Q2 and silences Q's orchestrator. */
    private fun route(f: ReportFixture) {
        RollupRaw.write(f.database.jdbcUrl) {
            sql("UPDATE decision_requests SET waiting_on = 'user' WHERE id = ?", w.D_B)
            sql("UPDATE decision_requests SET waiting_on = 'director' WHERE id = ?", w.D_A2)
            sql("UPDATE runs SET status = 'paused', pause_reason = 'manual' WHERE id = ?", w.Q2)
            sql("UPDATE runs SET coordinator_seen_at = ? WHERE id = ?", P7Raw.canon(now.minusSeconds(3_600)), w.Q)
        }
    }

    // ------------------------------------------------------------------ S1 predicates

    @Test
    fun `S1 decisions are counted by routing and overdue on the pending ones only`(): Unit =
        runBlocking {
            val f = fx
            w.seedMain(f)
            route(f)

            val report = ok(f)

            assertEquals(BoardDecisions(pending = 7, unrouted = 5, waitingOnDirector = 1, waitingOnUser = 1, overdue = 2), report.decisions)
            assertEquals(listOf(w.D_B), report.ids(BoardAttentionKind.DECISION_WAITING_USER))
            assertEquals(listOf(w.D_A2), report.ids(BoardAttentionKind.DECISION_WAITING_DIRECTOR))
            assertEquals(setOf(w.D_A, w.D_C), report.ids(BoardAttentionKind.DECISION_OVERDUE).toSet())
            assertEquals(setOf(w.D_A, w.D_C, w.D_8, w.D_11, w.D_Q2), report.ids(BoardAttentionKind.DECISION_UNROUTED).toSet())
        }

    @Test
    fun `S1 resumable is the awaiting items whose decision is answered, withdrawn or missing`(): Unit =
        runBlocking {
            val f = fx
            w.seedMain(f)

            val report = ok(f)

            assertEquals(setOf(w.mem(7), w.mem(9), w.mem(10)), report.ids(BoardAttentionKind.RESUMABLE).toSet())
        }

    @Test
    fun `S1 blocked items are counted by reason and manual and resource are listed`(): Unit =
        runBlocking {
            val f = fx
            w.seedMain(f)

            val report = ok(f)

            assertEquals(10, report.blocked.total)
            assertEquals(
                mapOf("awaiting_decision" to 5, "dependency" to 2, "manual" to 2, "resource" to 1),
                report.blocked.byReason
            )
            assertEquals(setOf(w.mem(4), w.J2), report.ids(BoardAttentionKind.BLOCKED_MANUAL).toSet())
            assertEquals(listOf(w.mem(6)), report.ids(BoardAttentionKind.BLOCKED_RESOURCE))
        }

    @Test
    fun `S1 paused runs, silent orchestrators and silent seats are named`(): Unit =
        runBlocking {
            val f = fx
            w.seedMain(f)
            route(f)

            val report = ok(f)

            assertEquals(2, report.runsTotal)
            assertEquals(listOf(w.Q, w.Q2), report.runs.map { it.runId }, "same openedAt, so id order")
            assertEquals(listOf(w.Q2), report.ids(BoardAttentionKind.RUN_PAUSED))
            assertEquals(listOf(w.Q), report.ids(BoardAttentionKind.ORCHESTRATOR_SILENT))
            assertEquals(listOf(true, false), report.runs.map { it.orchestratorSilent })
            assertEquals(listOf(w.mem(1), w.mem(3), w.J1), report.ids(BoardAttentionKind.SEAT_SILENT))
            assertEquals(listOf(6, 1), report.runs.map { it.decisionsOpen })
        }

    @Test
    fun `S1 a closed run is not on the board`(): Unit =
        runBlocking {
            val f = fx
            w.seedMain(f)
            RunKit.run(f, RunKit.id("f6000009"), status = RunStatus.CLOSED)

            val report = ok(f)

            assertEquals(2, report.runsTotal)
            assertEquals(listOf(w.Q, w.Q2), report.runs.map { it.runId })
        }

    // ------------------------------------------------------------------ S2 to S6 scope

    @Test
    fun `S2 a tag-scoped credential is forbidden, even with a root that would not resolve`(): Unit =
        runBlocking {
            val f = fx
            w.seedMain(f)
            val tagged = f.ctx(AccessScope.principal(null, setOf("backend")))

            val error = err(board(f, RunKit.id("eeeeeeee"), tagged))

            assertEquals(ErrorCode.FORBIDDEN, error.code)
            assertEquals(ForbiddenScope.TAG, assertIs<ErrorDetail.Forbidden>(error.detail).scope)
        }

    @Test
    fun `S3 without rootId a root-scoped credential sees only its roots`(): Unit =
        runBlocking {
            val f = fx
            w.seedMain(f)

            val mine = ok(f, ctx = f.ctx(scoped(w.R2)))
            val theirs = ok(f, ctx = f.ctx(scoped(w.R)))

            assertEquals(0, mine.runsTotal)
            assertEquals(BoardDecisions(0, 0, 0, 0, 0), mine.decisions)
            assertEquals(0, mine.blocked.total)
            assertEquals(emptyList(), mine.attention)
            // control: the same data is visible to the credential of its root
            assertEquals(2, theirs.runsTotal)
            assertEquals(10, theirs.blocked.total)
        }

    @Test
    fun `S3 rootId narrows an unrestricted caller to that root`(): Unit =
        runBlocking {
            val f = fx
            w.seedMain(f)

            val empty = ok(f, w.R2)
            val full = ok(f, w.R)

            assertEquals(w.R2, empty.rootId)
            assertEquals(0, empty.runsTotal)
            assertEquals(0, empty.blocked.total)
            assertEquals(2, full.runsTotal)
            assertEquals(7, full.decisions.pending)
        }

    @Test
    fun `S4 a rootId outside the credential is forbidden`(): Unit =
        runBlocking {
            val f = fx
            w.seedMain(f)

            val error = err(board(f, w.R, f.ctx(scoped(w.R2))))

            assertEquals(ErrorCode.FORBIDDEN, error.code)
        }

    @Test
    fun `S5 a rootId below depth zero is invalid on the field`(): Unit =
        runBlocking {
            val f = fx
            w.seedMain(f)

            val error = err(board(f, w.mem(1)))

            assertEquals(ErrorCode.INVALID_REQUEST, error.code)
            assertEquals(listOf("/rootId"), assertIs<ErrorDetail.InvalidRequest>(error.detail).fields.map { it.field })
        }

    @Test
    fun `S6 an unknown rootId is not found`(): Unit =
        runBlocking {
            val f = fx
            w.seedMain(f)

            assertEquals(ErrorCode.NOT_FOUND, err(board(f, RunKit.id("eeeeeeee"))).code)
        }

    // ------------------------------------------------------------------ S7 frontier agreement

    @Test
    fun `S7 the per-run counts equal the frontier of that run`(): Unit =
        runBlocking {
            val f = fx
            w.seedMain(f)

            val report = ok(f)

            for (listed in report.runs) {
                val frontier =
                    assertNotNull(
                        RunFrontierQueries(f.database.unitOfWork()).frontier(listed.runId, now, AccessScope.unrestricted())
                    )
                val counts = assertNotNull(listed.frontier)
                assertEquals(frontier.counts, counts.counts)
                assertEquals(frontier.ready.size, counts.ready)
                assertEquals(frontier.inFlight.size, counts.inFlight)
                assertEquals(frontier.waiting.size, counts.waiting)
                assertEquals(frontier.inFlight.filter { it.stalled }.map { it.itemId }, counts.stalledSeatItems)
            }
            assertEquals(listOf(3, 1), report.runs.map { it.frontier?.inFlight }, "the kit puts seats in flight")
        }
}
