package io.github.jpicklyk.mcptask.current.knowledge.internal.sqlite

import io.github.jpicklyk.mcptask.current.knowledge.DocumentStore
import io.github.jpicklyk.mcptask.current.knowledge.LinkStore
import io.github.jpicklyk.mcptask.current.knowledge.PlanDocumentStore
import io.github.jpicklyk.mcptask.current.knowledge.PlanSlugs
import io.github.jpicklyk.mcptask.current.model.knowledge.Document
import io.github.jpicklyk.mcptask.current.model.knowledge.DocumentKind
import io.github.jpicklyk.mcptask.current.model.knowledge.EntityRef
import io.github.jpicklyk.mcptask.current.model.knowledge.Link
import io.github.jpicklyk.mcptask.current.model.knowledge.LinkRelation
import io.github.jpicklyk.mcptask.current.model.knowledge.PlanDocument
import io.github.jpicklyk.mcptask.current.model.knowledge.PlanDocumentStatus
import io.github.jpicklyk.mcptask.current.model.knowledge.PlanDocumentSummary
import io.github.jpicklyk.mcptask.current.model.knowledge.RefKind
import java.util.UUID

/**
 * The 3.x [PlanDocumentStore] port, served from the 4.0 `documents` / `document_versions` / `links` tables.
 *
 * - A slug maps to a document address through [PlanSlugs]: `rule/<key>` is the RULE document `<key>`, every other
 *   slug the PLAN document with the same slug. Only PLAN and RULE documents are visible through this view.
 * - Status is derived: ADOPTED iff an `adopted_by` link runs from the document; [PlanDocument.adoptedByItemId] is that
 *   link's target, kept as provenance even after the adopting item is deleted.
 * - [list] is two queries whatever the number of documents: one documents select and one batched links select.
 */
class DocumentBackedPlanDocumentStore(
    private val documents: DocumentStore,
    private val links: LinkStore
) : PlanDocumentStore {
    override suspend fun get(
        rootItemId: UUID,
        slug: String
    ): PlanDocument? {
        val address = PlanSlugs.toKindAndSlug(slug)
        val document = documents.get(rootItemId, address.kind, address.slug) ?: return null
        return view(document, adoptionOf(document.id))
    }

    override suspend fun list(
        rootItemId: UUID,
        status: PlanDocumentStatus?
    ): List<PlanDocumentSummary> {
        val summaries =
            documents
                .list(rootItemId, kind = null, includeArchived = true)
                .filter { it.kind in VISIBLE_KINDS }
        if (summaries.isEmpty()) return emptyList()
        val adopters =
            links
                .findToAny(summaries.map { EntityRef(RefKind.DOCUMENT, it.id) }, LinkRelation.ADOPTED_BY)
                .groupBy { it.from.id }
                .mapValues { (_, adoptions) -> adoptions.first() }
        return summaries
            .map { summary ->
                val adoption = adopters[summary.id]
                PlanDocumentSummary(
                    id = summary.id,
                    rootItemId = summary.rootItemId,
                    slug = PlanSlugs.fromKindAndSlug(summary.kind, summary.slug),
                    contentHash = summary.contentHash,
                    status = statusOf(adoption),
                    adoptedByItemId = adoption?.to?.id,
                    createdAt = summary.createdAt,
                    modifiedAt = summary.modifiedAt
                )
            }.filter { status == null || it.status == status }
            .sortedBy { it.slug }
    }

    private suspend fun adoptionOf(documentId: UUID): Link? =
        links.findFrom(EntityRef(RefKind.DOCUMENT, documentId)).firstOrNull { it.relation == LinkRelation.ADOPTED_BY }

    private fun view(
        document: Document,
        adoption: Link?
    ): PlanDocument =
        PlanDocument(
            id = document.id,
            rootItemId = document.rootItemId,
            slug = PlanSlugs.fromKindAndSlug(document.kind, document.slug),
            body = document.body,
            contentHash = document.contentHash,
            status = statusOf(adoption),
            adoptedByItemId = adoption?.to?.id,
            createdAt = document.createdAt,
            modifiedAt = document.modifiedAt
        )

    private fun statusOf(adoption: Link?): PlanDocumentStatus =
        when (adoption) {
            null -> PlanDocumentStatus.PENDING
            else -> PlanDocumentStatus.ADOPTED
        }

    private companion object {
        /** The kinds the 3.x plan-document view can address. */
        val VISIBLE_KINDS = setOf(DocumentKind.PLAN, DocumentKind.RULE)
    }
}
