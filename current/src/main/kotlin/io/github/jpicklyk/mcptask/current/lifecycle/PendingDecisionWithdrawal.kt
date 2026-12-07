package io.github.jpicklyk.mcptask.current.lifecycle

import io.github.jpicklyk.mcptask.current.model.error.Outcome
import java.util.UUID

/**
 * Withdraws the pending decisions of an item that the item's own `cancel` leaves without a subject (decision 0012). The
 * run slice's decision service implements it; it joins the caller's unit.
 */
fun interface PendingDecisionWithdrawal {
    /** Withdraws every open or acknowledged decision about [itemId] whose class is in [classes]; returns how many. */
    suspend fun withdrawPending(
        itemId: UUID,
        classes: Set<String>
    ): Outcome<Int>

    companion object {
        /** No decision requests exist. */
        val NONE: PendingDecisionWithdrawal = PendingDecisionWithdrawal { _, _ -> Outcome.Ok(0) }
    }
}
