package io.github.jpicklyk.mcptask.current.lifecycle.internal.domain

import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequest
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestStatus
import io.github.jpicklyk.mcptask.current.model.schema.SatisfiedBy
import java.time.Instant

/**
 * What decides whether a `satisfied_by` note entry of one item is filled (decision 0012), read only for an evaluation
 * that reaches terminal. [pendingInSubtree] is true when it was not read, so a conditional option fails closed.
 *
 * @property answered the item's answered decisions of the classes the schema's gated entries name.
 * @property lastLeftTerminalAt when the item last left terminal; null when it never did.
 * @property pendingInSubtree whether any decision about the item or a descendant still waits for an answer.
 */
data class AcceptanceFacts(
    val answered: List<DecisionRequest>,
    val lastLeftTerminalAt: Instant?,
    val pendingInSubtree: Boolean = true
)

/**
 * The decision classes that satisfy a required entry of [entries]; empty for an ungated type. The one definition of
 * "gated".
 */
internal fun acceptanceClasses(entries: List<NoteSchemaEntry>): Set<String> =
    entries.filter { it.required }.mapNotNullTo(LinkedHashSet()) { it.satisfiedBy?.decisionClass }

/**
 * The latest answered requests of [decisionClass] in [decisions]: those with the newest answer time (more than one only
 * on a tie), whatever order the store returned them in. Empty when none is answered.
 */
internal fun latestAnswered(
    decisions: List<DecisionRequest>,
    decisionClass: String
): List<DecisionRequest> {
    val candidates =
        decisions.filter {
            it.decisionClass == decisionClass && it.status == DecisionRequestStatus.ANSWERED && it.answer != null
        }
    val newest = candidates.mapNotNull { it.answer?.answeredAt }.maxOrNull() ?: return emptyList()
    return candidates.filter { it.answer?.answeredAt == newest }
}

/**
 * Whether the latest answer of [satisfiedBy]'s class fills its entry. Every latest answer (all of them on a tie) must
 * carry a satisfying option (a conditional one only with nothing pending in the subtree; free text never does), be given
 * after the item last left terminal, and have its claims on the raised request: a `commit` link and the `Verify:` and
 * `Findings:` lines of its context. The claims are checked for presence only (decision 0012).
 */
internal fun decisionCounts(
    satisfiedBy: SatisfiedBy,
    facts: AcceptanceFacts
): Boolean {
    val latest = latestAnswered(facts.answered, satisfiedBy.decisionClass)
    return latest.isNotEmpty() && latest.all { counts(it, satisfiedBy, facts) }
}

private fun counts(
    decision: DecisionRequest,
    satisfiedBy: SatisfiedBy,
    facts: AcceptanceFacts
): Boolean {
    val answer = decision.answer ?: return false
    val option = answer.option ?: return false
    val satisfying =
        option in satisfiedBy.options || (option in satisfiedBy.conditionalOptions && !facts.pendingInSubtree)
    val leftAt = facts.lastLeftTerminalAt
    return satisfying && (leftAt == null || answer.answeredAt.isAfter(leftAt)) && carriesClaims(decision)
}

private fun carriesClaims(decision: DecisionRequest): Boolean {
    if (decision.links.none { it.kind == COMMIT_LINK && it.ref.isNotBlank() }) return false
    val lines =
        decision.context
            .orEmpty()
            .split('\n')
            .map { it.trim() }
    return CLAIM_PREFIXES.all { prefix -> lines.any { it.startsWith(prefix) && it.removePrefix(prefix).isNotBlank() } }
}

private const val COMMIT_LINK = "commit"

private val CLAIM_PREFIXES = listOf("Verify:", "Findings:")
