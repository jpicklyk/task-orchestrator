package io.github.jpicklyk.mcptask.current.lifecycle.internal.domain

import io.github.jpicklyk.mcptask.current.lifecycle.ItemFacts
import io.github.jpicklyk.mcptask.current.lifecycle.RequiredNote
import io.github.jpicklyk.mcptask.current.lifecycle.TransitionSnapshot
import io.github.jpicklyk.mcptask.current.lifecycle.evaluateNotes
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.Trigger
import io.github.jpicklyk.mcptask.current.model.note.Note
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequest
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestAnswer
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestAnswerers
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestSeverity
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestStatus
import io.github.jpicklyk.mcptask.current.model.run.RunSeatLink
import io.github.jpicklyk.mcptask.current.model.schema.SatisfiedBy
import io.mockk.every
import io.mockk.mockk
import org.junit.jupiter.api.Test
import java.time.Instant
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The fill rule and the gate scope of a `satisfied_by` entry (decision 0012, record 0021 answer 5): which answered
 * decision counts, that a body never fills the entry, and that only a gate into terminal covers it.
 */
class AcceptanceGatePredicateTest {
    private val satisfiedBy = SatisfiedBy("acceptance", listOf("accept"), listOf("accept-on-green"))
    private val gated = NoteSchemaEntry(key = "acceptance", role = Role.WORK, required = true, satisfiedBy = satisfiedBy)
    private val plain = NoteSchemaEntry(key = "report", role = Role.WORK, required = true)
    private val answeredAt = Instant.parse("2026-01-01T12:00:00Z")
    private val claims = "Verify: ./gradlew test green\nFindings: 2 of 2 disposed"
    private val commit = listOf(RunSeatLink("commit", "abc1234"))

    private fun decision(
        option: String? = "accept",
        context: String? = claims,
        links: List<RunSeatLink> = commit,
        at: Instant = answeredAt,
        decisionClass: String = "acceptance",
        status: DecisionRequestStatus = DecisionRequestStatus.ANSWERED
    ) = DecisionRequest(
        rootId = UUID.randomUUID(),
        decisionClass = decisionClass,
        answerers = DecisionRequestAnswerers.DIRECTOR_OR_HUMAN,
        severity = DecisionRequestSeverity.NORMAL,
        status = status,
        dedupeKey = "k",
        scopeKey = "s",
        question = "Accept?",
        options = emptyList(),
        links = links,
        context = context,
        raisedById = "a",
        raisedByKind = "external",
        raisedAt = at.minusSeconds(60),
        answer =
            if (status == DecisionRequestStatus.ANSWERED) {
                DecisionRequestAnswer(
                    option = option,
                    text = if (option == null) "yes" else null,
                    answeredById = "u",
                    answeredByKind = "user",
                    answeredByProof = "none",
                    answeredAt = at
                )
            } else {
                null
            }
    )

    /** A withdrawn request that still carries a satisfying answer: the model refuses to build one, so it is a double. */
    private fun withdrawnWithAnswer(): DecisionRequest {
        val answered = decision()
        return mockk {
            every { status } returns DecisionRequestStatus.WITHDRAWN
            every { decisionClass } returns answered.decisionClass
            every { answer } returns answered.answer
            every { links } returns answered.links
            every { context } returns answered.context
        }
    }

    private fun counts(
        vararg decisions: DecisionRequest,
        leftAt: Instant? = null,
        pending: Boolean = false
    ): Boolean = decisionCounts(satisfiedBy, AcceptanceFacts(decisions.toList(), leftAt, pending))

    @Test
    fun `P1 an accept with a commit link and both claim lines counts`() {
        assertTrue(counts(decision()))
        assertTrue(counts(decision(context = "intro\n  Findings: no review phase\r\n  Verify: green")))
    }

    @Test
    fun `P1 each missing claim stops it counting`() {
        val cases =
            mapOf(
                "no link" to decision(links = emptyList()),
                "only a url link" to decision(links = listOf(RunSeatLink("url", "https://x"))),
                "blank commit ref" to decision(links = listOf(RunSeatLink("commit", "  "))),
                "no Verify" to decision(context = "Findings: 0"),
                "empty Verify" to decision(context = "Verify:   \nFindings: 0"),
                "no Findings" to decision(context = "Verify: green"),
                "lower case" to decision(context = "verify: green\nfindings: 0"),
                "mid-line" to decision(context = "we ran Verify: green\nFindings: 0"),
                "null context" to decision(context = null)
            )
        for ((name, case) in cases) assertFalse(counts(case), name)
    }

    @Test
    fun `P2 only the latest answered decision of the class counts`() {
        val sendBack = decision(option = "send-back", at = answeredAt.plusSeconds(1))
        assertFalse(counts(sendBack, decision()), "a later send-back, listed first")
        assertFalse(counts(decision(), sendBack), "a later send-back, listed last")
        assertTrue(counts(decision(at = answeredAt.plusSeconds(2)), sendBack), "a later accept")
        assertFalse(counts(decision(option = null)), "free text")
        assertFalse(counts(decision(decisionClass = "question")), "another class")
        assertFalse(counts(withdrawnWithAnswer()), "withdrawn, even holding a satisfying answer")
        assertFalse(counts(decision(), decision(option = "send-back")), "a tie with one send-back")
        assertFalse(counts(), "no decision")
    }

    @Test
    fun `P3 an answer given at or before the item left terminal does not count`() {
        assertFalse(counts(decision(), leftAt = answeredAt.plusSeconds(1)))
        assertFalse(counts(decision(), leftAt = answeredAt))
        assertTrue(counts(decision(), leftAt = answeredAt.minusSeconds(1)))
    }

    @Test
    fun `P4 only a conditional option waits for the subtree`() {
        assertFalse(counts(decision(option = "accept-on-green"), pending = true))
        assertTrue(counts(decision(option = "accept-on-green"), pending = false))
        assertTrue(counts(decision(), pending = true))
    }

    @Test
    fun `P5 a body never fills a gated key and plain keys keep the body rule`() {
        val notes =
            listOf("acceptance", "report", "off-schema").map { Note(itemId = UUID.randomUUID(), key = it, role = "work", body = "x") }

        assertEquals(
            setOf("report", "off-schema"),
            GatePredicate.filledNoteKeys(listOf(gated, plain), notes, acceptance = null)
        )
        assertEquals(
            setOf("report", "off-schema", "acceptance"),
            GatePredicate.filledNoteKeys(listOf(gated, plain), notes, AcceptanceFacts(listOf(decision()), null))
        )
        assertEquals(
            setOf("acceptance"),
            GatePredicate.filledNoteKeys(listOf(gated), emptyList(), AcceptanceFacts(listOf(decision()), null)),
            "the decision fills it without a note"
        )
    }

    @Test
    fun `P5 a gated entry is covered only by a gate into terminal, whatever its role`() {
        val queued = gated.copy(key = "q", role = Role.QUEUE)
        val entries = listOf(queued, gated, plain)

        fun covered(
            scope: NoteScope,
            target: Role?
        ) = entries.inScope(scope, Role.WORK, target, { it.satisfiedBy != null }) { it.role }.map { it.key }

        for (scope in NoteScope.entries - NoteScope.ACCEPTANCE_ONLY) {
            for (target in listOf(Role.WORK, Role.REVIEW, null)) {
                assertEquals(listOf("report"), covered(scope, target), "$scope into $target")
            }
            assertEquals(listOf("q", "acceptance", "report"), covered(scope, Role.TERMINAL), "$scope into terminal")
        }
        for (target in listOf(Role.WORK, Role.REVIEW, null)) {
            assertEquals(emptyList(), covered(NoteScope.ACCEPTANCE_ONLY, target), "acceptance only into $target")
        }
        assertEquals(listOf("q", "acceptance"), covered(NoteScope.ACCEPTANCE_ONLY, Role.TERMINAL), "only the decided entries")
    }

    @Test
    fun `P6 a cancel-origin cascade evaluates only a decided entry, and nothing without one`() {
        val trigger = Trigger.Cascade.Complete(cancelOrigin = true)

        fun evaluate(vararg required: RequiredNote) =
            evaluateNotes(
                TransitionSnapshot(item = ItemFacts(UUID.randomUUID(), Role.WORK), requiredNotes = required.toList()),
                trigger
            )

        val plainNote = RequiredNote("report", Role.WORK)
        assertNull(evaluate(plainNote), "an ungated type has no note gate")
        val evaluation = assertNotNull(evaluate(plainNote, RequiredNote("acceptance", Role.WORK, satisfiedByDecision = true)))
        assertEquals(listOf("acceptance"), evaluation.missing.map { it.key })
        assertTrue(evaluation.blocks)
        assertNull(evaluation.violations)
    }
}
