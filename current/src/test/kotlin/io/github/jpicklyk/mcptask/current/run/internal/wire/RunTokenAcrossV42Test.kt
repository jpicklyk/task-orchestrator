package io.github.jpicklyk.mcptask.current.run.internal.wire

import io.github.jpicklyk.mcptask.current.test.SettableClock
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.UpgradeHarness
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.extension.RegisterExtension
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Path
import java.sql.DriverManager
import java.time.Instant
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * A run token issued before V42 keeps working after it (item 18adfa9e, AC2; task-scope test plan S2). The token hash is the SHA-256
 * of the token alone, so the token resolves to the same row once V42 renames that row's seat value from `coordinator` to
 * `orchestrator`; and the owner pair of a note the run token wrote moves with it, so the token still overwrites that note on an
 * unowned key (rule 3 compares the owner pair exactly).
 *
 * Method: the world opens a run and writes the note through the production composition, then the rows are put back in their 4.x
 * form (run-token value and note owner seat `coordinator`, the V35 index on that literal) and V42 is unrecorded, and plain Flyway
 * migrates the file again, applying V42 to it. The calls after that run under the token the run was opened with.
 */
@Timeout(value = 600, unit = TimeUnit.SECONDS)
class RunTokenAcrossV42Test {
    private val clock = SettableClock(Instant.parse("2026-12-09T12:00:00Z"))

    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod(clock = clock)

    @TempDir
    lateinit var dir: Path

    @Test
    fun `a run token issued before V42 updates its run and overwrites the note it owns after V42`(): Unit =
        runBlocking {
            val w = SeatWorld.create(db.db, dir, clock)
            try {
                val run = w.open()
                val token = run.coordinatorToken
                assertTrue(w.noteUpsert(w.m2, "carry-note", token, body = "before").ok(), "the run token writes the note")

                asBeforeV42()
                UpgradeHarness.migrate(db.db.jdbcUrl)
                assertEquals(0L, scalar("SELECT count(*) FROM run_seats WHERE seat = 'coordinator'"), "V42 renamed the run-token row")
                assertEquals(
                    "orchestrator",
                    string("SELECT owner_seat FROM notes WHERE key = 'carry-note'"),
                    "V42 moved the note's owner seat"
                )

                val update = w.ops("runs_write", """{"op":"update","runId":"${run.runId}","hints":{"phase":"after"}}""", token = token)
                assertTrue(update.ok(), "the run token still passes the orchestrator check: $update")

                val overwrite = w.noteUpsert(w.m2, "carry-note", token, body = "after")
                assertTrue(overwrite.ok(), "the run token still owns its note: $overwrite")
                assertEquals("after", w.noteRow(w.m2, "carry-note")?.get("body"))

                val seats = w.seats(run).seatRows()
                assertEquals(listOf("orchestrator"), seats.map { it.getValue("seat").jsonPrimitive.content }, "runs_read seats: $seats")
            } finally {
                w.shutdown()
            }
        }

    /** The 4.x form of what the world wrote: the run token's value and the note owner seat `coordinator`, V42 not yet applied. */
    private fun asBeforeV42() =
        DriverManager.getConnection(db.db.jdbcUrl).use { c ->
            c.createStatement().use { st ->
                st.executeUpdate("UPDATE run_seats SET seat = 'coordinator' WHERE seat = 'orchestrator' AND item_id IS NULL")
                st.executeUpdate("UPDATE notes SET seat = 'coordinator' WHERE seat = 'orchestrator'")
                st.executeUpdate("UPDATE notes SET owner_seat = 'coordinator' WHERE owner_seat = 'orchestrator'")
                st.executeUpdate("DROP INDEX IF EXISTS uq_run_seats_orchestrator")
                st.executeUpdate(
                    "CREATE UNIQUE INDEX IF NOT EXISTS uq_run_seats_coordinator ON run_seats(run_id) " +
                        "WHERE seat = 'coordinator' AND status = 'active'"
                )
                // V43 and V44 are unrecorded too: Flyway's validation refuses a history that skips V42 but records a later version.
                st.executeUpdate("DELETE FROM flyway_schema_history WHERE version IN ('42', '43', '44')")
            }
            assertEquals(1L, scalar("SELECT count(*) FROM run_seats WHERE seat = 'coordinator'"), "control: the 4.x row is in place")
            assertEquals("coordinator", string("SELECT owner_seat FROM notes WHERE key = 'carry-note'"), "control: the 4.x owner seat")
        }

    private fun scalar(sql: String): Long =
        DriverManager.getConnection(db.db.jdbcUrl).use { c ->
            c.createStatement().use { st -> st.executeQuery(sql).use { rs -> if (rs.next()) rs.getLong(1) else 0L } }
        }

    private fun string(sql: String): String? =
        DriverManager.getConnection(db.db.jdbcUrl).use { c ->
            c.createStatement().use { st -> st.executeQuery(sql).use { rs -> if (rs.next()) rs.getString(1) else null } }
        }
}
