package io.github.jpicklyk.mcptask.current.platform.support

import io.github.jpicklyk.mcptask.current.model.config.PerRootConfigUnavailableException
import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.junit.jupiter.api.extension.RegisterExtension
import kotlin.test.assertEquals

/**
 * The shared per-root config-fault unit helpers: a [PerRootConfigUnavailableException] raised inside the unit block rolls
 * the unit back (the block's writes do not survive) and is rethrown to the caller after the unit returns, never mapped to
 * a store fault; every other result passes through unchanged.
 */
class ConfigFaultUnitsTest {
    @RegisterExtension
    @JvmField
    val sqlite = SqliteTestDatabase.perMethod()

    private val fault = PerRootConfigUnavailableException(rootId = null, message = "config store down")

    private suspend fun storedItems(): Long = sqlite.unitOfWork().read { stores.workItemRepository().count() }

    @Test
    fun `write helper rethrows the config fault and rolls the unit's writes back`(): Unit =
        runBlocking {
            val thrown =
                assertThrows<PerRootConfigUnavailableException> {
                    sqlite.unitOfWork().writeRethrowingConfigFault<_, Unit>("test.write") {
                        stores.workItemRepository().create(WorkItem(title = "rolled back", depth = 0))
                        throw fault
                    }
                }

            assertEquals(fault, thrown)
            assertEquals(0L, storedItems(), "the write made before the fault is rolled back")
        }

    @Test
    fun `write helper commits an Ok result and passes an Err result through`(): Unit =
        runBlocking {
            val ok =
                sqlite.unitOfWork().writeRethrowingConfigFault("test.write") {
                    stores.workItemRepository().create(WorkItem(title = "kept", depth = 0))
                    Outcome.Ok("done")
                }
            val err = DomainError(ErrorCode.INTERNAL, "no")
            val rejected =
                sqlite.unitOfWork().writeRethrowingConfigFault<_, Unit>("test.write") {
                    stores.workItemRepository().create(WorkItem(title = "discarded", depth = 0))
                    Outcome.Err(err)
                }

            assertEquals("done", ok.getOrNull())
            assertEquals(Outcome.Err(err), rejected)
            assertEquals(1L, storedItems(), "only the committed unit's item is stored")
        }

    @Test
    fun `unit helper rethrows the config fault and rolls the unit back`(): Unit =
        runBlocking {
            val thrown =
                assertThrows<PerRootConfigUnavailableException> {
                    sqlite.unitOfWork().writeUnitRethrowingConfigFault<_, String>("test.unit", onFault = { "fault" }) {
                        stores.workItemRepository().create(WorkItem(title = "rolled back", depth = 0))
                        throw fault
                    }
                }

            assertEquals(fault, thrown)
            assertEquals(0L, storedItems())
        }

    @Test
    fun `unit helper commits a Commit and returns the local value of a Rollback`(): Unit =
        runBlocking {
            val committed =
                sqlite.unitOfWork().writeUnitRethrowingConfigFault<_, String>("test.unit", onFault = { "fault" }) {
                    stores.workItemRepository().create(WorkItem(title = "kept", depth = 0))
                    UnitResult.Commit("committed")
                }
            val rolledBack =
                sqlite.unitOfWork().writeUnitRethrowingConfigFault<_, String>("test.unit", onFault = { "fault" }) {
                    stores.workItemRepository().create(WorkItem(title = "discarded", depth = 0))
                    UnitResult.Rollback("rolled back")
                }

            assertEquals("committed", committed)
            assertEquals("rolled back", rolledBack)
            assertEquals(1L, storedItems(), "only the committed unit's item is stored")
        }
}
