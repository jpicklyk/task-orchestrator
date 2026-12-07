package io.github.jpicklyk.mcptask.current.telemetry

import io.github.jpicklyk.mcptask.current.platform.calltelemetry.CallLogSink
import io.github.jpicklyk.mcptask.current.platform.port.CallLogFold
import io.github.jpicklyk.mcptask.current.platform.port.UnitOfWork
import io.github.jpicklyk.mcptask.current.telemetry.internal.app.UsageDailyFolder
import io.github.jpicklyk.mcptask.current.telemetry.internal.wire.CallLogWriter

/** The telemetry slice's contributions to the server: the call-log writer and the daily usage fold. */
object TelemetryTools {
    /** The batched call-log writer over [store]; with [runStore], each batch also adds its runs' observed tokens. */
    fun callLogWriter(
        unitOfWork: UnitOfWork<*>,
        store: CallLogStore,
        runStore: ObservedRunTokens?
    ): CallLogJob {
        val writer = CallLogWriter(unitOfWork, store, runStore = runStore)
        return object : CallLogJob, CallLogSink by writer {
            override suspend fun start() = writer.start()

            override suspend fun stop() = writer.stop()
        }
    }

    /** The fold of completed days of `call_log` into `usage_daily`, run by the retention pruner. */
    fun usageFold(unitOfWork: UnitOfWork<TelemetryStoreProvider>): CallLogFold = UsageDailyFolder(unitOfWork)
}
