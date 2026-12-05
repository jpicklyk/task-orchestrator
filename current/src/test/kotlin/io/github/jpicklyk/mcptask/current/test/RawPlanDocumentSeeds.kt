package io.github.jpicklyk.mcptask.current.test

import io.github.jpicklyk.mcptask.current.knowledge.DocumentService
import io.github.jpicklyk.mcptask.current.knowledge.KnowledgeStoreProvider
import io.github.jpicklyk.mcptask.current.knowledge.PlanSlugs
import io.github.jpicklyk.mcptask.current.model.knowledge.Document
import io.github.jpicklyk.mcptask.current.model.knowledge.DocumentVersion
import io.github.jpicklyk.mcptask.current.model.knowledge.EntityRef
import io.github.jpicklyk.mcptask.current.model.knowledge.Link
import io.github.jpicklyk.mcptask.current.model.knowledge.LinkRelation
import io.github.jpicklyk.mcptask.current.model.knowledge.PlanDocument
import io.github.jpicklyk.mcptask.current.model.knowledge.RefKind
import java.time.Instant
import java.util.UUID

/**
 * Fixture-only raw writes of a 3.x plan document: straight to the document and link stores, with no event, no link
 * sync, no CRLF normalization and no root check, so a fixture that promises "no event rows" (the parity seeder, the
 * P7 timestamp scenario) stays undecorated. A fixture that wants the production pipeline writes through
 * `DocumentService.write` instead.
 */

/** Seeds version 1 of the document at `(rootId, slug)` as given and returns its 3.x view. Create-only. */
suspend fun KnowledgeStoreProvider.seedRawPlanDocument(
    rootId: UUID,
    slug: String,
    body: String
): PlanDocument {
    val address = PlanSlugs.toKindAndSlug(slug)
    check(documentStore().get(rootId, address.kind, address.slug) == null) { "fixture: already seeded" }
    val hash = DocumentService.contentHash(body)
    val now = Instant.now()
    val created =
        documentStore().insert(
            Document(
                id = UUID.randomUUID(),
                rootItemId = rootId,
                kind = address.kind,
                slug = address.slug,
                title = null,
                body = body,
                contentHash = hash,
                version = 1,
                archivedAt = null,
                createdAt = now,
                modifiedAt = now
            )
        )
    documentStore().appendVersion(DocumentVersion(UUID.randomUUID(), created.id, 1, body, hash, null, now))
    return checkNotNull(planDocumentRepository().get(rootId, slug))
}

/** Records the `adopted_by` link of the seeded document at `(rootId, slug)` to [adoptedByItemId] and returns its view. */
suspend fun KnowledgeStoreProvider.seedRawAdoption(
    rootId: UUID,
    slug: String,
    adoptedByItemId: UUID
): PlanDocument {
    val address = PlanSlugs.toKindAndSlug(slug)
    val document = checkNotNull(documentStore().get(rootId, address.kind, address.slug)) { "fixture: no document to adopt" }
    linkStore().insert(
        Link(
            id = UUID.randomUUID(),
            rootItemId = rootId,
            from = EntityRef(RefKind.DOCUMENT, document.id),
            to = EntityRef(RefKind.ITEM, adoptedByItemId),
            toRef = null,
            relation = LinkRelation.ADOPTED_BY,
            anchor = null,
            createdAt = Instant.now()
        )
    )
    return checkNotNull(planDocumentRepository().get(rootId, slug))
}
