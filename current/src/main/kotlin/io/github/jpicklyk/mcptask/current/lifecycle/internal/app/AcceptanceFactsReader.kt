package io.github.jpicklyk.mcptask.current.lifecycle.internal.app

import io.github.jpicklyk.mcptask.current.lifecycle.LifecycleStoreProvider
import io.github.jpicklyk.mcptask.current.lifecycle.internal.domain.AcceptanceFacts
import io.github.jpicklyk.mcptask.current.lifecycle.internal.domain.acceptanceClasses
import io.github.jpicklyk.mcptask.current.lifecycle.internal.domain.latestAnswered
import io.github.jpicklyk.mcptask.current.model.event.DomainEvent
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequest
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestStatus
import io.github.jpicklyk.mcptask.current.model.schema.SatisfiedBy
import io.github.jpicklyk.mcptask.current.platform.port.PageRequest
import io.github.jpicklyk.mcptask.current.platform.support.eventRootOf
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.time.Instant
import java.util.UUID

/**
 * Reads the [AcceptanceFacts] of one item in the caller's unit. Nothing is read for an evaluation that cannot use them
 * ([needs]), and each further read happens only when the one before leaves the answer open.
 */
internal object AcceptanceFactsReader {
    /** Whether an evaluation of [entries] whose target is [target] checks a `satisfied_by` entry. */
    fun needs(
        entries: List<NoteSchemaEntry>,
        target: Role?
    ): Boolean = target == Role.TERMINAL && acceptanceClasses(entries).isNotEmpty()

    /** The facts for [item] under [entries]; call only when [needs]. */
    suspend fun read(
        stores: LifecycleStoreProvider,
        item: WorkItem,
        entries: List<NoteSchemaEntry>
    ): AcceptanceFacts {
        val gated = entries.filter { it.required }.mapNotNull { it.satisfiedBy }
        val classes = acceptanceClasses(entries)
        val answered =
            stores
                .decisionReads()
                .list(itemId = item.id, statuses = setOf(DecisionRequestStatus.ANSWERED))
                .filter { it.decisionClass in classes }
        if (answered.isEmpty()) return AcceptanceFacts(answered, lastLeftTerminalAt = null)
        return AcceptanceFacts(
            answered = answered,
            lastLeftTerminalAt = lastLeftTerminalAt(stores, item.id),
            pendingInSubtree = !waitsOnNothing(stores, item, gated, answered)
        )
    }

    /**
     * When [itemId] last left terminal: the time of its newest row whose `fromRole` is terminal, or null when there is
     * none. Both a transition row and the pin row of a lifecycle flip (which writes no transition) are such rows.
     * The one staleness read of the acceptance gate (decision 0012: computed from the events, never stored).
     */
    suspend fun lastLeftTerminalAt(
        stores: LifecycleStoreProvider,
        itemId: UUID
    ): Instant? {
        var offset = 0
        while (true) {
            val page =
                stores.eventStore().findByEntity(
                    itemId,
                    setOf(DomainEvent.ITEM_TRANSITIONED, DomainEvent.ITEM_PINNED),
                    PageRequest(PageRequest.MAX_LIMIT, offset)
                )
            page.items.firstOrNull { fromRoleOf(it.data) == TERMINAL_WIRE }?.let { return it.occurredAt }
            offset += page.items.size
            if (page.items.isEmpty() || offset >= page.total) return null
        }
    }

    /**
     * True only when a conditional option is among the latest answers and no decision about [item] or a descendant is
     * open or acknowledged. False (nothing read) when no latest answer is conditional: the fact is then unused.
     */
    private suspend fun waitsOnNothing(
        stores: LifecycleStoreProvider,
        item: WorkItem,
        gated: List<SatisfiedBy>,
        answered: List<DecisionRequest>
    ): Boolean {
        val conditional =
            gated.any { satisfiedBy ->
                latestAnswered(answered, satisfiedBy.decisionClass).any { it.answer?.option in satisfiedBy.conditionalOptions }
            }
        if (!conditional) return false
        val items = stores.workItemRepository()
        val subtree = items.descendantIds(item.id) + item.id
        val pending =
            stores.decisionReads().list(
                rootIds = setOf(eventRootOf(item, items)),
                statuses = setOf(DecisionRequestStatus.OPEN, DecisionRequestStatus.ACKNOWLEDGED)
            )
        return pending.none { it.itemId in subtree }
    }

    private fun fromRoleOf(data: String): String? =
        Json
            .parseToJsonElement(data)
            .jsonObject["fromRole"]
            ?.jsonPrimitive
            ?.contentOrNull

    private val TERMINAL_WIRE = Role.TERMINAL.name.lowercase()
}
