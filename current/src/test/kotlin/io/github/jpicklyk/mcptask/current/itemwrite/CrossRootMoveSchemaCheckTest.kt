package io.github.jpicklyk.mcptask.current.itemwrite

import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.ErrorDetail
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.test.EventLogRig
import io.github.jpicklyk.mcptask.current.test.P7Raw
import io.github.jpicklyk.mcptask.current.test.createCommand
import io.github.jpicklyk.mcptask.current.test.orFail
import io.github.jpicklyk.mcptask.current.test.patchOf
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import io.github.jpicklyk.mcptask.current.test.upsert
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.extension.RegisterExtension
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Path
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * A patch that moves an item to another root re-checks the item's effective type and traits against the destination
 * root's declared sets (bug 13). Without a move an unchanged stale value stays editable; a blank type stays allowed;
 * rejection precedes the write, so the stored row (version, modifiedAt) is untouched.
 */
@Timeout(value = 240, unit = TimeUnit.SECONDS)
class CrossRootMoveSchemaCheckTest {
    @RegisterExtension
    val db = SqliteTestDatabase.perMethod()

    private val globalYaml = "work_item_schemas:\n  gamma-type:\n    notes: []\n  alpha-type:\n    notes: []\n"

    private val aYaml =
        "work_item_schemas:\n  only-a-type:\n    notes: []\n" +
            "traits:\n  only-a-trait:\n    notes: []\n  second-a-trait:\n    notes: []\n  shared-trait:\n    notes: []\n"

    private val bYaml =
        "work_item_schemas:\n  only-b-type:\n    notes: []\n" +
            "traits:\n  only-b-trait:\n    notes: []\n  shared-trait:\n    notes: []\n"

    private class Fixture(
        val rig: EventLogRig,
        val rootA: WorkItem,
        val rootB: WorkItem
    )

    private suspend fun fixture(dir: Path): Fixture {
        val rig = EventLogRig.build(db.db, dir, globalYaml)
        val rootA = rig.svc.create(createCommand(title = "root A", type = "alpha-type")).orFail()
        val rootB = rig.svc.create(createCommand(title = "root B", type = "alpha-type")).orFail()
        rig.raw.configStore().upsert(rootA.id, aYaml)
        rig.raw.configStore().upsert(rootB.id, bYaml)
        return Fixture(rig, rootA, rootB)
    }

    private val EventLogRig.svc: ItemCommandService get() = ctx.itemCommandService

    private suspend fun EventLogRig.reload(item: WorkItem): WorkItem = raw.workItemRepository().getById(item.id)!!

    private suspend fun EventLogRig.make(
        title: String,
        parent: WorkItem,
        type: String,
        traits: List<String> = emptyList()
    ): WorkItem = svc.create(createCommand(title = title, parentId = parent.id, type = type).copy(traits = traits)).orFail()

    private fun <T> Outcome<T>.errorOrFail(): DomainError =
        when (this) {
            is Outcome.Err -> error
            is Outcome.Ok -> throw AssertionError("expected a rejection, got $value")
        }

    private fun DomainError.violation(): ErrorDetail.SchemaViolation = assertIs<ErrorDetail.SchemaViolation>(detail)

    private suspend fun Fixture.moveToB(item: WorkItem): Outcome<ItemPatchResult> =
        rig.svc.patch(patchOf(rig.reload(item), parent = ParentChange.MoveUnder(rootB.id)), caller = null)

    @Test
    fun `a move refuses an unchanged type the destination root does not declare and writes nothing`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val f = fixture(dir)
            val x = f.rig.make("X", f.rootA, "only-a-type")
            val before = f.rig.reload(x)

            val err = f.moveToB(x).errorOrFail()

            assertEquals(ErrorCode.SCHEMA_VIOLATION, err.code)
            assertEquals("type 'only-a-type' is not declared", err.violation().reason)
            assertEquals(listOf("alpha-type", "gamma-type", "only-b-type"), err.violation().availableTypes)
            assertEquals(before, f.rig.reload(x), "the rejected move wrote nothing")
        }

    @Test
    fun `a move refuses unchanged traits the destination root does not declare and names every one of them`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val f = fixture(dir)
            val one = f.rig.make("one", f.rootA, "gamma-type", listOf("shared-trait", "only-a-trait"))
            val two = f.rig.make("two", f.rootA, "gamma-type", listOf("only-a-trait", "second-a-trait"))
            val beforeTwo = f.rig.reload(two)

            val single = f.moveToB(one).errorOrFail()
            assertEquals(ErrorCode.SCHEMA_VIOLATION, single.code)
            assertEquals("trait 'only-a-trait' is not declared", single.violation().reason)
            assertEquals(listOf("only-b-trait", "shared-trait"), single.violation().availableTraits)
            assertEquals(f.rootA.id, f.rig.reload(one).parentId)

            val several = f.moveToB(two).errorOrFail()
            assertEquals(ErrorCode.SCHEMA_VIOLATION, several.code)
            assertTrue("only-a-trait" in several.message && "second-a-trait" in several.message, several.message)
            assertTrue("only-a-trait" in several.violation().reason && "second-a-trait" in several.violation().reason)
            assertEquals(listOf("only-b-trait", "shared-trait"), several.violation().availableTraits)
            assertEquals(beforeTwo, f.rig.reload(two), "the rejected move wrote nothing")
        }

    @Test
    fun `a move with an undeclared type and undeclared traits is one error naming both`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val f = fixture(dir)
            val x = f.rig.make("X", f.rootA, "only-a-type", listOf("only-a-trait"))

            val err = f.moveToB(x).errorOrFail()

            assertEquals(ErrorCode.SCHEMA_VIOLATION, err.code)
            assertTrue("only-a-type" in err.message && "only-a-trait" in err.message, err.message)
            assertEquals(listOf("alpha-type", "gamma-type", "only-b-type"), err.violation().availableTypes)
            assertEquals(listOf("only-b-trait", "shared-trait"), err.violation().availableTraits)
        }

    @Test
    fun `a move of an item whose type and traits the destination declares is applied`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val f = fixture(dir)
            val x = f.rig.make("X", f.rootA, "gamma-type", listOf("shared-trait"))

            f.moveToB(x).orFail()

            assertEquals(f.rootB.id, f.rig.reload(x).parentId)
        }

    @Test
    fun `a move of an untyped item with no traits is allowed`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val f = fixture(dir)
            val untyped = f.rig.seed("untyped", f.rootA)
            assertNull(untyped.type)

            f.moveToB(untyped).orFail()

            assertEquals(f.rootB.id, f.rig.reload(untyped).parentId)
        }

    @Test
    fun `a move of an item stored with the legacy untyped residue is allowed like a blank type`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val f = fixture(dir)
            val legacy = f.rig.seed("legacy untyped", f.rootA)
            P7Raw.exec(db.jdbcUrl, "UPDATE work_items SET type = ? WHERE id = ?", "untyped", legacy.id)
            assertEquals("untyped", f.rig.reload(legacy).type)

            f.moveToB(legacy).orFail()

            assertEquals(f.rootB.id, f.rig.reload(legacy).parentId)
        }

    @Test
    fun `a move to the top level checks the item against the server's own declared sets`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val f = fixture(dir)
            val x = f.rig.make("X", f.rootA, "only-a-type")

            val err =
                f.rig.svc
                    .patch(patchOf(f.rig.reload(x), parent = ParentChange.MoveToRoot), caller = null)
                    .errorOrFail()

            assertEquals(ErrorCode.SCHEMA_VIOLATION, err.code)
            assertEquals(f.rootA.id, f.rig.reload(x).parentId)
        }

    @Test
    fun `a same-root reparent and a plain edit leave a stale type and stale traits alone`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val f = fixture(dir)
            val sibling = f.rig.make("sibling", f.rootA, "gamma-type")
            val x = f.rig.make("X", f.rootA, "only-a-type", listOf("only-a-trait"))
            // The declaration goes away after the item was created: its values are now stale.
            f.rig.raw
                .configStore()
                .upsert(f.rootA.id, "work_item_schemas:\n  other-type:\n    notes: []\n")

            f.rig.svc
                .patch(patchOf(f.rig.reload(x), title = "renamed"), caller = null)
                .orFail()
            f.rig.svc
                .patch(patchOf(f.rig.reload(x), parent = ParentChange.MoveUnder(sibling.id)), caller = null)
                .orFail()

            val stored = f.rig.reload(x)
            assertEquals(sibling.id, stored.parentId)
            assertEquals("only-a-type", stored.type)
            assertEquals(listOf("only-a-trait"), stored.traits)
        }

    @Test
    fun `a move refuses a descendant whose type the destination root does not declare and writes nothing`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val f = fixture(dir)
            val x = f.rig.make("X", f.rootA, "gamma-type")
            val child = f.rig.make("child", x, "only-a-type")
            val grandchild = f.rig.make("grandchild", child, "gamma-type")
            val beforeX = f.rig.reload(x)
            val beforeChild = f.rig.reload(child)
            val beforeGrandchild = f.rig.reload(grandchild)

            val err = f.moveToB(x).errorOrFail()

            assertEquals(ErrorCode.SCHEMA_VIOLATION, err.code)
            assertTrue(child.id.toString() in err.message && "only-a-type" in err.message, err.message)
            assertTrue(grandchild.id.toString() !in err.message, "a declared descendant is not named: ${err.message}")
            assertEquals(listOf("alpha-type", "gamma-type", "only-b-type"), err.violation().availableTypes)
            assertEquals(beforeX, f.rig.reload(x), "the rejected move wrote nothing")
            assertEquals(beforeChild, f.rig.reload(child))
            assertEquals(beforeGrandchild, f.rig.reload(grandchild))
        }

    @Test
    fun `a move refuses a descendant whose trait the destination root does not declare`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val f = fixture(dir)
            val x = f.rig.make("X", f.rootA, "gamma-type")
            val child = f.rig.make("child", x, "gamma-type", listOf("shared-trait", "only-a-trait"))
            val beforeChild = f.rig.reload(child)

            val err = f.moveToB(x).errorOrFail()

            assertEquals(ErrorCode.SCHEMA_VIOLATION, err.code)
            assertTrue(child.id.toString() in err.message && "only-a-trait" in err.message, err.message)
            assertTrue("shared-trait" !in err.message.substringBefore("available"), err.message)
            assertEquals(listOf("only-b-trait", "shared-trait"), err.violation().availableTraits)
            assertEquals(f.rootA.id, f.rig.reload(x).parentId)
            assertEquals(beforeChild, f.rig.reload(child))
        }

    @Test
    fun `a move of a subtree whose descendants are all declared moves and re-roots them`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val f = fixture(dir)
            val x = f.rig.make("X", f.rootA, "gamma-type")
            val child = f.rig.make("child", x, "alpha-type", listOf("shared-trait"))

            f.moveToB(x).orFail()

            assertEquals(f.rootB.id, f.rig.reload(child).rootId)
        }

    @Test
    fun `a move of a subtree with an untyped and a legacy untyped descendant moves`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val f = fixture(dir)
            val x = f.rig.make("X", f.rootA, "gamma-type")
            val untyped = f.rig.seed("untyped child", x)
            val legacy = f.rig.seed("legacy child", x)
            P7Raw.exec(db.jdbcUrl, "UPDATE work_items SET type = ? WHERE id = ?", "untyped", legacy.id)

            f.moveToB(x).orFail()

            assertEquals(f.rootB.id, f.rig.reload(untyped).rootId)
            assertEquals(f.rootB.id, f.rig.reload(legacy).rootId)
        }

    @Test
    fun `a same-root reparent does not check descendants against the root's declared sets`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val f = fixture(dir)
            val sibling = f.rig.make("sibling", f.rootA, "gamma-type")
            val x = f.rig.make("X", f.rootA, "gamma-type")
            val child = f.rig.make("child", x, "only-a-type", listOf("only-a-trait"))
            f.rig.raw
                .configStore()
                .upsert(f.rootA.id, "work_item_schemas:\n  other-type:\n    notes: []\n")

            f.rig.svc
                .patch(patchOf(f.rig.reload(x), parent = ParentChange.MoveUnder(sibling.id)), caller = null)
                .orFail()

            assertEquals(f.rootA.id, f.rig.reload(child).rootId)
        }

    @Test
    fun `a move naming many undeclared descendants lists a capped number and counts the rest`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val f = fixture(dir)
            val x = f.rig.make("X", f.rootA, "gamma-type")
            val kids = (1..7).map { f.rig.make("kid $it", x, "only-a-type") }

            val err = f.moveToB(x).errorOrFail()

            assertEquals(ErrorCode.SCHEMA_VIOLATION, err.code)
            val named = kids.count { it.id.toString() in err.message }
            assertEquals(5, named, err.message)
            assertTrue("+2 more" in err.message, err.message)
            assertTrue("+2 more" in err.violation().reason)
            assertEquals(f.rootA.id, f.rig.reload(x).parentId)
        }
}
