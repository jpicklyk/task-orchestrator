package io.github.jpicklyk.mcptask.current.report.internal.app

import io.github.jpicklyk.mcptask.current.model.dependency.Dependency
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.test.SettableClock
import io.github.jpicklyk.mcptask.current.test.inUnit
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import kotlinx.coroutines.runBlocking
import org.jetbrains.exposed.v1.core.Transaction
import org.jetbrains.exposed.v1.core.statements.StatementContext
import org.jetbrains.exposed.v1.core.statements.StatementInterceptor
import org.jetbrains.exposed.v1.jdbc.transactions.TransactionManager
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * The `report board` statement count. Oracle: the count is constant per listed run plus a constant, so it grows by the
 * same step per added run, not with members, blocked items or decisions, and stops growing past the 20 listed runs.
 *
 * Method (the pattern of `RunFrontierQueryCountTest`): an Exposed [StatementInterceptor] on the transaction of an outer
 * read unit, with one uncounted warm-up call. One kit of a run holds a ready member, a silent seat, a member behind an
 * open blocker, an `awaiting_decision` member with its pending decision and a manual block, so every scale reaches every
 * branch of the read; each measurement also asserts the answer its seed must give.
 */
@Timeout(value = 600, unit = TimeUnit.SECONDS)
class BoardQueryCountTest {
    private val clock = SettableClock(ReportKit.NOW)
    private val now = ReportKit.NOW

    private class StatementCounter : StatementInterceptor {
        val sql = mutableListOf<String>()

        override fun beforeExecution(
            transaction: Transaction,
            context: StatementContext
        ) {
            sql += runCatching { context.sql(transaction) }.getOrDefault("<unprintable>")
        }
    }

    private fun id(
        prefix: String,
        n: Int
    ): UUID = RunKit.id(prefix, n)

    private suspend fun seed(
        f: ReportFixture,
        runs: Int,
        kits: Int,
        extraBlocked: Int
    ) {
        RunKit.roots(f)
        val edges = mutableListOf<Pair<UUID, UUID>>()
        for (r in 0 until runs) {
            val runId = id("e1000000", r + 1)
            val members = mutableListOf<UUID>()
            for (k in 0 until kits) {
                val n = r * 1_000 + k * 10
                val ready = id("e2000000", n + 1)
                val seated = id("e2000000", n + 2)
                val behind = id("e2000000", n + 3)
                val awaiting = id("e2000000", n + 4)
                val manual = id("e2000000", n + 5)
                val blocker = id("e2000000", n + 6)
                RollupRaw.write(f.database.jdbcUrl) {
                    item(ready, RunKit.R, "queue", 1, RunKit.R)
                    item(seated, RunKit.R, "work", 1, RunKit.R)
                    item(behind, RunKit.R, "queue", 1, RunKit.R)
                    item(awaiting, RunKit.R, "blocked", 1, RunKit.R)
                    item(manual, RunKit.R, "blocked", 1, RunKit.R)
                    item(blocker, RunKit.R, "queue", 1, RunKit.R)
                    blocked(awaiting, "awaiting_decision", id("e3000000", n + 1))
                    blocked(manual, "manual")
                }
                members += listOf(ready, seated, behind, awaiting, manual)
                edges += blocker to behind
            }
            RunKit.run(f, runId, members = members, openedAt = now.minusSeconds(7_200L + r))
            for (k in 0 until kits) {
                val n = r * 1_000 + k * 10
                RunKit.decision(f, id("e3000000", n + 1), runId, item = id("e2000000", n + 4))
                RollupRaw.write(f.database.jdbcUrl) {
                    seat(id("e4000000", n + 1), runId, id("e2000000", n + 2), "implementer", 1, now.minusSeconds(3_600), null)
                }
            }
        }
        for (x in 1..extraBlocked) {
            val extra = id("e5000000", x)
            RollupRaw.write(f.database.jdbcUrl) {
                item(extra, RunKit.R, "blocked", 1, RunKit.R)
                blocked(extra, "awaiting_decision", id("e6000000", x))
            }
            RunKit.decision(f, id("e6000000", x), run = null, item = extra)
        }
        f.database.unitOfWork().inUnit("boardcount.edges") {
            val deps = f.database.repositoryProvider().dependencyRepository()
            for ((blocker, blocked) in edges) deps.create(Dependency(fromItemId = blocker, toItemId = blocked))
        }
    }

    /** The statement count of one board over a fresh database seeded as given, after checking the answer. */
    private suspend fun count(
        runs: Int,
        kits: Int = 1,
        extraBlocked: Int = 1
    ): Int =
        SqliteTestDatabase.open(clock = clock).use { d ->
            val f = ReportFixture(d, clock)
            seed(f, runs, kits, extraBlocked)
            val service = f.service()
            service.board(f.ctx(), ReportBoardRequest()) // warm-up, not counted
            val counter = StatementCounter()
            val outcome =
                d.unitOfWork().read {
                    val tx = TransactionManager.current()
                    tx.registerInterceptor(counter)
                    try {
                        service.board(f.ctx(), ReportBoardRequest())
                    } finally {
                        tx.unregisterInterceptor(counter)
                    }
                }
            val report =
                when (outcome) {
                    is Outcome.Ok -> outcome.value
                    is Outcome.Err -> error("expected a board but got ${outcome.error}")
                }
            val label = "runs $runs, kits $kits, extra $extraBlocked"
            assertEquals(runs, report.runsTotal, label)
            assertEquals(minOf(runs, BoardAssembler.RUNS_CAP), report.runs.size, label)
            for (listed in report.runs) {
                assertEquals(kits, listed.frontier?.inFlight, label)
                assertEquals(kits, listed.frontier?.stalledSeatItems?.size, label)
                assertEquals(kits, listed.frontier?.ready, label)
            }
            assertEquals(runs * kits + extraBlocked, report.decisions.pending, label)
            assertEquals(runs * kits * 2 + extraBlocked, report.blocked.total, label)
            assertTrue(counter.sql.isNotEmpty(), "$label: the interceptor saw no statement")
            counter.sql.size
        }

    @Test
    fun `Q1 each further listed run adds the same number of statements`(): Unit =
        runBlocking {
            val one = count(runs = 1)
            val two = count(runs = 2)
            val three = count(runs = 3)

            assertTrue(two > one, "a listed run costs statements: $one then $two")
            assertEquals(two - one, three - two, "the step per run is constant: $one, $two, $three")
        }

    @Test
    fun `Q2 the count does not depend on the members of a run`(): Unit =
        runBlocking {
            assertEquals(count(runs = 1, kits = 1), count(runs = 1, kits = 20))
        }

    @Test
    fun `Q3 the count does not depend on the number of blocked items and decisions`(): Unit =
        runBlocking {
            assertEquals(count(runs = 1, extraBlocked = 1), count(runs = 1, extraBlocked = 50))
        }

    @Test
    fun `Q4 runs past the listed twenty add no statement`(): Unit =
        runBlocking {
            assertEquals(count(runs = BoardAssembler.RUNS_CAP), count(runs = 25))
        }
}
