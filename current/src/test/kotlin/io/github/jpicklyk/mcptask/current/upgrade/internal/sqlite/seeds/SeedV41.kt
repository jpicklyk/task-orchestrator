package io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.seeds

import io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.BaselineDataset
import io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.MigrationSeed
import io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.UpgradeHarness
import java.sql.Connection
import kotlin.test.assertEquals

/**
 * V41 retires the 4.0.0 run token and cost budget state that 5.0 no longer reads. It changes data only: no table, column,
 * CHECK, index, trigger or foreign key changes.
 *
 * - A run with `pause_reason = 'budget'` reads `'manual'` when it is paused (a director or a human resumes or closes it,
 *   as the `run-budget` answers `extend` and `stop` did) and NULL when it is not paused; its `pause_decision_id` becomes
 *   NULL and its version goes up by one.
 * - A `run-budget` decision still pending (`open` or `acknowledged`) becomes `withdrawn`, its routing (`waiting_on`,
 *   `waiting_reason`) cleared and its version up by one. An answered or withdrawn `run-budget` row is history and is not
 *   touched; neither is any row of another class or pause reason.
 *
 * Oracle: the work item's migration plan (a5b315fd, PR 3): no stored row may keep a pause reason the 5.0 run store cannot
 * decode, and no `run-budget` decision may stay pending once nothing can answer it with an effect. Nothing here is read
 * back from the migration file.
 */
object SeedV41 : MigrationSeed(41) {
    private val ROOT = BaselineDataset.id("root")
    private val TS = BaselineDataset.TS

    private val BUDGET_PAUSED = BaselineDataset.id("seed41-run-budget-paused")
    private val BUDGET_CLOSED = BaselineDataset.id("seed41-run-budget-closed")
    private val ATTEMPTS_PAUSED = BaselineDataset.id("seed41-run-attempts-paused")

    private val PENDING_OPEN = BaselineDataset.id("seed41-decision-budget-open")
    private val PENDING_ACKNOWLEDGED = BaselineDataset.id("seed41-decision-budget-acknowledged")
    private val ANSWERED_BUDGET = BaselineDataset.id("seed41-decision-budget-answered")
    private val PENDING_ATTEMPT_CAP = BaselineDataset.id("seed41-decision-attempt-cap-open")

    private const val OPTIONS = """[{"key":"extend","label":"Extend"},{"key":"stop","label":"Stop"}]"""

    @Volatile
    private var before: Map<String, Int>? = null

    override fun seed(conn: Connection) {
        insertRun(conn, BUDGET_PAUSED, "paused", "budget", PENDING_OPEN, terminal = null, version = 4)
        insertRun(conn, BUDGET_CLOSED, "closed", "budget", null, terminal = "budget_exhausted", version = 7)
        insertRun(conn, ATTEMPTS_PAUSED, "paused", "attempts", PENDING_ATTEMPT_CAP, terminal = null, version = 2)

        insertDecision(
            conn,
            PENDING_OPEN,
            BUDGET_PAUSED,
            "run-budget",
            "open",
            "s41-open",
            "waiting_on" to "user",
            "waiting_reason" to "s41"
        )
        insertDecision(
            conn,
            PENDING_ACKNOWLEDGED,
            BUDGET_PAUSED,
            "run-budget",
            "acknowledged",
            "s41-acknowledged",
            "ack_by_id" to "s41-acker",
            "ack_by_kind" to "human",
            "ack_at" to TS,
            "waiting_on" to "director"
        )
        insertDecision(
            conn,
            ANSWERED_BUDGET,
            BUDGET_CLOSED,
            "run-budget",
            "answered",
            "s41-answered",
            "answer_option" to "stop",
            "answered_by_id" to "s41-answerer",
            "answered_by_kind" to "human",
            "answered_at" to TS
        )
        insertDecision(conn, PENDING_ATTEMPT_CAP, ATTEMPTS_PAUSED, "attempt-cap", "open", "s41-attempt-cap", "waiting_on" to "director")
        before = UpgradeHarness.userTables(conn).associateWith { count(conn, it) }
    }

    override fun expected(
        table: String,
        row: Map<String, Any?>
    ): Map<String, Any?> =
        when (table) {
            "runs" ->
                if (row["pause_reason"] == "budget") {
                    mapOf(
                        "pause_reason" to (if (row["status"] == "paused") "manual" else null),
                        "pause_decision_id" to null,
                        "version" to plusOne(row["version"])
                    )
                } else {
                    emptyMap()
                }
            "decision_requests" ->
                if (row["class"] == "run-budget" && row["status"] in PENDING) {
                    buildMap {
                        put("status", "withdrawn")
                        put("version", plusOne(row["version"]))
                        if ("waiting_on" in row) put("waiting_on", null)
                        if ("waiting_reason" in row) put("waiting_reason", null)
                    }
                } else {
                    emptyMap()
                }
            else -> emptyMap()
        }

    override fun verify(conn: Connection) {
        assertEquals(
            listOf("paused", "manual", null, "5"),
            run(conn, BUDGET_PAUSED),
            "a budget-paused run becomes a manual pause with no pause decision"
        )
        assertEquals(
            listOf("closed", null, null, "8"),
            run(conn, BUDGET_CLOSED),
            "a closed run keeps no budget pause reason"
        )
        assertEquals("budget_exhausted", string(conn, "SELECT terminal_reason FROM runs WHERE id = x'${hex(BUDGET_CLOSED)}'"))
        assertEquals(
            listOf("paused", "attempts", hex(PENDING_ATTEMPT_CAP), "2"),
            run(conn, ATTEMPTS_PAUSED),
            "an attempts pause is untouched"
        )
        assertEquals(0L, scalar(conn, "SELECT count(*) FROM runs WHERE pause_reason = 'budget'"), "no run keeps pause_reason 'budget'")

        assertEquals(listOf("withdrawn", null, null, "2"), decision(conn, PENDING_OPEN), "an open run-budget decision is withdrawn")
        assertEquals(
            listOf("withdrawn", null, null, "2"),
            decision(conn, PENDING_ACKNOWLEDGED),
            "an acknowledged run-budget decision is withdrawn"
        )
        assertEquals("s41-acker", string(conn, "SELECT ack_by_id FROM decision_requests WHERE id = x'${hex(PENDING_ACKNOWLEDGED)}'"))
        assertEquals(listOf("answered", null, null, "1"), decision(conn, ANSWERED_BUDGET), "an answered run-budget decision is history")
        assertEquals("stop", string(conn, "SELECT answer_option FROM decision_requests WHERE id = x'${hex(ANSWERED_BUDGET)}'"))
        assertEquals(
            listOf("open", "director", null, "1"),
            decision(conn, PENDING_ATTEMPT_CAP),
            "a pending attempt-cap decision is untouched"
        )
        assertEquals(
            0L,
            scalar(conn, "SELECT count(*) FROM decision_requests WHERE class = 'run-budget' AND status IN ('open', 'acknowledged')"),
            "no run-budget decision stays pending"
        )

        val counts = before ?: error("SeedV41.seed did not run before the migration")
        for ((table, rows) in SeedV29.afterRelocation(counts) - "data_steps") {
            assertEquals(rows, count(conn, table), "$table row count changed across V41")
        }
    }

    // ---------------------------------------------------------------------------------------------------------- helpers

    private val PENDING = setOf("open", "acknowledged")

    private fun plusOne(version: Any?): Any? =
        when (version) {
            is Int -> version + 1
            is Long -> version + 1
            else -> version
        }

    private fun insertRun(
        conn: Connection,
        id: ByteArray,
        status: String,
        pauseReason: String,
        pauseDecision: ByteArray?,
        terminal: String?,
        version: Int
    ) = BaselineDataset.insert(
        conn,
        "runs",
        "id" to id,
        "root_id" to ROOT,
        "status" to status,
        "pause_reason" to pauseReason,
        "pause_decision_id" to pauseDecision,
        "terminal_reason" to terminal,
        "opened_at" to TS,
        "closed_at" to if (status == "closed") TS else null,
        "stall_after_s" to 600,
        "version" to version
    )

    private fun insertDecision(
        conn: Connection,
        id: ByteArray,
        run: ByteArray,
        decisionClass: String,
        status: String,
        dedupeKey: String,
        vararg more: Pair<String, Any?>
    ) = BaselineDataset.insert(
        conn,
        "decision_requests",
        "id" to id,
        "root_id" to ROOT,
        "run_id" to run,
        "class" to decisionClass,
        "answerers" to "director-or-human",
        "severity" to "high",
        "status" to status,
        "dedupe_key" to dedupeKey,
        "scope_key" to "root",
        "question" to "Seeded $dedupeKey?",
        "options" to OPTIONS,
        "raised_by_id" to "server",
        "raised_by_kind" to "server",
        "raised_at" to TS,
        "on_expiry" to "escalate",
        "version" to 1,
        *more
    )

    /** status, pause_reason, pause_decision_id (hex), version. */
    private fun run(
        conn: Connection,
        id: ByteArray
    ): List<String?> =
        conn.createStatement().use { st ->
            st
                .executeQuery(
                    "SELECT status, pause_reason, hex(pause_decision_id), version FROM runs WHERE id = x'${hex(id)}'"
                ).use { rs ->
                    check(rs.next()) { "run ${hex(id)} vanished" }
                    listOf(rs.getString(1), rs.getString(2), rs.getString(3)?.lowercase()?.ifEmpty { null }, rs.getString(4))
                }
        }

    /** status, waiting_on, waiting_reason, version. */
    private fun decision(
        conn: Connection,
        id: ByteArray
    ): List<String?> =
        conn.createStatement().use { st ->
            st
                .executeQuery(
                    "SELECT status, waiting_on, waiting_reason, version FROM decision_requests WHERE id = x'${hex(id)}'"
                ).use { rs ->
                    check(rs.next()) { "decision ${hex(id)} vanished" }
                    listOf(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4))
                }
        }

    private fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }

    private fun count(
        conn: Connection,
        table: String
    ): Int = scalar(conn, "SELECT count(*) FROM $table").toInt()

    private fun scalar(
        conn: Connection,
        sql: String
    ): Long = conn.createStatement().use { st -> st.executeQuery(sql).use { rs -> if (rs.next()) rs.getLong(1) else 0L } }

    private fun string(
        conn: Connection,
        sql: String
    ): String? = conn.createStatement().use { st -> st.executeQuery(sql).use { rs -> if (rs.next()) rs.getString(1) else null } }
}
