package io.github.jpicklyk.mcptask.current.lifecycle

import io.github.jpicklyk.mcptask.current.lifecycle.internal.app.AcceptanceFactsReader
import io.github.jpicklyk.mcptask.current.platform.port.UnitOfWork
import java.time.Instant
import java.util.UUID

/** When an item last left terminal, the instant an earlier answer about it stops counting (decision 0012). */
fun interface LastLeftTerminal {
    /** The time [itemId] last left terminal, or null when it never did. Joins the caller's unit. */
    suspend fun at(itemId: UUID): Instant?

    companion object {
        /** Reads the event log through [unitOfWork]: the same read the acceptance gate makes. */
        fun over(unitOfWork: UnitOfWork<LifecycleStoreProvider>): LastLeftTerminal =
            LastLeftTerminal { itemId -> unitOfWork.read { AcceptanceFactsReader.lastLeftTerminalAt(stores, itemId) } }
    }
}
