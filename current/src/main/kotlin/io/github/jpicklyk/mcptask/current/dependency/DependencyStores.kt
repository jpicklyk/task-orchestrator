package io.github.jpicklyk.mcptask.current.dependency

import io.github.jpicklyk.mcptask.current.dependency.internal.sqlite.SQLiteDependencyRepository
import io.github.jpicklyk.mcptask.current.platform.sqlite.DatabaseManager

/** The dependency slice's store factory: callers outside the slice build its SQLite dependency store here, not by naming its class. */
object DependencyStores {
    /** The SQLite [DependencyStore] over [db]. */
    fun sqlite(db: DatabaseManager): DependencyStore = SQLiteDependencyRepository(db)
}
