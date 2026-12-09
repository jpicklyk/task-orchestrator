package io.github.jpicklyk.mcptask.current.itemwrite

import io.github.jpicklyk.mcptask.current.model.dependency.Dependency
import io.github.jpicklyk.mcptask.current.model.dependency.DependencyType
import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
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
