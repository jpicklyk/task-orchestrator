package io.github.jpicklyk.mcptask.current.dependency

import io.github.jpicklyk.mcptask.current.model.dependency.Dependency
import io.github.jpicklyk.mcptask.current.model.dependency.DependencyType
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.UpgradeHarness
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.extension.RegisterExtension
import java.nio.ByteBuffer
import java.sql.DriverManager
import java.time.Instant
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals

/**
 * V43 leaves one row per RELATES_TO pair (item f7a826dd). Databases written before the service rejected a reverse duplicate may hold
 * both `a -> b` and `b -> a`; V43 keeps the row with the earliest `created_at` (a tie goes to the smaller id) and deletes its reverse
 * twin. A lone RELATES_TO row, a mutual BLOCKS pair, a RELATES_TO beside a BLOCKS between the same items, and a self-edge stay.
 *
 * Method: the rows are written through the production stores into a migrated file, V43 is unrecorded, and plain Flyway migrates the
 * file again, applying V43 to it. The seed dataset of the upgrade harness holds no reverse pair (the harness fails any vanished
 * seeded row), so the pair cases live here.
 */
@Timeout(value = 600, unit = TimeUnit.SECONDS)
class RelatesToPairsAcrossV43Test {
    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod()

    private val early = Instant.parse("2026-01-01T00:00:00Z")
    private val late = Instant.parse("2026-02-01T00:00:00Z")

    private fun uid(n: Int) = UUID.fromString("00000000-0000-0000-0000-%012d".format(n))

    private suspend fun item(title: String): UUID =
        db
            .repositoryProvider()
            .workItemRepository()
            .create(WorkItem(title = title))
            .id

    private suspend fun row(
        id: UUID,
        from: UUID,
        to: UUID,
        type: DependencyType,
        at: Instant
    ) {
        db.repositoryProvider().dependencyRepository().create(
            Dependency(id = id, fromItemId = from, toItemId = to, type = type, createdAt = at)
        )
    }

    private fun bytes(id: UUID): ByteArray =
        ByteBuffer
            .allocate(16)
            .putLong(id.mostSignificantBits)
            .putLong(id.leastSignificantBits)
            .array()

    private fun insertSelfEdge(
        id: UUID,
        item: UUID
    ) {
        DriverManager.getConnection(db.db.jdbcUrl).use { c ->
            c
                .prepareStatement(
                    "INSERT INTO dependencies (id, from_item_id, to_item_id, type, created_at) VALUES (?, ?, ?, 'RELATES_TO', '2026-01-01 00:00:00.000')"
                ).use { st ->
                    st.setBytes(1, bytes(id))
                    st.setBytes(2, bytes(item))
                    st.setBytes(3, bytes(item))
                    st.executeUpdate()
                }
        }
    }

    private fun applyV43() {
        DriverManager.getConnection(db.db.jdbcUrl).use { c ->
            c.createStatement().use { it.executeUpdate("DELETE FROM flyway_schema_history WHERE version IN ('43', '44')") }
        }
        UpgradeHarness.migrate(db.db.jdbcUrl)
    }

    /** The stored dependency ids, read by SQL: the domain type refuses a self-edge a legacy file may hold. */
    private fun ids(): Set<UUID> =
        DriverManager.getConnection(db.db.jdbcUrl).use { c ->
            c.createStatement().use { st ->
                st.executeQuery("SELECT id FROM dependencies").use { rs ->
                    buildSet {
                        while (rs.next()) {
                            val b = ByteBuffer.wrap(rs.getBytes(1))
                            add(UUID(b.getLong(), b.getLong()))
                        }
                    }
                }
            }
        }

    @Test
    fun `a reverse RELATES_TO pair keeps the earlier created_at whatever the ids and an equal created_at keeps the smaller id`(): Unit =
        runBlocking {
            val a = item("A")
            val b = item("B")
            val c = item("C")
            val d = item("D")
            row(uid(5), a, b, DependencyType.RELATES_TO, early) // the earlier row has the LARGER id: only created_at keeps it
            row(uid(1), b, a, DependencyType.RELATES_TO, late)
            row(uid(9), c, d, DependencyType.RELATES_TO, early)
            row(uid(3), d, c, DependencyType.RELATES_TO, early) // equal created_at: the smaller id survives

            applyV43()

            assertEquals(setOf(uid(5), uid(3)), ids())
        }

    @Test
    fun `rows that are not a reverse RELATES_TO pair survive and a rerun deletes nothing`(): Unit =
        runBlocking {
            val a = item("A")
            val b = item("B")
            val c = item("C")
            val d = item("D")
            val e = item("E")
            row(uid(1), a, c, DependencyType.RELATES_TO, early) // lone
            row(uid(2), d, e, DependencyType.BLOCKS, early) // mutual blocks, kept by V22
            row(uid(3), e, d, DependencyType.BLOCKS, late)
            row(uid(4), b, e, DependencyType.RELATES_TO, early) // relates beside blocks on the same ends
            row(uid(5), b, e, DependencyType.BLOCKS, early)
            val self = item("S")
            insertSelfEdge(uid(6), self) // the service refuses it, a legacy file may hold one: it has no reverse twin
            val all = setOf(uid(1), uid(2), uid(3), uid(4), uid(5), uid(6))

            applyV43()
            assertEquals(all, ids())

            applyV43()
            assertEquals(all, ids(), "a second application deletes nothing")
        }

    @Test
    fun `a stored pair reads as one relationship after V43`(): Unit =
        runBlocking {
            val a = item("A")
            val b = item("B")
            val deps = db.repositoryProvider().dependencyRepository()
            row(uid(1), a, b, DependencyType.RELATES_TO, early)
            row(uid(2), b, a, DependencyType.RELATES_TO, late)
            assertEquals(2, deps.findByItemId(a).size, "control: the legacy pair lists twice")

            applyV43()

            assertEquals(listOf(uid(1)), deps.findByItemId(a).map { it.id })
            assertEquals(listOf(uid(1)), deps.findByItemId(b).map { it.id })
        }
}
