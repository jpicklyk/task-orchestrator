package io.github.jpicklyk.mcptask.current.infrastructure.sqlite.repository

import io.github.jpicklyk.mcptask.current.item.internal.sqlite.SQLiteWorkItemRepository
import io.github.jpicklyk.mcptask.current.knowledge.PlanDocumentStore
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.model.knowledge.PlanDocumentStatus
import io.github.jpicklyk.mcptask.current.platform.sqlite.DatabaseManager
import io.github.jpicklyk.mcptask.current.test.seedRawAdoption
import io.github.jpicklyk.mcptask.current.test.seedRawPlanDocument
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import kotlinx.coroutines.runBlocking
import org.jetbrains.exposed.v1.jdbc.Database
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.extension.RegisterExtension
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

class SQLitePlanDocumentRepositoryTest {
    @RegisterExtension
    @JvmField
    val sqliteDb = SqliteTestDatabase.perMethod()

    private lateinit var database: Database
    private lateinit var databaseManager: DatabaseManager
    private lateinit var planDocumentRepository: PlanDocumentStore
    private lateinit var workItemRepository: SQLiteWorkItemRepository
    private lateinit var rootItemId: UUID

    @BeforeEach
    fun setUp() =
        runBlocking {
            database = sqliteDb.database
            databaseManager = sqliteDb.databaseManager
            planDocumentRepository = sqliteDb.repositoryProvider().planDocumentRepository()
            workItemRepository = SQLiteWorkItemRepository(databaseManager)

            val root = WorkItem(title = "Project Root")
            workItemRepository.create(root)
            rootItemId = root.id
        }

    // --- get: no row ---

    @Test
    fun `get returns null when no document row exists`(): Unit =
        runBlocking {
            val result = planDocumentRepository.get(rootItemId, "plan-a")
            assertNull(result)
        }

    // --- list ---

    @Test
    fun `list returns metadata-only summaries ordered by slug ascending`(): Unit =
        runBlocking {
            sqliteDb.repositoryProvider().seedRawPlanDocument(rootItemId, "zeta", "z")
            sqliteDb.repositoryProvider().seedRawPlanDocument(rootItemId, "alpha", "a")

            val result = planDocumentRepository.list(rootItemId)
            assertNotNull(result)
            val summaries = result
            assertEquals(listOf("alpha", "zeta"), summaries.map { it.slug })
        }

    @Test
    fun `list filters by status when provided`(): Unit =
        runBlocking {
            sqliteDb.repositoryProvider().seedRawPlanDocument(rootItemId, "plan-a", "a")
            sqliteDb.repositoryProvider().seedRawPlanDocument(rootItemId, "plan-b", "b")
            val adopter = workItemRepository.create(WorkItem(title = "Adopter"))
            sqliteDb.repositoryProvider().seedRawAdoption(rootItemId, "plan-a", adopter.id)

            val pending = planDocumentRepository.list(rootItemId, PlanDocumentStatus.PENDING)
            assertEquals(listOf("plan-b"), pending.map { it.slug })

            val adopted = planDocumentRepository.list(rootItemId, PlanDocumentStatus.ADOPTED)
            assertEquals(listOf("plan-a"), adopted.map { it.slug })
        }

    @Test
    fun `list scopes to the given root only`(): Unit =
        runBlocking {
            val otherRoot = workItemRepository.create(WorkItem(title = "Other Root"))
            sqliteDb.repositoryProvider().seedRawPlanDocument(rootItemId, "plan-a", "a")
            sqliteDb.repositoryProvider().seedRawPlanDocument(otherRoot.id, "plan-b", "b")

            val summaries = planDocumentRepository.list(rootItemId)
            assertEquals(listOf("plan-a"), summaries.map { it.slug })
        }

    // --- FK cascade: deleting the root work item removes its plan_documents rows ---

    @Test
    fun `deleting the root work item cascades to delete its plan_documents rows`(): Unit =
        runBlocking {
            sqliteDb.repositoryProvider().seedRawPlanDocument(rootItemId, "plan-a", "a")

            workItemRepository.delete(rootItemId)

            val fetched = planDocumentRepository.get(rootItemId, "plan-a")
            assertNull(fetched, "Expected CASCADE delete to remove the plan_documents row")
        }

    // --- Provenance (D16): the adopted_by link outlives the adopting work item ---

    @Test
    fun `deleting the adopting work item keeps adoptedByItemId naming the deleted adopter`(): Unit =
        runBlocking {
            sqliteDb.repositoryProvider().seedRawPlanDocument(rootItemId, "plan-a", "a")
            val adopter = workItemRepository.create(WorkItem(title = "Adopter"))
            sqliteDb.repositoryProvider().seedRawAdoption(rootItemId, "plan-a", adopter.id)

            workItemRepository.delete(adopter.id)

            val fetched = planDocumentRepository.get(rootItemId, "plan-a")
            assertNotNull(fetched, "Document row must survive the adopter's deletion")
            assertEquals(adopter.id, fetched.adoptedByItemId, "The adopted_by link keeps naming the deleted adopter (provenance)")
            assertEquals(
                PlanDocumentStatus.ADOPTED,
                fetched.status,
                "Deleting the adopter must not revert the document's own ADOPTED status"
            )
        }
}
