package io.github.jpicklyk.mcptask.current.event

import io.github.jpicklyk.mcptask.current.event.internal.wire.ApiEventBus
import io.github.jpicklyk.mcptask.current.event.internal.wire.ItemsReadHistory
import io.github.jpicklyk.mcptask.current.platform.port.EventStore

/**
 * The event slice's contributions to the server: the `items_read` selects and the SSE stream, so the server names no
 * `event.internal` type.
 */
object EventTools {
    /** `items_read` select `history`: the transition audit trail read from the event log. */
    val itemsReadHistory = ItemsReadHistory.select

    /** The SSE stream projecting [source], replaying at most [bufferSize] rows to a resuming subscriber. */
    fun stream(
        bufferSize: Int,
        source: EventStore
    ): EventStream = ApiEventBus(bufferSize = bufferSize, source = source)
}
