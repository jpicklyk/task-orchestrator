package io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.seeds

import io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.BaselineDataset
import io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.MigrationSeed
import io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.UpgradeHarness
import java.sql.Connection
import java.sql.SQLException
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

/**
 * V42 renames the run token's stored seat value from `coordinator` to `orchestrator`. It changes data and one index: no table,
 * column, CHECK, trigger or foreign key changes.
 *
 * - Step A, the collision guard: a 4.x member seat named `orchestrator` (a `run_seats` row with an item) becomes
 *   `orchestrator-legacy`, and so does the attribution its token wrote (`notes.seat`, `notes.owner_seat`,
 *   `decision_requests.raised_by_seat`, `decision_requests.answered_seat`). In 4.x every `orchestrator` value in these columns
 *   is a member token's, since the run token was `coordinator`.
 * - Step B: `coordinator` becomes `orchestrator` in the same five columns (every `coordinator` value is the run token's: 4.x
 *   refused it as an item seat).
 * - Step C: `uq_run_seats_coordinator` is replaced by `uq_run_seats_orchestrator`, the same partial unique index on the new
 *   literal.
 * - Unchanged: ids, token hashes, status, attempt and item of every seat row, the row counts, versions, and the append-only
 *   history (`events.seat`, `call_log.seat`).
 *
 * Oracle: the work item's acceptance criteria and migration assessment (18adfa9e, AC1 and sections (1) and (3)). Nothing here
 * is read back from the migration file.
 */
object SeedV42 : MigrationSeed(42) {
    private val ROOT = BaselineDataset.id("root")
    private val TS = BaselineDataset.TS
    private val MEMBER = BaselineDataset.id("task5")
    private val OTHER_MEMBER = BaselineDataset.id("task6")

    private val R1 = BaselineDataset.id("seed42-run-one")
    private val R2 = BaselineDataset.id("seed42-run-two")

    private val R1_TOKEN = BaselineDataset.id("seed42-r1-token")
    private val R1_SUPERSEDED = BaselineDataset.id("seed42-r1-token-superseded")
    private val R1_IMPLEMENTER = BaselineDataset.id("seed42-r1-implementer")
    private val R1_LEGACY = BaselineDataset.id("seed42-r1-member-orchestrator")
    private val R2_TOKEN = BaselineDataset.id("seed42-r2-token")

    private val H_R1_TOKEN = "a1".repeat(32)
    private val H_R1_SUPERSEDED = "a2".repeat(32)
    private val H_R1_IMPLEMENTER = "a3".repeat(32)
    private val H_R1_LEGACY = "a4".repeat(32)
    private val H_R2_TOKEN = "a5".repeat(32)

    private val DECISION_BY_TOKEN = BaselineDataset.id("seed42-decision-by-token")
    private val DECISION_BY_LEGACY = BaselineDataset.id("seed42-decision-by-member-orchestrator")

    private const val NOTE_BY_TOKEN = "seed42-by-token"
    private const val NOTE_BY_LEGACY = "seed42-by-member-orchestrator"
    private const val NOTE_BY_IMPLEMENTER = "seed42-by-implementer"

    private const val EVENT_REQ = "s42req01"

    /** The rewrite of every column V42 renames: the run token's value moves, a 4.x member seat of the new name steps aside. */
    private val RENAMED = mapOf("coordinator" to "orchestrator", "orchestrator" to "orchestrator-legacy")

    @Volatile
    private var before: Map<String, Int>? = null

    override fun seed(conn: Connection) {
        insertRun(conn, R1)
        insertRun(conn, R2)
        insertSeat(conn, R1_TOKEN, R1, null, "coordinator", attempt = 2, hash = H_R1_TOKEN)
        insertSeat(conn, R1_SUPERSEDED, R1, null, "coordinator", attempt = 1, hash = H_R1_SUPERSEDED, ended = "superseded")
        insertSeat(conn, R1_IMPLEMENTER, R1, MEMBER, "implementer", attempt = 1, hash = H_R1_IMPLEMENTER)
        insertSeat(conn, R1_LEGACY, R1, OTHER_MEMBER, "orchestrator", attempt = 1, hash = H_R1_LEGACY)
        insertSeat(conn, R2_TOKEN, R2, null, "coordinator", attempt = 1, hash = H_R2_TOKEN)

        insertNote(conn, NOTE_BY_TOKEN, seat = "coordinator", ownerSeat = "coordinator")
        insertNote(conn, NOTE_BY_LEGACY, seat = "orchestrator", ownerSeat = "orchestrator")
        insertNote(conn, NOTE_BY_IMPLEMENTER, seat = "implementer", ownerSeat = "implementer")

        insertDecision(conn, DECISION_BY_TOKEN, raisedBySeat = "coordinator", answeredSeat = "coordinator", dedupeKey = "s42-token")
        insertDecision(conn, DECISION_BY_LEGACY, raisedBySeat = "orchestrator", answeredSeat = "orchestrator", dedupeKey = "s42-legacy")

        BaselineDataset.insert(
            conn,
            "events",
            "id" to BaselineDataset.id("seed42-event"),
            "occurred_at" to TS,
            "root_id" to ROOT,
            "entity_kind" to "run",
            "entity_id" to R1,
            "type" to "run.opened",
            "req_id" to EVENT_REQ,
            "principal_id" to "actor-one",
            "principal_kind" to "subagent",
            "proof_status" to "verified",
            "run_id" to R1,
            "seat" to "coordinator",
            "data" to "{}"
        )
        BaselineDataset.insert(
            conn,
            "call_log",
            "req_id" to EVENT_REQ,
            "at" to TS,
            "principal_id" to "actor-one",
            "principal_kind" to "subagent",
            "proof_status" to "verified",
            "run_id" to R1,
            "seat" to "coordinator",
            "surface" to "mcp",
            "tool" to "runs_write",
            "operation" to "update",
            "outcome" to "ok",
            "attempts" to 1,
            "latency_ms" to 3,
            "request_bytes" to 10,
            "response_bytes" to 20,
            "response_tokens_est" to 5,
            "token_method" to "bytes/4",
            "replayed" to 0,
            "batch_size" to 1,
            "failed_count" to 0,
            "result_count" to 1,
            "eligible_count" to 1
        )
        before = UpgradeHarness.userTables(conn).associateWith { count(conn, it) }
    }

    override fun expected(
        table: String,
        row: Map<String, Any?>
    ): Map<String, Any?> =
        when (table) {
            "run_seats" -> {
                val seat = row["seat"]
                when {
                    seat == "coordinator" -> mapOf("seat" to "orchestrator")
                    seat == "orchestrator" && row["item_id"] != null -> mapOf("seat" to "orchestrator-legacy")
                    else -> emptyMap()
                }
            }
            "notes" -> renamed(row, "seat", "owner_seat")
            "decision_requests" -> renamed(row, "raised_by_seat", "answered_seat")
            else -> emptyMap()
        }

    override fun verify(conn: Connection) {
        // The five columns hold no run-token value under the retired name.
        for ((table, column) in REWRITTEN) {
            assertEquals(
                0L,
                scalar(conn, "SELECT count(*) FROM $table WHERE $column = 'coordinator'"),
                "$table.$column keeps no 'coordinator'"
            )
        }

        // Run-token rows read 'orchestrator' with everything else unchanged; the 4.x member seat of that name steps aside.
        assertEquals(listOf("orchestrator", H_R1_TOKEN, "active", "2", null), seatRow(conn, R1_TOKEN), "R1's run-token row")
        assertEquals(
            listOf("orchestrator", H_R1_SUPERSEDED, "ended", "1", null),
            seatRow(conn, R1_SUPERSEDED),
            "R1's superseded run-token row"
        )
        assertEquals(listOf("orchestrator", H_R2_TOKEN, "active", "1", null), seatRow(conn, R2_TOKEN), "R2's run-token row")
        assertEquals(
            listOf("implementer", H_R1_IMPLEMENTER, "active", "1", hex(MEMBER)),
            seatRow(conn, R1_IMPLEMENTER),
            "a member seat of another name is untouched"
        )
        assertEquals(
            listOf("orchestrator-legacy", H_R1_LEGACY, "active", "1", hex(OTHER_MEMBER)),
            seatRow(conn, R1_LEGACY),
            "a 4.x member seat named orchestrator becomes orchestrator-legacy"
        )
        assertEquals(
            0L,
            scalar(conn, "SELECT count(*) FROM run_seats WHERE seat = 'orchestrator' AND item_id IS NOT NULL"),
            "no member row carries the run token's value"
        )

        // Note attribution and ownership follow the same rename; an implementer note is untouched.
        assertEquals(listOf("orchestrator", "orchestrator"), noteSeats(conn, NOTE_BY_TOKEN), "a note the run token wrote")
        assertEquals(
            listOf("orchestrator-legacy", "orchestrator-legacy"),
            noteSeats(conn, NOTE_BY_LEGACY),
            "a note a 4.x orchestrator seat wrote"
        )
        assertEquals(listOf("implementer", "implementer"), noteSeats(conn, NOTE_BY_IMPLEMENTER), "a note of another seat")

        // Decision attribution, with no version bump.
        assertEquals(
            listOf("orchestrator", "orchestrator", "1"),
            decisionSeats(conn, DECISION_BY_TOKEN),
            "a decision the run token raised and answered"
        )
        assertEquals(
            listOf("orchestrator-legacy", "orchestrator-legacy", "1"),
            decisionSeats(conn, DECISION_BY_LEGACY),
            "a decision a 4.x orchestrator seat raised and answered"
        )

        // Append-only history keeps the value it recorded.
        assertEquals("coordinator", string(conn, "SELECT seat FROM events WHERE req_id = '$EVENT_REQ'"), "events.seat is history")
        assertEquals("coordinator", string(conn, "SELECT seat FROM call_log WHERE req_id = '$EVENT_REQ'"), "call_log.seat is history")

        // The partial unique index moved to the new literal.
        assertEquals(
            0L,
            scalar(conn, "SELECT count(*) FROM sqlite_master WHERE type = 'index' AND name = 'uq_run_seats_coordinator'"),
            "the old index is gone"
        )
        assertEquals(
            "CREATE UNIQUE INDEX uq_run_seats_orchestrator ON run_seats(run_id) WHERE seat = 'orchestrator' AND status = 'active'",
            string(conn, "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'uq_run_seats_orchestrator'"),
            "the new index exists on the new literal"
        )
        assertFailsWith<SQLException>("a second ACTIVE run-token row for R1 must be rejected") {
            insertSeat(conn, BaselineDataset.id("seed42-r1-second-token"), R1, null, "orchestrator", attempt = 3, hash = "a6".repeat(32))
        }
        // Control: the same row ENDED is accepted, so the rejection above is the active run-token bound and nothing else.
        val ended = BaselineDataset.id("seed42-r1-ended-token")
        insertSeat(conn, ended, R1, null, "orchestrator", attempt = 3, hash = "a6".repeat(32), ended = "superseded")
        conn.createStatement().use { it.executeUpdate("DELETE FROM run_seats WHERE id = x'${hex(ended)}'") }

        val counts = before ?: error("SeedV42.seed did not run before the migration")
        for ((table, rows) in SeedV29.afterRelocation(counts) - "data_steps") {
            assertEquals(rows, count(conn, table), "$table row count changed across V42")
        }
    }

    // ---------------------------------------------------------------------------------------------------------- helpers

    private val REWRITTEN =
        listOf(
            "run_seats" to "seat",
            "notes" to "seat",
            "notes" to "owner_seat",
            "decision_requests" to "raised_by_seat",
            "decision_requests" to "answered_seat"
        )

    private fun renamed(
        row: Map<String, Any?>,
        vararg columns: String
    ): Map<String, Any?> =
        buildMap {
            for (column in columns) {
                if (column !in row) continue
                RENAMED[row[column]]?.let { put(column, it) }
            }
        }

    private fun insertRun(
        conn: Connection,
        id: ByteArray
    ) = BaselineDataset.insert(
        conn,
        "runs",
        "id" to id,
        "root_id" to ROOT,
        "status" to "open",
        "opened_at" to TS,
        "stall_after_s" to 600,
        "version" to 1
    )

    @Suppress("LongParameterList") // one seat row: each argument is a column the assertions name
    private fun insertSeat(
        conn: Connection,
        id: ByteArray,
        run: ByteArray,
        item: ByteArray?,
        seat: String,
        attempt: Int,
        hash: String,
        ended: String? = null
    ) = BaselineDataset.insert(
        conn,
        "run_seats",
        "id" to id,
        "run_id" to run,
        "item_id" to item,
        "seat" to seat,
        "attempt" to attempt,
        "principal_id" to "actor-one",
        "token_hash" to hash,
        "status" to if (ended == null) "active" else "ended",
        "outcome" to ended,
        "assigned_at" to TS,
        "ended_at" to if (ended == null) null else TS
    )

    private fun insertNote(
        conn: Connection,
        key: String,
        seat: String,
        ownerSeat: String
    ) = BaselineDataset.insert(
        conn,
        "notes",
        "id" to BaselineDataset.id("note:seed42:$key"),
        "work_item_id" to MEMBER,
        "key" to key,
        "role" to "work",
        "body" to "Seeded $key",
        "created_at" to TS,
        "modified_at" to TS,
        "version" to 1,
        "owner_id" to "actor-one",
        "seat" to seat,
        "owner_seat" to ownerSeat
    )

    private fun insertDecision(
        conn: Connection,
        id: ByteArray,
        raisedBySeat: String,
        answeredSeat: String,
        dedupeKey: String
    ) = BaselineDataset.insert(
        conn,
        "decision_requests",
        "id" to id,
        "root_id" to ROOT,
        "run_id" to R1,
        "class" to "deviation",
        "answerers" to "director-or-human",
        "severity" to "normal",
        "status" to "answered",
        "dedupe_key" to dedupeKey,
        "scope_key" to "root",
        "question" to "Seeded $dedupeKey?",
        "options" to """[{"key":"keep","label":"Keep"}]""",
        "raised_by_id" to "actor-one",
        "raised_by_kind" to "subagent",
        "raised_by_seat" to raisedBySeat,
        "raised_at" to TS,
        "on_expiry" to "escalate",
        "answer_option" to "keep",
        "answered_by_id" to "actor-one",
        "answered_by_kind" to "subagent",
        "answered_run_id" to R1,
        "answered_seat" to answeredSeat,
        "answered_at" to TS,
        "version" to 1
    )

    /** seat, token_hash, status, attempt, item_id (hex, null for a run-scoped row). */
    private fun seatRow(
        conn: Connection,
        id: ByteArray
    ): List<String?> =
        conn.createStatement().use { st ->
            st.executeQuery("SELECT seat, token_hash, status, attempt, hex(item_id) FROM run_seats WHERE id = x'${hex(id)}'").use { rs ->
                check(rs.next()) { "seat ${hex(id)} vanished" }
                listOf(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5)?.lowercase()?.ifEmpty { null })
            }
        }

    /** seat, owner_seat. */
    private fun noteSeats(
        conn: Connection,
        key: String
    ): List<String?> =
        conn.createStatement().use { st ->
            st.executeQuery("SELECT seat, owner_seat FROM notes WHERE key = '$key'").use { rs ->
                check(rs.next()) { "note $key vanished" }
                listOf(rs.getString(1), rs.getString(2))
            }
        }

    /** raised_by_seat, answered_seat, version. */
    private fun decisionSeats(
        conn: Connection,
        id: ByteArray
    ): List<String?> =
        conn.createStatement().use { st ->
            st
                .executeQuery("SELECT raised_by_seat, answered_seat, version FROM decision_requests WHERE id = x'${hex(id)}'")
                .use { rs ->
                    check(rs.next()) { "decision ${hex(id)} vanished" }
                    listOf(rs.getString(1), rs.getString(2), rs.getString(3))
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
