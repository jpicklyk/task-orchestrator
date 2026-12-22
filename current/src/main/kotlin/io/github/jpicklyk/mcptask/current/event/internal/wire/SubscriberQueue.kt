package io.github.jpicklyk.mcptask.current.event.internal.wire

import kotlinx.coroutines.channels.Channel

/**
 * The bounded queue of one [ApiEventBus] subscriber: any number of publishers, one consumer.
 *
 * When full, [offer] drops the oldest event and widens the pending [Loss]. Drops come only from the front, so the
 * hole is always before everything still queued: [take] returns the loss first, and the loss never takes a slot.
 *
 * @param capacity Events held at once; at least 1.
 */
internal class SubscriberQueue(
    private val capacity: Int,
) {
    /** What [take] returns. */
    sealed interface Entry

    data class Queued(
        val event: ApiEvent,
    ) : Entry

    /** Events dropped since the last [take]: the ids of the first and of the highest one. */
    data class Loss(
        val firstDropped: Long,
        val highestDropped: Long,
    ) : Entry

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

    /** The pending loss, else the oldest event, waiting for one; null once closed and drained. */
    suspend fun take(): Entry? {
        while (true) {
            synchronized(lock) {
                val pending = loss
                if (pending != null) {
                    loss = null
                    return pending
                }
                events.removeFirstOrNull()?.let { return Queued(it) }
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
