package io.github.jpicklyk.mcptask.current.telemetry

import io.github.jpicklyk.mcptask.current.platform.sqlite.DatabaseManager
import io.github.jpicklyk.mcptask.current.telemetry.internal.sqlite.SqliteCallLogStore
import io.github.jpicklyk.mcptask.current.telemetry.internal.sqlite.SqliteUsageDailyStore

/** The telemetry slice's store factory: callers outside the slice build its SQLite telemetry stores here, not by naming their classes. */
object TelemetryStores {
    /** The SQLite [CallLogStore] over [db]. */
    fun callLog(db: DatabaseManager): CallLogStore = SqliteCallLogStore(db)

    /** The SQLite [UsageDailyStore] over [db]. */
    fun usageDaily(db: DatabaseManager): UsageDailyStore = SqliteUsageDailyStore(db)
}
