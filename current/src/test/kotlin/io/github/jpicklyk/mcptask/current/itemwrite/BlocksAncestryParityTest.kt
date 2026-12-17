package io.github.jpicklyk.mcptask.current.itemwrite

import io.github.jpicklyk.mcptask.current.model.dependency.Dependency
import io.github.jpicklyk.mcptask.current.model.dependency.DependencyType
import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.ErrorDetail
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.test.EventLogRig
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
import kotlin.test.assertIs
import kotlin.test.assertTrue

/**
 * The two paths that judge the same final graph agree: `deps_write` refuses an edge X to C when C already sits under P and
 * P blocks X, and a reparent refuses moving C under P when P blocks X and X blocks C. Both name the same reason and a
 * wait cycle; only the field of the violation (`toItemId` for the edge, `itemId` for the move) differs.
 */
@Timeout(value = 240, unit = TimeUnit.SECONDS)
class BlocksAncestryParityTest {
    @RegisterExtension
    val db = SqliteTestDatabase.perMethod()

    private suspend fun EventLogRig.reload(item: WorkItem): WorkItem = raw.workItemRepository().getById(item.id)!!

    private suspend fun EventLogRig.createEdge(
        from: WorkItem,
        to: WorkItem
    ): Outcome<List<Dependency>> =
        ctx.dependencyCommandService.create(
            listOf(Dependency(fromItemId = from.id, toItemId = to.id, type = DependencyType.BLOCKS)),
            caller = null
        )

    private suspend fun EventLogRig.storedEdges(
        from: WorkItem,
        to: WorkItem
    ) = raw.dependencyRepository().findByFromItemId(from.id).filter { it.toItemId == to.id }

    private fun <T> Outcome<T>.errorOrFail(): DomainError =
        when (this) {
            is Outcome.Err -> error
            is Outcome.Ok -> throw AssertionError("expected a rejection, got $value")
        }

    private fun assertWaitCycleRefusal(
        error: DomainError,
        field: String
    ) {
        assertEquals(ErrorCode.INVALID_REQUEST, error.code)
        assertTrue(error.message.contains("wait cycle"), error.message)
        val violation = assertIs<ErrorDetail.InvalidRequest>(error.detail).fields.single()
        assertEquals(field, violation.field)
        assertEquals(Dependency.ANCESTOR_DESCENDANT_REASON, violation.reason)
    }

    @Test
    fun `the edge path and the move path refuse the same final graph with the same reason`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = EventLogRig.build(db.db, dir)
            val project = rig.seed("Project")
            val p = rig.seed("P", project)
            val x = rig.seed("X", project)
            val c = rig.seed("C", project)
            // P blocks X: the fixed half of the graph in both orders.
            assertIs<Outcome.Ok<*>>(rig.createEdge(p, x))

            // Order 1: X blocks C first (C is not under P, so it is allowed); then the move under P is refused.
            assertIs<Outcome.Ok<*>>(rig.createEdge(x, c))
            val moveError =
                rig.ctx.itemCommandService
                    .patch(patchOf(rig.reload(c), parent = ParentChange.MoveUnder(p.id)), caller = null)
                    .errorOrFail()
            assertWaitCycleRefusal(moveError, field = "itemId")
            assertEquals(project.id, rig.reload(c).parentId, "the refused move wrote nothing")

            // Order 2: the move first (no X to C edge yet); then the edge is refused.
            assertEquals(
                1,
                rig.ctx.dependencyCommandService.deleteByRelationship(x.id, c.id, DependencyType.BLOCKS, caller = null).let {
                    (it as Outcome.Ok).value
                }
            )
            assertIs<Outcome.Ok<*>>(
                rig.ctx.itemCommandService.patch(patchOf(rig.reload(c), parent = ParentChange.MoveUnder(p.id)), caller = null)
            )
            val edgeError = rig.createEdge(x, c).errorOrFail()
            assertWaitCycleRefusal(edgeError, field = "toItemId")
            assertTrue(rig.storedEdges(x, c).isEmpty(), "the refused edge was not stored")
        }
}
