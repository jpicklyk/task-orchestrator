package io.github.jpicklyk.mcptask.current.knowledge

import io.github.jpicklyk.mcptask.current.knowledge.internal.sqlite.DocumentBackedPlanDocumentStore
import io.github.jpicklyk.mcptask.current.knowledge.internal.sqlite.document.SqliteDocumentStore
import io.github.jpicklyk.mcptask.current.knowledge.internal.sqlite.document.SqliteLinkStore
import io.github.jpicklyk.mcptask.current.knowledge.internal.sqlite.search.SqliteSearchEngine
import io.github.jpicklyk.mcptask.current.platform.sqlite.DatabaseManager

/** The knowledge slice's store factory: callers outside the slice build its SQLite knowledge stores here, not by naming their classes. */
object KnowledgeStores {
    /** The SQLite [DocumentStore] over [db]. */
    fun documents(db: DatabaseManager): DocumentStore = SqliteDocumentStore(db)

    /** The SQLite [LinkStore] over [db]. */
    fun links(db: DatabaseManager): LinkStore = SqliteLinkStore(db)

    /** The [PlanDocumentStore] kept as documents in [documents] and their links in [links]. */
    fun planDocuments(
        documents: DocumentStore,
        links: LinkStore
    ): PlanDocumentStore = DocumentBackedPlanDocumentStore(documents, links)

    /** The SQLite [SearchIndex] over [db]. */
    fun search(db: DatabaseManager): SearchIndex = SqliteSearchEngine(db)
}
