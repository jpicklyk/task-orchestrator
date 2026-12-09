package io.github.jpicklyk.mcptask.current.lifecycle

import io.github.jpicklyk.mcptask.current.config.SchemaPinService
import io.github.jpicklyk.mcptask.current.model.config.PerRootConfigUnavailableException
import io.github.jpicklyk.mcptask.current.model.dependency.Dependency
import io.github.jpicklyk.mcptask.current.model.dependency.DependencyType
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.model.lease.ResourceMode
import io.github.jpicklyk.mcptask.current.model.lease.ResourceRequirement
import io.github.jpicklyk.mcptask.current.model.schema.SchemaPin
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import io.github.jpicklyk.mcptask.current.test.testAdvanceService
import io.github.jpicklyk.mcptask.current.test.testClaimService
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.extension.RegisterExtension
import java.time.Instant
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

/**
 * Regression tests for two cascade defects of [AdvanceService]: a reopen cascade whose re-pin faults must leave no lease
 * on the parent it did not move, and `unblockedItems` must cover the parents a cascade completed.
 */
@Timeout(value = 180, unit = TimeUnit.SECONDS)
class AdvanceCascadeFixesTest {
    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod()

    @Test
    fun `a reopen cascade whose re-pin faults leaves the parent terminal with no lease held`(): Unit =
        runBlocking {
            val provider = db.repositoryProvider()
            val items = provider.workItemRepository()
            val leases = provider.resourceLeaseRepository()
            val parent = items.create(WorkItem(title = "parent", role = Role.TERMINAL))
            val child = items.create(WorkItem(title = "child", role = Role.TERMINAL, parentId = parent.id, depth = 1))
            val pins =
                mockk<SchemaPinService> {
                    every { enabled } returns true
                    coEvery { pinFor(match { it.id == child.id }, any(), any()) } returns
                        SchemaPin(null, null, null, null, null, Instant.now())
                    coEvery { pinFor(match { it.id == parent.id }, any(), any()) } throws
                        PerRootConfigUnavailableException(null, "config read failed")
                }
            val service =
                testAdvanceService(
                    workItemRepository = items,
                    dependencyRepository = provider.dependencyRepository(),
                    noteRepository = provider.noteRepository(),
                    unitOfWork = db.unitOfWork(),
                    claimService = testClaimService(items, leases, db.unitOfWork()),
                    resourceLeaseRepository = leases,
                    resourceRequirementsResolver = { listOf(ResourceRequirement("shared-lock", ResourceMode.EXCLUSIVE)) },
                    schemaPinService = pins
                )

            val outcome = service.advance(child, "reopen", null, null, null)

            val result = assertIs<AdvanceOutcome.Success>(outcome, "the child's own reopen still commits: $outcome").result
            assertEquals(Role.QUEUE, assertNotNull(items.getById(child.id)).role, "$result")
            assertEquals(Role.TERMINAL, assertNotNull(items.getById(parent.id)).role, "the parent keeps its role")
            assertTrue(leases.findActiveForItem(parent.id).isEmpty(), "no lease is left on a parent that stayed terminal")
        }

    @Test
    fun `unblockedItems includes the downstream items of a parent the cascade completed`(): Unit =
        runBlocking {
            val provider = db.repositoryProvider()
            val items = provider.workItemRepository()
            val parent = items.create(WorkItem(title = "parent", role = Role.WORK))
            val child = items.create(WorkItem(title = "child", role = Role.WORK, parentId = parent.id, depth = 1))
            val downstream = items.create(WorkItem(title = "downstream", role = Role.QUEUE))
            provider
                .dependencyRepository()
                .create(Dependency(fromItemId = parent.id, toItemId = downstream.id, type = DependencyType.BLOCKS))
            val service =
                testAdvanceService(
                    workItemRepository = items,
                    dependencyRepository = provider.dependencyRepository(),
                    noteRepository = provider.noteRepository(),
                    unitOfWork = db.unitOfWork(),
                    claimService = testClaimService(items, null, db.unitOfWork())
                )

            val outcome = service.advance(child, "complete", null, null, null)

            val result = assertIs<AdvanceOutcome.Success>(outcome, "complete failed: $outcome").result
            val cascade = result.cascadeEvents.single()
            assertTrue(cascade.applied && cascade.itemId == parent.id && cascade.targetRole == Role.TERMINAL, "$cascade")
            assertEquals(listOf(downstream.id), result.unblockedItems.map { it.itemId })
        }
}
