package io.github.jpicklyk.mcptask.current.itemwrite

import io.github.jpicklyk.mcptask.current.model.dependency.Dependency
import io.github.jpicklyk.mcptask.current.model.dependency.DependencyType
import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.ErrorDetail
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.test.EventLogRig
import io.github.jpicklyk.mcptask.current.test.orFail
import io.github.jpicklyk.mcptask.current.test.patchOf
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.extension.RegisterExtension
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Path
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * A reparent that would turn a stored BLOCKS edge into an edge between an item and its own ancestor or descendant is
 * refused before any write (bug 11); RELATES_TO edges and unrelated moves are unaffected.
 */
@Timeout(value = 240, unit = TimeUnit.SECONDS)
class ReparentBlocksAncestryTest {
    @RegisterExtension
    val db = SqliteTestDatabase.perMethod()

    private suspend fun EventLogRig.reload(item: WorkItem): WorkItem = raw.workItemRepository().getById(item.id)!!

    private suspend fun EventLogRig.edge(
        from: WorkItem,
        to: WorkItem,
        type: DependencyType = DependencyType.BLOCKS
    ) {
        raw.dependencyRepository().create(Dependency(fromItemId = from.id, toItemId = to.id, type = type))
    }

    private suspend fun EventLogRig.moveUnder(
        item: WorkItem,
        parent: WorkItem
    ): Outcome<ItemPatchResult> =
        ctx.itemCommandService.patch(patchOf(reload(item), parent = ParentChange.MoveUnder(parent.id)), caller = null)

    private fun <T> Outcome<T>.errorOrFail(): DomainError =
        when (this) {
            is Outcome.Err -> error
            is Outcome.Ok -> throw AssertionError("expected a rejection, got $value")
        }

    private fun assertAncestorRejected(error: DomainError) {
        assertEquals(ErrorCode.INVALID_REQUEST, error.code)
        assertTrue(error.message.contains("ancestor") && error.message.contains("descendant"), error.message)
    }

    private fun assertChainRejected(
        error: DomainError,
        moved: WorkItem
    ) {
        assertEquals(ErrorCode.INVALID_REQUEST, error.code)
        assertTrue(error.message.contains("wait cycle") && error.message.contains("${moved.id}"), error.message)
        val violation = (error.detail as ErrorDetail.InvalidRequest).fields.single()
        assertEquals("itemId", violation.field)
        assertEquals(Dependency.ANCESTOR_DESCENDANT_REASON, violation.reason)
    }

    @Test
    fun `moving an item under a sibling it blocks or is blocked by is refused and the item stays put`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = EventLogRig.build(db.db, dir)
            val project = rig.seed("Project")
            val x = rig.seed("X", project)
            val y = rig.seed("Y", project)
            rig.edge(x, y)
            val beforeX = rig.reload(x)
            val beforeY = rig.reload(y)

            assertAncestorRejected(rig.moveUnder(y, x).errorOrFail())
            assertAncestorRejected(rig.moveUnder(x, y).errorOrFail())

            assertEquals(beforeX, rig.reload(x), "the rejected moves wrote nothing")
            assertEquals(beforeY, rig.reload(y))
        }

    @Test
    fun `moving a subtree under an item that one of its descendants is linked to by BLOCKS is refused`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = EventLogRig.build(db.db, dir)
            val project = rig.seed("Project")
            val moved = rig.seed("Moved", project)
            val deep = rig.seed("Deep", rig.seed("Mid", moved))
            val target = rig.seed("Target", project)
            rig.edge(target, deep)

            assertAncestorRejected(rig.moveUnder(moved, target).errorOrFail())

            assertEquals(project.id, rig.reload(moved).parentId)
        }

    @Test
    fun `a move that turns a BLOCKS chain from the new parent to a moved descendant into a wait cycle is refused`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = EventLogRig.build(db.db, dir)
            val project = rig.seed("Project")
            val moved = rig.seed("Moved", project)
            val deep = rig.seed("Deep", rig.seed("Mid", moved))
            val target = rig.seed("Target", project)
            val via = rig.seed("Via", project)
            rig.edge(target, via)
            rig.edge(via, deep)

            assertChainRejected(rig.moveUnder(moved, target).errorOrFail(), moved)

            assertEquals(project.id, rig.reload(moved).parentId, "the rejected move wrote nothing")
        }

    @Test
    fun `a move that ends a BLOCKS chain at the moved item itself is refused`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = EventLogRig.build(db.db, dir)
            val project = rig.seed("Project")
            val moved = rig.seed("Moved", project)
            val target = rig.seed("Target", project)
            val via = rig.seed("Via", project)
            rig.edge(target, via)
            rig.edge(via, moved)

            assertChainRejected(rig.moveUnder(moved, target).errorOrFail(), moved)

            assertEquals(project.id, rig.reload(moved).parentId)
        }

    @Test
    fun `a BLOCKS chain from an ancestor of the new parent into the moved subtree refuses the move`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = EventLogRig.build(db.db, dir)
            val project = rig.seed("Project")
            val moved = rig.seed("Moved", project)
            val grandparent = rig.seed("Grandparent", project)
            val target = rig.seed("Target", grandparent)
            val via = rig.seed("Via", project)
            rig.edge(grandparent, via)
            rig.edge(via, moved)

            assertChainRejected(rig.moveUnder(moved, target).errorOrFail(), moved)

            assertEquals(project.id, rig.reload(moved).parentId)
        }

    @Test
    fun `a BLOCKS chain that passes through a hierarchy hop on its way into the moved subtree refuses the move`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = EventLogRig.build(db.db, dir)
            val project = rig.seed("Project")
            val moved = rig.seed("Moved", project)
            val target = rig.seed("Target", project)
            val otherParent = rig.seed("OtherParent", project)
            val otherChild = rig.seed("OtherChild", otherParent)
            // Target -> OtherChild, OtherChild completes before OtherParent, OtherParent -> Moved.
            rig.edge(target, otherChild)
            rig.edge(otherParent, moved)

            assertChainRejected(rig.moveUnder(moved, target).errorOrFail(), moved)

            assertEquals(project.id, rig.reload(moved).parentId)
        }

    @Test
    fun `a move that leaves a BLOCKS chain pointing away from the new ancestry is applied`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = EventLogRig.build(db.db, dir)
            val project = rig.seed("Project")
            val moved = rig.seed("Moved", project)
            val deep = rig.seed("Deep", moved)
            val target = rig.seed("Target", project)
            val via = rig.seed("Via", project)
            val other = rig.seed("Other", project)
            // The moved subtree waits on Via, and Via waits on nothing of Target's: no way back to the moved subtree.
            rig.edge(via, target)
            rig.edge(deep, via)
            rig.edge(other, via)

            rig.moveUnder(moved, target).orFail()

            assertEquals(target.id, rig.reload(moved).parentId)
        }

    @Test
    fun `a BLOCKS chain from an ancestor the moved item already has is not reported by a move that keeps that ancestor`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = EventLogRig.build(db.db, dir)
            val project = rig.seed("Project")
            val moved = rig.seed("Moved", project)
            val target = rig.seed("Target", project)
            val via = rig.seed("Via", project)
            // Stored before the move: Project -> Via -> Moved loops through the hierarchy already; the move adds nothing to it.
            rig.edge(project, via)
            rig.edge(via, moved)

            rig.moveUnder(moved, target).orFail()

            assertEquals(target.id, rig.reload(moved).parentId)
        }

    @Test
    fun `a BLOCKS chain from the moved item to the new parent is not a wait cycle and the move is applied`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = EventLogRig.build(db.db, dir)
            val project = rig.seed("Project")
            val oldParent = rig.seed("OldParent", project)
            val moved = rig.seed("Moved", oldParent)
            val target = rig.seed("Target", project)
            val via = rig.seed("Via", project)
            // Moved blocks Via, Via blocks Target: moving Moved under Target keeps the chain pointing up the hierarchy.
            rig.edge(moved, via)
            rig.edge(via, target)

            rig.moveUnder(moved, target).orFail()

            assertEquals(target.id, rig.reload(moved).parentId)
        }

    @Test
    fun `a move that leaves every BLOCKS edge between unrelated items, and a RELATES_TO edge, is applied`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = EventLogRig.build(db.db, dir)
            val project = rig.seed("Project")
            val x = rig.seed("X", project)
            val y = rig.seed("Y", project)
            val z = rig.seed("Z", project)
            rig.edge(x, z)
            rig.edge(x, y, DependencyType.RELATES_TO)

            rig.moveUnder(y, x).orFail()

            assertEquals(x.id, rig.reload(y).parentId)
        }
}
