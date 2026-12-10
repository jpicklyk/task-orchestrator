package io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.seeds

import io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.BaselineDataset
import io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.MigrationSeed
import io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.UpgradeHarness
import java.sql.Connection
import java.sql.SQLException
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull

/**
 * V44 recreates `decision_requests` so the `answer_decided_by` CHECK also admits `orchestrator`. Nothing else changes: every
 * column, default, other CHECK, index and foreign key survives, rows are copied unchanged with their rowids, and no row is
 * rewritten.
 *
 * The harness compares every column of every pre-existing row ([expected] stays empty). [seed] adds the shapes the rebuild must
 * carry: answered rows by `user`, `director` and with no provenance, an open row routed to the user, an acknowledged row routed to
 * the director, and a withdrawn row sharing its key with an open row (the partial unique index must keep allowing that).
 *
 * Oracle: the migration assessment of item 317646b3. Nothing here is read back from the migration file.
 */
object SeedV44 : MigrationSeed(44) {
    private val ROOT = BaselineDataset.id("root")
    private val ANSWERED_USER = BaselineDataset.id("seed44-answered-user")
    private val ANSWERED_DIRECTOR = BaselineDataset.id("seed44-answered-director")
    private val ANSWERED_NONE = BaselineDataset.id("seed44-answered-none")
    private val OPEN_USER = BaselineDataset.id("seed44-open-user")
    private val ACK_DIRECTOR = BaselineDataset.id("seed44-ack-director")
    private val WITHDRAWN = BaselineDataset.id("seed44-withdrawn")
    private val OPEN_SAME_KEY = BaselineDataset.id("seed44-open-same-key")
    private val EXTRA = BaselineDataset.id("seed44-extra")
    private val TS = BaselineDataset.TS
    private const val OPTIONS = """[{"key":"a","label":"A"}]"""

    @Volatile
    private var before: Map<String, Int>? = null

    @Volatile
    private var columnsBefore: List<String>? = null

    @Volatile
    private var indexesBefore: List<Pair<String, String?>>? = null

    @Volatile
    private var foreignKeysBefore: List<String>? = null

    @Volatile
    private var rowidsBefore: Map<String, Long>? = null

    override fun seed(conn: Connection) {
        insert(
            conn,
            ANSWERED_USER,
            "s44-answered-user",
            "answered",
            "answer_option" to "a",
            "answered_by_id" to "s44-answerer",
            "answered_by_kind" to "agent",
            "answered_at" to TS,
            "answer_decided_by" to "user",
            "answer_basis" to "relayed",
            "answer_relayed" to 1,
            "answer_links" to """[{"kind":"url","ref":"https://example.test/x"}]"""
        )
        insert(
            conn,
            ANSWERED_DIRECTOR,
            "s44-answered-director",
            "answered",
            "answer_option" to "a",
            "answered_by_id" to "s44-answerer",
            "answered_by_kind" to "agent",
            "answered_at" to TS,
            "answer_decided_by" to "director",
            "answer_basis" to "autonomy",
            "answer_relayed" to 0,
            "answer_within_autonomy" to 1
        )
        insert(
            conn,
            ANSWERED_NONE,
            "s44-answered-none",
            "answered",
            "answer_option" to "a",
            "answered_by_id" to "s44-answerer",
            "answered_by_kind" to "agent",
            "answered_at" to TS
        )
        insert(conn, OPEN_USER, "s44-open-user", "open", "waiting_on" to "user", "waiting_reason" to "needs the user")
        insert(
            conn,
            ACK_DIRECTOR,
            "s44-ack-director",
            "acknowledged",
            "ack_by_id" to "s44-acker",
            "ack_by_kind" to "agent",
            "ack_at" to TS,
            "waiting_on" to "director"
        )
        insert(conn, WITHDRAWN, "s44-shared-key", "withdrawn")
        insert(conn, OPEN_SAME_KEY, "s44-shared-key", "open")
        before = UpgradeHarness.userTables(conn).associateWith { scalar(conn, "SELECT count(*) FROM $it").toInt() }
        columnsBefore = columns(conn)
        indexesBefore = indexes(conn)
        foreignKeysBefore = foreignKeys(conn)
        rowidsBefore = rowids(conn)
    }

    // expected() keeps its default (an empty map): the harness compares every column of every pre-existing row exactly.

    override fun verify(conn: Connection) {
        assertEquals(columnsBefore, columns(conn), "decision_requests keeps its columns, types, defaults and order")
        assertEquals(indexesBefore, indexes(conn), "decision_requests keeps its four indexes")
        assertEquals(foreignKeysBefore, foreignKeys(conn), "decision_requests keeps its foreign keys")
        assertEquals(emptyList(), triggers(conn), "decision_requests has no trigger")
        assertEquals(rowidsBefore, rowids(conn), "every row keeps its rowid")
        assertEquals(
            7L,
            scalar(conn, "SELECT count(*) FROM decision_requests WHERE dedupe_key LIKE 's44-%'"),
            "the seven seeded rows survive"
        )
        val counts = before ?: error("SeedV44.seed did not run before the migration")
        for ((table, rows) in SeedV29.afterRelocation(counts) - "data_steps") {
            assertEquals(rows, scalar(conn, "SELECT count(*) FROM $table").toInt(), "$table row count changed across V44")
        }
        verifyChecks(conn)
        verifyKeyIndex(conn)
    }

    /** The widened CHECK admits `orchestrator` and NULL, still refuses anything else; the other CHECKs are unchanged. */
    private fun verifyChecks(conn: Connection) {
        fun write(
            column: String,
            value: String?
        ) {
            conn.prepareStatement("UPDATE decision_requests SET $column = ? WHERE id = ?").use { ps ->
                if (value == null) ps.setNull(1, java.sql.Types.NULL) else ps.setString(1, value)
                ps.setBytes(2, OPEN_SAME_KEY)
                ps.executeUpdate()
            }
        }

        fun stored(column: String): String? =
            conn.createStatement().use { st ->
                st.executeQuery("SELECT $column FROM decision_requests WHERE id = x'${hex(OPEN_SAME_KEY)}'").use { rs ->
                    check(rs.next())
                    rs.getString(1)
                }
            }

        fun accepts(
            column: String,
            value: String
        ) {
            write(column, value)
            assertEquals(value, stored(column), "control: $column accepts $value")
            write(column, null)
            assertNull(stored(column), "$column accepts NULL again")
        }

        fun refuses(
            column: String,
            value: String
        ) {
            assertFailsWith<SQLException>("$column must refuse $value") { write(column, value) }
            assertNull(stored(column), "the refused write left $column NULL")
        }
        for (value in listOf("user", "director", "orchestrator")) accepts("answer_decided_by", value)
        refuses("answer_decided_by", "agent")
        refuses("answer_decided_by", "Orchestrator")
        refuses("waiting_on", "nobody")
        refuses("answer_basis", "guess")
        assertFailsWith<SQLException>("an answered row without answered_at is refused by the table CHECK") {
            conn.createStatement().use { st ->
                st.executeUpdate("UPDATE decision_requests SET status = 'answered' WHERE id = x'${hex(OPEN_SAME_KEY)}'")
            }
        }
    }

    /** The partial unique index still refuses a second non-withdrawn row on a key and still allows a withdrawn one. */
    private fun verifyKeyIndex(conn: Connection) {
        assertFailsWith<SQLException>("a second non-withdrawn row on the same key is refused") {
            insert(conn, EXTRA, "s44-shared-key", "open")
        }
        insert(conn, EXTRA, "s44-shared-key", "withdrawn")
    }

    private fun insert(
        conn: Connection,
        id: ByteArray,
        dedupeKey: String,
        status: String,
        vararg more: Pair<String, Any?>
    ) {
        val values =
            linkedMapOf<String, Any?>(
                "id" to id,
                "root_id" to ROOT,
                "class" to "question",
                "answerers" to "any-actor",
                "severity" to "low",
                "status" to status,
                "dedupe_key" to dedupeKey,
                "scope_key" to "root",
                "question" to "Which one?",
                "options" to OPTIONS,
                "raised_by_id" to "s44-principal",
                "raised_by_kind" to "agent",
                "raised_at" to TS,
                "on_expiry" to "escalate"
            )
        for ((k, v) in more) values[k] = v
        val names = values.keys.joinToString { "\"$it\"" }
        val marks = values.keys.joinToString { "?" }
        conn.prepareStatement("INSERT INTO decision_requests ($names) VALUES ($marks)").use { ps ->
            values.values.forEachIndexed { i, v ->
                when (v) {
                    null -> ps.setNull(i + 1, java.sql.Types.NULL)
                    is ByteArray -> ps.setBytes(i + 1, v)
                    is Int -> ps.setInt(i + 1, v)
                    else -> ps.setString(i + 1, v.toString())
                }
            }
            ps.executeUpdate()
        }
    }

    private fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }

    /** name, type, notnull, default, pk of each column in order. */
    private fun columns(conn: Connection): List<String> =
        conn.createStatement().use { st ->
            st.executeQuery("PRAGMA table_xinfo(decision_requests)").use { rs ->
                buildList {
                    while (rs.next()) {
                        add(
                            "${rs.getString(
                                "name"
                            )}|${rs.getString("type").uppercase()}|${rs.getInt("notnull")}|${rs.getString("dflt_value")}|${rs.getInt("pk")}"
                        )
                    }
                }
            }
        }

    private fun indexes(conn: Connection): List<Pair<String, String?>> =
        conn.createStatement().use { st ->
            st
                .executeQuery(
                    "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'decision_requests' " +
                        "AND name NOT LIKE 'sqlite_%' ORDER BY name"
                ).use { rs -> buildList { while (rs.next()) add(rs.getString(1) to rs.getString(2)) } }
        }

    private fun triggers(conn: Connection): List<String> =
        conn.createStatement().use { st ->
            st
                .executeQuery("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'decision_requests' ORDER BY name")
                .use { rs -> buildList { while (rs.next()) add(rs.getString(1)) } }
        }

    private fun foreignKeys(conn: Connection): List<String> =
        conn
            .createStatement()
            .use { st ->
                st.executeQuery("PRAGMA foreign_key_list(decision_requests)").use { rs ->
                    buildList {
                        while (rs.next()) {
                            add("${rs.getString("from")}->${rs.getString("table")}.${rs.getString("to")} ${rs.getString("on_delete")}")
                        }
                    }
                }
            }.sorted()

    private fun rowids(conn: Connection): Map<String, Long> =
        conn.createStatement().use { st ->
            st.executeQuery("SELECT hex(id), rowid FROM decision_requests WHERE dedupe_key LIKE 's44-%'").use { rs ->
                buildMap { while (rs.next()) put(rs.getString(1), rs.getLong(2)) }
            }
        }

    private fun scalar(
        conn: Connection,
        sql: String
    ): Long = conn.createStatement().use { st -> st.executeQuery(sql).use { rs -> if (rs.next()) rs.getLong(1) else 0L } }
}
