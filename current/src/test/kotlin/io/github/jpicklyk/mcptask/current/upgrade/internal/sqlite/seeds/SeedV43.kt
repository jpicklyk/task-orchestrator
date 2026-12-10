package io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.seeds

import io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.BaselineDataset
import io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.MigrationSeed
import io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.UpgradeHarness
import java.sql.Connection
import kotlin.test.assertEquals

/**
 * V43 deletes the later row of each reverse RELATES_TO pair. It changes data only: no table, column, index or constraint changes.
 *
 * The harness fails any seeded row that vanishes, so this seed holds no reverse pair: the baseline has none, and the pair cases are
 * in `RelatesToPairsAcrossV43Test`. Here the baseline edges and every table's row count must survive untouched.
 *
 * Oracle: the work item's migration assessment (f7a826dd). Nothing here is read back from the migration file.
 */
object SeedV43 : MigrationSeed(43) {
    @Volatile
    private var before: Map<String, Int>? = null

    override fun seed(conn: Connection) {
        before = UpgradeHarness.userTables(conn).associateWith { count(conn, it) }
    }

    override fun verify(conn: Connection) {
        assertEquals(
            1L,
            scalar(
                conn,
                "SELECT count(*) FROM dependencies WHERE type = 'RELATES_TO' " +
                    "AND from_item_id = x'${hex(BaselineDataset.id("task1"))}' AND to_item_id = x'${hex(BaselineDataset.id("task3"))}'"
            ),
            "the baseline RELATES_TO edge survives"
        )
        val counts = before ?: error("SeedV43.seed did not run before the migration")
        for ((table, rows) in SeedV29.afterRelocation(counts) - "data_steps") {
            assertEquals(rows, count(conn, table), "$table row count changed across V43")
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
}
