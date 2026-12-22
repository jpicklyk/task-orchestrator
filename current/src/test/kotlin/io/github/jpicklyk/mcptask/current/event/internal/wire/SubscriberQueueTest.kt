package io.github.jpicklyk.mcptask.current.event.internal.wire

import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Test

/** What the bus cannot reach on purpose: once unsubscribed, a listener is no longer found by a publish. */
class SubscriberQueueTest {
    @Test
    fun `an event offered after close is not queued`(): Unit =
        runBlocking {
            val queue = SubscriberQueue(capacity = 1)
            queue.close()
            queue.offer(ApiEvent(id = 1, event = ApiEventType.ITEM_CREATED))

            assertNull(queue.take())
        }
}
