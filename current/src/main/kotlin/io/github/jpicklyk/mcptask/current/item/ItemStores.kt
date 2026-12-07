package io.github.jpicklyk.mcptask.current.item

import io.github.jpicklyk.mcptask.current.item.internal.sqlite.SQLiteWorkItemRepository
import io.github.jpicklyk.mcptask.current.platform.port.Clock
import io.github.jpicklyk.mcptask.current.platform.sqlite.DatabaseManager

/** The item slice's store factory: callers outside the slice build its SQLite work item repository here, not by naming its class. */
object ItemStores {
    /** The SQLite [WorkItemRepository] over [db], reading time from [clock]. */
    fun sqlite(
        db: DatabaseManager,
        clock: Clock
    ): WorkItemRepository = SQLiteWorkItemRepository(db, clock)
}
