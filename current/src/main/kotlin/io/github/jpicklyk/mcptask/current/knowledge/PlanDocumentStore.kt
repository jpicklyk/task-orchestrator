package io.github.jpicklyk.mcptask.current.knowledge

import io.github.jpicklyk.mcptask.current.model.knowledge.PlanDocument
import io.github.jpicklyk.mcptask.current.model.knowledge.PlanDocumentStatus
import io.github.jpicklyk.mcptask.current.model.knowledge.PlanDocumentSummary
import java.util.UUID

/**
 * The read-only 3.x per-root plan-document view. Since 4.0 it is a view over [DocumentStore] and [LinkStore]: a
 * `rule/<key>` slug addresses the RULE-kind document `<key>`, every other slug the PLAN-kind document of the same slug,
 * and [io.github.jpicklyk.mcptask.current.model.knowledge.PlanDocumentStatus] is derived from an `adopted_by` link
 * (ADOPTED iff one exists; [PlanDocument.adoptedByItemId] is that link's target). Writes go through [DocumentService].
 *
 * `(rootItemId, slug)` is unique per root.
 */
interface PlanDocumentStore {
    /** Returns the full stored document (including body) for `(rootItemId, slug)`, or null if none exists. */
    suspend fun get(
        rootItemId: UUID,
        slug: String
    ): PlanDocument?

    /**
     * Returns metadata-only summaries (no body) for every document under [rootItemId], optionally
     * filtered to a single [status]. Ordered by `slug` ascending.
     */
    suspend fun list(
        rootItemId: UUID,
        status: PlanDocumentStatus? = null
    ): List<PlanDocumentSummary>
}
