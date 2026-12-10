package io.github.jpicklyk.mcptask.current.dependency

import io.github.jpicklyk.mcptask.current.claim.ok
import io.github.jpicklyk.mcptask.current.model.dependency.Dependency
import io.github.jpicklyk.mcptask.current.model.dependency.DependencyType
import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.EntityKind
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.ErrorDetail
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.server.ToolExecutionContext
import io.github.jpicklyk.mcptask.current.test.P7Raw
import io.github.jpicklyk.mcptask.current.test.sqlite.CycleTriggers
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.extension.RegisterExtension
import java.sql.DriverManager
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue
import kotlin.test.fail

/**
 * Independent test authorship for item a19fcf0a (P12, needs-test-author): [DependencyCommandService] directly.
 *
 * NEW-SURFACE (the service is introduced by the item). Narrowest-revert recipe from the frozen test-plan: keep the
 * service and `Dependency.normalized()`, make normalization the identity (return `this`), so every normalization,
 * duplicate and cycle scenario below goes behaviorally red instead of failing to compile.
 *
 * Oracles (frozen plan 3.4 and task-scope item 2): policy order is normalize, then within-request duplicates, then
 * duplicates against stored rows, then cycles; two edges are duplicates when they share the normalized
 * (from, to, type) whatever their unblockAt; a duplicate rejects the whole request and stores nothing; a restatement is
 * a duplicate, never a cycle; RELATES_TO never forms a cycle; `create` returns the stored rows, normalized, in request
 * order; `validateTreeEdges` is pure and runs normalize, the within-request duplicate check and then the cycle check;
 * `deleteByRelationship(from, to, IS_BLOCKED_BY)` removes the BLOCKS row from `to` to `from`, and with no type matches
 * stored rows from `from` to `to` of any type only. Error shapes are the declared DomainError / ErrorDetail
 * (DUPLICATE with Duplicate(DEPENDENCY, existingId), CYCLE_DETECTED with CycleDetected(path)).
 */
class DependencyCommandServiceTest {
    @RegisterExtension
    val db = SqliteTestDatabase.perMethod()

    private lateinit var context: ToolExecutionContext
    private lateinit var service: DependencyCommandService

    private lateinit var a: UUID
    private lateinit var b: UUID
    private lateinit var c: UUID
    private lateinit var d: UUID
    private lateinit var e: UUID

    @BeforeEach
    fun setUp() {
        context = ToolExecutionContext(db.repositoryProvider(), unitOfWork = db.unitOfWork())
        service = context.dependencyCommandService
        runBlocking {
            a = item("A")
            b = item("B")
            c = item("C")
            d = item("D")
            e = item("E")
        }
    }

    private suspend fun item(title: String): UUID = context.workItemRepository().create(WorkItem(title = title)).id

    private fun dep(
        from: UUID,
        to: UUID,
        type: DependencyType = DependencyType.BLOCKS,
        unblockAt: String? = null
    ) = Dependency(fromItemId = from, toItemId = to, type = type, unblockAt = unblockAt)

    private suspend fun stored(vararg items: UUID): List<Dependency> =
        items.flatMap { context.repositoryProvider.dependencyRepository().findByItemId(it) }.distinctBy { it.id }

    private fun <T> Outcome<T>.ok(): T =
        when (this) {
            is Outcome.Ok -> value
            is Outcome.Err -> fail("expected Ok, got: $this")
        }

    private fun <T> Outcome<T>.err(): DomainError =
        when (this) {
            is Outcome.Err -> error
            is Outcome.Ok -> fail("expected Err, got: $this")
        }

    // ------------------------------------------------------------------
    // create: normalization
    // ------------------------------------------------------------------

    @Test
    fun `create stores an IS_BLOCKED_BY input as a swapped BLOCKS row and returns the stored row`(): Unit =
        runBlocking {
            val input = dep(a, b, DependencyType.IS_BLOCKED_BY, unblockAt = "review")

            val created = service.create(listOf(input), caller = null).ok()

            val row = created.single()
            assertEquals(b, row.fromItemId, "b blocks a")
            assertEquals(a, row.toItemId)
            assertEquals(DependencyType.BLOCKS, row.type)
            assertEquals("review", row.unblockAt)
            assertEquals(input.id, row.id, "normalization keeps the input id")
            val persisted = stored(a, b).single()
            assertEquals(row.id, persisted.id)
            assertEquals(Triple(b, a, DependencyType.BLOCKS), Triple(persisted.fromItemId, persisted.toItemId, persisted.type))
            assertEquals("review", persisted.unblockAt)
        }

    @Test
    fun `create returns the stored rows in request order`(): Unit =
        runBlocking {
            val first = dep(a, b, DependencyType.IS_BLOCKED_BY)
            val second = dep(c, d, DependencyType.BLOCKS)
            val third = dep(e, c, DependencyType.IS_BLOCKED_BY)

            val created = service.create(listOf(first, second, third), caller = null).ok()

            assertEquals(listOf(first.id, second.id, third.id), created.map { it.id })
            assertEquals(
                listOf(
                    Triple(b, a, DependencyType.BLOCKS),
                    Triple(c, d, DependencyType.BLOCKS),
                    Triple(c, e, DependencyType.BLOCKS)
                ),
                created.map { Triple(it.fromItemId, it.toItemId, it.type) }
            )
        }

    @Test
    fun `create leaves a BLOCKS row and a RELATES_TO row as given`(): Unit =
        runBlocking {
            val created =
                service
                    .create(
                        listOf(dep(a, b, DependencyType.BLOCKS, "work"), dep(c, d, DependencyType.RELATES_TO)),
                        caller = null
                    ).ok()

            assertEquals(Triple(a, b, DependencyType.BLOCKS), Triple(created[0].fromItemId, created[0].toItemId, created[0].type))
            assertEquals("work", created[0].unblockAt)
            assertEquals(Triple(c, d, DependencyType.RELATES_TO), Triple(created[1].fromItemId, created[1].toItemId, created[1].type))
        }

    @Test
    fun `create of an empty list succeeds and stores nothing`(): Unit =
        runBlocking {
            assertEquals(emptyList<Dependency>(), service.create(emptyList(), caller = null).ok())
            assertEquals(0, stored(a, b, c, d, e).size)
        }

    // ------------------------------------------------------------------
    // create: duplicates
    // ------------------------------------------------------------------

    @Test
    fun `create rejects an IS_BLOCKED_BY restatement of a stored BLOCKS row as a duplicate naming the stored id`(): Unit =
        runBlocking {
            val existing = service.create(listOf(dep(b, a, DependencyType.BLOCKS)), caller = null).ok().single()

            val error = service.create(listOf(dep(a, b, DependencyType.IS_BLOCKED_BY)), caller = null).err()

            assertEquals(ErrorCode.DUPLICATE, error.code)
            val detail = assertIs<ErrorDetail.Duplicate>(error.detail)
            assertEquals(EntityKind.DEPENDENCY, detail.kind)
            assertEquals(existing.id.toString(), detail.existingId)
            assertEquals(1, stored(a, b).size)
        }

    @Test
    fun `create rejects a restatement within one request in both orders and stores nothing`(): Unit =
        runBlocking {
            val blocksFirst =
                service
                    .create(
                        listOf(dep(b, a, DependencyType.BLOCKS), dep(a, b, DependencyType.IS_BLOCKED_BY)),
                        caller = null
                    ).err()
            assertEquals(ErrorCode.DUPLICATE, blocksFirst.code)
            assertEquals(0, stored(a, b).size)

            val aliasFirst =
                service
                    .create(
                        listOf(dep(a, b, DependencyType.IS_BLOCKED_BY), dep(b, a, DependencyType.BLOCKS)),
                        caller = null
                    ).err()
            assertEquals(ErrorCode.DUPLICATE, aliasFirst.code)
            assertEquals(0, stored(a, b).size)
        }

    @Test
    fun `create treats edges with different unblockAt as duplicates`(): Unit =
        runBlocking {
            val withinRequest =
                service
                    .create(
                        listOf(dep(a, b, DependencyType.BLOCKS, "work"), dep(a, b, DependencyType.BLOCKS, "terminal")),
                        caller = null
                    ).err()
            assertEquals(ErrorCode.DUPLICATE, withinRequest.code)
            assertEquals(0, stored(a, b).size)

            service.create(listOf(dep(a, b, DependencyType.BLOCKS, "work")), caller = null).ok()
            val againstStored = service.create(listOf(dep(a, b, DependencyType.BLOCKS, "review")), caller = null).err()
            assertEquals(ErrorCode.DUPLICATE, againstStored.code)
            assertEquals("work", stored(a, b).single().unblockAt, "the stored threshold is not upgraded")
        }

    @Test
    fun `create rejects a repeated RELATES_TO edge as a duplicate`(): Unit =
        runBlocking {
            service.create(listOf(dep(a, b, DependencyType.RELATES_TO)), caller = null).ok()

            val error = service.create(listOf(dep(a, b, DependencyType.RELATES_TO)), caller = null).err()

            assertEquals(ErrorCode.DUPLICATE, error.code)
            assertEquals(1, stored(a, b).size)
        }

    @Test
    fun `create stores none of a request that contains a duplicate`(): Unit =
        runBlocking {
            service.create(listOf(dep(b, a, DependencyType.BLOCKS)), caller = null).ok()

            val error =
                service
                    .create(
                        listOf(dep(c, d, DependencyType.BLOCKS), dep(a, b, DependencyType.IS_BLOCKED_BY)),
                        caller = null
                    ).err()

            assertEquals(ErrorCode.DUPLICATE, error.code)
            assertEquals(0, stored(c, d).size, "the valid sibling edge is not written")
        }

    // ------------------------------------------------------------------
    // create: cycles
    // ------------------------------------------------------------------

    @Test
    fun `create reports a cycle with its path when the new edge reverses a stored edge`(): Unit =
        runBlocking {
            service.create(listOf(dep(a, b, DependencyType.BLOCKS)), caller = null).ok()

            val error = service.create(listOf(dep(b, a, DependencyType.BLOCKS)), caller = null).err()

            assertEquals(ErrorCode.CYCLE_DETECTED, error.code)
            val detail = assertIs<ErrorDetail.CycleDetected>(error.detail)
            assertTrue(detail.path.containsAll(listOf(a, b)), "the path names both nodes of the cycle: ${detail.path}")
            assertEquals(1, stored(a, b).size)
        }

    @Test
    fun `create finds a cycle closed through a long chain of stored rows`(): Unit =
        runBlocking {
            service.create(listOf(dep(a, b), dep(b, c), dep(c, d), dep(d, e)), caller = null).ok()

            // a IS_BLOCKED_BY e means e blocks a, closing a -> b -> c -> d -> e -> a
            val error = service.create(listOf(dep(a, e, DependencyType.IS_BLOCKED_BY)), caller = null).err()

            assertEquals(ErrorCode.CYCLE_DETECTED, error.code)
            val detail = assertIs<ErrorDetail.CycleDetected>(error.detail)
            assertTrue(detail.path.containsAll(listOf(a, b, c, d, e)), "path: ${detail.path}")
        }

    @Test
    fun `create finds a cycle closed by edges of the same request across mixed types`(): Unit =
        runBlocking {
            val error =
                service
                    .create(
                        listOf(
                            dep(a, b, DependencyType.BLOCKS),
                            dep(c, b, DependencyType.IS_BLOCKED_BY),
                            dep(c, a, DependencyType.BLOCKS)
                        ),
                        caller = null
                    ).err()

            assertEquals(ErrorCode.CYCLE_DETECTED, error.code)
            assertEquals(0, stored(a, b, c).size)
        }

    @Test
    fun `create never reports a restatement as a cycle`(): Unit =
        runBlocking {
            service.create(listOf(dep(a, b, DependencyType.BLOCKS)), caller = null).ok()

            // b IS_BLOCKED_BY a is a BLOCKS a -> b again
            val error = service.create(listOf(dep(b, a, DependencyType.IS_BLOCKED_BY)), caller = null).err()

            assertEquals(ErrorCode.DUPLICATE, error.code)
        }

    @Test
    fun `create stores a RELATES_TO edge beside a BLOCKS edge between the same two items`(): Unit =
        runBlocking {
            service.create(listOf(dep(a, b, DependencyType.BLOCKS)), caller = null).ok()
            service.create(listOf(dep(b, a, DependencyType.RELATES_TO)), caller = null).ok()
            service.create(listOf(dep(c, d, DependencyType.RELATES_TO)), caller = null).ok()

            assertEquals(2, stored(a, b).size)
            assertEquals(1, stored(c, d).size)
        }

    @Test
    fun `create rejects the reverse of a stored RELATES_TO edge as a duplicate`(): Unit =
        runBlocking {
            val first = service.create(listOf(dep(a, b, DependencyType.RELATES_TO)), caller = null).ok().single()

            val error = service.create(listOf(dep(b, a, DependencyType.RELATES_TO)), caller = null).err()

            assertEquals(ErrorCode.DUPLICATE, error.code)
            assertEquals(first.id.toString(), (error.detail as ErrorDetail.Duplicate).existingId)
            assertEquals(1, stored(a, b).size, "the reverse edge is not stored")
        }

    @Test
    fun `create rejects a RELATES_TO edge and its reverse within one request as a duplicate`(): Unit =
        runBlocking {
            val error =
                service
                    .create(listOf(dep(a, b, DependencyType.RELATES_TO), dep(b, a, DependencyType.RELATES_TO)), caller = null)
                    .err()

            assertEquals(ErrorCode.DUPLICATE, error.code)
            assertEquals(0, stored(a, b).size, "a request with a duplicate stores nothing")
        }

    @Test
    fun `create never stores an IS_BLOCKED_BY row`(): Unit =
        runBlocking {
            service.create(listOf(dep(a, b, DependencyType.IS_BLOCKED_BY), dep(c, d, DependencyType.IS_BLOCKED_BY)), caller = null).ok()

            assertTrue(stored(a, b, c, d).none { it.type == DependencyType.IS_BLOCKED_BY })
            assertEquals(2, stored(a, b, c, d).size)
        }

    // ------------------------------------------------------------------
    // validateTreeEdges: pure policy over unsaved edges
    // ------------------------------------------------------------------

    @Test
    fun `validateTreeEdges returns the normalized edges in order without storing anything`(): Unit =
        runBlocking {
            val first = dep(a, b, DependencyType.IS_BLOCKED_BY, "work")
            val second = dep(c, d, DependencyType.RELATES_TO)

            val result = service.validateTreeEdges(listOf(first, second)).ok()

            assertEquals(listOf(first.id, second.id), result.map { it.id })
            assertEquals(Triple(b, a, DependencyType.BLOCKS), Triple(result[0].fromItemId, result[0].toItemId, result[0].type))
            assertEquals("work", result[0].unblockAt)
            assertEquals(Triple(c, d, DependencyType.RELATES_TO), Triple(result[1].fromItemId, result[1].toItemId, result[1].type))
            assertEquals(0, stored(a, b, c, d).size, "validation is pure")
        }

    @Test
    fun `validateTreeEdges rejects a restatement as a duplicate and a reversal as a cycle`(): Unit =
        runBlocking {
            val duplicate =
                service
                    .validateTreeEdges(
                        listOf(dep(a, b, DependencyType.BLOCKS), dep(b, a, DependencyType.IS_BLOCKED_BY))
                    ).err()
            assertEquals(ErrorCode.DUPLICATE, duplicate.code)

            val cycle = service.validateTreeEdges(listOf(dep(a, b, DependencyType.BLOCKS), dep(a, b, DependencyType.IS_BLOCKED_BY))).err()
            assertEquals(ErrorCode.CYCLE_DETECTED, cycle.code)
            val detail = assertIs<ErrorDetail.CycleDetected>(cycle.detail)
            assertTrue(detail.path.containsAll(listOf(a, b)))
        }

    @Test
    fun `validateTreeEdges accepts an empty list and two RELATES_TO edges and rejects a RELATES_TO edge with its reverse`(): Unit =
        runBlocking {
            assertEquals(emptyList<Dependency>(), service.validateTreeEdges(emptyList()).ok())
            assertEquals(
                2,
                service.validateTreeEdges(listOf(dep(a, b, DependencyType.RELATES_TO), dep(c, d, DependencyType.RELATES_TO))).ok().size
            )
            val error = service.validateTreeEdges(listOf(dep(a, b, DependencyType.RELATES_TO), dep(b, a, DependencyType.RELATES_TO))).err()
            assertEquals(ErrorCode.DUPLICATE, error.code)
        }

    // ------------------------------------------------------------------
    // validateTreeEdges with stored endpoints (item 0bd6ba50)
    // ------------------------------------------------------------------

    @Test
    fun `validateTreeEdges over stored endpoints rejects a stored pair as duplicate and a cycle through stored rows`(): Unit =
        runBlocking {
            service.create(listOf(dep(a, b), dep(b, c)), caller = null).ok()
            val fresh = UUID.randomUUID()

            val duplicate = service.validateTreeEdges(listOf(dep(fresh, a), dep(a, b)), setOf(a, b)).err()
            assertEquals(ErrorCode.DUPLICATE, duplicate.code)

            // c -> fresh -> a closes a -> b -> c through the stored rows
            val cycle = service.validateTreeEdges(listOf(dep(c, fresh), dep(fresh, a)), setOf(a, c)).err()
            assertEquals(ErrorCode.CYCLE_DETECTED, cycle.code)
            val detail = assertIs<ErrorDetail.CycleDetected>(cycle.detail)
            assertTrue(detail.path.containsAll(listOf(a, b, c, fresh)), "path: ${detail.path}")

            val accepted = service.validateTreeEdges(listOf(dep(fresh, a), dep(c, d)), setOf(a, c, d)).ok()
            assertEquals(2, accepted.size)
            assertEquals(2, stored(a, b, c, d).size, "validation stores nothing")
        }

    @Test
    fun `the pure validateTreeEdges ignores stored rows`(): Unit =
        runBlocking {
            service.create(listOf(dep(a, b)), caller = null).ok()

            assertEquals(1, service.validateTreeEdges(listOf(dep(a, b))).ok().size, "the pure check reads no stored pair")
            assertEquals(1, service.validateTreeEdges(listOf(dep(b, a))).ok().size, "nor a stored edge it would reverse")
        }

    // ------------------------------------------------------------------
    // deleteByRelationship
    // ------------------------------------------------------------------

    @Test
    fun `deleteByRelationship with IS_BLOCKED_BY removes the BLOCKS row from the to side to the from side`(): Unit =
        runBlocking {
            service.create(listOf(dep(a, b, DependencyType.IS_BLOCKED_BY)), caller = null).ok() // b BLOCKS a

            assertEquals(1, service.deleteByRelationship(a, b, DependencyType.IS_BLOCKED_BY, caller = null).ok())
            assertEquals(0, stored(a, b).size)
        }

    @Test
    fun `deleteByRelationship with no type matches only rows stored from the from side to the to side`(): Unit =
        runBlocking {
            service.create(listOf(dep(a, b, DependencyType.IS_BLOCKED_BY)), caller = null).ok() // stored b BLOCKS a

            assertEquals(0, service.deleteByRelationship(a, b, null, caller = null).ok(), "no stored row runs from a to b")
            assertEquals(1, stored(a, b).size)

            assertEquals(1, service.deleteByRelationship(b, a, null, caller = null).ok())
            assertEquals(0, stored(a, b).size)
        }

    @Test
    fun `deleteByRelationship with no type removes every type from the from side to the to side`(): Unit =
        runBlocking {
            service.create(listOf(dep(a, b, DependencyType.BLOCKS), dep(a, b, DependencyType.RELATES_TO)), caller = null).ok()

            assertEquals(2, service.deleteByRelationship(a, b, null, caller = null).ok())
            assertEquals(0, stored(a, b).size)
        }

    @Test
    fun `deleteByRelationship with RELATES_TO leaves the blocking row`(): Unit =
        runBlocking {
            service.create(listOf(dep(a, b, DependencyType.BLOCKS), dep(a, b, DependencyType.RELATES_TO)), caller = null).ok()

            assertEquals(1, service.deleteByRelationship(a, b, DependencyType.RELATES_TO, caller = null).ok())
            assertEquals(listOf(DependencyType.BLOCKS), stored(a, b).map { it.type })
        }

    @Test
    fun `deleteByRelationship of an absent relationship deletes zero`(): Unit =
        runBlocking {
            assertEquals(0, service.deleteByRelationship(a, b, DependencyType.IS_BLOCKED_BY, caller = null).ok())
            assertEquals(0, service.deleteByRelationship(a, b, null, caller = null).ok())
        }

    // RELATES_TO has no direction: a delete names the pair in either order. BLOCKS keeps its direction.

    private suspend fun storeLegacy(
        from: UUID,
        to: UUID,
        type: DependencyType
    ) = context.repositoryProvider.dependencyRepository().create(dep(from, to, type))

    @Test
    fun `deleteByRelationship with RELATES_TO removes the stored row whichever order the pair is named`(): Unit =
        runBlocking {
            service.create(listOf(dep(a, b, DependencyType.RELATES_TO)), caller = null).ok()
            assertEquals(1, service.deleteByRelationship(b, a, DependencyType.RELATES_TO, caller = null).ok(), "reversed order")
            assertEquals(0, stored(a, b).size)

            service.create(listOf(dep(a, b, DependencyType.RELATES_TO)), caller = null).ok()
            assertEquals(1, service.deleteByRelationship(a, b, DependencyType.RELATES_TO, caller = null).ok(), "stored order")
            assertEquals(0, stored(a, b).size)
        }

    @Test
    fun `deleteByRelationship with no type also removes a RELATES_TO row stored the other way round`(): Unit =
        runBlocking {
            service.create(listOf(dep(b, a, DependencyType.RELATES_TO)), caller = null).ok()

            assertEquals(1, service.deleteByRelationship(a, b, null, caller = null).ok())
            assertEquals(0, stored(a, b).size)
        }

    @Test
    fun `deleteByRelationship with BLOCKS-direction inputs stays direction-sensitive`(): Unit =
        runBlocking {
            service.create(listOf(dep(a, b, DependencyType.BLOCKS)), caller = null).ok() // a BLOCKS b

            assertEquals(0, service.deleteByRelationship(b, a, DependencyType.BLOCKS, caller = null).ok(), "b to a names no stored row")
            assertEquals(0, service.deleteByRelationship(b, a, null, caller = null).ok(), "no type does not reach a reversed BLOCKS row")
            assertEquals(1, stored(a, b).size, "the BLOCKS row stays")
            assertEquals(1, service.deleteByRelationship(a, b, DependencyType.BLOCKS, caller = null).ok())
        }

    @Test
    fun `deleteByRelationship with RELATES_TO in the reversed order leaves the blocking row between the same items`(): Unit =
        runBlocking {
            service.create(listOf(dep(a, b, DependencyType.BLOCKS), dep(a, b, DependencyType.RELATES_TO)), caller = null).ok()

            assertEquals(1, service.deleteByRelationship(b, a, DependencyType.RELATES_TO, caller = null).ok())
            assertEquals(listOf(DependencyType.BLOCKS), stored(a, b).map { it.type })
        }

    @Test
    fun `deleteByRelationship removes both rows of a stored legacy RELATES_TO pair from either order`(): Unit =
        runBlocking {
            storeLegacy(a, b, DependencyType.RELATES_TO)
            storeLegacy(b, a, DependencyType.RELATES_TO)
            assertEquals(2, service.deleteByRelationship(b, a, DependencyType.RELATES_TO, caller = null).ok())
            assertEquals(0, stored(a, b).size)

            storeLegacy(a, b, DependencyType.RELATES_TO)
            storeLegacy(b, a, DependencyType.RELATES_TO)
            assertEquals(2, service.deleteByRelationship(a, b, null, caller = null).ok(), "no type reaches both rows too")
            assertEquals(0, stored(a, b).size)
        }

    // ------------------------------------------------------------------
    // create: a BLOCKS edge between an item and its own ancestor or descendant (bug 11)
    // ------------------------------------------------------------------

    private suspend fun childOf(
        title: String,
        parent: UUID
    ): UUID {
        val repo = context.workItemRepository()
        val p = repo.getById(parent)!!
        return repo.create(WorkItem(title = title, parentId = p.id, depth = p.depth + 1, rootId = p.rootId ?: p.id)).id
    }

    private fun assertAncestorRejected(error: DomainError) {
        assertEquals(ErrorCode.INVALID_REQUEST, error.code)
        assertTrue(error.message.contains("ancestor") && error.message.contains("descendant"), error.message)
    }

    @Test
    fun `create rejects a BLOCKS edge from an item to its child and from a grandchild up to the item, storing nothing`(): Unit =
        runBlocking {
            val child = childOf("child", a)
            val grandchild = childOf("grandchild", child)

            assertAncestorRejected(service.create(listOf(dep(a, child)), caller = null).err())
            assertAncestorRejected(service.create(listOf(dep(grandchild, a)), caller = null).err())
            assertAncestorRejected(service.create(listOf(dep(a, grandchild)), caller = null).err())
            assertEquals(0, stored(a, child, grandchild).size, "a rejected request stores nothing")
        }

    @Test
    fun `create rejects the IS_BLOCKED_BY form of an ancestor-descendant edge`(): Unit =
        runBlocking {
            val child = childOf("child", a)

            assertAncestorRejected(service.create(listOf(dep(child, a, DependencyType.IS_BLOCKED_BY)), caller = null).err())
            assertAncestorRejected(service.create(listOf(dep(a, child, DependencyType.IS_BLOCKED_BY)), caller = null).err())
            assertEquals(0, stored(a, child).size)
        }

    @Test
    fun `create stores nothing when only the second edge of a request joins an ancestor and a descendant`(): Unit =
        runBlocking {
            val child = childOf("child", a)

            assertAncestorRejected(service.create(listOf(dep(b, c), dep(a, child)), caller = null).err())
            assertEquals(0, stored(a, b, c, child).size)
        }

    @Test
    fun `create fails closed when an endpoint's ancestor chain is truncated by a missing ancestor or a cycle`(): Unit =
        runBlocking {
            val orphan = childOf("orphan", a)
            // The orphan's parent row is gone: its chain is unknown, so the edge cannot be judged and nothing is stored.
            P7Raw.exec(db.jdbcUrl, "UPDATE work_items SET parent_id = ? WHERE id = ?", UUID.randomUUID(), orphan)

            val missing = service.create(listOf(dep(orphan, b)), caller = null).err()
            assertEquals(ErrorCode.INTERNAL, missing.code)
            assertTrue(missing.message.contains(orphan.toString()), missing.message)
            assertEquals(0, stored(orphan, b).size, "a refused request stores nothing")

            val x = childOf("x", a)
            val y = childOf("y", a)
            // The cycle triggers abort a cyclic write on real SQLite; drop them to simulate pre-guard data.
            DriverManager.getConnection(db.jdbcUrl).use { CycleTriggers.drop(it) }
            P7Raw.exec(db.jdbcUrl, "UPDATE work_items SET parent_id = ? WHERE id = ?", y, x)
            P7Raw.exec(db.jdbcUrl, "UPDATE work_items SET parent_id = ? WHERE id = ?", x, y)

            val cyclic = service.create(listOf(dep(c, x)), caller = null).err()
            assertEquals(ErrorCode.INTERNAL, cyclic.code)
            assertEquals(0, stored(c, x).size)

            // RELATES_TO never reads the hierarchy, so it still stores between the same items.
            service.create(listOf(dep(orphan, b, DependencyType.RELATES_TO)), caller = null).ok()
        }

    @Test
    fun `create accepts RELATES_TO between an ancestor and a descendant and BLOCKS between siblings`(): Unit =
        runBlocking {
            val first = childOf("first", a)
            val second = childOf("second", a)

            service.create(listOf(dep(a, first, DependencyType.RELATES_TO), dep(first, second)), caller = null).ok()

            assertEquals(2, stored(a, first, second).size)
        }

    // ------------------------------------------------------------------
    // create: a BLOCKS chain from an ancestor to its own descendant through other items
    // ------------------------------------------------------------------

    private fun assertChainRejected(
        error: DomainError,
        closingBlocked: UUID,
        vararg named: UUID
    ) {
        assertAncestorRejected(error)
        val violation = assertIs<ErrorDetail.InvalidRequest>(error.detail).fields.single()
        assertEquals("toItemId", violation.field)
        assertEquals(Dependency.ANCESTOR_DESCENDANT_REASON, violation.reason)
        assertEquals(closingBlocked.toString(), violation.received)
        assertTrue(error.message.contains("child -> parent"), "the message marks the hierarchy hop: ${error.message}")
        assertTrue(!error.message.contains("deadlock"), "the message does not claim a deadlock: ${error.message}")
        for (id in named) assertTrue(error.message.contains(id.toString()), "the message names the chain item $id: ${error.message}")
    }

    @Test
    fun `create refuses the second edge of a chain from a parent through another item to its child`(): Unit =
        runBlocking {
            val child = childOf("child", a)
            service.create(listOf(dep(a, b)), caller = null).ok()

            assertChainRejected(service.create(listOf(dep(b, child)), caller = null).err(), child, a, b, child)
            assertEquals(1, stored(a, b, child).size, "the refused edge is not stored")
        }

    @Test
    fun `create refuses the first edge of the chain when the second is stored, the reverse order`(): Unit =
        runBlocking {
            val child = childOf("child", a)
            service.create(listOf(dep(b, child)), caller = null).ok()

            assertChainRejected(service.create(listOf(dep(a, b)), caller = null).err(), b, a, b, child)
            assertEquals(1, stored(a, b, child).size)
        }

    @Test
    fun `create refuses a chain whose two edges arrive in one request and stores nothing`(): Unit =
        runBlocking {
            val child = childOf("child", a)

            assertChainRejected(service.create(listOf(dep(a, b), dep(b, child)), caller = null).err(), b, a, b, child)
            assertChainRejected(service.create(listOf(dep(b, child), dep(a, b)), caller = null).err(), child, a, b, child)
            val restated = listOf(dep(child, b, DependencyType.IS_BLOCKED_BY), dep(b, a, DependencyType.IS_BLOCKED_BY))
            assertChainRejected(service.create(restated, caller = null).err(), child, a, b, child)
            assertEquals(0, stored(a, b, child).size)
        }

    @Test
    fun `create refuses a longer chain and a chain that ends at a grandchild`(): Unit =
        runBlocking {
            val child = childOf("child", a)
            val grandchild = childOf("grandchild", child)
            service.create(listOf(dep(a, b), dep(b, c)), caller = null).ok()

            assertChainRejected(service.create(listOf(dep(c, child)), caller = null).err(), child, a, b, c, child)
            assertChainRejected(service.create(listOf(dep(c, grandchild)), caller = null).err(), grandchild, a, b, c, grandchild)
            assertEquals(2, stored(a, b, c, child, grandchild).size)
        }

    @Test
    fun `create refuses a chain whatever the unblockAt of its edges`(): Unit =
        runBlocking {
            val child = childOf("child", a)
            service.create(listOf(dep(a, b, unblockAt = "work")), caller = null).ok()

            assertChainRejected(service.create(listOf(dep(b, child, unblockAt = "work")), caller = null).err(), child, a, b, child)
            assertChainRejected(service.create(listOf(dep(b, child)), caller = null).err(), child, a, b, child)
        }

    @Test
    fun `create refuses a loop that climbs two parent hops`(): Unit =
        runBlocking {
            val c1 = childOf("c1", a)
            val c2 = childOf("c2", b)
            // a waits on c1, c1 waits on b, b waits on c2, c2 waits on a.
            service.create(listOf(dep(a, c2)), caller = null).ok()

            assertChainRejected(service.create(listOf(dep(b, c1)), caller = null).err(), c1, a, b, c1, c2)
            assertEquals(1, stored(a, b, c1, c2).size)
        }

    @Test
    fun `create fails closed when the ancestor chain of an item the walk reaches, not an end, is truncated`(): Unit =
        runBlocking {
            val orphan = childOf("orphan", a)
            service.create(listOf(dep(b, orphan)), caller = null).ok()
            P7Raw.exec(db.jdbcUrl, "UPDATE work_items SET parent_id = ? WHERE id = ?", UUID.randomUUID(), orphan)

            val error = service.create(listOf(dep(c, b)), caller = null).err()

            assertEquals(ErrorCode.INTERNAL, error.code)
            assertTrue(error.message.contains(orphan.toString()), error.message)
            assertEquals(1, stored(b, c, orphan).size, "a refused request stores nothing")
        }

    @Test
    fun `create accepts the same chain between siblings, through RELATES_TO, and from a descendant up to an ancestor`(): Unit =
        runBlocking {
            val first = childOf("first", a)
            val second = childOf("second", a)

            // Siblings: no item of the chain is the other's ancestor.
            service.create(listOf(dep(first, b), dep(b, second)), caller = null).ok()
            // A RELATES_TO link breaks the chain, in either position.
            service.create(listOf(dep(a, c, DependencyType.RELATES_TO), dep(c, first)), caller = null).ok()
            service.create(listOf(dep(a, d), dep(d, second, DependencyType.RELATES_TO)), caller = null).ok()
            // A descendant that blocks an ancestor through another item: the ancestor already waits on its subtree.
            service.create(listOf(dep(second, e), dep(e, a)), caller = null).ok()

            assertEquals(8, stored(a, b, c, d, e, first, second).size)
        }

    @Test
    fun `create accepts a chain that reaches the descendant through a different hierarchy line`(): Unit =
        runBlocking {
            val child = childOf("child", a)
            val otherChild = childOf("other child", b)
            // a blocks c, c blocks b's child, and a's child blocks c: no line joins a to a's own subtree.
            service.create(listOf(dep(a, c), dep(c, otherChild), dep(child, c)), caller = null).ok()

            assertEquals(3, stored(a, b, c, child, otherChild).size)
        }
}
