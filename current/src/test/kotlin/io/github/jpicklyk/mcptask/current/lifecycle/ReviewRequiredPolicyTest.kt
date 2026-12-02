package io.github.jpicklyk.mcptask.current.lifecycle

import io.github.jpicklyk.mcptask.current.lifecycle.internal.domain.GatePredicate
import io.github.jpicklyk.mcptask.current.lifecycle.internal.domain.SeatFacts
import io.github.jpicklyk.mcptask.current.lifecycle.internal.domain.TransitionTable
import io.github.jpicklyk.mcptask.current.model.claim.ActorClaim
import io.github.jpicklyk.mcptask.current.model.claim.ActorKind
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.item.LifecycleMode
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.Role.BLOCKED
import io.github.jpicklyk.mcptask.current.model.item.Role.QUEUE
import io.github.jpicklyk.mcptask.current.model.item.Role.REVIEW
import io.github.jpicklyk.mcptask.current.model.item.Role.TERMINAL
import io.github.jpicklyk.mcptask.current.model.item.Role.WORK
import io.github.jpicklyk.mcptask.current.model.item.Trigger
import io.github.jpicklyk.mcptask.current.model.item.Trigger.User
import io.github.jpicklyk.mcptask.current.model.note.Note
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.schema.IndependenceConstraint
import io.github.jpicklyk.mcptask.current.model.schema.IndependenceMode
import io.github.jpicklyk.mcptask.current.model.schema.IndependencePolicy
import io.github.jpicklyk.mcptask.current.model.schema.IndependenceViolation
import io.github.jpicklyk.mcptask.current.model.schema.SchemaFacts
import io.github.jpicklyk.mcptask.current.model.schema.SeatCaller
import io.github.jpicklyk.mcptask.current.model.schema.SeatDefinition
import io.github.jpicklyk.mcptask.current.model.schema.WorkItemSchema
import java.util.UUID
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

/**
 * Decision record 0025, "The phase holds the review", at the policy: the table, the note scope of a cascade into review,
 * and the seat equivalent of that cascade.
 */
class ReviewRequiredPolicyTest {
    private val policy = TransitionPolicy()
    private val id = UUID.fromString("00000000-0000-0000-0000-000000000025")

    private val noReview = SchemaFacts(false, LifecycleMode.AUTO)
    private val review = SchemaFacts(true, LifecycleMode.AUTO)
    private val notes = listOf(RequiredNote("q", QUEUE), RequiredNote("w", WORK), RequiredNote("r", REVIEW))

    private fun snap(
        role: Role,
        schema: SchemaFacts,
        filled: Set<String> = emptySet(),
        children: ChildFacts = ChildFacts(1, 1)
    ) = TransitionSnapshot(item = ItemFacts(id, role), schema = schema, requiredNotes = notes, filledKeys = filled, children = children)

    @Test
    fun `complete leaves the allowed triggers of queue and work under a review phase, and only there`() {
        for (lifecycle in listOf(LifecycleMode.AUTO, LifecycleMode.MANUAL, LifecycleMode.PERMANENT)) {
            val facts = SchemaFacts(true, lifecycle)
            assertEquals(
                listOf(User.START, User.BLOCK, User.HOLD, User.CANCEL),
                TransitionTable.allowedUserTriggers(QUEUE, facts, null),
                "$lifecycle"
            )
            assertEquals(
                listOf(User.START, User.BLOCK, User.HOLD, User.CANCEL),
                TransitionTable.allowedUserTriggers(WORK, facts, null),
                "$lifecycle"
            )
            assertTrue(User.COMPLETE in TransitionTable.allowedUserTriggers(REVIEW, facts, null), "$lifecycle")
        }
        assertTrue(User.COMPLETE in TransitionTable.allowedUserTriggers(WORK, noReview, null))
        assertTrue(User.COMPLETE in TransitionTable.allowedUserTriggers(QUEUE, noReview, null))
    }

    @Test
    fun `complete from work resolves REVIEW_REQUIRED under a review phase and TERMINAL without one`() {
        val held = assertIs<TransitionTable.Resolution.Invalid>(TransitionTable.resolve(WORK, User.COMPLETE, review, null))
        assertEquals(TransitionTable.InvalidReason.REVIEW_REQUIRED, held.reason)
        assertEquals(TransitionTable.Resolution.To(TERMINAL), TransitionTable.resolve(WORK, User.COMPLETE, noReview, null))
        assertEquals(TransitionTable.Resolution.To(TERMINAL), TransitionTable.resolve(REVIEW, User.COMPLETE, review, null))
        // Any other invalid cell keeps its reason.
        val other = assertIs<TransitionTable.Resolution.Invalid>(TransitionTable.resolve(WORK, User.REOPEN, review, null))
        assertEquals(TransitionTable.InvalidReason.NOT_IN_TABLE, other.reason)
    }

    @Test
    fun `the table gate refuses the held complete with invalid_transition naming start`() {
        val r = assertIs<Decision.Reject>(policy.evaluate(snap(WORK, review, filled = setOf("q", "w", "r")), User.COMPLETE))
        assertEquals(GateId.TABLE, r.gate)
        assertEquals(ErrorCode.INVALID_TRANSITION, r.error.code)
        assertTrue("start it into review" in r.error.message, r.error.message)
        assertIs<Decision.Allow>(policy.evaluate(snap(WORK, review), User.CANCEL))
    }

    @Test
    fun `the complete cascade targets REVIEW from queue, work and blocked under a review phase`() {
        for (from in listOf(QUEUE, WORK, BLOCKED)) {
            assertEquals(
                TransitionTable.Resolution.To(REVIEW),
                TransitionTable.resolve(from, Trigger.Cascade.Complete(), review, null),
                "$from"
            )
            assertEquals(
                TransitionTable.Resolution.To(TERMINAL),
                TransitionTable.resolve(from, Trigger.Cascade.Complete(), noReview, null),
                "$from"
            )
        }
        assertEquals(TransitionTable.Resolution.To(TERMINAL), TransitionTable.resolve(REVIEW, Trigger.Cascade.Complete(), review, null))
        // Not under a manual lifecycle: cascades apply to AUTO only.
        assertEquals(
            TransitionTable.Resolution.NotApplicable,
            TransitionTable.resolve(WORK, Trigger.Cascade.Complete(), SchemaFacts(true, LifecycleMode.MANUAL), null)
        )
    }

    @Test
    fun `a cascade into review checks the current phase and work, never review notes, and an allowed one has no follow-ups`() {
        val fromWork = assertIs<Decision.Reject>(policy.evaluate(snap(WORK, review), Trigger.Cascade.Complete()))
        assertEquals(GateId.NOTE, fromWork.gate)
        assertEquals(listOf("w"), assertIs<RejectContext.Notes>(fromWork.context).missing.map { it.key })

        val fromQueue = assertIs<Decision.Reject>(policy.evaluate(snap(QUEUE, review), Trigger.Cascade.Complete()))
        assertEquals(listOf("q", "w"), assertIs<RejectContext.Notes>(fromQueue.context).missing.map { it.key })

        val allow = assertIs<Decision.Allow>(policy.evaluate(snap(WORK, review, filled = setOf("w")), Trigger.Cascade.Complete()))
        assertEquals(REVIEW, allow.target)
        assertEquals(emptyList(), allow.followUps)

        // A cancel-origin chain skips the note gate, as it does into terminal.
        assertEquals(
            REVIEW,
            assertIs<Decision.Allow>(policy.evaluate(snap(WORK, review), Trigger.Cascade.Complete(cancelOrigin = true))).target
        )
        // Without a review phase the cascade still checks every phase.
        val terminal =
            assertIs<Decision.Reject>(policy.evaluate(snap(WORK, noReview, filled = setOf("q", "w")), Trigger.Cascade.Complete()))
        assertEquals(listOf("r"), assertIs<RejectContext.Notes>(terminal.context).missing.map { it.key })
    }

    @Test
    fun `a cascade into review is the seat equivalent of a start into review`() {
        val runId = UUID.fromString("00000000-0000-0000-0000-0000000000f1")
        val implementer = SeatDefinition(name = "implementer", phase = WORK, enters = true, transitions = listOf("complete"))
        val reviewer = SeatDefinition(name = "reviewer", phase = REVIEW, enters = true)

        fun facts(seat: String) = SeatFacts(true, runId, listOf(implementer, reviewer), SeatCaller(seat, runId, id, human = false))

        // Into terminal the equivalent is `complete`, which the implementer's transitions list.
        assertTrue(cascadeSeatAllowed(facts("implementer"), Trigger.Cascade.Complete(), id, TERMINAL))
        assertFalse(cascadeSeatAllowed(facts("reviewer"), Trigger.Cascade.Complete(), id, TERMINAL))
        // Into review the equivalent is `start` into review, which only the seat entering review may send.
        assertFalse(cascadeSeatAllowed(facts("implementer"), Trigger.Cascade.Complete(), id, REVIEW))
        assertTrue(cascadeSeatAllowed(facts("reviewer"), Trigger.Cascade.Complete(), id, REVIEW))
    }

    // ---------------------------------------------------------------- independence of a cascade into review

    /** q (queue, seat a), w (work, seat b, independent of a), r (review, seat c, independent of a): one actor wrote all. */
    private val indepSchema =
        WorkItemSchema(
            type = "indep-review",
            notes =
                listOf(
                    NoteSchemaEntry(key = "q", role = QUEUE, required = true, seat = "a"),
                    NoteSchemaEntry(key = "w", role = WORK, required = true, seat = "b", independentOf = listOf("a")),
                    NoteSchemaEntry(key = "r", role = REVIEW, required = true, seat = "c", independentOf = listOf("a"))
                )
        )

    private fun sameActorNotes(): List<Note> =
        listOf("q" to "queue", "w" to "work", "r" to "review").map { (key, role) ->
            Note(itemId = id, key = key, role = role, body = "filled", actorClaim = ActorClaim(id = "same", kind = ActorKind.SUBAGENT))
        }

    @Test
    fun `the independence findings of a cascade into review cover the current phase and work, never a review note`() {
        val reject = IndependencePolicy(IndependenceMode.REJECT)
        val throughWork = assertNotNull(GatePredicate.violationsThroughWork(indepSchema, QUEUE, sameActorNotes(), reject))
        assertEquals(listOf("w"), throughWork.map { it.key }.distinct(), "queue and work only: $throughWork")
        // Control: the every-phase list does carry the review note's finding.
        val all = assertNotNull(GatePredicate.violationsForComplete(indepSchema, sameActorNotes(), reject))
        assertTrue("r" in all.map { it.key }, "fixture condition: the review note has a finding: $all")
    }

    @Test
    fun `a review-phase finding never blocks a cascade from queue into review`() {
        val reviewOnly = listOf(IndependenceViolation("r", "c", IndependenceConstraint.SAME_ACTOR, "a"))
        val snapshot =
            snap(QUEUE, review, filled = setOf("q", "w")).copy(
                independence =
                    IndependenceFacts(
                        IndependenceMode.REJECT,
                        currentPhase = emptyList(),
                        allPhases = reviewOnly,
                        throughWork = emptyList()
                    )
            )
        assertEquals(REVIEW, assertIs<Decision.Allow>(policy.evaluate(snapshot, Trigger.Cascade.Complete())).target)
        // Control: a work-phase finding in the through-work list does block it.
        val workFinding = listOf(IndependenceViolation("w", "b", IndependenceConstraint.SAME_ACTOR, "a"))
        val blocked = snapshot.copy(independence = snapshot.independence!!.copy(throughWork = workFinding))
        assertEquals(GateId.NOTE, assertIs<Decision.Reject>(policy.evaluate(blocked, Trigger.Cascade.Complete())).gate)
    }
}
