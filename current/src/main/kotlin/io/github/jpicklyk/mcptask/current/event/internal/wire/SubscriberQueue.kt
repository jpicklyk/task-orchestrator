package io.github.jpicklyk.mcptask.current.event.internal.wire

import kotlinx.coroutines.channels.Channel

/**
 * The bounded queue of one [ApiEventBus] subscriber: any number of publishers, one consumer.
 *
 * When full, [offer] drops the oldest event and widens the pending [Loss]. Drops come only from the front, so the
 * hole is always before everything still queued. [take] empties the queue, so a later drop is a hole behind the whole
 * batch: however fast events arrive, each loss comes with the events that survived it.
 *
 * @param capacity Events held at once; at least 1.
 */
internal class SubscriberQueue(
    private val capacity: Int,
) {
    /** What [take] returns: the [loss], if any, lies before all of [events], which is never empty. */
    class Batch(
        val loss: Loss?,
        val events: List<ApiEvent>,
    )

    /** Events dropped since the last [take]: the ids of the first and of the highest one. */
    class Loss(
        val firstDropped: Long,
        val highestDropped: Long,
    )

    /** Guards the three fields below; never held across a suspension. */
    private val lock = Any()
    private val events = ArrayDeque<ApiEvent>()
    private var loss: Loss? = null
    private var closed = false

    /** Wakes the waiting consumer. Conflated: one token is enough, because [take] re-reads the state after it. */
    private val signal = Channel<Unit>(Channel.CONFLATED)

    /**
     * Appends [event], dropping the oldest one when full. Never waits; does nothing once closed.
     *
     * @return false when an event was dropped to make room.
     */
    fun offer(event: ApiEvent): Boolean {
        val dropped =
            synchronized(lock) {
                if (closed) return true
                val oldest = if (events.size >= capacity) events.removeFirstOrNull() else null
                if (oldest != null) {
                    val pending = loss
                    loss = Loss(pending?.firstDropped ?: oldest.id, maxOf(pending?.highestDropped ?: oldest.id, oldest.id))
                }
                events.addLast(event)
                oldest != null
            }
        signal.trySend(Unit)
        return !dropped
    }

    /** Removes everything queued, with the pending loss, waiting for an event if there is none; null once closed and drained. */
    suspend fun take(): Batch? {
        while (true) {
            synchronized(lock) {
                // A loss never waits alone: the offer that dropped an event also queued one.
                if (events.isNotEmpty()) {
                    val batch = Batch(loss, events.toList())
                    loss = null
                    events.clear()
                    return batch
                }
                if (closed) return null
            }
            // Fails at once when the queue is closed meanwhile; the state read above then ends the loop.
            signal.receiveCatching()
        }
    }

    /** Refuses further events; what is queued can still be taken. Idempotent. */
    fun close() {
        synchronized(lock) { closed = true }
        signal.close()
    }
}
