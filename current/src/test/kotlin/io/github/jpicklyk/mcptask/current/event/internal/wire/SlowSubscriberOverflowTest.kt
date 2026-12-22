package io.github.jpicklyk.mcptask.current.event.internal.wire

import io.github.jpicklyk.mcptask.current.platform.port.EventStore
import io.github.jpicklyk.mcptask.current.test.FROM_START
import io.github.jpicklyk.mcptask.current.test.InMemoryEventStore
import io.github.jpicklyk.mcptask.current.test.emit
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.yield
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import java.util.concurrent.atomic.AtomicLong
import kotlin.time.Duration.Companion.seconds

/**
 * A subscriber that falls behind its bounded queue: it gets one `sync.lost` (`queue_overflow`) where the hole is, then
 * the newest events the queue holds.
 *
 * Most cases publish first, [ApiEventBus.unsubscribe], then collect: what is queued drains and the flow ends, so the
 * whole delivery can be compared. The timeout runs each test in its own thread because a busy loop in a publish would
 * never reach a coroutine cancellation point.
 */
@Timeout(value = 30, threadMode = Timeout.ThreadMode.SEPARATE_THREAD)
class SlowSubscriberOverflowTest {
    private val bus = ApiEventBus(connectionQueueSize = QUEUE, source = InMemoryEventStore())

    @Test
    fun `filling the queue exactly delivers every event and no marker`(): Unit =
        runBlocking {
            val flow = bus.connect(SUB, emptySet())
            val published = emitIds(QUEUE)
            bus.unsubscribe(SUB)

            assertEquals(rows(published), delivered(flow.toList()))
        }

    @Test
    fun `one event too many delivers one marker, then the newest events`(): Unit = assertOneMarkerThenNewest(published = QUEUE + 1)

    @Test
    fun `an overflow many times the queue delivers one marker, then the newest events`(): Unit =
        assertOneMarkerThenNewest(published = QUEUE * 10)

    private fun assertOneMarkerThenNewest(published: Int): Unit =
        runBlocking {
            val flow = bus.connect(SUB, emptySet())
            val ids = emitIds(published)
            bus.unsubscribe(SUB)

            assertEquals(listOf(marker(ids.first() - 1)) + rows(ids.takeLast(QUEUE)), delivered(flow.toList()))
        }

    @Test
    fun `reconnecting with the marker's id replays the dropped events`(): Unit =
        runBlocking {
            val before = emitIds(2)
            val flow = bus.connect(SUB, emptySet())
            val ids = emitIds(QUEUE + 3)
            bus.unsubscribe(SUB)
            val first = flow.toList().first()
            assertEquals(marker(before.last()), delivered(listOf(first)).single(), "the marker must precede every later event")

            val resumed = bus.connect(SUB, emptySet(), lastEventId = first.id)
            bus.unsubscribe(SUB)

            assertEquals(rows(ids), delivered(resumed.toList()))
        }

    @Test
    fun `drops wholly inside the replayed range give no marker`(): Unit =
        runBlocking {
            val flow = bus.connect(SUB, emptySet(), lastEventId = FROM_START.toLong())
            val ids = emitIds(QUEUE * 10)
            bus.unsubscribe(SUB)

            assertEquals(rows(ids), delivered(flow.toList()))
        }

    @Test
    fun `drops that end exactly at the end of the replay give no marker`(): Unit =
        runBlocking {
            val flow = bus.connect(SUB, emptySet(), lastEventId = FROM_START.toLong())
            val replayed = emitIds(3)
            val live = mutableListOf<Long>()
            val received = mutableListOf<ApiEvent>()
            flow.collect { event ->
                received += event
                if (event.id == replayed.first()) {
                    // The replay is read, not yet delivered: a full queue of new rows pushes out the three replayed ones only.
                    live += emitIds(QUEUE)
                    bus.unsubscribe(SUB)
                }
            }

            assertEquals(rows(replayed + live), delivered(received))
        }

    @Test
    fun `drops that start inside the replayed range and run past it give a marker at the end of the replay`(): Unit =
        runBlocking {
            val flow = bus.connect(SUB, emptySet(), lastEventId = FROM_START.toLong())
            val replayed = emitIds(3)
            val live = mutableListOf<Long>()
            val received = mutableListOf<ApiEvent>()
            flow.collect { event ->
                received += event
                if (event.id == replayed.first()) {
                    // The replay is read, not yet delivered: these six push the three replayed rows and two more out.
                    live += emitIds(QUEUE + 2)
                    bus.unsubscribe(SUB)
                }
            }

            assertEquals(rows(replayed) + marker(replayed.last()) + rows(live.takeLast(QUEUE)), delivered(received))
        }

    @Test
    fun `a listener that caught up and overflows again gets a second marker`(): Unit =
        runBlocking {
            val flow = bus.connect(SUB, emptySet())
            val first = emitIds(QUEUE + 1)
            val second = mutableListOf<Long>()
            val received = mutableListOf<ApiEvent>()
            // Bounded, so that a first burst whose newest event never arrives fails on the comparison below.
            withTimeoutOrNull(5.seconds) {
                flow.collect { event ->
                    received += event
                    // The second marker carries this id too, so the type tells the row apart.
                    if (event.event == ApiEventType.ITEM_CREATED && event.id == first.last()) {
                        second += emitIds(QUEUE + 1)
                        bus.unsubscribe(SUB)
                    }
                }
            }

            assertEquals(
                listOf(marker(first.first() - 1)) + rows(first.takeLast(QUEUE)) +
                    marker(first.last()) + rows(second.takeLast(QUEUE)),
                delivered(received),
            )
        }

    @Test
    fun `when every marker meets a new overflow, each marker is still followed by a full queue of events`(): Unit =
        runBlocking {
            val flow = bus.connect(SUB, emptySet())
            val bursts = mutableListOf(emitIds(QUEUE + 1))
            val received = mutableListOf<ApiEvent>()
            flow.collect { event ->
                received += event
                if (event.event == ApiEventType.SYNC_LOST) {
                    // Ends on the third marker, so a delivery of markers alone fails the comparison instead of hanging.
                    if (bursts.size < 3) bursts += emitIds(QUEUE + 1) else bus.unsubscribe(SUB)
                }
            }

            assertEquals(bursts.flatMap { listOf(marker(it.first() - 1)) + rows(it.takeLast(QUEUE)) }, delivered(received))
        }

    @Test
    fun `events queued before unsubscribe drain, later ones do not arrive, and the flow ends`(): Unit =
        runBlocking {
            val flow = bus.connect(SUB, emptySet())
            val queued = emitIds(2)
            bus.unsubscribe(SUB)
            emitIds(2)

            assertEquals(rows(queued), delivered(flow.toList()))
        }

    @Test
    fun `unsubscribing while the collector waits ends the flow`(): Unit =
        runBlocking {
            val flow = bus.connect(SUB, emptySet())
            // Undispatched: it runs up to its first suspension, the wait for an event.
            val collector = async(start = CoroutineStart.UNDISPATCHED) { flow.toList() }
            assertTrue(collector.isActive, "the collector must be waiting")

            bus.unsubscribe(SUB)
            val received = withTimeoutOrNull(5.seconds) { collector.await() }
            collector.cancelAndJoin()

            assertEquals(emptyList<ApiEvent>(), received, "null: the flow did not end")
        }

    @Test
    fun `publishing to a full queue while it is unsubscribed returns`(): Unit =
        runBlocking {
            val seq = AtomicLong(EventStore.SEQ_FLOOR)
            val publisher =
                launch(Dispatchers.Default) {
                    while (isActive) bus.publish(ApiEvent(id = seq.incrementAndGet(), event = ApiEventType.ITEM_UPDATED))
                }
            repeat(200) {
                val flow = bus.connect(SUB, emptySet())
                val full = seq.get() + QUEUE + 2
                while (seq.get() < full) yield()
                bus.unsubscribe(SUB)
                val received = flow.toList()
                assertTrue(received.size <= QUEUE + 1, "at most one marker and a full queue. Got: ${delivered(received)}")
            }
            publisher.cancelAndJoin()
        }

    @Test
    fun `a waiting collector receives a new event and can be cancelled`(): Unit =
        runBlocking {
            val arrived = CompletableDeferred<Long>()
            val flow = bus.connect(SUB, emptySet())
            val collector = launch(start = CoroutineStart.UNDISPATCHED) { flow.collect { arrived.complete(it.id) } }

            assertEquals(emitIds(1).single(), arrived.await())
            yield()
            collector.cancelAndJoin()

            assertEquals(0, bus.subscriberCount())
        }

    @Test
    fun `with a concurrent consumer no event past a hole arrives before its marker`(): Unit =
        runBlocking {
            val parked = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            val flow = bus.connect(SUB, emptySet())
            val received = mutableListOf<ApiEvent>()
            val collector =
                async(Dispatchers.Default) {
                    flow.collect { event ->
                        received += event
                        // Held on the first event, so the burst below always overflows.
                        if (parked.complete(Unit)) release.await()
                    }
                }
            val first = emitIds(1).single()
            parked.await()
            emitIds(QUEUE * 3)
            release.complete(Unit)
            val newest = emitIds(500).last()
            bus.unsubscribe(SUB)
            collector.await()

            var previous = first - 1
            var lastMarker: Long? = null
            var markers = 0
            for (event in received) {
                val sinceRow = lastMarker
                if (event.event == ApiEventType.SYNC_LOST) {
                    assertNull(sinceRow, "a marker must be followed by a row, not by marker ${event.id}")
                    assertEquals(previous, event.id)
                    lastMarker = event.id
                    markers++
                } else {
                    assertEquals(sinceRow != null, event.id != previous + 1, "marker and hole must agree before ${event.id}")
                    previous = event.id
                    lastMarker = null
                }
            }
            assertTrue(markers > 0, "the burst must overflow")
            assertEquals(newest, previous, "the newest event must arrive")
        }

    private suspend fun emitIds(count: Int): List<Long> = List(count) { bus.emit(ApiEventType.ITEM_CREATED).id }

    /** What a client can tell apart: the event type, its id, and why a marker was sent. */
    private fun delivered(events: List<ApiEvent>) = events.map { Triple(it.event, it.id, it.reason) }

    private fun rows(ids: List<Long>) = ids.map { Triple(ApiEventType.ITEM_CREATED, it, null as String?) }

    private fun marker(id: Long) = Triple(ApiEventType.SYNC_LOST, id, SyncLostReason.QUEUE_OVERFLOW as String?)

    private companion object {
        const val QUEUE = 4
        const val SUB = "slow"
    }
}
