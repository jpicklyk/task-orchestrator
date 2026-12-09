package io.github.jpicklyk.mcptask.current.itemwrite.internal.app

import io.github.jpicklyk.mcptask.current.claim.ok
import io.github.jpicklyk.mcptask.current.itemwrite.ItemWriteToolServices
import io.github.jpicklyk.mcptask.current.itemwrite.internal.wire.workTreeService
import io.github.jpicklyk.mcptask.current.model.dependency.Dependency
import io.github.jpicklyk.mcptask.current.model.dependency.DependencyType
import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.ErrorDetail
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.knowledge.PlanDocumentStatus
import io.github.jpicklyk.mcptask.current.server.ToolServiceRegistry
import io.github.jpicklyk.mcptask.current.test.EventLogRig
import io.github.jpicklyk.mcptask.current.test.rawCount
import io.github.jpicklyk.mcptask.current.test.rawExec
import io.github.jpicklyk.mcptask.current.test.seedRawPlanDocument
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

/**
 * Service-level tests of [WorkTreeService] (item c820b3d0, implementer seat, task-scope B7): the behaviours the retired
 * `create_work_tree` tests pinned that now live in the service, over a real SQLite database and the production
 * composition. Op-level wire behaviour is the test author's (test-plan S1-S19); these pin the algorithm: parent-before-child
 * ordering through `TopoOrder`, the edge policy, note precedence and policy, type rules, closed parents, attach mode and
 * the all-or-nothing unit.
 */
@Timeout(value = 120, unit = TimeUnit.SECONDS)
class WorkTreeServiceTest {
    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod()

    private val config =
        "work_item_schemas:\n" +
            "  test-item:\n" +
            "    notes: []\n" +
            "  gated:\n" +
            "    notes:\n" +
            "      - { key: spec, role: queue, required: true }\n" +
            "      - { key: impl, role: work, required: true }\n"

    private fun rig(dir: Path) = EventLogRig.build(db.db, dir, config)

    private fun item(
        ref: String,
        parentRef: String? = WorkTreeService.ROOT_REF,
        type: String = "test-item",
        anchors: List<TreeAnchorInput> = emptyList()
    ) = TreeItemInput(ref = ref, parentRef = parentRef, title = "T $ref", type = type, anchors = anchors)

    private fun request(
        children: List<TreeItemInput> = emptyList(),
        deps: List<TreeDepInput> = emptyList(),
        notes: List<TreeNoteInput> = emptyList(),
        rootType: String = "test-item",
        parentId: UUID? = null,
        createNotes: Boolean = false,
        docSlug: String? = null,
        rootAnchors: List<TreeAnchorInput> = emptyList()
    ) = WorkTreeRequest(
        root = TreeRootInput.Create(item(WorkTreeService.ROOT_REF, parentRef = null, type = rootType, anchors = rootAnchors), parentId),
        children = children,
        deps = deps,
        notes = notes,
        createNotes = createNotes,
        docSlug = docSlug,
        caller = null
    )

    private fun ref(ref: String): TreeDepEnd = TreeDepEnd.Ref(ref)

    private fun existing(id: UUID): TreeDepEnd = TreeDepEnd.Item(id)

    private fun count(table: String): Int = rawCount(db.jdbcUrl, "SELECT count(*) FROM $table")

    private fun <T> Outcome<T>.ok(): T =
        when (this) {
            is Outcome.Ok -> value
            is Outcome.Err -> error("expected Ok, got ${error.code.wire}: ${error.message}")
        }

    private fun <T> Outcome<T>.err(): DomainError =
        when (this) {
            is Outcome.Ok -> error("expected Err, got $value")
            is Outcome.Err -> error
        }

    @Test
    fun `children listed child first are written parent before child with stored depths`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val tree =
                workTreeService(ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class))
                    .create(request(children = listOf(item("gc", parentRef = "c1"), item("c1"))))
                    .ok()

            assertEquals(listOf("root", "c1", "gc"), tree.items.map { it.ref }, "root first, then insertion (parent-before-child) order")
            assertEquals(listOf(0, 1, 2), tree.items.map { it.depth })
            val gc = rig.raw.workItemRepository().getById(tree.items[2].id)!!
            assertEquals(tree.items[1].id, gc.parentId)
            assertEquals(tree.rootId, gc.rootId)
        }

    @Test
    fun `a parentRef cycle is invalid_request on children and writes nothing`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val before = count("work_items")
            val error =
                workTreeService(
                    ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class)
                ).create(request(children = listOf(item("a", "b"), item("b", "a")))).err()

            assertEquals(ErrorCode.INVALID_REQUEST, error.code)
            assertEquals("/children", (error.detail as ErrorDetail.InvalidRequest).fields.single().field)
            assertEquals(before, count("work_items"))
        }

    @Test
    fun `orderChildRefs keeps request order among siblings and reports a self parent as cyclic`() {
        val (ordered, cyclic) = WorkTreeService.orderChildRefs(listOf("b" to "root", "c" to "a", "a" to "root"))
        assertEquals(listOf("b", "a", "c"), ordered)
        assertEquals(emptyList(), cyclic)
        val (_, selfCycle) = WorkTreeService.orderChildRefs(listOf("x" to "x", "y" to "root"))
        assertEquals(listOf("x"), selfCycle)
    }

    @Test
    fun `a dependency cycle is cycle_detected with item ids in the path and the ref in the message`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val before = count("work_items")
            val error =
                workTreeService(ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class))
                    .create(
                        request(
                            children = listOf(item("a"), item("b")),
                            deps = listOf(TreeDepInput(ref("a"), ref("b")), TreeDepInput(ref("b"), ref("a")))
                        )
                    ).err()

            assertEquals(ErrorCode.CYCLE_DETECTED, error.code)
            val path = (error.detail as ErrorDetail.CycleDetected).path
            assertTrue(path.isNotEmpty())
            assertTrue(error.message.contains("'a'") || error.message.contains("'b'"), error.message)
            assertTrue(path.none { error.message.contains(it.toString()) }, "ids stay in the path, refs in the message")
            assertEquals(before, count("work_items"))
            assertEquals(0, count("dependencies"))
        }

    @Test
    fun `a restated dependency is duplicate and writes nothing`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val error =
                workTreeService(ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class))
                    .create(
                        request(
                            children = listOf(item("a"), item("b")),
                            deps = listOf(TreeDepInput(ref("a"), ref("b")), TreeDepInput(ref("a"), ref("b"), DependencyType.BLOCKS))
                        )
                    ).err()

            assertEquals(ErrorCode.DUPLICATE, error.code)
            assertEquals(0, count("work_items"))
        }

    @Test
    fun `explicit notes win over anchors, anchors over createNotes blanks, and the last explicit note wins`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val project = rig.seed("Project")
            rig.raw.seedRawPlanDocument(project.id, "plan", "# Overview\nOverview text.\n# Impl\nImpl text.")
            val tree =
                workTreeService(ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class))
                    .create(
                        request(
                            rootType = "gated",
                            parentId = project.id,
                            createNotes = true,
                            docSlug = "plan",
                            rootAnchors = listOf(TreeAnchorInput("spec", "queue", "overview"), TreeAnchorInput("impl", "work", "impl")),
                            notes = listOf(TreeNoteInput("root", "impl", "work", "first"), TreeNoteInput("root", "impl", "work", "second"))
                        )
                    ).ok()

            val notes =
                rig.raw
                    .noteRepository()
                    .findByItemId(tree.rootId)
                    .associateBy { it.key }
            assertEquals("second", notes.getValue("impl").body, "the last explicit note wins over the anchor")
            assertTrue(notes.getValue("spec").body.contains("Overview text."), "the anchor wins over the createNotes blank")
            assertEquals(setOf("spec", "impl"), notes.keys)
            assertEquals(
                PlanDocumentStatus.ADOPTED,
                rig.raw
                    .planDocumentRepository()
                    .get(project.id, "plan")!!
                    .status
            )
        }

    @Test
    fun `a schema role mismatch is schema_violation and writes nothing`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val error =
                workTreeService(ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class))
                    .create(request(rootType = "gated", notes = listOf(TreeNoteInput("root", "spec", "work", "x"))))
                    .err()

            assertEquals(ErrorCode.SCHEMA_VIOLATION, error.code)
            assertEquals(0, count("work_items"))
            assertEquals(0, count("notes"))
        }

    @Test
    fun `an undeclared child type rolls the whole tree back`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val error =
                workTreeService(
                    ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class)
                ).create(request(children = listOf(item("a"), item("b", type = "nope")))).err()

            assertEquals(ErrorCode.SCHEMA_VIOLATION, error.code)
            assertEquals(0, count("work_items"), "the root and the first child roll back with the failing second child")
            assertEquals(0, rig.rows().count { it.type == "item.created" })
        }

    @Test
    fun `a closed parent is invalid_transition and writes nothing`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val closed = rig.seed("Closed", role = Role.TERMINAL)
            val error =
                workTreeService(
                    ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class)
                ).create(request(parentId = closed.id, children = listOf(item("a")))).err()

            assertEquals(ErrorCode.INVALID_TRANSITION, error.code)
            assertEquals(1, count("work_items"))
        }

    @Test
    fun `attach mode writes no root row and places children under the existing item`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val project = rig.seed("Project")
            val existing = rig.seed("Existing", project)
            val tree =
                workTreeService(ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class))
                    .create(WorkTreeRequest(root = TreeRootInput.Attach(existing.id), children = listOf(item("a")), caller = null))
                    .ok()

            assertEquals(existing.id, tree.rootId)
            assertEquals(listOf(existing.id, tree.items[1].id), tree.items.map { it.id })
            assertEquals(listOf(1, 2), tree.items.map { it.depth })
            assertEquals(3, count("work_items"))
            val child = rig.raw.workItemRepository().getById(tree.items[1].id)!!
            assertEquals(project.id, child.rootId)
        }

    @Test
    fun `a dependency names the stored rows in request order with their refs`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val tree =
                workTreeService(ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class))
                    .create(
                        request(
                            children = listOf(item("a"), item("b"), item("c")),
                            deps = listOf(TreeDepInput(ref("b"), ref("c")), TreeDepInput(ref("a"), ref("b"), DependencyType.RELATES_TO))
                        )
                    ).ok()

            assertEquals(listOf("b" to "c", "a" to "b"), tree.deps.map { it.fromRef to it.toRef })
            assertEquals(listOf(DependencyType.BLOCKS, DependencyType.RELATES_TO), tree.deps.map { it.dependency.type })
            assertIs<UUID>(
                tree.deps
                    .first()
                    .dependency.id
            )
        }

    // ------------------------------------------------------------------ existing-item ends (item 0bd6ba50)

    @Test
    fun `S6 plan refuses a lifecycle-free existing end of a blocks edge at its own pointer, and accepts it on relates_to`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val project = rig.seed("Project")
            // A lifecycle-free row: a NULL role paired with lifecycle 'none' (the V26 CHECK); no write path creates one.
            val free = rig.seed("Free", project)
            rawExec(db.jdbcUrl, "UPDATE work_items SET role = NULL, lifecycle = 'none' WHERE title = 'Free'")
            val service = workTreeService(ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class))
            val blocks =
                request(children = listOf(item("c1")), parentId = project.id, deps = listOf(TreeDepInput(ref("c1"), existing(free.id))))

            val error = service.plan(blocks).err()

            assertEquals(ErrorCode.INVALID_REQUEST, error.code)
            val field = (error.detail as ErrorDetail.InvalidRequest).fields.single()
            assertEquals("/deps/0/toId", field.field)
            assertEquals(Dependency.LIFECYCLE_FREE_ENDPOINT_REASON, field.reason)
            assertEquals(free.id.toString(), field.received)

            val relates = blocks.copy(deps = listOf(TreeDepInput(ref("c1"), existing(free.id), DependencyType.RELATES_TO)))
            val plan = service.plan(relates).ok()
            assertEquals(1, plan.deps.size)
            assertEquals(0, count("dependencies"), "plan writes nothing")
        }

    @Test
    fun `S6 plan refuses a lifecycle-free existing end on the from side at its own pointer`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val project = rig.seed("Project")
            val free = rig.seed("Free", project)
            rawExec(db.jdbcUrl, "UPDATE work_items SET role = NULL, lifecycle = 'none' WHERE title = 'Free'")
            val service = workTreeService(ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class))

            val error =
                service
                    .plan(
                        request(
                            children = listOf(item("c1")),
                            parentId = project.id,
                            deps = listOf(TreeDepInput(existing(free.id), ref("c1")))
                        )
                    ).err()

            assertEquals(ErrorCode.INVALID_REQUEST, error.code)
            val field = (error.detail as ErrorDetail.InvalidRequest).fields.single()
            assertEquals("/deps/0/fromId", field.field)
            assertEquals(Dependency.LIFECYCLE_FREE_ENDPOINT_REASON, field.reason)
            assertEquals(free.id.toString(), field.received)
        }

    @Test
    fun `S6 plan refuses a lifecycle-free attached root on a ref end at the ref pointer`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val project = rig.seed("Project")
            val free = rig.seed("Free", project)
            rawExec(db.jdbcUrl, "UPDATE work_items SET role = NULL, lifecycle = 'none' WHERE title = 'Free'")
            val service = workTreeService(ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class))
            val root = ref(WorkTreeService.ROOT_REF)

            fun attach(dep: TreeDepInput) =
                WorkTreeRequest(root = TreeRootInput.Attach(free.id), children = listOf(item("c1")), deps = listOf(dep), caller = null)

            val toEnd = service.plan(attach(TreeDepInput(ref("c1"), root))).err()
            assertEquals(ErrorCode.INVALID_REQUEST, toEnd.code)
            val toField = (toEnd.detail as ErrorDetail.InvalidRequest).fields.single()
            assertEquals("/deps/0/to", toField.field)
            assertEquals(Dependency.LIFECYCLE_FREE_ENDPOINT_REASON, toField.reason)

            val fromEnd = service.plan(attach(TreeDepInput(root, ref("c1")))).err()
            assertEquals(ErrorCode.INVALID_REQUEST, fromEnd.code)
            val fromField = (fromEnd.detail as ErrorDetail.InvalidRequest).fields.single()
            assertEquals("/deps/0/from", fromField.field)
            assertEquals(Dependency.LIFECYCLE_FREE_ENDPOINT_REASON, fromField.reason)
        }

    @Test
    fun `S7 plan finds a cycle closed through a stored edge between existing items and names a ref`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val project = rig.seed("Project")
            val e1 = rig.seed("E1", project)
            val e2 = rig.seed("E2", project)
            rig.raw.dependencyRepository().create(Dependency(fromItemId = e1.id, toItemId = e2.id, type = DependencyType.BLOCKS))
            val service = workTreeService(ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class))

            val error =
                service
                    .plan(
                        request(
                            children = listOf(item("c1")),
                            parentId = project.id,
                            deps = listOf(TreeDepInput(existing(e2.id), ref("c1")), TreeDepInput(ref("c1"), existing(e1.id)))
                        )
                    ).err()

            assertEquals(ErrorCode.CYCLE_DETECTED, error.code)
            assertTrue(error.message.contains("'c1'"), error.message)
            assertTrue((error.detail as ErrorDetail.CycleDetected).path.containsAll(listOf(e1.id, e2.id)))
            assertEquals(1, count("dependencies"))
        }

    @Test
    fun `S8 plan refuses an edge from the attached root that is already stored as duplicate`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val project = rig.seed("Project")
            val x = rig.seed("X", project)
            val e = rig.seed("E", project)
            rig.raw.dependencyRepository().create(Dependency(fromItemId = x.id, toItemId = e.id, type = DependencyType.BLOCKS))
            val service = workTreeService(ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class))

            val error =
                service
                    .plan(
                        WorkTreeRequest(
                            root = TreeRootInput.Attach(x.id),
                            deps = listOf(TreeDepInput(ref(WorkTreeService.ROOT_REF), existing(e.id))),
                            caller = null
                        )
                    ).err()

            assertEquals(ErrorCode.DUPLICATE, error.code)
            assertEquals(1, count("dependencies"))
        }

    // ------------------------------------------------------------------ BLOCKS between an ancestor and its descendant (bug 11)

    private fun assertAncestorRejected(error: DomainError) {
        assertEquals(ErrorCode.INVALID_REQUEST, error.code)
        assertTrue(error.message.contains("ancestor") && error.message.contains("descendant"), error.message)
    }

    @Test
    fun `plan refuses a BLOCKS edge between a new item and its new ancestor in either direction and writes nothing`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val service = workTreeService(ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class))
            val children = listOf(item("c1"), item("gc", parentRef = "c1"))
            val root = ref(WorkTreeService.ROOT_REF)

            for (dep in listOf(
                TreeDepInput(root, ref("c1")),
                TreeDepInput(ref("gc"), root),
                TreeDepInput(ref("c1"), ref("gc")),
                TreeDepInput(ref("gc"), ref("c1"))
            )) {
                assertAncestorRejected(service.plan(request(children = children, deps = listOf(dep))).err())
                assertAncestorRejected(service.create(request(children = children, deps = listOf(dep))).err())
            }
            assertEquals(0, count("work_items"))
            assertEquals(0, count("dependencies"))
        }

    @Test
    fun `plan accepts RELATES_TO between a new item and its ancestor and BLOCKS between a new item and a non-ancestor`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val service = workTreeService(ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class))
            val children = listOf(item("c1"), item("c2"), item("gc", parentRef = "c1"))

            val tree =
                service
                    .create(
                        request(
                            children = children,
                            deps =
                                listOf(
                                    TreeDepInput(ref("gc"), ref(WorkTreeService.ROOT_REF), DependencyType.RELATES_TO),
                                    TreeDepInput(ref("gc"), ref("c2"))
                                )
                        )
                    ).ok()

            assertEquals(2, tree.deps.size)
        }

    @Test
    fun `plan refuses a BLOCKS edge to or from a stored ancestor of the tree and from an attached root to its stored descendant`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val project = rig.seed("Project")
            val x = rig.seed("X", project)
            val stored = rig.seed("Stored child of X", x)
            val service = workTreeService(ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class))

            // A new tree under Project: Project is an ancestor of every new item.
            assertAncestorRejected(
                service
                    .plan(
                        request(
                            children = listOf(item("c1")),
                            parentId = project.id,
                            deps = listOf(TreeDepInput(existing(project.id), ref("c1")))
                        )
                    ).err()
            )
            assertAncestorRejected(
                service
                    .plan(
                        request(
                            children = listOf(item("c1")),
                            parentId = x.id,
                            deps = listOf(TreeDepInput(ref("c1"), existing(project.id)))
                        )
                    ).err()
            )

            // A tree attached to X: its stored descendant and its stored ancestor are on the other end of an ancestry line.
            fun attach(dep: TreeDepInput) =
                WorkTreeRequest(root = TreeRootInput.Attach(x.id), children = listOf(item("c1")), deps = listOf(dep), caller = null)
            assertAncestorRejected(service.plan(attach(TreeDepInput(ref(WorkTreeService.ROOT_REF), existing(stored.id)))).err())
            assertAncestorRejected(service.plan(attach(TreeDepInput(existing(project.id), ref("c1")))).err())
            assertEquals(0, count("dependencies"))
        }

    // ------------------------------------------------------------------ BLOCKS chains from an ancestor to its descendant

    @Test
    fun `plan refuses a BLOCKS chain from a new item through its sibling to its own child in either edge order and writes nothing`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val service = workTreeService(ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class))
            val children = listOf(item("x"), item("c1"), item("y"), item("gc", parentRef = "c1"), item("ggc", parentRef = "gc"))
            val chains =
                listOf(
                    listOf(TreeDepInput(ref("c1"), ref("x")), TreeDepInput(ref("x"), ref("gc"))),
                    listOf(TreeDepInput(ref("x"), ref("gc")), TreeDepInput(ref("c1"), ref("x"))),
                    listOf(TreeDepInput(ref("c1"), ref("x")), TreeDepInput(ref("x"), ref("y")), TreeDepInput(ref("y"), ref("ggc")))
                )

            for (deps in chains) {
                val error = service.plan(request(children = children, deps = deps)).err()
                assertAncestorRejected(error)
                assertTrue(error.message.contains("'x'"), error.message)
                assertAncestorRejected(service.create(request(children = children, deps = deps)).err())
            }
            assertEquals(0, count("work_items"))
            assertEquals(0, count("dependencies"))
        }

    @Test
    fun `plan accepts the same chain between siblings and a chain broken by RELATES_TO`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val service = workTreeService(ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class))
            val children = listOf(item("x"), item("c1"), item("c2"))
            val root = ref(WorkTreeService.ROOT_REF)

            val tree =
                service
                    .create(
                        request(
                            children = children,
                            deps =
                                listOf(
                                    TreeDepInput(ref("c1"), ref("x")),
                                    TreeDepInput(ref("x"), ref("c2")),
                                    TreeDepInput(root, ref("x"), DependencyType.RELATES_TO)
                                )
                        )
                    ).ok()

            assertEquals(3, tree.deps.size)
        }

    @Test
    fun `plan refuses a BLOCKS chain through a stored item that joins a stored ancestor and a new item`(
        @TempDir dir: Path
    ): Unit =
        runBlocking {
            val rig = rig(dir)
            val project = rig.seed("Project")
            val other = rig.seed("Other")
            val service = workTreeService(ToolServiceRegistry(rig.ctx).get(ItemWriteToolServices::class))
            fun under(vararg deps: TreeDepInput) = request(children = listOf(item("c1")), parentId = project.id, deps = deps.toList())

            assertAncestorRejected(
                service.plan(under(TreeDepInput(existing(project.id), existing(other.id)), TreeDepInput(existing(other.id), ref("c1")))).err()
            )
            assertAncestorRejected(
                service.plan(under(TreeDepInput(existing(other.id), ref("c1")), TreeDepInput(existing(project.id), existing(other.id)))).err()
            )
            service.plan(under(TreeDepInput(existing(other.id), existing(project.id)), TreeDepInput(existing(other.id), ref("c1")))).ok()
            assertEquals(0, count("dependencies"))
        }
}
