package io.github.jpicklyk.mcptask.current.platform.shutdown

/** Background work a slice contributes: the server starts it and registers [stop] as a cleanup action. */
interface BackgroundJob {
    suspend fun start()

    suspend fun stop()
}
