package io.github.jpicklyk.mcptask.current.knowledge

import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.EntityKind
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.ErrorDetail
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.model.knowledge.PlanDocument
import io.github.jpicklyk.mcptask.current.platform.port.UnitOfWork
import java.util.UUID

/**
 * The `items_write` `create_tree` adoption adapter over [DocumentService.adopt]: it maps a concurrent or vanished
 * adoption to the tree-abort errors. The `docs_read` / `docs_write` tools address documents through [DocumentService]
 * directly. A 3.x slug maps to a document address through [PlanSlugs] (`rule/<key>` is the RULE document `<key>`,
 * every other slug the PLAN document of the same slug).
 */
class PlanDocumentService(
    private val repositoryProvider: KnowledgeStoreProvider,
    /** The transaction boundary: the root check and the stash run in ONE write unit. */
    private val unitOfWork: UnitOfWork<KnowledgeStoreProvider>,
) {
    private val documents = DocumentService(repositoryProvider, unitOfWork)

    /**
     * Records that [adoptedByItemId] adopted the PENDING document at `(rootItemId, slug)` (an `adopted_by` link, and
     * `document.adopted`), JOINING the caller's unit (an atomic composite such as `items_write` `create_tree`, which adopts as its
     * last step so the adoption commits or rolls back with the tree). A document already adopted (a concurrent adopt
     * won) is `duplicate`; a vanished one is `not_found`.
     */
    suspend fun adoptInUnit(
        rootItemId: UUID,
        slug: String,
        adoptedByItemId: UUID,
    ): Outcome<PlanDocument> =
        unitOfWork.write("PlanDocumentService.adoptInUnit") {
            val address = PlanSlugs.toKindAndSlug(slug)
            val adopted = documents.adopt(rootItemId, address.slug, adoptedByItemId, address.kind)
            val current = repositoryProvider.planDocumentRepository().get(rootItemId, slug)
            when {
                adopted is Outcome.Ok && current != null -> Outcome.Ok(current)
                adopted is Outcome.Err && adopted.error.code == ErrorCode.DUPLICATE && current != null ->
                    Outcome.Err(
                        DomainError(
                            code = ErrorCode.DUPLICATE,
                            message =
                                "Plan document '$slug' (root $rootItemId) was concurrently adopted by item " +
                                    "${current.adoptedByItemId}; aborting work tree creation",
                            detail =
                                ErrorDetail.Duplicate(
                                    kind = EntityKind.DOCUMENT,
                                    id = slug,
                                    existingId = current.id.toString()
                                ),
                            fixArgs = mapOf("kind" to "document", "existingId" to current.id.toString())
                        )
                    )
                adopted is Outcome.Err && adopted.error.code != ErrorCode.NOT_FOUND -> Outcome.Err(adopted.error)
                else ->
                    Outcome.Err(
                        DomainError(
                            code = ErrorCode.NOT_FOUND,
                            message = "Plan document '$slug' (root $rootItemId) no longer exists; aborting work tree creation",
                            detail = ErrorDetail.NotFound(EntityKind.DOCUMENT, slug),
                            fixArgs = mapOf("kind" to "document", "id" to slug)
                        )
                    )
            }
        }
}
