package io.github.jpicklyk.mcptask.current.infrastructure.sqlite.repository

import io.github.jpicklyk.mcptask.current.application.port.RepositoryProvider
import io.github.jpicklyk.mcptask.current.claim.ClaimStores
import io.github.jpicklyk.mcptask.current.claim.LeaseStore
import io.github.jpicklyk.mcptask.current.config.ConfigStore
import io.github.jpicklyk.mcptask.current.config.ConfigStores
import io.github.jpicklyk.mcptask.current.dependency.DependencyStore
import io.github.jpicklyk.mcptask.current.dependency.DependencyStores
import io.github.jpicklyk.mcptask.current.item.ItemStores
import io.github.jpicklyk.mcptask.current.item.WorkItemRepository
import io.github.jpicklyk.mcptask.current.knowledge.DocumentStore
import io.github.jpicklyk.mcptask.current.knowledge.KnowledgeStores
import io.github.jpicklyk.mcptask.current.knowledge.LinkStore
import io.github.jpicklyk.mcptask.current.knowledge.PlanDocumentStore
import io.github.jpicklyk.mcptask.current.knowledge.SearchIndex
import io.github.jpicklyk.mcptask.current.note.NoteStore
import io.github.jpicklyk.mcptask.current.note.NoteStores
import io.github.jpicklyk.mcptask.current.platform.port.Clock
import io.github.jpicklyk.mcptask.current.platform.port.EventStore
import io.github.jpicklyk.mcptask.current.platform.port.IdempotencyStore
import io.github.jpicklyk.mcptask.current.platform.sqlite.DatabaseManager
import io.github.jpicklyk.mcptask.current.platform.sqlite.repository.SqliteEventStore
import io.github.jpicklyk.mcptask.current.platform.sqlite.repository.SqliteIdempotencyStore
import io.github.jpicklyk.mcptask.current.platform.time.SystemClock
import io.github.jpicklyk.mcptask.current.report.ReportQueries
import io.github.jpicklyk.mcptask.current.report.ReportStores
import io.github.jpicklyk.mcptask.current.run.DecisionRequestStore
import io.github.jpicklyk.mcptask.current.run.RunSeatStore
import io.github.jpicklyk.mcptask.current.run.RunStore
import io.github.jpicklyk.mcptask.current.run.RunStores
import io.github.jpicklyk.mcptask.current.telemetry.CallLogStore
import io.github.jpicklyk.mcptask.current.telemetry.TelemetryStores
import io.github.jpicklyk.mcptask.current.telemetry.UsageDailyStore

/**
 * Default repository provider backed by SQLite database implementations.
 *
 * Uses lazy initialization so repository instances are only created when first accessed.
 *
 * @param databaseManager The database manager providing the connection.
 * @param clock The one time source bound into the claim, lease and note stores (the ambient unit instant wins inside a unit).
 */
class DefaultRepositoryProvider(
    private val databaseManager: DatabaseManager,
    private val clock: Clock = SystemClock
) : RepositoryProvider {
    private val workItemRepo by lazy { ItemStores.sqlite(databaseManager, clock) }
    private val noteRepo by lazy { NoteStores.sqlite(databaseManager, clock) }
    private val dependencyRepo by lazy { DependencyStores.sqlite(databaseManager) }
    private val configStore by lazy { ConfigStores.sqlite(databaseManager) }
    private val documentStoreInstance by lazy { KnowledgeStores.documents(databaseManager) }
    private val linkStoreInstance by lazy { KnowledgeStores.links(databaseManager) }
    private val planDocumentRepo by lazy { KnowledgeStores.planDocuments(documentStoreInstance, linkStoreInstance) }
    private val resourceLeaseRepo by lazy { ClaimStores.leases(databaseManager, clock) }
    private val idempotencyStoreInstance by lazy { SqliteIdempotencyStore(databaseManager) }
    private val eventStoreInstance by lazy { SqliteEventStore(databaseManager) }
    private val searchEngine by lazy { KnowledgeStores.search(databaseManager) }
    private val callLogStoreInstance by lazy { TelemetryStores.callLog(databaseManager) }
    private val runStoreInstance by lazy { RunStores.runs(databaseManager) }
    private val runSeatStoreInstance by lazy { RunStores.seats(databaseManager, clock) }
    private val decisionRequestStoreInstance by lazy { RunStores.decisions(databaseManager) }
    private val reportQueriesInstance by lazy { ReportStores.queries(databaseManager) }
    private val usageDailyStoreInstance by lazy { TelemetryStores.usageDaily(databaseManager) }

    override fun workItemRepository(): WorkItemRepository = workItemRepo

    override fun searchIndex(): SearchIndex = searchEngine

    override fun noteRepository(): NoteStore = noteRepo

    override fun dependencyRepository(): DependencyStore = dependencyRepo

    override fun configStore(): ConfigStore = configStore

    override fun planDocumentRepository(): PlanDocumentStore = planDocumentRepo

    override fun documentStore(): DocumentStore = documentStoreInstance

    override fun linkStore(): LinkStore = linkStoreInstance

    override fun resourceLeaseRepository(): LeaseStore = resourceLeaseRepo

    override fun idempotencyStore(): IdempotencyStore = idempotencyStoreInstance

    override fun eventStore(): EventStore = eventStoreInstance

    override fun callLogStore(): CallLogStore = callLogStoreInstance

    override fun runStore(): RunStore = runStoreInstance

    override fun runSeatStore(): RunSeatStore = runSeatStoreInstance

    override fun decisionRequestStore(): DecisionRequestStore = decisionRequestStoreInstance

    override fun reportQueries(): ReportQueries = reportQueriesInstance

    override fun usageDailyStore(): UsageDailyStore = usageDailyStoreInstance
}
