package io.github.jpicklyk.mcptask.current.lifecycle

import io.github.jpicklyk.mcptask.current.config.SchemaPinService
import io.github.jpicklyk.mcptask.current.dependency.DependencyStore
import io.github.jpicklyk.mcptask.current.item.WorkItemRepository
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

            val mark = provider.eventStore().maxSeq()

            val outcome = service.advance(child, "reopen", null, null, null)

            val result = assertIs<AdvanceOutcome.Success>(outcome, "the child's own reopen still commits: $outcome").result
            assertEquals(Role.QUEUE, assertNotNull(items.getById(child.id)).role, "$result")
            assertEquals(Role.TERMINAL, assertNotNull(items.getById(parent.id)).role, "the parent keeps its role")
            assertTrue(leases.findActiveForItem(parent.id).isEmpty(), "no lease is left on a parent that stayed terminal")
            val parentRows = provider.eventStore().readAfter(mark, null, 100_000).filter { it.entityId == parent.id }
            assertTrue(
                parentRows.none { it.type == "item.transitioned" || it.type == "item.pinned" },
                "no transition or pin event is written for the parent it did not move: $parentRows"
            )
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

    @Test
    fun `unblockedItems includes the downstream items of a parent a cancel-origin cascade completed`(): Unit =
        runBlocking {
            val fx = familyWithDownstream()

            val outcome = fx.service.advance(fx.child, "cancel", null, null, null)

            val result = assertIs<AdvanceOutcome.Success>(outcome, "cancel failed: $outcome").result
            val cascade = result.cascadeEvents.single()
            assertTrue(cascade.applied && cascade.itemId == fx.parent.id && cascade.targetRole == Role.TERMINAL, "$cascade")
            assertEquals(listOf(fx.downstream.id), result.unblockedItems.map { it.itemId })
        }

    @Test
    fun `unblockedItems takes nothing from a cascade that was not applied`(): Unit =
        runBlocking {
            val fx = familyWithDownstream()
            // Another agent holds the parent, so completing the child cannot cascade it: the cascade is reported, unapplied.
            fx.items.claim(fx.parent.id, "agent-b", ttlSeconds = 900)
            assertEquals("agent-b", assertNotNull(fx.items.getById(fx.parent.id)).claimedBy, "fixture: the parent is held")

            val outcome = fx.service.advance(fx.child, "complete", null, null, null)

            val result = assertIs<AdvanceOutcome.Success>(outcome, "complete failed: $outcome").result
            val cascade = result.cascadeEvents.single()
            assertTrue(!cascade.applied && cascade.ownershipBlocked && cascade.itemId == fx.parent.id, "$cascade")
            assertEquals(Role.WORK, assertNotNull(fx.items.getById(fx.parent.id)).role, "the held parent did not move")
            assertTrue(result.unblockedItems.isEmpty(), "the parent's downstream stays blocked: ${result.unblockedItems}")
        }

    @Test
    fun `an item blocked by both the primary and a cascaded parent is reported once`(): Unit =
        runBlocking {
            val fx = familyWithDownstream()
            fx.deps.create(Dependency(fromItemId = fx.child.id, toItemId = fx.downstream.id, type = DependencyType.BLOCKS))

            val outcome = fx.service.advance(fx.child, "complete", null, null, null)

            val result = assertIs<AdvanceOutcome.Success>(outcome, "complete failed: $outcome").result
            assertTrue(result.cascadeEvents.single().applied, "fixture: the parent cascades")
            assertEquals(listOf(fx.downstream.id), result.unblockedItems.map { it.itemId }, "downstream appears once, not per blocker")
        }

    /** A parent in WORK, its only child in WORK, and a QUEUE item the parent blocks, with an [AdvanceService] over them. */
    private class Family(
        val service: AdvanceService,
        val items: WorkItemRepository,
        val deps: DependencyStore,
        val parent: WorkItem,
        val child: WorkItem,
        val downstream: WorkItem
    )

    private suspend fun familyWithDownstream(): Family {
        val provider = db.repositoryProvider()
        val items = provider.workItemRepository()
        val deps = provider.dependencyRepository()
        val parent = items.create(WorkItem(title = "parent", role = Role.WORK))
        val child = items.create(WorkItem(title = "child", role = Role.WORK, parentId = parent.id, depth = 1))
        val downstream = items.create(WorkItem(title = "downstream", role = Role.QUEUE))
        deps.create(Dependency(fromItemId = parent.id, toItemId = downstream.id, type = DependencyType.BLOCKS))
        val service =
            testAdvanceService(
                workItemRepository = items,
                dependencyRepository = deps,
                noteRepository = provider.noteRepository(),
                unitOfWork = db.unitOfWork(),
                claimService = testClaimService(items, null, db.unitOfWork())
            )
        return Family(service, items, deps, parent, child, downstream)
    }
}
