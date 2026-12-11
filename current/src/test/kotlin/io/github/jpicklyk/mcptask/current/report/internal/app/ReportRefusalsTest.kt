package io.github.jpicklyk.mcptask.current.report.internal.app

import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.ErrorDetail
import io.github.jpicklyk.mcptask.current.model.error.ForbiddenScope
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.model.event.DomainEvent
import io.github.jpicklyk.mcptask.current.platform.call.CallContext
import io.github.jpicklyk.mcptask.current.platform.port.AccessScope
import io.github.jpicklyk.mcptask.current.platform.support.IdRef
import io.github.jpicklyk.mcptask.current.report.internal.wire.refusalsJson
import io.github.jpicklyk.mcptask.current.test.P7Raw
import io.github.jpicklyk.mcptask.current.test.SettableClock
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.extension.RegisterExtension
import java.time.Duration
import java.time.Instant
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * `report refusals` (item 321f4235) over the real SQLite database and the real [io.github.jpicklyk.mcptask.current.report.ReportQueries]:
 * counts of `guard.refused`, `rule.digest` and `transition.rejected` events, scoped to one run or to a window. Oracles: the item's
 * criterion 4 and task-scope. The groups are (point, check, seat), digest sums per seat and rejection counts per code, largest
 * first and then by key; each list holds at most 50 groups with its true `total`; `overflow` is true when an overflow row is
 * among the counted rows; a run covers only rows stamped with it; a window covers `[since, until)` (default the 7 days before
 * now, at most 31) on the root scope and `rootId`; a tag-scoped caller is `forbidden`; the answer holds no principal and no
 * event body. Expected values are hand sums of the rows each scenario inserts, and every excluded row is a row that WOULD
 * count without the rule under test (another run, another root, outside the window).
 *
 * Forbidden-construct declaration: none.
 */
@Timeout(value = 180, unit = TimeUnit.SECONDS)
class ReportRefusalsTest {
    private val clock = SettableClock(ReportKit.NOW)

    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod(clock = clock)

    private val fx get() = ReportFixture(db.db, clock)
    private val now = ReportKit.NOW
    private val rootA = RunKit.R
    private val rootB = RunKit.R2
    private val q = RunKit.id("e8000001")
    private val q2 = RunKit.id("e8000002")
    private val item = RunKit.id("e8100001")
    private val item2 = RunKit.id("e8100002")

    private fun ago(d: Duration): Instant = now.minus(d)

    private fun refusal(
        run: UUID?,
        root: UUID,
        point: String,
        check: String,
        seat: String?,
        at: Instant = ago(Duration.ofHours(1)),
        overflow: Boolean = false
    ) = RollupRaw.write(db.jdbcUrl) {
        sql(
            "INSERT INTO events (id, occurred_at, root_id, entity_kind, entity_id, type, run_id, seat, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            UUID.randomUUID(),
            P7Raw.canon(at),
            root,
            DomainEvent.KIND_ITEM,
            item,
            DomainEvent.GUARD_REFUSED,
            run,
            seat,
            """{"point":"$point","check":"$check","agentType":"a:b"${if (overflow) ""","overflow":true""" else ""}}"""
        )
    }

    private fun digest(
        run: UUID?,
        root: UUID,
        seat: String,
        count: Int,
        entity: UUID = item,
        at: Instant = ago(Duration.ofHours(1))
    ) = RollupRaw.write(db.jdbcUrl) {
        sql(
            "INSERT INTO events (id, occurred_at, root_id, entity_kind, entity_id, type, run_id, seat, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            UUID.randomUUID(),
            P7Raw.canon(at),
            root,
            DomainEvent.KIND_ITEM,
            entity,
            DomainEvent.RULE_DIGEST,
            run,
            seat,
            """{"count":$count}"""
        )
    }

    private fun rejected(
        run: UUID?,
        root: UUID,
        code: String,
        at: Instant = ago(Duration.ofHours(1))
    ) = RollupRaw.write(db.jdbcUrl) {
        runEvent(DomainEvent.TRANSITION_REJECTED, at, item, root, run, """{"trigger":"start","code":"$code"}""")
    }

    private suspend fun world(f: ReportFixture) {
        RunKit.roots(f)
        RunKit.run(f, q, root = rootA)
        RunKit.run(f, q2, root = rootB)
    }

    private suspend fun ReportFixture.ok(
        request: ReportRefusalsRequest,
        ctx: CallContext = ctx()
    ): RefusalsReport =
        when (val outcome = service().refusals(ctx, request)) {
            is Outcome.Ok -> outcome.value
            is Outcome.Err -> error("expected counts but got ${outcome.error}")
        }

    private suspend fun ReportFixture.err(
        request: ReportRefusalsRequest,
        ctx: CallContext = ctx()
    ) = assertIs<Outcome.Err>(service().refusals(ctx, request)).error

    private fun run(id: UUID) = ReportRefusalsRequest(runId = IdRef(id.toString()))

    private fun scoped(vararg roots: UUID): AccessScope = AccessScope.principal(roots.toSet(), emptySet())

    // ------------------------------------------------------------------ T7 by run

    @Test
    fun `T7 a run answers its groups, its digest sums and its rejection codes, and the overflow flag`(): Unit =
        runBlocking {
            val f = fx
            world(f)
            repeat(3) { refusal(q, rootA, "dispatch", "no-seat", "implementer") }
            refusal(q, rootA, "dispatch", "no-seat", "implementer", overflow = true)
            refusal(q, rootA, "dispatch", "no-seat", "planner")
            repeat(2) { refusal(q, rootA, "exit", "missing-note", "implementer") }
            digest(q, rootA, "implementer", 5)
            digest(q, rootA, "implementer", 7, entity = item2)
            digest(q, rootA, "reviewer", 2)
            repeat(2) { rejected(q, rootA, "gate_blocked") }
            rejected(q, rootA, "dependency_unmet")
            // rows of another run, and an unstamped row: each would change a count if the run filter were missing
            repeat(5) { rejected(q2, rootB, "gate_blocked") }
            refusal(q2, rootB, "dispatch", "other-check", "implementer")
            refusal(null, rootA, "dispatch", "no-seat", "implementer")

            val report = f.ok(run(q))

            assertEquals(q, report.runId)
            assertEquals(rootA, report.rootId)
            assertNull(report.window, "a run has no window")
            val c = report.counts
            assertEquals(3, c.refusals.total)
            assertEquals(
                listOf(
                    Triple("dispatch", "no-seat", "implementer") to 4L,
                    Triple("exit", "missing-note", "implementer") to 2L,
                    Triple("dispatch", "no-seat", "planner") to 1L
                ),
                c.refusals.rows.map { Triple(it.point, it.check, it.seat) to it.count }
            )
            assertEquals(listOf("implementer" to 12L, "reviewer" to 2L), c.digests.rows.map { it.seat to it.count })
            assertEquals(listOf("gate_blocked" to 2L, "dependency_unmet" to 1L), c.rejections.rows.map { it.code to it.count })
            assertTrue(c.overflow, "an overflow row is among the counted rows")

            val other = f.ok(run(q2)).counts
            assertEquals(listOf("gate_blocked" to 5L), other.rejections.rows.map { it.code to it.count })
            assertEquals(
                listOf(Triple("dispatch", "other-check", "implementer")),
                other.refusals.rows.map { Triple(it.point, it.check, it.seat) }
            )
            assertEquals(false, other.overflow)
        }

    @Test
    fun `T7b the wire answer holds counts only, in a fixed shape, with short ids`(): Unit =
        runBlocking {
            val f = fx
            world(f)
            refusal(q, rootA, "dispatch", "no-seat", "implementer")
            digest(q, rootA, "implementer", 4)
            rejected(q, rootA, "gate_blocked")

            val json: JsonObject = refusalsJson(f.ok(run(q)))

            assertEquals(listOf("scope", "refusals", "ruleDigests", "rejections", "overflow"), json.keys.toList())
            assertEquals(
                q.toString().take(8),
                json
                    .getValue("scope")
                    .jsonObject
                    .getValue("runId")
                    .jsonPrimitive.content
            )
            val first =
                json
                    .getValue("refusals")
                    .jsonObject
                    .getValue("items")
                    .jsonArray
                    .single()
                    .jsonObject
            assertEquals(listOf("point", "check", "seat", "count"), first.keys.toList())
            assertEquals(
                "1",
                json
                    .getValue("refusals")
                    .jsonObject
                    .getValue("total")
                    .jsonPrimitive.content
            )
            assertEquals("false", json.getValue("overflow").jsonPrimitive.content)
            assertTrue("agentType" !in json.toString() && "itemId" !in json.toString(), "no event body: $json")
        }

    @Test
    fun `T7c each list keeps the first 50 groups and reports the true total`(): Unit =
        runBlocking {
            val f = fx
            world(f)
            for (i in 1..60) repeat(if (i == 60) 2 else 1) { refusal(q, rootA, "dispatch", "check-${i.toString().padStart(2, '0')}", null) }

            val list = f.ok(run(q)).counts.refusals

            assertEquals(60, list.total)
            assertEquals(50, list.rows.size)
            assertEquals("check-60", list.rows.first().check, "largest first")
            assertEquals(
                listOf("check-01", "check-02"),
                list.rows
                    .drop(1)
                    .take(2)
                    .map { it.check },
                "then by key"
            )
        }

    // ------------------------------------------------------------------ T8 by window and scope

    @Test
    fun `T8 a window counts rows in range on the scope's roots and honours rootId`(): Unit =
        runBlocking {
            val f = fx
            world(f)
            refusal(q, rootA, "dispatch", "no-seat", "implementer")
            refusal(null, rootA, "exit", "no-seat", "implementer")
            refusal(null, rootB, "dispatch", "no-seat", "implementer")
            refusal(null, rootB, "dispatch", "no-seat", "implementer", at = ago(Duration.ofDays(8)))
            rejected(null, rootA, "gate_blocked")
            rejected(null, rootB, "gate_blocked")
            digest(null, rootB, "reviewer", 9)

            val all = f.ok(ReportRefusalsRequest()).counts
            assertEquals(3L, all.refusals.rows.sumOf { it.count }, "the 8-day-old row is outside the default 7-day window")
            assertEquals(2L, all.rejections.rows.sumOf { it.count })
            assertEquals(listOf("reviewer" to 9L), all.digests.rows.map { it.seat to it.count })

            val mine = f.ok(ReportRefusalsRequest(), f.ctx(scoped(rootA)))
            assertEquals(
                2L,
                mine.counts.refusals.rows
                    .sumOf { it.count },
                "only root A's rows"
            )
            assertEquals(
                1L,
                mine.counts.rejections.rows
                    .sumOf { it.count }
            )
            assertEquals(emptyList(), mine.counts.digests.rows)
            assertEquals(null, mine.rootId)

            val named = f.ok(ReportRefusalsRequest(rootId = IdRef(rootB.toString())))
            assertEquals(rootB, named.rootId)
            assertEquals(
                1L,
                named.counts.refusals.rows
                    .sumOf { it.count }
            )
            assertEquals(ago(Duration.ofDays(7)), named.window?.since)
            assertEquals(now, named.window?.until)

            val wide = f.ok(ReportRefusalsRequest(since = ago(Duration.ofDays(10)).toString(), rootId = IdRef(rootB.toString())))
            assertEquals(
                2L,
                wide.counts.refusals.rows
                    .sumOf { it.count },
                "control: a wider window counts the old row"
            )
        }

    @Test
    fun `T8b a tag-scoped caller is forbidden, a run outside the root scope is forbidden, and bad arguments are invalid_request`(): Unit =
        runBlocking {
            val f = fx
            world(f)
            refusal(q2, rootB, "dispatch", "no-seat", "implementer")

            val tagged = f.err(ReportRefusalsRequest(), f.ctx(AccessScope.principal(null, setOf("backend"))))
            assertEquals(ErrorCode.FORBIDDEN, tagged.code)
            assertEquals(ForbiddenScope.TAG, (tagged.detail as ErrorDetail.Forbidden).scope)

            val outside = f.err(run(q2), f.ctx(scoped(rootA)))
            assertEquals(ErrorCode.FORBIDDEN, outside.code)
            assertEquals(
                1L,
                f
                    .ok(run(q2), f.ctx(scoped(rootB)))
                    .counts.refusals.rows
                    .sumOf { it.count },
                "control: its own root"
            )

            for (bad in listOf(
                ReportRefusalsRequest(runId = IdRef(q.toString()), since = now.minusSeconds(60).toString()),
                ReportRefusalsRequest(runId = IdRef(q.toString()), until = now.toString()),
                ReportRefusalsRequest(runId = IdRef(q.toString()), rootId = IdRef(rootA.toString())),
                ReportRefusalsRequest(since = ago(Duration.ofDays(40)).toString())
            )) {
                assertEquals(ErrorCode.INVALID_REQUEST, f.err(bad).code, bad.toString())
            }
        }
}
