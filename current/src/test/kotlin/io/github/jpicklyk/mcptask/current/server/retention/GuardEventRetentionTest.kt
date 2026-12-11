package io.github.jpicklyk.mcptask.current.server.retention

import io.github.jpicklyk.mcptask.current.model.event.DomainEvent
import io.github.jpicklyk.mcptask.current.model.event.EventClass
import io.github.jpicklyk.mcptask.current.model.event.EventClasses
import io.github.jpicklyk.mcptask.current.platform.port.Clock
import io.github.jpicklyk.mcptask.current.platform.port.EventStore
import io.github.jpicklyk.mcptask.current.platform.settings.RetentionSettings
import io.github.jpicklyk.mcptask.current.test.RetentionRows
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.extension.RegisterExtension
import java.time.Duration
import java.time.Instant
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals

/**
 * `guard.refused` and `rule.digest` are activity events (item 321f4235, criterion 1): the existing activity retention prunes
 * them past `eventsDays` and keeps the row at the cutoff and newer ones. Oracle: the retention contract the pruner's own tests
 * state (cutoff = now minus `eventsDays` days, strictly older is deleted). Each type has a row on each side of the cutoff, and
 * the surviving anchor row is the newest, as the sse buffer of 0 keeps exactly one row.
 *
 * Forbidden-construct declaration: none.
 */
@Timeout(value = 180, unit = TimeUnit.SECONDS)
class GuardEventRetentionTest {
    @RegisterExtension
    @JvmField
    val sqlite = SqliteTestDatabase.perMethod()

    private val now: Instant = Instant.parse("2026-06-01T12:00:00.000Z")
    private val floor = EventStore.SEQ_FLOOR
    private val cutoff: Instant = now.minus(Duration.ofDays(180))

    @Test
    fun `both types are activity class events`() {
        assertEquals(EventClass.ACTIVITY, EventClasses.of(DomainEvent.GUARD_REFUSED))
        assertEquals(EventClass.ACTIVITY, EventClasses.of(DomainEvent.RULE_DIGEST))
    }

    @Test
    fun `T6 rows strictly older than eventsDays are pruned and the cutoff row and newer ones survive`(): Unit =
        runBlocking {
            val entity = UUID.randomUUID()
            RetentionRows.insertEvent(sqlite.jdbcUrl, floor + 1, DomainEvent.GUARD_REFUSED, cutoff.minusMillis(1), entity)
            RetentionRows.insertEvent(sqlite.jdbcUrl, floor + 2, DomainEvent.RULE_DIGEST, cutoff.minusMillis(1), entity)
            RetentionRows.insertEvent(sqlite.jdbcUrl, floor + 3, DomainEvent.GUARD_REFUSED, cutoff, entity)
            RetentionRows.insertEvent(sqlite.jdbcUrl, floor + 4, DomainEvent.RULE_DIGEST, cutoff.plusMillis(1), entity)
            RetentionRows.insertEvent(sqlite.jdbcUrl, floor + 5, DomainEvent.NOTE_UPSERTED, now.minusSeconds(3600), entity)

            val pass =
                RetentionPruner(
                    unitOfWork = sqlite.unitOfWork(Clock { now }),
                    settings = RetentionSettings(callLogDays = 0, eventsDays = 180, auditEventsDays = 0, leaseHistoryDays = 0),
                    sseBufferSize = 0,
                    interval = Duration.ofHours(1)
                ).pruneOnce()

            assertEquals(2, pass.events)
            assertEquals(listOf(3L, 4L, 5L), RetentionRows.eventSeqs(sqlite.jdbcUrl).map { it - floor })
        }
}
