@file:OptIn(StoreWrite::class)

package io.github.jpicklyk.mcptask.current.itemwrite

import io.github.jpicklyk.mcptask.current.claim.ClaimService
import io.github.jpicklyk.mcptask.current.claim.FenceGuard
import io.github.jpicklyk.mcptask.current.config.EffectiveConfigResolver
import io.github.jpicklyk.mcptask.current.config.SchemaPinService
import io.github.jpicklyk.mcptask.current.dependency.dependencyRemovedEvent
import io.github.jpicklyk.mcptask.current.itemwrite.internal.app.itemChangedFields
import io.github.jpicklyk.mcptask.current.knowledge.DocumentService
import io.github.jpicklyk.mcptask.current.knowledge.LinkService
import io.github.jpicklyk.mcptask.current.lifecycle.AdvanceCascadeEvent
import io.github.jpicklyk.mcptask.current.lifecycle.AdvanceServiceFactory
import io.github.jpicklyk.mcptask.current.lifecycle.Decision
import io.github.jpicklyk.mcptask.current.lifecycle.FollowUp
import io.github.jpicklyk.mcptask.current.lifecycle.ItemFacts
import io.github.jpicklyk.mcptask.current.lifecycle.LifecycleClass
import io.github.jpicklyk.mcptask.current.lifecycle.TransitionPolicy
import io.github.jpicklyk.mcptask.current.lifecycle.TransitionSnapshot
import io.github.jpicklyk.mcptask.current.lifecycle.wireOrNone
import io.github.jpicklyk.mcptask.current.model.claim.ClaimHolder
import io.github.jpicklyk.mcptask.current.model.config.PerRootConfigUnavailableException
import io.github.jpicklyk.mcptask.current.model.dependency.Dependency
import io.github.jpicklyk.mcptask.current.model.dependency.DependencyType
import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.EntityKind
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.ErrorDetail
import io.github.jpicklyk.mcptask.current.model.error.FieldViolation
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.model.error.ValidationException
import io.github.jpicklyk.mcptask.current.model.error.VersionConflictException
import io.github.jpicklyk.mcptask.current.model.event.DeleteCause
import io.github.jpicklyk.mcptask.current.model.event.DomainEvent
import io.github.jpicklyk.mcptask.current.model.event.PinReason
import io.github.jpicklyk.mcptask.current.model.event.ReparentSide
import io.github.jpicklyk.mcptask.current.model.item.LifecycleMode
import io.github.jpicklyk.mcptask.current.model.item.Priority
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.Trigger
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.model.schema.ParentFacts
import io.github.jpicklyk.mcptask.current.model.schema.SchemaFacts
import io.github.jpicklyk.mcptask.current.model.schema.SchemaPin
import io.github.jpicklyk.mcptask.current.model.schema.SeatCaller
import io.github.jpicklyk.mcptask.current.note.noteDeletedEvent
import io.github.jpicklyk.mcptask.current.platform.port.PageRequest
import io.github.jpicklyk.mcptask.current.platform.port.StoreWrite
import io.github.jpicklyk.mcptask.current.platform.port.UnitOfWork
import io.github.jpicklyk.mcptask.current.platform.port.WriteScope
import io.github.jpicklyk.mcptask.current.platform.support.LegacyFaults
import io.github.jpicklyk.mcptask.current.platform.support.eventRootOf
import io.github.jpicklyk.mcptask.current.platform.support.rethrowIfCancellation
import io.github.jpicklyk.mcptask.current.platform.support.runCatchingNonCancellation
import io.github.jpicklyk.mcptask.current.platform.support.writeRethrowingConfigFault
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import java.util.UUID

/**
 * One item create. Carries no role, depth or rootId: every item is created in QUEUE, and its placement is derived
 * from the parent row read inside the write unit.
 *
 * @property idChosen true when the caller chose [id] (a root create that recreates a root recorded elsewhere, such
 *   as a config's `project.rootId` on a new database). The create is then refused when an item holds that id, or
 *   when the event log shows an item with that id was created here before: an id names one item per database.
 */
data class ItemCreateCommand(
    val id: UUID = UUID.randomUUID(),
    val idChosen: Boolean = false,
    val parentId: UUID?,
    val title: String,
    val description: String? = null,
    val summary: String = "",
    val statusLabel: String? = null,
    val priority: Priority = Priority.MEDIUM,
    val complexity: Int? = null,
    val rank: Int? = null,
    val requiresVerification: Boolean = false,
    val metadata: String? = null,
    val tags: String? = null,
    val type: String? = null,
    val properties: String? = null,
    /** The item's trait names, in order; stored in `item_traits`, never in [properties]. */
    val traits: List<String> = emptyList()
)

/** What a patch does to the item's parent. */
sealed interface ParentChange {
    /** Leave the parent unchanged. */
    data object Keep : ParentChange

    /** Make the item a root (depth 0, its own root). */
    data object MoveToRoot : ParentChange

    /** Move the item under [parentId]. */
    data class MoveUnder(
        val parentId: UUID
    ) : ParentChange
}

/**
 * One item patch. Every field is the FINAL value (each surface merges its partial request against the current row
 * first); role, depth, rootId and the claim columns are never patched.
 *
 * @property expectedVersion when non-null, the patch fails with `version_conflict` unless the row (re-read inside
 *   the unit) is at exactly this version.
 */
data class ItemPatchCommand(
    val itemId: UUID,
    val expectedVersion: Long?,
    val parent: ParentChange,
    val title: String,
    val description: String?,
    val summary: String,
    val statusLabel: String?,
    val priority: Priority,
    val complexity: Int?,
    val rank: Int?,
    val requiresVerification: Boolean,
    val metadata: String?,
    val tags: String?,
    val type: String?,
    val properties: String?,
    /** The FINAL trait list, like every other patch field. */
    val traits: List<String>
)

/**
 * A committed patch: the stored [item], whether it moved, how many descendants were restamped, and the cascades the
 * move ran on the old parent (applied or suppressed).
 */
data class ItemPatchResult(
    val item: WorkItem,
    val reparented: Boolean,
    val descendantsRestamped: Int,
    val cascadeEvents: List<AdvanceCascadeEvent>
)

/** A committed `repin`: the stored [item] and whether its pin moved ([repinned] false: nothing was written). */
data class ItemRepinResult(
    val item: WorkItem,
    val repinned: Boolean
)

/** A committed delete of [id] and [descendantsDeleted] descendants, plus the cascades it ran on the old parent. */
data class ItemDeleteResult(
    val id: UUID,
    val descendantsDeleted: Int,
    val cascadeEvents: List<AdvanceCascadeEvent>
)

/**
 * The single owner of item creates, patches and deletes, shared by `items_write` (`create`, `update`, `delete`,
 * `create_tree`) (plan sections 3.3, 3.5, 3.6). JSON-free and transport-free: failures are [DomainError]s the
 * adapters map to their wire shapes ([ItemCommandErrors] classifies them).
 *
 * Every method is ONE write unit, joining an ambient one. Inside it:
 * - **Placement** is derived from the parent row read in the unit, under the writer lock held from BEGIN (AR-19):
 *   `depth = parent.depth + 1`, `rootId = parent.rootId ?: parent.id`; a root is depth 0 and its own root. A
 *   reparent restamps every descendant in one statement ([io.github.jpicklyk.mcptask.current.item.HierarchyStore.restampSubtree]).
 * - **Structural rules** come from [TransitionPolicy] with [Trigger.Structural]: an item is always created in QUEUE;
 *   a create or reparent under a TERMINAL parent whose effective lifecycle is AUTO is rejected
 *   (`invalid_transition`); a reparent away from, or a delete under, a parent re-evaluates that OLD parent exactly
 *   like a child completion ([AdvanceService.cascadeInUnit]), in the same unit.
 * - **Events** are recorded here, through the unit's sink: `item.created`, `item.updated`, two `item.reparented`
 *   rows per move, `item.deleted`, and the `note.deleted` / `dependency.removed` rows (cause `cascade`) a delete's
 *   foreign-key cascade implies. The same delete also removes, through [LinkService.onItemsDeleted], the links the
 *   removed notes and items were the source of and the resolved links into the removed notes and items (except
 *   `adopted_by` into an item); no event.
 *   Every document anchored to a removed item (by its `root_item_id`, archived and adopted ones included) is deleted
 *   first through [DocumentService.deleteAnchoredTo], with its link cleanup and one `document.deleted` row each,
 *   recorded before that item's `item.deleted`.
 * - **Link roots** follow a move to another root: the links sourced from the notes of the moved item and of every
 *   descendant are restamped to the new root ([LinkService.onItemsMoved]), in the same unit, with no event, so the
 *   old root's delete cascade no longer removes them.
 *
 * - **Pins** (plan section 3.8) are taken through [schemaPinService] at the pin points this service owns: a create, a
 *   patch that changes the type, moves the item to another root, or changes its traits (one `item.pinned` row per
 *   patch, reason precedence type_change > reparent > trait_change), and [repin]. A move to another root also re-pins
 *   every descendant against the new root (one `reparent` row each, batched). A delete first re-points any surviving
 *   pin naming a config version the delete cascades away. A title-only patch or a same-root move leaves the pin
 *   untouched. With pins off ([SchemaPinService.enabled] false) nothing is pinned.
 *
 * A [PerRootConfigUnavailableException] (resolving a TERMINAL parent's lifecycle, or taking a pin) rolls the unit back
 * and is rethrown for the caller's `config_unavailable` mapping; one on a cascade target skips that cascade only.
 */
class ItemCommandService(
    private val repositoryProvider: ItemWriteStoreProvider,
    private val configResolver: EffectiveConfigResolver,
    private val unitOfWork: UnitOfWork<ItemWriteStoreProvider>,
    private val advanceServiceFactory: AdvanceServiceFactory,
    private val claimService: ClaimService,
    private val policy: TransitionPolicy = TransitionPolicy(),
    private val schemaPinService: SchemaPinService = SchemaPinService(configResolver)
) {
    // The composite work-item store: every item, placement and hierarchy call goes through the one instance a
    // provider hands out (a provider that wraps it, such as a fault-injecting test double, sees every call).
    private val items get() = repositoryProvider.workItemRepository()
    private val hierarchy get() = repositoryProvider.workItemRepository()
    private val links = LinkService(repositoryProvider, unitOfWork)
    private val documents = DocumentService(repositoryProvider, unitOfWork)

    /** Creates one item in its own write unit (joining an ambient one). */
    suspend fun create(cmd: ItemCreateCommand): Outcome<WorkItem> = guarded(CREATE_OP) { createBody(cmd) }

    /**
     * Creates one item inside the CALLER's unit (an atomic composite such as `items_write` `create_tree`): the caller's unit
     * decides commit, and an [Outcome.Err] returned from its block rolls everything back. A per-root config fault
     * propagates as the exception.
     */
    suspend fun createInUnit(cmd: ItemCreateCommand): Outcome<WorkItem> = unitOfWork.write(CREATE_OP) { createBody(cmd) }

    /**
     * Patches one item (fields, and optionally its parent) in one write unit, made by [caller]. An item with an active
     * claim another holder holds is `not_claim_holder` ([FenceGuard]), checked right after the lookup and before the
     * version compare; [caller] also fences the structural cascade into the old parent, and [seatCaller] seat-checks
     * it (the default fails closed: a caller without a seat token).
     */
    suspend fun patch(
        cmd: ItemPatchCommand,
        caller: ClaimHolder?,
        seatCaller: SeatCaller = SeatCaller.NONE
    ): Outcome<ItemPatchResult> = guarded(PATCH_OP) { patchBody(cmd, caller, seatCaller) }

    /**
     * Deletes [itemId] in one write unit, made by [caller]. Non-recursive with direct children fails with
     * `invalid_request` ([ItemCommandErrors.hasChildren]) and writes nothing. Recursive deletes the whole subtree deepest
     * level first; a fault anywhere rolls every row back.
     *
     * Fenced ([FenceGuard]): the item, and when [recursive] every descendant; the first fenced descendant in `id` order
     * is the `not_claim_holder` and nothing is deleted.
     */
    suspend fun delete(
        itemId: UUID,
        recursive: Boolean,
        caller: ClaimHolder?,
        seatCaller: SeatCaller = SeatCaller.NONE
    ): Outcome<ItemDeleteResult> = guarded(DELETE_OP) { deleteBody(itemId, recursive, caller, seatCaller) }

    /**
     * Re-pins [itemId] to the current config heads in one write unit (the `repin` pin point). A non-null
     * [expectedVersion] must equal the row's version (`version_conflict` otherwise). When the recomputed pin equals the
     * stored one nothing is written and no event is recorded ([ItemRepinResult.repinned] false); otherwise the row is
     * updated (version + 1) and one `item.pinned` row (reason `repin`) is recorded.
     */
    suspend fun repin(
        itemId: UUID,
        expectedVersion: Long?
    ): Outcome<ItemRepinResult> = guarded(REPIN_OP) { repinBody(itemId, expectedVersion) }

    // -------------------------------------------------------------------------
    // create
    // -------------------------------------------------------------------------

    private suspend fun WriteScope<ItemWriteStoreProvider>.createBody(cmd: ItemCreateCommand): Outcome<WorkItem> {
        val parentId = cmd.parentId
        val depth: Int
        val rootId: UUID
        // A missing type needs no config read; the undeclared check below needs the placement's root.
        if (cmd.type.isNullOrBlank()) return Outcome.Err(ItemCommandErrors.typeRequired(configResolver.availableTypes(rootOfCreate(cmd))))
        if (parentId == null) {
            if (cmd.idChosen) chosenIdError(cmd.id)?.let { return Outcome.Err(it) }
            depth = 0
            rootId = cmd.id
        } else {
            val placement = hierarchy.resolveChildPlacement(parentId) ?: return Outcome.Err(ItemCommandErrors.parentNotFound(parentId))
            val parent = items.getById(parentId) ?: return Outcome.Err(ItemCommandErrors.parentNotFound(parentId))
            val facts = parentFacts(parent)
            val decision = policy.evaluate(TransitionSnapshot.forCreate(cmd.id, facts), Trigger.Structural.Create(facts))
            if (decision is Decision.Reject) return Outcome.Err(decision.error)
            depth = placement.depth
            rootId = placement.rootId
        }
        undeclaredTypeError(cmd.type, rootId)?.let { return Outcome.Err(it) }
        propertiesCarryTraits(cmd.properties)?.let { return Outcome.Err(it) }
        if (cmd.traits.isNotEmpty()) undeclaredTraitError(cmd.traits, rootId)?.let { return Outcome.Err(it) }
        val item =
            try {
                WorkItem(
                    id = cmd.id,
                    parentId = parentId,
                    rootId = rootId,
                    title = cmd.title,
                    description = cmd.description,
                    summary = cmd.summary,
                    statusLabel = cmd.statusLabel,
                    priority = cmd.priority,
                    complexity = cmd.complexity,
                    rank = cmd.rank,
                    requiresVerification = cmd.requiresVerification,
                    depth = depth,
                    metadata = cmd.metadata,
                    tags = cmd.tags,
                    type = cmd.type,
                    properties = cmd.properties,
                    traits = cmd.traits
                )
            } catch (e: ValidationException) {
                return Outcome.Err(ItemCommandErrors.invalid(e.message ?: "Validation failed"))
            }
        // A type whose base schema is `lifecycle: none` creates a lifecycle-free item (no role). Lifecycle-free needs
        // pins: with pins off every item is created in QUEUE.
        val pin = if (schemaPinService.enabled) schemaPinService.pinFor(item, rootId, now) else null
        val pinned = LifecycleClass.pinned(item, pin)
        val created = items.create(pinned)
        val eventRoot = eventRootOf(created, hierarchy)
        events.record(DomainEvent.ItemCreated(created.id, eventRoot, created.parentId))
        created.pin?.let { events.record(SchemaPinService.pinnedEvent(created.id, eventRoot, null, it, PinReason.CREATE)) }
        return Outcome.Ok(created)
    }

    /**
     * Why a caller-chosen root id cannot be used, or null when it can: an item holds it (`duplicate`), or the event
     * log records an item created or deleted under it (`invalid_request`; the old item's history would join the new
     * one's). An id whose events retention has pruned is no longer known here.
     */
    private suspend fun chosenIdError(id: UUID): DomainError? {
        if (items.getById(id) != null) return ItemCommandErrors.idTaken(id)
        val used =
            repositoryProvider
                .eventStore()
                .findByEntity(id, setOf(DomainEvent.ITEM_CREATED, DomainEvent.ITEM_DELETED), PageRequest(1))
                .total > 0
        return if (used) ItemCommandErrors.idUsedBefore(id) else null
    }

    /** The root a create lands in, for the missing-type rejection's `availableTypes` (parent row read, no policy). */
    private suspend fun WriteScope<ItemWriteStoreProvider>.rootOfCreate(cmd: ItemCreateCommand): UUID {
        val parentId = cmd.parentId ?: return cmd.id
        return hierarchy.resolveChildPlacement(parentId)?.rootId ?: cmd.id
    }

    /**
     * The U7 undeclared-type rejection: [type] (non-blank) must be one of the root's declared schema keys whenever any
     * is declared; an empty set accepts any type (nothing can validate it). Exact, case-sensitive match.
     */
    private suspend fun undeclaredTypeError(
        type: String?,
        rootId: UUID?
    ): DomainError? {
        if (type == null) return null
        val available = configResolver.availableTypes(rootId)
        return if (available.isNotEmpty() && type !in available) ItemCommandErrors.undeclaredType(type, available) else null
    }

    /**
     * The U7 analogue for traits: every name must be one of the root's declared traits whenever any is declared; an empty
     * declared set accepts any well-formed name. Exact, case-sensitive match. Names are checked in the given order.
     */
    private suspend fun undeclaredTraitError(
        traits: List<String>,
        rootId: UUID?
    ): DomainError? {
        val available = configResolver.availableTraits(listOfNotNull(rootId))
        if (available.isEmpty()) return null
        val missing = traits.firstOrNull { it !in available } ?: return null
        return ItemCommandErrors.undeclaredTrait(missing, available)
    }

    /**
     * The `invalid_request` for a reparent of [movedId] under [newParentId] when a stored BLOCKS dependency joins an item
     * of the moved subtree ([movedId] and its descendants) to one of [newAncestors] (the new parent and its ancestors): the
     * move would turn that edge into one between an item and its own ancestor, the class [Dependency.ANCESTOR_DESCENDANT_REASON]
     * refuses. Null when none does. RELATES_TO edges are not judged.
     */
    private suspend fun blocksAcrossNewAncestry(
        movedId: UUID,
        newParentId: UUID,
        newAncestors: Set<UUID>
    ): DomainError? {
        val moved = hierarchy.descendantIds(movedId) + movedId
        val edges = repositoryProvider.dependencyRepository().findByItemIds(moved)
        for (dep in edges.values.flatten()) {
            if (dep.type == DependencyType.RELATES_TO) continue
            when {
                dep.fromItemId in newAncestors && dep.toItemId in moved ->
                    return ItemCommandErrors.blocksAcrossNewAncestry(movedId, newParentId, dep.fromItemId, dep.toItemId)
                dep.toItemId in newAncestors && dep.fromItemId in moved ->
                    return ItemCommandErrors.blocksAcrossNewAncestry(movedId, newParentId, dep.toItemId, dep.fromItemId)
            }
        }
        // A chain from an ancestor the item keeps is not created by the move, so only the gained ancestors start the walk.
        val kept = hierarchy.findAncestorChains(setOf(movedId))[movedId].orEmpty().mapTo(HashSet()) { it.id }
        return blocksChainAcrossNewAncestry(movedId, newParentId, moved, newAncestors - kept, kept)
    }

    /**
     * The `invalid_request` for a reparent of [movedId] under [newParentId] when the move closes a wait cycle that runs
     * through stored BLOCKS edges and the rule that an item completes after its descendants: from one of [newAncestors] (the
     * ancestors the moved item gains, [kept] being the ones it already had) a
     * chain of BLOCKS edges, and child-to-parent hops, reaches an item of [moved] (the moved item and its descendants), and
     * that item then completes before the ancestor it now has. The chain is the one `deps_write` refuses when it is created
     * with the hierarchy already in place; here it is the move that creates it. Null when none exists. The walk starts at the
     * new ancestors and stops at the first item of [moved]; the stored ancestry of every other item is unchanged by the
     * move, and RELATES_TO edges are not followed.
     */
    private suspend fun blocksChainAcrossNewAncestry(
        movedId: UUID,
        newParentId: UUID,
        moved: Set<UUID>,
        newAncestors: Set<UUID>,
        kept: Set<UUID>
    ): DomainError? {
        val depRepo = repositoryProvider.dependencyRepository()
        val itemRepo = repositoryProvider.workItemRepository()
        // A path through an ancestor the item keeps shows a cycle that its hop to that ancestor already closed: never entered.
        val seen = HashSet(newAncestors + kept)
        val cameFrom = HashMap<UUID, UUID>()
        val ancestorsOf = HashMap<UUID, Set<UUID>>()
        var frontier: Set<UUID> = newAncestors
        while (frontier.isNotEmpty()) {
            val chains = itemRepo.findAncestorChainsDetailed(frontier)
            for ((id, chain) in chains) {
                if (chain.truncated) {
                    // Fail CLOSED, as for the new parent's own chain: a chain that cannot be read cannot be judged.
                    val reason = "its ancestor chain is truncated (${chain.truncationReason})"
                    return ItemCommandErrors.hierarchyLookupFailed(id, reason)
                }
            }
            val steps = LinkedHashMap<UUID, MutableList<UUID>>()
            for (node in frontier) {
                val above = chains[node]?.ancestors.orEmpty().mapTo(HashSet()) { it.id }
                ancestorsOf[node] = above
                steps.getOrPut(node) { ArrayList() } += above
            }
            for ((node, deps) in depRepo.findByItemIds(frontier)) {
                for (dep in deps) {
                    val n = dep.normalized()
                    if (n.type == DependencyType.BLOCKS && n.fromItemId == node) steps.getOrPut(node) { ArrayList() } += n.toItemId
                }
            }
            val next = LinkedHashSet<UUID>()
            for ((from, targets) in steps) {
                for (to in targets) {
                    if (to in moved) {
                        val path = ArrayList<UUID>()
                        var cursor: UUID? = from
                        while (cursor != null) {
                            path += cursor
                            cursor = cameFrom[cursor]
                        }
                        path.reverse()
                        path += to
                        path += path.first()
                        val text =
                            path.zipWithNext().joinToString(" ", prefix = "${path.first()}") { (a, b) ->
                                if (b in ancestorsOf[a].orEmpty() || a in moved) "-(child -> parent)-> $b" else "-> $b"
                            }
                        return ItemCommandErrors.blocksChainAcrossNewAncestry(movedId, newParentId, to, text)
                    }
                    if (seen.add(to)) {
                        cameFrom[to] = from
                        next += to
                    }
                }
            }
            frontier = next
        }
        return null
    }

    /**
     * The undeclared-name rejection of a move to [rootId]: the item's final [type] (when non-blank) and every one of its
     * [traits] must be declared there whenever that root declares any (an empty declared set accepts anything). One error
     * names every undeclared name; with a single fault it is the same error [undeclaredTypeError] or [undeclaredTraitError]
     * gives. A blank type or the legacy [LEGACY_UNTYPED_TYPE] residue is never a fault here (an untyped item can move).
     */
    private suspend fun undeclaredOnMoveError(
        type: String?,
        traits: List<String>,
        rootId: UUID
    ): DomainError? {
        val availableTypes = configResolver.availableTypes(rootId)
        val badType =
            type?.takeIf { it.isNotBlank() && it != LEGACY_UNTYPED_TYPE && availableTypes.isNotEmpty() && it !in availableTypes }
        val availableTraits = configResolver.availableTraits(listOf(rootId))
        val badTraits = if (availableTraits.isEmpty()) emptyList() else traits.filter { it !in availableTraits }
        return ItemCommandErrors.undeclaredOnMove(badType, availableTypes, badTraits, availableTraits)
    }

    /**
     * The undeclared-name rejection of the [moved] descendants (those whose root changes) of a subtree move to [rootId]:
     * the moved item's rule applied to each one, with the destination's declared sets read once. Null when none is a fault.
     */
    private suspend fun undeclaredDescendantsError(
        moved: List<WorkItem>,
        rootId: UUID
    ): DomainError? {
        if (moved.isEmpty()) return null
        val availableTypes = configResolver.availableTypes(rootId)
        val availableTraits = configResolver.availableTraits(listOf(rootId))
        if (availableTypes.isEmpty() && availableTraits.isEmpty()) return null
        val offenders =
            moved.mapNotNull { d ->
                val badType =
                    d.type?.takeIf { it.isNotBlank() && it != LEGACY_UNTYPED_TYPE && availableTypes.isNotEmpty() && it !in availableTypes }
                val badTraits = if (availableTraits.isEmpty()) emptyList() else d.traits.filter { it !in availableTraits }
                if (badType == null && badTraits.isEmpty()) null else ItemCommandErrors.UndeclaredDescendant(d.id, badType, badTraits)
            }
        return ItemCommandErrors.undeclaredOnSubtreeMove(offenders, availableTypes, availableTraits)
    }

    /**
     * `traits` is a typed field: a `properties` string that parses to a JSON object holding a `traits` key is rejected. An
     * unparseable or non-object string is not inspected (it is stored as-is, as before).
     */
    private fun propertiesCarryTraits(properties: String?): DomainError? {
        if (properties.isNullOrBlank()) return null
        val parsed = runCatchingNonCancellation { Json.parseToJsonElement(properties) }.getOrNull()
        return if (parsed is JsonObject && "traits" in parsed) ItemCommandErrors.propertiesCarryTraits() else null
    }

    // -------------------------------------------------------------------------
    // patch
    // -------------------------------------------------------------------------

    private suspend fun WriteScope<ItemWriteStoreProvider>.patchBody(
        cmd: ItemPatchCommand,
        caller: ClaimHolder?,
        seatCaller: SeatCaller
    ): Outcome<ItemPatchResult> {
        val existing = items.getById(cmd.itemId) ?: return Outcome.Err(ItemCommandErrors.itemNotFound(cmd.itemId))
        FenceGuard.check(existing, caller, now).let { if (it is Outcome.Err) return it }
        val expected = cmd.expectedVersion
        if (expected != null && expected != existing.version) {
            return Outcome.Err(ItemCommandErrors.versionConflict(existing.id, expected, existing.version))
        }

        val change =
            when (val p = cmd.parent) {
                ParentChange.Keep -> ParentChange.Keep
                ParentChange.MoveToRoot -> if (existing.parentId == null) ParentChange.Keep else p
                is ParentChange.MoveUnder -> if (p.parentId == existing.parentId) ParentChange.Keep else p
            }

        var newParentId = existing.parentId
        var newDepth = existing.depth
        var newRootId = existing.rootId
        var followUps: List<FollowUp> = emptyList()
        if (change != ParentChange.Keep) {
            val target = (change as? ParentChange.MoveUnder)?.parentId
            var facts: ParentFacts? = null
            if (target != null) {
                val parent = items.getById(target) ?: return Outcome.Err(ItemCommandErrors.parentNotFound(target))
                if (target == existing.id) return Outcome.Err(ItemCommandErrors.selfParent(existing.id))
                // Fail CLOSED: an ancestor lookup that cannot be read must not let a cycle through.
                val chain =
                    try {
                        hierarchy.findAncestorChains(setOf(target))[target].orEmpty()
                    } catch (e: Exception) {
                        e.rethrowIfCancellation()
                        return Outcome.Err(ItemCommandErrors.hierarchyLookupFailed(target, LegacyFaults.message(e)))
                    }
                if (chain.any { it.id == existing.id }) return Outcome.Err(ItemCommandErrors.cycle(existing.id, target))
                // A root with an open or paused run cannot be re-parented: the run's rootId would name a non-root.
                if (existing.parentId == null) {
                    val openRuns = openRunsOnRoot(existing.id)
                    if (openRuns > 0) return Outcome.Err(ItemCommandErrors.rootHasOpenRuns(existing.id, openRuns))
                }
                blocksAcrossNewAncestry(existing.id, target, chain.mapTo(HashSet()) { it.id } + target)?.let { return Outcome.Err(it) }
                facts = parentFacts(parent)
            }
            val decision = policy.evaluate(snapshotOf(existing), Trigger.Structural.Reparent(facts))
            when (decision) {
                is Decision.Reject -> return Outcome.Err(decision.error)
                is Decision.Allow -> followUps = decision.followUps
                is Decision.NotApplicable -> Unit
            }
            if (target != null) {
                val placement = hierarchy.resolveChildPlacement(target) ?: return Outcome.Err(ItemCommandErrors.parentNotFound(target))
                newParentId = target
                newDepth = placement.depth
                newRootId = placement.rootId
            } else {
                newParentId = null
                newDepth = 0
                newRootId = existing.id
            }
        }
        val reparented = change != ParentChange.Keep

        // A patch that moves the item to another root re-checks its final type and traits against the destination root
        // (bug 13); without a move the rules below apply only to what the patch changes.
        val movesRoot = reparented && newRootId != existing.rootId

        // The type rule applies only when the patch changes or clears the type (D2): `untyped` and stale pre-4.0
        // values stay editable. Rejection precedes the write, so version and modifiedAt are untouched.
        if (cmd.type != existing.type) {
            if (cmd.type.isNullOrBlank()) {
                return Outcome.Err(ItemCommandErrors.typeRequired(configResolver.availableTypes(newRootId ?: existing.id)))
            }
            if (!movesRoot) undeclaredTypeError(cmd.type, newRootId ?: existing.id)?.let { return Outcome.Err(it) }
        }

        // A changed `properties` value holding a traits key is rejected (an unchanged legacy residue stays editable).
        if (cmd.properties != existing.properties) propertiesCarryTraits(cmd.properties)?.let { return Outcome.Err(it) }
        if (movesRoot) {
            undeclaredOnMoveError(cmd.type, cmd.traits, newRootId ?: existing.id)?.let { return Outcome.Err(it) }
        } else if (cmd.traits != existing.traits) {
            // Declared-set rule only when the patch changes the list (a stale trait name already on the item stays editable).
            undeclaredTraitError(cmd.traits, newRootId ?: existing.id)?.let { return Outcome.Err(it) }
        }

        val updated =
            try {
                existing
                    .update { item ->
                        item.copy(
                            parentId = newParentId,
                            rootId = newRootId,
                            depth = newDepth,
                            title = cmd.title,
                            description = cmd.description,
                            summary = cmd.summary,
                            statusLabel = cmd.statusLabel,
                            priority = cmd.priority,
                            complexity = cmd.complexity,
                            rank = cmd.rank,
                            requiresVerification = cmd.requiresVerification,
                            metadata = cmd.metadata,
                            tags = cmd.tags,
                            type = cmd.type,
                            properties = cmd.properties,
                            traits = cmd.traits
                        )
                    }.also { it.validate() }
            } catch (e: ValidationException) {
                return Outcome.Err(ItemCommandErrors.invalid(e.message ?: "Validation failed"))
            }

        // One pin point per patch, by precedence: type change, then a move to another root, then a trait change.
        val pinReason =
            when {
                !schemaPinService.enabled -> null
                cmd.type != existing.type -> PinReason.TYPE_CHANGE
                reparented && newRootId != existing.rootId -> PinReason.REPARENT
                cmd.traits != existing.traits -> PinReason.TRAIT_CHANGE
                else -> null
            }
        val toStore =
            if (pinReason != null) {
                when (val applied = applyPin(existing, updated, schemaPinService.pinFor(updated, newRootId, now), pinReason)) {
                    is Outcome.Err -> return applied
                    is Outcome.Ok -> applied.value
                }
            } else {
                updated
            }

        // A move to another root re-pins every descendant that changes root. Their pins are taken, and checked for a
        // lifecycle class crossing, BEFORE the first write: a rejection leaves nothing written.
        val newRoot = newRootId ?: existing.id
        var descendants: List<WorkItem> = emptyList()
        var descendantPins: Map<UUID, SchemaPin> = emptyMap()
        if (reparented) {
            descendants = hierarchy.findDescendants(existing.id)
            val moved = descendants.filter { it.rootId != newRoot }
            // The declared-set check comes first: it needs no pin, and a descendant it names is a fault the caller fixes
            // before the lifecycle crossing could matter.
            undeclaredDescendantsError(moved, newRoot)?.let { return Outcome.Err(it) }
            if (schemaPinService.enabled && moved.isNotEmpty()) {
                descendantPins = schemaPinService.pinsFor(moved, newRoot, now)
                moved
                    .firstOrNull { LifecycleClass.crosses(it.role, descendantPins.getValue(it.id)) }
                    ?.let { return Outcome.Err(LifecycleClass.crossing(it.id, it.role, PinReason.REPARENT)) }
            }
        }

        val oldRoot = if (reparented) eventRootOf(existing, hierarchy) else existing.id
        val stored = items.update(toStore) ?: return Outcome.Err(ItemCommandErrors.itemNotFound(existing.id))
        afterFlip(existing, stored)?.let { return Outcome.Err(it) }

        if (!reparented) {
            val changed = itemChangedFields(existing, stored)
            val eventRoot = eventRootOf(stored, hierarchy)
            if (changed.isNotEmpty()) events.record(DomainEvent.ItemUpdated(stored.id, eventRoot, changed))
            recordPinned(existing, stored, eventRoot, pinReason)
            return Outcome.Ok(ItemPatchResult(stored, reparented = false, descendantsRestamped = 0, cascadeEvents = emptyList()))
        }

        val enteredRoot = eventRootOf(stored, hierarchy)
        events.record(
            listOf(
                DomainEvent.ItemReparented(stored.id, oldRoot, ReparentSide.LEFT, existing.parentId, stored.parentId),
                DomainEvent.ItemReparented(
                    stored.id,
                    enteredRoot,
                    ReparentSide.ENTERED,
                    existing.parentId,
                    stored.parentId
                )
            )
        )
        // A move reports no item.updated for the moved item itself; a lifecycle flip in the same patch still does.
        if (stored.role != existing.role) events.record(DomainEvent.ItemUpdated(stored.id, enteredRoot, listOf("role")))
        recordPinned(existing, stored, enteredRoot, pinReason)

        val depthDelta = newDepth - existing.depth
        var restamped = 0
        if (descendants.isNotEmpty() && (depthDelta != 0 || descendants.any { it.rootId != newRoot })) {
            restamped = hierarchy.restampSubtree(existing.id, depthDelta, newRoot)
            val rows =
                descendants.mapNotNull { d ->
                    val changed =
                        buildList {
                            if (d.rootId != newRoot) add("rootId")
                            if (depthDelta != 0) add("depth")
                        }
                    if (changed.isEmpty()) null else DomainEvent.ItemUpdated(d.id, newRoot, changed)
                }
            events.record(rows)
            repinMovedDescendants(descendants, newRoot, descendantPins)
        }
        if (newRoot != oldRoot) restampLinkRoots(listOf(stored.id) + descendants.map { it.id }, newRoot)

        val cascades = cascade(existing.parentId, followUps, caller, seatCaller)
        return Outcome.Ok(ItemPatchResult(stored, reparented = true, descendantsRestamped = restamped, cascadeEvents = cascades))
    }

    /**
     * Restamps to [newRoot] the links sourced from the notes of [movedIds] (the moved item and its descendants) and from
     * the items themselves. Note ids are read in chunks (a large subtree can exceed one IN list's bound-variable limit).
     */
    private suspend fun restampLinkRoots(
        movedIds: List<UUID>,
        newRoot: UUID
    ) {
        val noteIds = ArrayList<UUID>()
        for (chunk in movedIds.chunked(PRE_READ_CHUNK)) {
            repositoryProvider
                .noteRepository()
                .findRefsByItemIds(chunk.toSet())
                .values
                .forEach { refs -> refs.mapTo(noteIds) { it.id } }
        }
        links.onItemsMoved(movedIds, noteIds, newRoot)
    }

    /**
     * A move to another root re-pins every descendant that changed root against [newRoot]'s heads (reason `reparent`;
     * the moved item's own precedence is unaffected), in one batched write, so no row keeps a pin naming the old root's
     * config versions (which that root's delete cascades away). The restamp already bumped each row's version. [pins]
     * were taken, and checked (none crosses its row's lifecycle class), before the patch's first write.
     */
    private suspend fun WriteScope<ItemWriteStoreProvider>.repinMovedDescendants(
        descendants: List<WorkItem>,
        newRoot: UUID,
        pins: Map<UUID, SchemaPin>
    ) {
        if (!schemaPinService.enabled) return
        val moved = descendants.filter { it.rootId != newRoot }
        if (moved.isEmpty()) return
        items.writePins(pins)
        events.record(moved.map { SchemaPinService.pinnedEvent(it.id, newRoot, it.pin, pins.getValue(it.id), PinReason.REPARENT) })
    }

    /**
     * Before [doomed] are deleted (their `config_versions` rows cascade with them), re-points every SURVIVING item whose
     * root pin names one of those versions at its own root's heads (reason `repin`; no version bump), so the delete never
     * trips the pin foreign key. Unreachable with consistent placement (a cross-root move re-pins its subtree); it covers
     * rows whose `root_id` disagrees with the tree. A survivor whose root is itself doomed pins against the server only.
     * A re-point never changes a survivor's lifecycle class: a crossing pin returns the `invalid_transition` (trigger
     * `repin`) for that survivor before anything is written; null when the re-point went through.
     */
    private suspend fun WriteScope<ItemWriteStoreProvider>.repointSurvivingPins(doomed: Set<UUID>): DomainError? {
        if (!schemaPinService.enabled) return null
        val survivors = items.findPinnedToConfigOf(doomed)
        if (survivors.isEmpty()) return null
        val pins = HashMap<UUID, SchemaPin>()
        for ((root, group) in survivors.groupBy { it.rootId?.takeUnless { r -> r in doomed } }) {
            pins.putAll(schemaPinService.pinsFor(group, root, now))
        }
        survivors
            .firstOrNull { LifecycleClass.crosses(it.role, pins.getValue(it.id)) }
            ?.let { return LifecycleClass.crossing(it.id, it.role, PinReason.REPIN) }
        items.writePins(pins)
        events.record(
            survivors.map { SchemaPinService.pinnedEvent(it.id, eventRootOf(it, hierarchy), it.pin, pins.getValue(it.id), PinReason.REPIN) }
        )
        return null
    }

    /**
     * [candidate] (the item as the write would store it) carrying [pin], taken for [reason] on [existing]. A pin in the
     * item's own lifecycle class is simply attached. A crossing pin (U13b flip rule) is allowed only for a type change
     * or `repin`:
     * - into lifecycle-free: only from QUEUE or TERMINAL and only with no BLOCKS edge in either direction; the role,
     *   previous role and status label are cleared and the role-change time stamped (the claim is cleared after the
     *   write, [afterFlip]);
     * - out of lifecycle-free: the item re-enters QUEUE, subject to the create closed-parent rule.
     * Anything else is `invalid_transition` for [existing] with `fromRole` its role (or `none`) and trigger the
     * [reason]'s wire value. Reads only: nothing is written here.
     */
    private suspend fun WriteScope<ItemWriteStoreProvider>.applyPin(
        existing: WorkItem,
        candidate: WorkItem,
        pin: SchemaPin,
        reason: PinReason
    ): Outcome<WorkItem> {
        if (!LifecycleClass.crosses(existing.role, pin)) return Outcome.Ok(candidate.copy(pin = pin))
        val crossing = LifecycleClass.crossing(existing.id, existing.role, reason)
        if (reason != PinReason.TYPE_CHANGE && reason != PinReason.REPIN) return Outcome.Err(crossing)
        if (existing.role != null) {
            if (existing.role != Role.QUEUE && existing.role != Role.TERMINAL) return Outcome.Err(crossing)
            if (hasBlocksEdge(existing.id)) return Outcome.Err(crossing)
            return Outcome.Ok(LifecycleClass.leave(candidate, pin, now))
        }
        val parentId = candidate.parentId
        if (parentId != null) {
            val parent = items.getById(parentId) ?: return Outcome.Err(ItemCommandErrors.parentNotFound(parentId))
            val facts = parentFacts(parent)
            val decision = policy.evaluate(TransitionSnapshot.forCreate(existing.id, facts), Trigger.Structural.Create(facts))
            if (decision is Decision.Reject) return Outcome.Err(decision.error)
        }
        return Outcome.Ok(LifecycleClass.enter(candidate, pin, now))
    }

    /** True when [itemId] is either endpoint of a BLOCKS edge (an IS_BLOCKED_BY input is stored as BLOCKS). */
    private suspend fun hasBlocksEdge(itemId: UUID): Boolean =
        repositoryProvider.dependencyRepository().findByItemId(itemId).any { it.type != DependencyType.RELATES_TO }

    /**
     * After a write that moved [existing] into lifecycle-free ([stored] has no role), clears its claim (the item write
     * never touches the claim columns). Returns the failure, or null.
     */
    private suspend fun afterFlip(
        existing: WorkItem,
        stored: WorkItem
    ): DomainError? {
        if (existing.role == null || stored.role != null || existing.claimedBy == null) return null
        return (claimService.clearClaim(existing.id) as? Outcome.Err)?.error
    }

    /** Records the one `item.pinned` row of a patch pin point ([reason] null: the patch fired none). */
    private suspend fun WriteScope<ItemWriteStoreProvider>.recordPinned(
        existing: WorkItem,
        stored: WorkItem,
        eventRoot: UUID,
        reason: PinReason?
    ) {
        if (reason == null) return
        val pin = stored.pin ?: return
        events.record(pinRow(existing, stored, eventRoot, pin, reason))
    }

    /** The `item.pinned` row of a write that took [existing] to [stored] under [pin]; a lifecycle flip adds its roles. */
    private fun pinRow(
        existing: WorkItem,
        stored: WorkItem,
        eventRoot: UUID,
        pin: SchemaPin,
        reason: PinReason
    ): DomainEvent.ItemPinned {
        val flipped = stored.role != existing.role
        return SchemaPinService.pinnedEvent(
            stored.id,
            eventRoot,
            existing.pin,
            pin,
            reason,
            fromRole = if (flipped) existing.role.wireOrNone() else null,
            toRole = if (flipped) stored.role.wireOrNone() else null
        )
    }

    // -------------------------------------------------------------------------
    // repin
    // -------------------------------------------------------------------------

    private suspend fun WriteScope<ItemWriteStoreProvider>.repinBody(
        itemId: UUID,
        expectedVersion: Long?
    ): Outcome<ItemRepinResult> {
        val existing = items.getById(itemId) ?: return Outcome.Err(ItemCommandErrors.itemNotFound(itemId))
        if (expectedVersion != null && expectedVersion != existing.version) {
            return Outcome.Err(ItemCommandErrors.versionConflict(existing.id, expectedVersion, existing.version))
        }
        if (!schemaPinService.enabled) return Outcome.Ok(ItemRepinResult(existing, repinned = false))
        val pin = schemaPinService.pinFor(existing, existing.rootId, now)
        if (SchemaPinService.samePin(existing.pin, pin)) return Outcome.Ok(ItemRepinResult(existing, repinned = false))
        val target =
            when (val applied = applyPin(existing, existing, pin, PinReason.REPIN)) {
                is Outcome.Err -> return applied
                is Outcome.Ok -> applied.value
            }
        val stored =
            items.update(existing.update { target })
                ?: return Outcome.Err(ItemCommandErrors.itemNotFound(itemId))
        afterFlip(existing, stored)?.let { return Outcome.Err(it) }
        val eventRoot = eventRootOf(stored, hierarchy)
        // A lifecycle flip (no transition row, no cascade) is reported as an item.updated naming the changed fields.
        if (stored.role != existing.role) events.record(DomainEvent.ItemUpdated(stored.id, eventRoot, itemChangedFields(existing, stored)))
        events.record(pinRow(existing, stored, eventRoot, pin, PinReason.REPIN))
        return Outcome.Ok(ItemRepinResult(stored, repinned = true))
    }

    // -------------------------------------------------------------------------
    // delete
    // -------------------------------------------------------------------------

    /**
     * The runs on root [rootId] that are not closed. A provider that serves no runs (its `openRunCount()` throws
     * [UnsupportedOperationException], as the interface default does) has none.
     */
    private suspend fun openRunsOnRoot(rootId: UUID): Int {
        val openRuns =
            try {
                repositoryProvider.openRunCount()
            } catch (e: UnsupportedOperationException) {
                return 0
            }
        return openRuns.countNotClosedByRoot(rootId)
    }

    private suspend fun WriteScope<ItemWriteStoreProvider>.deleteBody(
        itemId: UUID,
        recursive: Boolean,
        caller: ClaimHolder?,
        seatCaller: SeatCaller
    ): Outcome<ItemDeleteResult> {
        // Lookup, then the fence, before anything else: a non-holder learns nothing about the item's children.
        val root = items.getById(itemId) ?: return Outcome.Err(ItemCommandErrors.itemNotFound(itemId))
        FenceGuard.check(root, caller, now).let { if (it is Outcome.Err) return it }
        if (!recursive) {
            val children =
                try {
                    items.findChildren(itemId)
                } catch (e: Exception) {
                    e.rethrowIfCancellation()
                    return fault("Failed to check children: ${LegacyFaults.message(e)}")
                }
            if (children.isNotEmpty()) return Outcome.Err(ItemCommandErrors.hasChildren(itemId, children.size))
        }
        if (root.parentId == null) {
            val openRuns = openRunsOnRoot(itemId)
            if (openRuns > 0) return Outcome.Err(ItemCommandErrors.rootHasOpenRuns(itemId, openRuns))
        }

        var descendantsDeleted = 0
        var descendants: List<WorkItem> = emptyList()
        if (recursive) {
            descendants =
                try {
                    hierarchy.findDescendants(itemId)
                } catch (e: Exception) {
                    e.rethrowIfCancellation()
                    return fault("Failed to find descendants: ${LegacyFaults.message(e)}")
                }
            // A held descendant blocks the whole delete: the first fenced one in id order is reported.
            for (descendant in descendants.sortedBy { it.id }) {
                FenceGuard.check(descendant, caller, now).let { if (it is Outcome.Err) return it }
            }
        }
        repointSurvivingPins(descendants.mapTo(HashSet()) { it.id } + itemId)?.let { return Outcome.Err(it) }
        if (recursive) {
            if (descendants.isNotEmpty()) {
                val released = claimService.releaseLeases(descendants.map { it.id }.toSet())
                if (released is Outcome.Err) {
                    return fault(
                        "Failed to release resource leases for ${descendants.size} descendants: ${LegacyFaults.message(released.error)}"
                    )
                }
                val byId = descendants.associateBy { it.id }
                // Levels derive from parentId links, NOT the stored depth (which can be stale): within one level no
                // row is the parent of another, so each batch delete is foreign-key safe.
                for (levelIds in descendantLevelsDeepestFirst(itemId, descendants)) {
                    val levelItems = levelIds.mapNotNull { byId[it] }
                    try {
                        val noteIds = ArrayList<UUID>()
                        val rows = cascadeRows(levelItems, noteIds)
                        val docs = documents.deleteAnchoredTo(levelIds)
                        if (docs is Outcome.Err) return docs
                        links.onItemsDeleted(levelIds, noteIds)
                        val deleted = items.deleteAll(levelIds)
                        if (deleted > 0) events.record(rows)
                        descendantsDeleted += deleted
                    } catch (e: Exception) {
                        e.rethrowIfCancellation()
                        return fault("Failed to delete descendants: ${LegacyFaults.message(e)}")
                    }
                }
            }
        }

        val released = claimService.releaseLeases(setOf(itemId))
        if (released is Outcome.Err) {
            return fault("Failed to release resource leases for '$itemId': ${LegacyFaults.message(released.error)}")
        }
        val rootNoteIds = ArrayList<UUID>()
        val rows = cascadeRows(listOf(root), rootNoteIds)
        val deleted =
            try {
                val docs = documents.deleteAnchoredTo(listOf(itemId))
                if (docs is Outcome.Err) return docs
                links.onItemsDeleted(listOf(itemId), rootNoteIds)
                items.delete(itemId)
            } catch (e: Exception) {
                e.rethrowIfCancellation()
                return fault(LegacyFaults.message(e))
            }
        // A missing root rolls the whole unit back (descendant deletes and lease releases included).
        if (!deleted) return Outcome.Err(ItemCommandErrors.itemNotFound(itemId))
        events.record(rows)

        val followUps =
            when (val decision = policy.evaluate(snapshotOf(root), Trigger.Structural.Delete)) {
                is Decision.Allow -> decision.followUps
                else -> emptyList()
            }
        val cascades = cascade(root.parentId, followUps, caller, seatCaller)
        return Outcome.Ok(ItemDeleteResult(itemId, descendantsDeleted, cascades))
    }

    /**
     * The rows deleting [doomed] produces, built BEFORE the delete (the rows they describe are about to vanish): one
     * `note.deleted` and one `dependency.removed` (cause `cascade`) per row the foreign-key cascade removes, then one
     * `item.deleted` per item. All carry the item's pre-delete root; an edge is recorded once, under the first deleted
     * item that references it.
     */
    private suspend fun cascadeRows(
        doomed: List<WorkItem>,
        noteIdsOut: MutableCollection<UUID>? = null
    ): List<DomainEvent> {
        if (doomed.isEmpty()) return emptyList()
        val roots = doomed.associate { it.id to eventRootOf(it, hierarchy) }
        // Chunked: a level of a large subtree can exceed the bound-variable limit of one IN list (the edge query
        // binds every id twice).
        val notesByItem = HashMap<UUID, List<io.github.jpicklyk.mcptask.current.note.NoteRef>>()
        val edgesByItem = HashMap<UUID, List<io.github.jpicklyk.mcptask.current.model.dependency.Dependency>>()
        for (chunk in doomed.map { it.id }.chunked(PRE_READ_CHUNK)) {
            val ids = chunk.toSet()
            notesByItem.putAll(repositoryProvider.noteRepository().findRefsByItemIds(ids))
            edgesByItem.putAll(repositoryProvider.dependencyRepository().findByItemIds(ids))
        }
        val seenEdges = HashSet<UUID>()
        val out = mutableListOf<DomainEvent>()
        for (item in doomed) {
            val root = roots.getValue(item.id)
            for (note in notesByItem[item.id].orEmpty()) {
                noteIdsOut?.add(note.id)
                out += noteDeletedEvent(note, root, DeleteCause.CASCADE)
            }
            for (edge in edgesByItem[item.id].orEmpty()) {
                if (seenEdges.add(edge.id)) out += dependencyRemovedEvent(edge, root, DeleteCause.CASCADE)
            }
        }
        for (item in doomed) out += DomainEvent.ItemDeleted(item.id, roots.getValue(item.id))
        return out
    }

    /**
     * Groups [descendants] of [rootId] by traversal level (direct children are level 1, any other descendant is its
     * parent's level + 1) and returns the id sets deepest level first.
     */
    private fun descendantLevelsDeepestFirst(
        rootId: UUID,
        descendants: List<WorkItem>
    ): List<Set<UUID>> {
        val parentOf = descendants.associate { it.id to it.parentId }
        val levelCache = HashMap<UUID, Int>(descendants.size)

        fun levelOf(itemId: UUID): Int {
            levelCache[itemId]?.let { return it }
            val chain = ArrayList<UUID>()
            var current: UUID? = itemId
            var base = 0
            while (current != null && current != rootId) {
                val known = levelCache[current]
                if (known != null) {
                    base = known
                    break
                }
                chain.add(current)
                current = parentOf[current]
            }
            var level = base
            for (node in chain.asReversed()) {
                level += 1
                levelCache[node] = level
            }
            return levelCache.getValue(itemId)
        }

        return descendants
            .groupBy({ levelOf(it.id) }, { it.id })
            .toSortedMap(compareByDescending { it })
            .values
            .map { it.toSet() }
    }

    // -------------------------------------------------------------------------
    // shared
    // -------------------------------------------------------------------------

    /**
     * Runs the structural [followUps] (the OLD parent [oldParentId]'s re-evaluation) in the current unit, fenced for
     * [caller] (the patch or delete's own caller) and seat-checked for [seatCaller].
     */
    private suspend fun cascade(
        oldParentId: UUID?,
        followUps: List<FollowUp>,
        caller: ClaimHolder?,
        seatCaller: SeatCaller
    ): List<AdvanceCascadeEvent> {
        if (oldParentId == null || followUps.isEmpty()) return emptyList()
        val oldParent = items.getById(oldParentId) ?: return emptyList()
        return advanceServiceFactory.forItem(oldParent).cascadeInUnit(followUps, caller, seatCaller)
    }

    /**
     * The facts the closed-parent rule reads. The lifecycle is resolved only for a TERMINAL parent (the only role the
     * rule looks at), so the common path reads no per-root config.
     */
    private suspend fun parentFacts(parent: WorkItem): ParentFacts {
        val lifecycle =
            if (parent.role == Role.TERMINAL) {
                configResolver.resolveSchema(parent)?.lifecycleMode?.let { SchemaFacts.roleBearing(it) } ?: LifecycleMode.AUTO
            } else {
                LifecycleMode.AUTO
            }
        return ParentFacts(parent.id, parent.role, lifecycle)
    }

    private fun snapshotOf(item: WorkItem): TransitionSnapshot =
        TransitionSnapshot(item = ItemFacts(id = item.id, role = item.role, previousRole = item.previousRole, parentId = item.parentId))

    private fun <T> fault(message: String): Outcome<T> = Outcome.Err(DomainError(ErrorCode.INTERNAL, message))

    /**
     * Runs [block] as one write unit labelled [op]. A per-root config fault rolls the unit back and is rethrown after
     * it returns (thrown out of the block, the outermost unit runner would translate it into a store fault); any
     * other exception the unit rethrows becomes its [LegacyFaults.fault] error. Cancellation is rethrown.
     */
    private suspend fun <T> guarded(
        op: String,
        block: suspend WriteScope<ItemWriteStoreProvider>.() -> Outcome<T>
    ): Outcome<T> =
        try {
            unitOfWork.writeRethrowingConfigFault(op, block)
        } catch (e: PerRootConfigUnavailableException) {
            throw e
        } catch (e: Exception) {
            e.rethrowIfCancellation()
            Outcome.Err(LegacyFaults.fault(e))
        }

    companion object {
        private const val CREATE_OP = "ItemCommandService.create"
        private const val PATCH_OP = "ItemCommandService.patch"
        private const val DELETE_OP = "ItemCommandService.delete"
        private const val REPIN_OP = "ItemCommandService.repin"

        /**
         * The type the 3.x upgrade's `type-backfill` stored on an item no schema key matched: a reserved residue that
         * resolves as no type did, not a declared name. A literal here because only the composition root may import the
         * upgrade slice, whose `LegacyTypeInference.UNTYPED` owns the value.
         */
        private const val LEGACY_UNTYPED_TYPE = "untyped"

        /** Ids per pre-read query of a delete's cascade rows (the edge query binds each id twice). */
        private const val PRE_READ_CHUNK = 200
    }
}

/**
 * Builds the [DomainError]s [ItemCommandService] returns. Codes: `not_found` (item or parent: compare [ErrorDetail.NotFound.id]),
 * `version_conflict`, `cycle_detected`, `invalid_transition` (closed parent; its detail's `itemId` is the parent),
 * `invalid_request` (self-parent, has-children, a domain validation failure), `schema_violation` (a missing, cleared or
 * undeclared `type`), `internal` (a store fault).
 */
object ItemCommandErrors {
    private const val FIELD_PARENT = "parentId"
    private const val FIELD_ID = "/id"
    private const val FIELD_RECURSIVE = "recursive"
    private const val FIELD_ITEM = "item"
    private const val FIELD_ITEM_ID = "itemId"
    private const val HIERARCHY_LOOKUP_PREFIX = "failed to verify hierarchy for parent "

    fun itemNotFound(id: UUID): DomainError = notFound(id, "WorkItem not found with id: $id")

    fun parentNotFound(parentId: UUID): DomainError = notFound(parentId, "Parent item $parentId not found")

    /** A root create whose chosen id an existing item already holds. */
    fun idTaken(id: UUID): DomainError =
        DomainError(
            code = ErrorCode.DUPLICATE,
            message = "An item with id $id already exists.",
            detail = ErrorDetail.Duplicate(kind = EntityKind.ITEM, id = id.toString(), existingId = id.toString()),
            fixArgs = mapOf("kind" to "item", "existingId" to id.toString())
        )

    /** A root create whose chosen id names an item this server created before and has since deleted. */
    fun idUsedBefore(id: UUID): DomainError {
        val reason = "was used by an item this server deleted; an id is never reused"
        return DomainError(
            code = ErrorCode.INVALID_REQUEST,
            message = "Item id $id $reason.",
            detail = ErrorDetail.InvalidRequest(listOf(FieldViolation(FIELD_ID, reason, id.toString())))
        )
    }

    private fun notFound(
        id: UUID,
        message: String
    ): DomainError =
        DomainError(
            code = ErrorCode.NOT_FOUND,
            message = message,
            detail = ErrorDetail.NotFound(EntityKind.ITEM, id.toString()),
            fixArgs = mapOf("kind" to "item", "id" to id.toString())
        )

    fun versionConflict(
        id: UUID,
        expected: Long,
        actual: Long
    ): DomainError =
        DomainError(
            code = ErrorCode.VERSION_CONFLICT,
            message = VersionConflictException.MESSAGE,
            detail = ErrorDetail.VersionConflict(EntityKind.ITEM, id.toString(), expected, actual),
            fixArgs = mapOf("kind" to "item", "id" to id.toString(), "actual" to actual.toString())
        )

    fun selfParent(id: UUID): DomainError =
        DomainError(
            code = ErrorCode.INVALID_REQUEST,
            message = "An item cannot be its own parent",
            detail = ErrorDetail.InvalidRequest(listOf(FieldViolation(FIELD_PARENT, "cannot be its own parent", id.toString())))
        )

    fun cycle(
        itemId: UUID,
        parentId: UUID
    ): DomainError =
        DomainError(
            code = ErrorCode.CYCLE_DETECTED,
            message = "Cannot re-parent an item under its own descendant",
            detail = ErrorDetail.CycleDetected(listOf(itemId, parentId))
        )

    /** D6: `invalid_request` until the error catalog assigns a code; the count rides in the `recursive` field. */
    fun hasChildren(
        id: UUID,
        childCount: Int
    ): DomainError =
        DomainError(
            code = ErrorCode.INVALID_REQUEST,
            message = "Item $id has $childCount child item(s)",
            detail =
                ErrorDetail.InvalidRequest(
                    listOf(FieldViolation(FIELD_RECURSIVE, "item has children; delete recursively", childCount.toString()))
                )
        )

    /** A root delete or re-parent refused because [openRuns] runs on it are still open or paused (close them first). */
    fun rootHasOpenRuns(
        rootId: UUID,
        openRuns: Int
    ): DomainError =
        DomainError(
            code = ErrorCode.INVALID_REQUEST,
            message = "Root $rootId has $openRuns open run(s); close them before deleting or re-parenting the root",
            detail = ErrorDetail.InvalidRequest(listOf(FieldViolation(FIELD_ITEM_ID, "root has $openRuns open runs", rootId.toString())))
        )

    fun invalid(message: String): DomainError =
        DomainError(
            code = ErrorCode.INVALID_REQUEST,
            message = message,
            detail = ErrorDetail.InvalidRequest(listOf(FieldViolation(FIELD_ITEM, message)))
        )

    /** A create without a type, or a patch that clears it. [availableTypes] is the root's declared set (maybe empty). */
    fun typeRequired(availableTypes: List<String>): DomainError = typeViolation(null, "type is required", availableTypes)

    /** A create or retype to [type], which the root's non-empty declared set [availableTypes] does not contain. */
    fun undeclaredType(
        type: String,
        availableTypes: List<String>
    ): DomainError = typeViolation(type, "type '$type' is not declared", availableTypes)

    private fun typeViolation(
        type: String?,
        reason: String,
        availableTypes: List<String>
    ): DomainError =
        DomainError(
            code = ErrorCode.SCHEMA_VIOLATION,
            message = if (availableTypes.isEmpty()) reason else "$reason; available types: ${availableTypes.joinToString(", ")}",
            detail = ErrorDetail.SchemaViolation(type = type, reason = reason, availableTypes = availableTypes.takeIf { it.isNotEmpty() })
        )

    /** A create or trait change naming [trait], which the root's non-empty declared set [availableTraits] does not contain. */
    fun undeclaredTrait(
        trait: String,
        availableTraits: List<String>
    ): DomainError =
        DomainError(
            code = ErrorCode.SCHEMA_VIOLATION,
            message = "trait '$trait' is not declared; available traits: ${availableTraits.joinToString(", ")}",
            detail = ErrorDetail.SchemaViolation(type = null, reason = "trait '$trait' is not declared", availableTraits = availableTraits)
        )

    /**
     * A move to a root that does not declare the item's [badType] (null when it is declared or blank) or every one of its
     * [badTraits]. One fault is the single-name error of [undeclaredType] or [undeclaredTrait]; several are one error that
     * names them all and carries both declared sets. Null when nothing is undeclared.
     */
    fun undeclaredOnMove(
        badType: String?,
        availableTypes: List<String>,
        badTraits: List<String>,
        availableTraits: List<String>
    ): DomainError? {
        if (badType == null && badTraits.isEmpty()) return null
        if (badTraits.isEmpty()) return undeclaredType(badType!!, availableTypes)
        if (badType == null && badTraits.size == 1) return undeclaredTrait(badTraits.single(), availableTraits)
        val faults =
            listOfNotNull(badType?.let { "type '$it' is not declared" }) +
                if (badTraits.size == 1) {
                    listOf("trait '${badTraits.single()}' is not declared")
                } else {
                    listOf("traits ${badTraits.joinToString(", ") { "'$it'" }} are not declared")
                }
        val reason = faults.joinToString("; ")
        val available =
            listOfNotNull(
                badType?.let { "available types: ${availableTypes.joinToString(", ")}" },
                "available traits: ${availableTraits.joinToString(", ")}"
            )
        return DomainError(
            code = ErrorCode.SCHEMA_VIOLATION,
            message = "$reason; ${available.joinToString("; ")}",
            detail =
                ErrorDetail.SchemaViolation(
                    type = badType,
                    reason = reason,
                    availableTypes = availableTypes.takeIf { badType != null && it.isNotEmpty() },
                    availableTraits = availableTraits
                )
        )
    }

    /** A moved descendant with the names the destination root does not declare ([badType] null when its type is fine). */
    data class UndeclaredDescendant(
        val id: UUID,
        val badType: String?,
        val badTraits: List<String>
    )

    /**
     * A subtree move refused because [offenders] (moved descendants, in no fixed order) carry a type or traits the destination
     * root does not declare. One `schema_violation` naming at most [MAX_NAMED_DESCENDANTS] of them by id with their
     * undeclared names, then `+N more`; it carries the destination's declared sets. Null when [offenders] is empty.
     */
    fun undeclaredOnSubtreeMove(
        offenders: List<UndeclaredDescendant>,
        availableTypes: List<String>,
        availableTraits: List<String>
    ): DomainError? {
        if (offenders.isEmpty()) return null
        val named =
            offenders.take(MAX_NAMED_DESCENDANTS).joinToString("; ") { o ->
                val names =
                    listOfNotNull(o.badType?.let { "type '$it'" }) + o.badTraits.map { "trait '$it'" }
                "descendant ${o.id} (${names.joinToString(", ")})"
            }
        val more = (offenders.size - MAX_NAMED_DESCENDANTS).takeIf { it > 0 }?.let { "; +$it more" }.orEmpty()
        val reason = "undeclared by the destination root: $named$more"
        val typesShown = availableTypes.takeIf { it.isNotEmpty() && offenders.any { o -> o.badType != null } }
        val traitsShown = availableTraits.takeIf { it.isNotEmpty() && offenders.any { o -> o.badTraits.isNotEmpty() } }
        val available =
            listOfNotNull(
                typesShown?.let { "available types: ${it.joinToString(", ")}" },
                traitsShown?.let { "available traits: ${it.joinToString(", ")}" }
            )
        return DomainError(
            code = ErrorCode.SCHEMA_VIOLATION,
            message = (listOf(reason) + available).joinToString("; "),
            detail =
                ErrorDetail.SchemaViolation(
                    type = null,
                    reason = reason,
                    availableTypes = availableTypes.takeIf { offenders.any { it.badType != null } && it.isNotEmpty() },
                    availableTraits = availableTraits.takeIf { offenders.any { it.badTraits.isNotEmpty() } && it.isNotEmpty() }
                )
        )
    }

    /** The most moved descendants one undeclared-names rejection names; the rest are counted. */
    private const val MAX_NAMED_DESCENDANTS = 5

    /**
     * A reparent of [movedId] (or one of its descendants) under [newParentId] refused because a BLOCKS dependency already
     * joins [ancestorId], an ancestor the move creates, and [descendantId], inside the moved subtree.
     */
    fun blocksAcrossNewAncestry(
        movedId: UUID,
        newParentId: UUID,
        ancestorId: UUID,
        descendantId: UUID
    ): DomainError =
        DomainError(
            code = ErrorCode.INVALID_REQUEST,
            message =
                "Moving item $movedId under $newParentId would make item $ancestorId an ancestor of item $descendantId, " +
                    "which a BLOCKS dependency already joins: a BLOCKS dependency cannot join an item and its own ancestor " +
                    "or descendant; delete the dependency or use RELATES_TO",
            detail =
                ErrorDetail.InvalidRequest(
                    listOf(FieldViolation(FIELD_ITEM_ID, Dependency.ANCESTOR_DESCENDANT_REASON, descendantId.toString()))
                )
        )

    /**
     * A reparent of [movedId] under [newParentId] refused because the new ancestry closes a wait cycle ([cycle], the
     * closed path with each child-to-parent hop marked) through BLOCKS edges that already exist; [reachedId] is the item of
     * the moved subtree the chain reaches.
     */
    fun blocksChainAcrossNewAncestry(
        movedId: UUID,
        newParentId: UUID,
        reachedId: UUID,
        cycle: String
    ): DomainError =
        DomainError(
            code = ErrorCode.INVALID_REQUEST,
            message =
                "Moving item $movedId under $newParentId would chain BLOCKS dependencies from an item to its own descendant: " +
                    "with the rule that an ancestor completes after its descendants they form a wait cycle ($cycle); " +
                    "delete a dependency of the chain or use RELATES_TO",
            detail =
                ErrorDetail.InvalidRequest(
                    listOf(FieldViolation(FIELD_ITEM_ID, Dependency.ANCESTOR_DESCENDANT_REASON, reachedId.toString()))
                )
        )

    /** A `properties` value that carries a `traits` key (traits is a typed field). */
    fun propertiesCarryTraits(): DomainError =
        DomainError(
            code = ErrorCode.INVALID_REQUEST,
            message = "traits is a typed field; pass traits",
            detail = ErrorDetail.InvalidRequest(listOf(FieldViolation("properties", "traits is a typed field; pass traits")))
        )

    fun hierarchyLookupFailed(
        parentId: UUID,
        message: String
    ): DomainError = DomainError(ErrorCode.INTERNAL, "$HIERARCHY_LOOKUP_PREFIX'$parentId': $message")
}
