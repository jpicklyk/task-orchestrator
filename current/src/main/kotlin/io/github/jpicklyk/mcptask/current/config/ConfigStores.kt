package io.github.jpicklyk.mcptask.current.config

import io.github.jpicklyk.mcptask.current.config.internal.sqlite.SqliteConfigStore
import io.github.jpicklyk.mcptask.current.platform.sqlite.DatabaseManager

/** The config slice's store factory: callers outside the slice build its SQLite config store here, not by naming its class. */
object ConfigStores {
    /** The SQLite [ConfigStore] over [db]. */
    fun sqlite(db: DatabaseManager): ConfigStore = SqliteConfigStore(db)
}
