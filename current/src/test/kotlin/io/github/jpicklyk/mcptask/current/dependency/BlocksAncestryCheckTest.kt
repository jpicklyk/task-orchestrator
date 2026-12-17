package io.github.jpicklyk.mcptask.current.dependency

import io.github.jpicklyk.mcptask.current.itemwrite.ParentChange
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.test.EventLogRig
import io.github.jpicklyk.mcptask.current.test.P7Raw
import io.github.jpicklyk.mcptask.current.test.patchOf
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.extension.RegisterExtension
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Path
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

/** The reparent's use of [BlocksAncestryCheck] fails CLOSED when a gained ancestor's chain cannot be read. */
@Timeout(value = 240, unit = TimeUnit.SECONDS)
class BlocksAncestryCheckTest {
    @RegisterExtension
    val db = SqliteTestDatabase.perMethod()

    @Test
    fun `a gained ancestor with a truncated chain is unreadable and the move answers internal`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = EventLogRig.build(db.db, dir)
            val project = rig.seed("Project")
            val p = rig.seed("P", project)
            val c = rig.seed("C", project)
            // P's parent row is gone: P's own chain is truncated, so a move under P cannot be judged.
            P7Raw.exec(db.jdbcUrl, "UPDATE work_items SET parent_id = ? WHERE id = ?", UUID.randomUUID(), p.id)

            val finding = BlocksAncestryCheck(rig.raw).forMove(c.id, setOf(p.id))
            val unreadable = assertIs<MoveFinding.UnreadableChain>(finding)
            assertEquals(p.id, unreadable.itemId)
            assertTrue(unreadable.reason.contains("truncated"), unreadable.reason)

            val error =
                (
                    rig.ctx.itemCommandService
                        .patch(patchOf(rig.raw.workItemRepository().getById(c.id)!!, parent = ParentChange.MoveUnder(p.id)), caller = null)
                        as Outcome.Err
                ).error
            assertEquals(ErrorCode.INTERNAL, error.code)
            assertTrue(error.message.startsWith("failed to verify hierarchy for parent '${p.id}'"), error.message)
            assertEquals(
                project.id,
                rig.raw
                    .workItemRepository()
                    .getById(c.id)!!
                    .parentId,
                "the refused move wrote nothing"
            )
        }
}
