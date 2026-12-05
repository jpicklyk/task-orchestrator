package io.github.jpicklyk.mcptask.current.item.internal.sqlite

import io.github.jpicklyk.mcptask.current.infrastructure.sqlite.repository.P7Raw
import io.github.jpicklyk.mcptask.current.item.WorkItemRepository
import io.github.jpicklyk.mcptask.current.model.item.AncestorChain
import io.github.jpicklyk.mcptask.current.model.item.MAX_TRAVERSAL_DEPTH
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.platform.sqlite.schema.WorkItemsTable
import io.github.jpicklyk.mcptask.current.test.sqlite.CycleTriggers
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import kotlinx.coroutines.runBlocking
import org.jetbrains.exposed.v1.core.eq
import org.jetbrains.exposed.v1.jdbc.transactions.transaction
import org.jetbrains.exposed.v1.jdbc.update
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.extension.RegisterExtension
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Cycle-guard regression tests for the SQLite recursive-CTE traversal paths on
 * [io.github.jpicklyk.mcptask.current.item.internal.sqlite.SQLiteWorkItemRepository]:
 * [WorkItemRepository.findDescendants], [WorkItemRepository.findInScope] and
 * [WorkItemRepository.countInScope]. (The search ancestor-scope cycle case, S10, moved to
 * SqliteSearchIndexContractTest when full-text search left the work-item repository.)
 *
 * Item 71bc3d09 test-plan (S1, S3a, S4, S5, S11a). Runs on a migrated SQLite database (SqliteTestDatabase); CycleTriggers drops the V7 `work_items_cycle_check*` triggers — exactly
 * the "harness omits work_items_cycle_check*" seam the test-plan calls for.
 * [forceParentId] then writes a corrupt
 * `parent_id` directly (bypassing [WorkItem.validate], which never rejects `parentId == id`
 * or a mutual pair), simulating pre-guard / pre-V7 data.
 *
 * Every scenario that can loop on a cyclic fixture carries a [Timeout] so a regression that
 * removes the traversal bound fails the suite instead of hanging it. The bulk chain scenarios
 * (S4, S5) get a longer ceiling — that is a safety margin for sequential inserts, not a
 * performance target.
 *
 * Call-target note (documented per the test-authoring skill's ambiguity-arbitration step):
 * a pure self-parent or two-node mutual cycle, once formed, can never remain reachable as a
 * "descendant" of a separate, untouched root — the corrupted node's single `parent_id` slot is
 * consumed by the cycle, so it cannot simultaneously still point at that root. [findDescendants]
 * is therefore called directly on the corrupted node itself (matching the existing
 * `SQLiteWorkItemRepositoryAncestorCycleTest` precedent for the analogous ancestor-walk bug),
 * not on a disconnected seed root. This preserves the test-plan's scenario (self-parent /
 * mutual-cycle) and oracle (bounded `Result.Error` naming the bound) exactly; only the literal
 * call-target identifier was resolved this way, out of necessity.
 */
class SQLiteWorkItemRepositoryCycleGuardTest {
    @RegisterExtension
    @JvmField
    val sqliteDb = SqliteTestDatabase.perMethod()

    private val repositoryProvider get() = sqliteDb.repositoryProvider()
    private val database get() = sqliteDb.database

    private val repository: WorkItemRepository by lazy { repositoryProvider.workItemRepository() }

    private suspend fun createItem(
        title: String,
        parentId: UUID? = null,
        depth: Int = if (parentId == null) 0 else 1
    ): WorkItem {
        // Stamp rootId as production create paths do (own id for a root, the parent's root for a descendant).
        val id = UUID.randomUUID()
        val rootId = if (parentId == null) id else repository.getById(parentId)?.let { it.rootId ?: it.id }
        val result = repository.create(WorkItem(id = id, title = title, parentId = parentId, depth = depth, rootId = rootId))
        assertNotNull(result, "fixture setup: failed to create '$title'")
        return result
    }

    /** Directly overwrite parent_id, bypassing [WorkItem.validate] and any DB trigger. */
    private fun forceParentId(
        itemId: UUID,
        newParentId: UUID
    ) {
        // The V7 cycle triggers abort cycle writes on real SQLite; drop them to simulate pre-guard data.
        CycleTriggers.drop(database)
        transaction(db = database) {
            WorkItemsTable.update({ WorkItemsTable.id eq itemId }) {
                it[WorkItemsTable.parentId] = newParentId
            }
        }
    }

    // ── S1: self-parent, SQLite recursive CTE ──────────────────────────────

    @Test
    @Timeout(value = 10, unit = TimeUnit.SECONDS)
    fun `findDescendants on a self-parent cycle terminates with a bound-naming DatabaseError`(): Unit =
        runBlocking {
            val root = createItem("S1 root")
            val a = createItem("S1 child", parentId = root.id, depth = 1)

            // Corrupt: a.parent_id := a.id (self-reference), simulating pre-guard data.
            forceParentId(a.id, a.id)

            val result =
                assertFailsWith<IllegalStateException>(
                    message = "expected the self-parent cycle to be reported, not hang or silently succeed"
                ) {
                    repository.findDescendants(a.id)
                }
            val error = result
            assertTrue(
                error.message.orEmpty().contains(MAX_TRAVERSAL_DEPTH.toString()),
                "expected the error to name the traversal bound ($MAX_TRAVERSAL_DEPTH), got: ${error.message}"
            )

            // Replay probe: the same corrupt fixture queried again must produce the same
            // kind of outcome, not flip between error/hang/success across calls.
            val replay = assertFailsWith<IllegalStateException> { repository.findDescendants(a.id) }
            assertIs<IllegalStateException>(replay)
        }

    // ── S3a: two-node mutual cycle, SQLite recursive CTE ───────────────────

    @Test
    @Timeout(value = 10, unit = TimeUnit.SECONDS)
    fun `findDescendants on a two-node mutual cycle terminates with a DatabaseError`(): Unit =
        runBlocking {
            val root = createItem("S3a root")
            val a = createItem("S3a A", parentId = root.id, depth = 1)
            val b = createItem("S3a B", parentId = a.id, depth = 2)

            // b.parent_id is already a.id; forcing a.parent_id := b.id closes the mutual cycle.
            forceParentId(a.id, b.id)

            val result =
                assertFailsWith<IllegalStateException>(message = "expected the mutual cycle to be reported, not hang or silently succeed") {
                    repository.findDescendants(a.id)
                }
            assertIs<IllegalStateException>(result)
        }

    // ── S4: deep legitimate chain — the cap must not regress a real workload ──

    @Test
    @Timeout(value = 60, unit = TimeUnit.SECONDS)
    fun `findDescendants on a legitimate 200-node chain returns all 199 descendants`(): Unit =
        runBlocking {
            var parentId: UUID? = null
            var depth = 0
            var rootId: UUID? = null
            repeat(200) { i ->
                val item = createItem("S4 node $i", parentId = parentId, depth = depth)
                if (i == 0) rootId = item.id
                parentId = item.id
                depth++
            }

            val result = repository.findDescendants(rootId!!)
            assertNotNull(result)
            assertEquals(199, result.size, "root must be excluded from its own descendant list")
            assertEquals(
                199,
                result
                    .map { it.id }
                    .toSet()
                    .size,
                "no descendant should be reported twice"
            )
        }

    // ── S5: cap boundary — exactly MAX_TRAVERSAL_DEPTH nodes vs. one node over ──

    @Test
    @Timeout(value = 90, unit = TimeUnit.SECONDS)
    fun `findDescendants on a chain of exactly MAX_TRAVERSAL_DEPTH nodes succeeds`(): Unit =
        runBlocking {
            var parentId: UUID? = null
            var depth = 0
            var rootId: UUID? = null
            repeat(MAX_TRAVERSAL_DEPTH) { i ->
                val item = createItem("S5 at-cap node $i", parentId = parentId, depth = depth)
                if (i == 0) rootId = item.id
                parentId = item.id
                depth++
            }

            val result = repository.findDescendants(rootId!!)
            assertNotNull(result)
            assertEquals(MAX_TRAVERSAL_DEPTH - 1, result.size, "a chain of exactly the bound's node count must not be capped")
        }

    @Test
    @Timeout(value = 90, unit = TimeUnit.SECONDS)
    fun `findDescendants on a chain of MAX_TRAVERSAL_DEPTH plus one node hits the cap`(): Unit =
        runBlocking {
            var parentId: UUID? = null
            var depth = 0
            var rootId: UUID? = null
            repeat(MAX_TRAVERSAL_DEPTH + 1) { i ->
                val item = createItem("S5 over-cap node $i", parentId = parentId, depth = depth)
                if (i == 0) rootId = item.id
                parentId = item.id
                depth++
            }

            val result =
                assertFailsWith<IllegalStateException>(message = "a chain one node over the bound must not silently succeed") {
                    repository.findDescendants(rootId!!)
                }
            assertIs<IllegalStateException>(result)
        }

    // -- S11a: cyclic data under principal (roots-only) scope and under the request-filter subtree path --

    /**
     * R15 ruling (roots-only principal scope): `findInScope`/`countInScope` do no traversal, so a cyclic
     * `parent_id` graph cannot loop or error there; a scope id admits exactly the rows stamped with that `root_id`.
     * The cycle bound is kept on the request-filter subtree path (`findByRoles(rootIds = ...)`), asserted below.
     */
    @Test
    @Timeout(value = 10, unit = TimeUnit.SECONDS)
    fun `findInScope on a cyclic graph does not traverse and returns exactly the stamped rows`(): Unit =
        runBlocking {
            val root = createItem("S11a root")
            val a = createItem("S11a A", parentId = root.id, depth = 1)
            val b = createItem("S11a B", parentId = a.id, depth = 2)
            forceParentId(a.id, b.id)

            val result = assertNotNull(repository.findInScope(rootIds = setOf(root.id)))
            assertEquals(setOf(root.id, a.id, b.id), result.map { it.id }.toSet())

            // A non-root scope id admits nothing even when it sits inside the cycle (no traversal from it).
            assertTrue(repository.findInScope(rootIds = setOf(a.id)).isEmpty())
        }

    @Test
    @Timeout(value = 10, unit = TimeUnit.SECONDS)
    fun `countInScope on a cyclic graph does not traverse and counts exactly the stamped rows`(): Unit =
        runBlocking {
            val root = createItem("S11a-count root")
            val a = createItem("S11a-count A", parentId = root.id, depth = 1)
            val b = createItem("S11a-count B", parentId = a.id, depth = 2)
            forceParentId(a.id, b.id)

            assertEquals(3, repository.countInScope(rootIds = setOf(root.id)))
            assertEquals(0, repository.countInScope(rootIds = setOf(a.id)))
        }

    @Test
    @Timeout(value = 10, unit = TimeUnit.SECONDS)
    fun `findByRoles request-filter rootIds on a cyclic subtree reports the traversal bound instead of hanging`(): Unit =
        runBlocking {
            val root = createItem("S11a-filter root")
            val a = createItem("S11a-filter A", parentId = root.id, depth = 1)
            val b = createItem("S11a-filter B", parentId = a.id, depth = 2)
            forceParentId(a.id, b.id)

            val error =
                assertFailsWith<IllegalStateException>(
                    message = "expected the cyclic request-filter subtree to be reported, not hang or silently succeed"
                ) {
                    repository.findByRoles(roles = setOf(Role.QUEUE), rootIds = setOf(a.id), limit = 50, offset = 0)
                }
            assertTrue(
                error.message.orEmpty().contains(MAX_TRAVERSAL_DEPTH.toString()),
                "expected the error to name the traversal bound ($MAX_TRAVERSAL_DEPTH), got: ${error.message}"
            )
        }

    // ── Ported from the retired in-memory cycle-guard suite (dialect-neutral scenarios, now on SQLite) ──

    /** Bypass [WorkItem.validate] title-blank rejection to make an existing row domain-invalid. */
    private fun corruptTitleBlank(itemId: UUID) {
        transaction(db = database) {
            WorkItemsTable.update({ WorkItemsTable.id eq itemId }) {
                it[WorkItemsTable.title] = ""
            }
        }
    }

    // ── S6: findAncestorChainsDetailed on a cycle reports truncated/"cycle" ─

    @Test
    @Timeout(value = 10, unit = TimeUnit.SECONDS)
    fun `findAncestorChainsDetailed on a mutual cycle reports truncated with reason cycle`(): Unit =
        runBlocking {
            // Both items are created at depth 1, matching the retired in-memory original (which set depth = 1 in
            // its update); a domain-invalid row would still be returned (with diagnostics), not treated as missing.
            val root = createItem("S6 root")
            val a = createItem("S6 A", parentId = root.id, depth = 1)
            val b = createItem("S6 B", parentId = root.id, depth = 1)

            forceParentId(a.id, b.id)
            forceParentId(b.id, a.id)

            val detailed = repository.findAncestorChainsDetailed(setOf(a.id))
            assertNotNull(detailed)
            val chain = detailed[a.id]
            assertTrue(chain != null, "chain entry must exist for the requested item")
            assertTrue(chain.truncated, "a cyclic ancestor walk must report truncated=true")
            assertEquals(AncestorChain.REASON_CYCLE, chain.truncationReason)

            // Legacy findAncestorChains is defined as findAncestorChainsDetailed with the flag
            // dropped - same ancestors, same order, for the same (still cyclic) fixture.
            val legacy = repository.findAncestorChains(setOf(a.id))
            assertNotNull(legacy)
            assertEquals(chain.ancestors.map { it.id }, legacy[a.id]?.map { it.id })
        }

    // -- S6b: ancestor row absent from the table --

    @Test
    @Timeout(value = 10, unit = TimeUnit.SECONDS)
    fun `findAncestorChainsDetailed reports truncated with reason missing-ancestor when a parent row is absent`(): Unit =
        runBlocking {
            val root = createItem("S6b root")
            val child = createItem("S6b child", parentId = root.id, depth = 1)

            // Point the child at a parent that does not exist (a fresh JDBC connection has foreign_keys off).
            P7Raw.exec(sqliteDb.jdbcUrl, "UPDATE work_items SET parent_id = ? WHERE id = ?", UUID.randomUUID(), child.id)

            val chain = assertNotNull(repository.findAncestorChainsDetailed(setOf(child.id))[child.id])
            assertTrue(chain.truncated, "a walk that hits an absent parent must report truncated=true")
            assertEquals(AncestorChain.REASON_MISSING_ANCESTOR, chain.truncationReason)
            assertTrue(chain.ancestors.isEmpty())
        }

    // ── S7: domain-invalid ancestor ─────────────────────────────────────────

    @Test
    @Timeout(value = 10, unit = TimeUnit.SECONDS)
    fun `findAncestorChainsDetailed returns a domain-invalid ancestor with its diagnostics and does not truncate`(): Unit =
        runBlocking {
            val root = createItem("S7 root")
            val p = createItem("S7 P", parentId = root.id, depth = 1)
            val c = createItem("S7 C", parentId = p.id, depth = 2)

            // Corrupt P's row in place so it fails WorkItem.validate() on read. The row mapper is total: the
            // row is returned (with its violations in diagnostics), not dropped as if it were absent.
            corruptTitleBlank(p.id)

            val detailed = repository.findAncestorChainsDetailed(setOf(c.id))
            assertNotNull(detailed)
            val chain = detailed[c.id]
            assertTrue(chain != null, "chain entry must exist for the requested item")
            assertFalse(chain.truncated, "an invalid ancestor is still an ancestor: the walk reaches the root")
            assertNull(chain.truncationReason)
            assertEquals(listOf(root.id, p.id), chain.ancestors.map { it.id }, "root-first, including the invalid ancestor")
            val invalid = chain.ancestors.single { it.id == p.id }
            assertTrue(invalid.diagnostics.orEmpty().any { "Title must not be blank" in it }, "the violation rides on the row")
        }

    // ── S8: control - valid 3-level chain reports truncated=false ──────────

    @Test
    fun `findAncestorChainsDetailed on a valid 3-level chain reports untruncated root-first ancestors`(): Unit =
        runBlocking {
            val root = createItem("S8 root")
            val middle = createItem("S8 middle", parentId = root.id, depth = 1)
            val leaf = createItem("S8 leaf", parentId = middle.id, depth = 2)

            val detailed = repository.findAncestorChainsDetailed(setOf(leaf.id))
            assertNotNull(detailed)
            val chain = detailed[leaf.id]
            assertTrue(chain != null, "chain entry must exist for the requested item")
            assertFalse(chain.truncated, "a genuinely shallow chain must report truncated=false")
            assertNull(chain.truncationReason)
            assertEquals(2, chain.ancestors.size)
            assertEquals(root.id, chain.ancestors[0].id, "ancestors must be root-first")
            assertEquals(middle.id, chain.ancestors[1].id)
        }

    // ── S9: recomputeDescendantDepths does not spin on a cyclic fixture ────

    @Test
    @Timeout(value = 10, unit = TimeUnit.SECONDS)
    fun `restampSubtree on a self-parent cycle terminates with an error and writes nothing`(): Unit =
        runBlocking {
            val root = createItem("S9 root")
            val a = createItem("S9 child", parentId = root.id, depth = 1)
            forceParentId(a.id, a.id)

            val sibling = createItem("S9 sibling")
            val siblingBefore = repository.getById(sibling.id)
            assertNotNull(siblingBefore)
            val versionBefore = siblingBefore.version

            val result = runCatching { repository.restampSubtree(a.id, 1, UUID.randomUUID()) }
            assertNotNull(result.exceptionOrNull(), "the bounded walk inside the restamp must surface the cycle, not hang")

            val siblingAfter = repository.getById(sibling.id)
            assertNotNull(siblingAfter)
            assertEquals(versionBefore, siblingAfter.version, "an unrelated item must be untouched by the aborted cascade")
        }

    // ── S11b: control - findInScope / countInScope visit each node once ──

    @Test
    fun `findInScope and countInScope on a branching non-cyclic tree visit each node exactly once`(): Unit =
        runBlocking {
            val root = createItem("S11b root")
            val childA = createItem("S11b A", parentId = root.id, depth = 1)
            val childB = createItem("S11b B", parentId = root.id, depth = 1)
            val grandA1 = createItem("S11b A1", parentId = childA.id, depth = 2)
            val grandA2 = createItem("S11b A2", parentId = childA.id, depth = 2)

            val expectedIds = setOf(root.id, childA.id, childB.id, grandA1.id, grandA2.id)

            val scoped = repository.findInScope(rootIds = setOf(root.id))
            assertNotNull(scoped)
            assertEquals(expectedIds.size, scoped.size, "no node should be visited more than once")
            assertEquals(expectedIds, scoped.map { it.id }.toSet())

            val count = repository.countInScope(rootIds = setOf(root.id))
            assertNotNull(count)
            assertEquals(expectedIds.size, count)
        }
}
