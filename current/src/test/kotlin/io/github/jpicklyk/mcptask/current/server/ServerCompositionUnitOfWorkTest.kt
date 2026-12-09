package io.github.jpicklyk.mcptask.current.server

import io.github.jpicklyk.mcptask.current.platform.eventrecording.UnscopedUnitOfWork
import io.github.jpicklyk.mcptask.current.platform.settings.AppConfig
import io.github.jpicklyk.mcptask.current.platform.shutdown.ShutdownCoordinator
import io.github.jpicklyk.mcptask.current.platform.sqlite.DatabaseManager
import io.github.jpicklyk.mcptask.current.platform.sqlite.SqliteUnitOfWork
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.extension.RegisterExtension
import kotlin.test.assertIs
import kotlin.test.assertSame

/**
 * Review follow-up B3 (item 9343ad8d): production wiring. The composition root must wire the real SQLite-backed
 * unit of work (a transaction boundary), not the no-transaction [UnscopedUnitOfWork] default of ToolExecutionContext.
 * Oracle: the P5a declarations, ServerComposition.build(): `unitOfWork = SqliteUnitOfWork(databaseManager,
 * repositoryProvider, clock, apiWiring.eventRecorder)` handed to both CompositionResult and ToolExecutionContext.
 */
class ServerCompositionUnitOfWorkTest {
    @RegisterExtension
    @JvmField
    val sqlite = SqliteTestDatabase.perMethod()

    private fun buildDatabaseManager(): DatabaseManager = sqlite.db.databaseManager

    @Test
    fun `the composition wires a SqliteUnitOfWork shared by the result and the tool context`() {
        val composition =
            ServerComposition(
                appConfig = AppConfig.fromEnv { null },
                databaseManager = buildDatabaseManager(),
                shutdownCoordinator = ShutdownCoordinator(),
            ).build()

        assertIs<SqliteUnitOfWork<*>>(composition.unitOfWork, "CompositionResult.unitOfWork must be the SQLite unit of work")
        assertIs<SqliteUnitOfWork<*>>(composition.toolContext.unitOfWork, "ToolExecutionContext must get the SQLite unit of work")
        assertSame(composition.unitOfWork, composition.toolContext.unitOfWork, "one unit of work instance is shared")
    }
}
