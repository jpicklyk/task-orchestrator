package io.github.jpicklyk.mcptask.current.dependency

import io.github.jpicklyk.mcptask.current.model.dependency.Dependency
import io.github.jpicklyk.mcptask.current.model.dependency.DependencyType
import java.util.UUID

/**
 * What a reparent finds when it would turn stored BLOCKS edges into a wait cycle through the hierarchy (an ancestor
 * completes after its descendants, so a BLOCKS chain that reaches an item's own ancestor deadlocks). The caller maps each
 * case to its own error: this slice does not know the reparent's error vocabulary.
 */
sealed interface MoveFinding {
    /** A stored BLOCKS edge joins [ancestorId], an ancestor the move gains, and [descendantId], an item of the moved subtree. */
    data class AncestorEdge(
        val ancestorId: UUID,
        val descendantId: UUID
    ) : MoveFinding

    /** A BLOCKS chain from a gained ancestor reaches [reachedId] of the moved subtree; [cycle] is the closed path as text. */
    data class WaitCycle(
        val reachedId: UUID,
        val cycle: String
    ) : MoveFinding

    /** The ancestor chain of [itemId] cannot be read ([reason]), so the move cannot be judged: fail closed. */
    data class UnreadableChain(
        val itemId: UUID,
        val reason: String
    ) : MoveFinding
}

/**
 * The BLOCKS-across-ancestry rule, stated once for both writers of the hierarchy: `deps_write` judges NEW edges over the
 * stored hierarchy ([DependencyCommandService]), a reparent judges a NEW ancestry over the stored edges ([forMove]). Both
 * share the walk over stored BLOCKS edges and child-to-parent hops, the direct ancestor/descendant predicate and the cycle
 * text. Reads only, inside the caller's unit.
 */
class BlocksAncestryCheck(
    private val stores: DependencyStoreProvider
) {
    /**
     * The first reason a move of [movedId] under new ancestors [newAncestors] (the new parent and its ancestors) must be
     * refused, or null. The direct check covers every new ancestor, one the item keeps included: a stored edge between the
     * moved subtree and such an ancestor is refused whatever its direction. The walk starts only at the ancestors the move
     * gains: a chain from an ancestor the item keeps is not created by the move, and every current ancestor of the item is
     * never entered, so a pre-existing hierarchy loop is not reported. The walk stops at the first item of the moved
     * subtree (their pre-move ancestry is what the move changes). RELATES_TO edges are not judged.
     */
    suspend fun forMove(
        movedId: UUID,
        newAncestors: Set<UUID>
    ): MoveFinding? {
        val items = stores.workItemRepository()
        val moved = items.descendantIds(movedId) + movedId
        val edges =
            stores
                .dependencyRepository()
                .findByItemIds(moved)
                .values
                .flatten()
                .map { it.normalized() }
        ancestorDescendantPair(edges) { if (it in moved) newAncestors else emptySet() }
            ?.let { return MoveFinding.AncestorEdge(it.ancestor, it.descendant) }

        val kept = items.findAncestorChains(setOf(movedId))[movedId].orEmpty().mapTo(HashSet()) { it.id }
        val walked = walk(starts = newAncestors - kept, exclude = newAncestors + kept, stopAt = moved)
        walked.truncated?.let { return MoveFinding.UnreadableChain(it.itemId, it.reason) }
        val hit = walked.hit ?: return null

        val path = ArrayList<UUID>()
        var cursor: UUID? = hit.from
        while (cursor != null) {
            path += cursor
            cursor = walked.cameFrom[cursor]
        }
        path.reverse()
        path += hit.to
        path += path.first()
        val text = cycleText(path) { a, b -> b in walked.ancestors[a].orEmpty() || a in moved }
        return MoveFinding.WaitCycle(hit.to, text)
    }

    /**
     * The walk over stored BLOCKS edges (blocker to blocked) from [starts], where an item also reaches its ancestors (an
     * ancestor's completion waits on it), one batch of ancestor chains and edges per level, in insertion order. [exclude]
     * ids are never entered from an edge or a hop (a start in [exclude] is still expanded); a reached id in [stopAt] ends the walk at once as the [Walked.hit], and is not expanded. A
     * chain truncated by a `parent_id` cycle or a missing row fails closed as [Walked.truncated]. With both sets empty the
     * walk reads every row reachable downstream. [treeAncestry] adds ancestors of items not stored yet (a work tree).
     */
    internal suspend fun walk(
        starts: Set<UUID>,
        treeAncestry: Map<UUID, Set<UUID>> = emptyMap(),
        exclude: Set<UUID> = emptySet(),
        stopAt: Set<UUID> = emptySet()
    ): Walked {
        val depRepo = stores.dependencyRepository()
        val itemRepo = stores.workItemRepository()
        val seen = HashSet(exclude)
        val rows = LinkedHashMap<UUID, Dependency>()
        val ancestors = HashMap<UUID, Set<UUID>>()
        val cameFrom = HashMap<UUID, UUID>()
        var frontier: Set<UUID> = starts
        while (frontier.isNotEmpty()) {
            seen += frontier
            val chains = itemRepo.findAncestorChainsDetailed(frontier)
            for ((id, chain) in chains) {
                if (chain.truncated) {
                    val reason = "its ancestor chain is truncated (${chain.truncationReason})"
                    return Walked(emptyList(), emptyMap(), emptyMap(), hit = null, truncated = Truncated(id, reason))
                }
            }
            val steps = LinkedHashMap<UUID, MutableList<UUID>>()
            for (node in frontier) {
                val above = treeAncestry[node].orEmpty() + chains[node]?.ancestors.orEmpty().map { it.id }
                ancestors[node] = above
                steps.getOrPut(node) { ArrayList() } += above
            }
            for ((node, deps) in depRepo.findByItemIds(frontier)) {
                for (dep in deps) {
                    val n = dep.normalized()
                    if (n.type != DependencyType.BLOCKS || n.fromItemId != node) continue
                    rows[dep.id] = dep
                    steps.getOrPut(node) { ArrayList() } += n.toItemId
                }
            }
            val next = LinkedHashSet<UUID>()
            for ((from, targets) in steps) {
                for (to in targets) {
                    if (to in stopAt) return Walked(rows.values.toList(), ancestors, cameFrom, Hit(from, to), null)
                    if (to !in seen) {
                        cameFrom.putIfAbsent(to, from)
                        next += to
                    }
                }
            }
            frontier = next
        }
        return Walked(rows.values.toList(), ancestors, cameFrom, hit = null, truncated = null)
    }
}

/** What [BlocksAncestryCheck.walk] read: the blocking [rows], the ancestor ids of each item expanded, and how it ended. */
internal class Walked(
    val rows: List<Dependency>,
    val ancestors: Map<UUID, Set<UUID>>,
    /** The item that first reached each item the walk entered; a start has none. */
    val cameFrom: Map<UUID, UUID>,
    /** The first `stopAt` item reached, from [Hit.from], or null. */
    val hit: Hit?,
    val truncated: Truncated?
)

internal data class Hit(
    val from: UUID,
    val to: UUID
)

/** An ancestor chain that could not be read: [itemId] and the [reason] text, ready to follow a caller's own prefix. */
internal data class Truncated(
    val itemId: UUID,
    val reason: String
)

/** The first BLOCKS [edge] whose ends are [ancestor] and its own [descendant]. */
internal class AncestorDescendantPair(
    val ancestor: UUID,
    val descendant: UUID,
    val edge: Dependency
)

/**
 * The first BLOCKS edge of [edges] (storage form: an IS_BLOCKED_BY input is already a BLOCKS edge) whose ends are an item
 * and its own ancestor or descendant, either direction, or null. [ancestorsOf] gives an item's ancestor ids. RELATES_TO
 * edges are skipped.
 */
internal fun ancestorDescendantPair(
    edges: List<Dependency>,
    ancestorsOf: (UUID) -> Set<UUID>
): AncestorDescendantPair? {
    for (dep in edges) {
        if (dep.type != DependencyType.BLOCKS) continue
        when {
            dep.fromItemId in ancestorsOf(dep.toItemId) -> return AncestorDescendantPair(dep.fromItemId, dep.toItemId, dep)
            dep.toItemId in ancestorsOf(dep.fromItemId) -> return AncestorDescendantPair(dep.toItemId, dep.fromItemId, dep)
        }
    }
    return null
}

/**
 * The text of a closed wait cycle: [path] joined with `->`, each hop from an item to one of its ancestors ([isHop]) marked
 * `-(child -> parent)->`, since that step is the completion rule, not a dependency.
 */
internal fun cycleText(
    path: List<UUID>,
    isHop: (UUID, UUID) -> Boolean
): String =
    path.zipWithNext().joinToString(" ", prefix = "${path.first()}") { (from, to) ->
        if (isHop(from, to)) "-(child -> parent)-> $to" else "-> $to"
    }
