package io.github.jpicklyk.mcptask.current.run

import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.model.run.DecisionAnswerBasis
import io.github.jpicklyk.mcptask.current.model.run.DecisionDecidedBy
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequest
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestOption
import io.github.jpicklyk.mcptask.current.model.run.RunSeatLink
import io.github.jpicklyk.mcptask.current.parity.ParitySeeder
import io.github.jpicklyk.mcptask.current.platform.call.AnswerProvenance
import io.github.jpicklyk.mcptask.current.platform.call.PrincipalKind
import io.github.jpicklyk.mcptask.current.platform.call.ProofStatus
import io.github.jpicklyk.mcptask.current.platform.envelope.EnvelopeEncoder
import io.github.jpicklyk.mcptask.current.platform.tool.ToolProfile
import io.github.jpicklyk.mcptask.current.server.ToolServiceRegistry
import io.github.jpicklyk.mcptask.current.test.EventLogRig
import io.github.jpicklyk.mcptask.current.test.SettableClock
import io.github.jpicklyk.mcptask.current.test.callTool
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite.BaselineDataset
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.extension.RegisterExtension
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Path
import java.sql.DriverManager
import java.time.Instant
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Tests (implementer seat, item 317646b3) for an orchestrator's own answer: a decide-holding caller that sends no seat token and
 * claims `decidedBy` `orchestrator` is recorded `orchestrator`, basis `autonomy`, not relayed, within autonomy, and only when the
 * request is not routed and the class's autonomy is `answer`. Every other claim path is refused with `/decidedBy` and a fixed
 * reason, routing checked before autonomy; the who-may-answer check runs first and keeps its own code (`forbidden`).
 *
 * Oracle: the item's acceptance-criteria AC 1 and AC 2 and task-scope S1 to S8. Every refusal asserts the stored row and the
 * decision events unchanged and is paired with the same call without the claim, which succeeds.
 *
 * Forbidden-construct declaration: none.
 */
@Timeout(value = 1_800, unit = TimeUnit.SECONDS)
class DecisionOrchestratorAnswerTest {
    private val clock = SettableClock(Instant.parse("2026-10-10T12:00:00Z"))

    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod(clock = clock)

    @TempDir
    lateinit var dir: Path

    private companion object {
        const val CONFIG = """
work_item_schemas:
  test-item:
    notes: []
decision_classes:
  routine:
    answerers: director-or-human
    autonomy: answer
  guarded:
    answerers: director-or-human
    autonomy: ask
  vetted:
    answerers: human-only
"""

        /** A root that declares no decision class: every built-in resolves with its default autonomy. */
        const val NO_CLASSES = """
work_item_schemas:
  test-item:
    notes: []
"""
        const val ORCH = "api:orch"
    }

    private fun <T> Outcome<T>.ok(): T = getOrNull() ?: error("expected Outcome.Ok, got $this")

    private fun <T> Outcome<T>.err(): DomainError = (this as? Outcome.Err)?.error ?: error("expected Outcome.Err, got $this")

    private inner class Fixture(
        val rig: EventLogRig,
        val root: WorkItem,
        val item: WorkItem,
        val runA: UUID
    ) {
        val svc get() = ToolServiceRegistry(rig.ctx).get(RunToolServices::class).decisionService

        /** Raises one decision of [decisionClass] (deviation: director-or-human; question: any-actor). */
        suspend fun raise(
            decisionClass: String,
            key: String = "k1"
        ): DecisionRequest =
            svc
                .raise(
                    DecisionRaiseCommand(
                        rootId = root.id,
                        runId = null,
                        itemId = item.id,
                        decisionClass = decisionClass,
                        question = "Which one?",
                        options = listOf(DecisionRequestOption("a", "Label A"), DecisionRequestOption("b", "Label B")),
                        dedupeKey = key,
                        raisedById = ORCH,
                        raisedByKind = "service"
                    )
                ).ok()
                .decision
    }

    private suspend fun fixture(config: String = CONFIG): Fixture {
        val rig = EventLogRig.build(db.db, dir, config, clock)
        val root = rig.seed("Decision root")
        val item = rig.seed("Decision item", parent = root)
        val provider = db.db.repositoryProvider()
        val seeder = ParitySeeder(provider.workItemRepository(), provider.dependencyRepository(), provider, db.db.unitOfWork(clock))
        val runA = UUID.fromString("a0000001-0000-4000-8000-000000000001")
        seeder.run(runA, root.id, listOf(item.id), openedBy = ORCH, openedByKind = "service")
        return Fixture(rig, root, item, runA)
    }

    // ------------------------------------------------------------------ callers (the shape the tool layer builds)

    private fun caller(
        id: String,
        kind: PrincipalKind,
        proof: ProofStatus,
        director: Boolean = false,
        seat: String? = null,
        runId: UUID? = null,
        profile: String = "rest"
    ) = DecisionCaller(
        principalId = id,
        kind = kind,
        proofStatus = proof,
        director = director,
        seat = seat,
        runId = runId,
        assignmentId = null,
        provenance = AnswerProvenance(id, kind, proof, "laptop-7", "sess-77", runId, seat, profile)
    )

    private val human get() = caller("api:person-secret", PrincipalKind.HUMAN, ProofStatus.ISSUED)
    private val director get() = caller("api:svc-secret", PrincipalKind.SERVICE, ProofStatus.ISSUED, director = true, profile = "director")

    /** An agent credential with no seat token, on a profile that is not the director's, whose credential grants decide. */
    private val agent get() = caller("api:agent-secret", PrincipalKind.AGENT, ProofStatus.VERIFIED, director = true)

    /** The same agent credential without the decide capability. */
    private val agentNoDecide get() = caller("api:agent-secret", PrincipalKind.AGENT, ProofStatus.VERIFIED)

    private fun seat(f: Fixture) =
        caller(
            "api:seat-secret",
            PrincipalKind.SERVICE,
            ProofStatus.ISSUED,
            seat = "implementer",
            runId = f.runA,
            profile = "orchestration"
        )

    // ------------------------------------------------------------------ raw reads

    private fun query(
        sql: String,
        vararg args: Any?
    ): List<Map<String, Any?>> =
        DriverManager.getConnection(db.jdbcUrl).use { conn ->
            conn.prepareStatement(sql).use { ps ->
                args.forEachIndexed { i, a ->
                    when (a) {
                        null -> ps.setNull(i + 1, java.sql.Types.NULL)
                        is UUID -> ps.setBytes(i + 1, BaselineDataset.bytes(a))
                        else -> ps.setString(i + 1, a.toString())
                    }
                }
                ps.executeQuery().use { rs ->
                    val meta = rs.metaData
                    buildList {
                        while (rs.next()) {
                            add(
                                (1..meta.columnCount).associate { column ->
                                    meta.getColumnLabel(column) to rs.getObject(column).let { v -> if (v is Int) v.toLong() else v }
                                }
                            )
                        }
                    }
                }
            }
        }

    private fun row(id: UUID): Map<String, Any?> = query("SELECT * FROM decision_requests WHERE id = ?", id).single()

    private fun frozen(id: UUID): Map<String, Any?> = row(id).mapValues { (_, v) -> if (v is ByteArray) v.toList() else v }

    private fun events(type: String): List<Map<String, Any?>> = query("SELECT * FROM events WHERE type = ? ORDER BY seq", type)

    private fun decisionEventCount(): Int = query("SELECT * FROM events WHERE type LIKE 'decision.%'").size

    private fun data(event: Map<String, Any?>): JsonObject = Json.parseToJsonElement(event["data"] as String).jsonObject

    private fun JsonObject.text(key: String): String? = this[key]?.jsonPrimitive?.content

    private fun detail(error: DomainError): JsonObject = EnvelopeEncoder.detail(assertNotNull(error.detail, "the error carries a detail"))

    private fun pointers(error: DomainError): List<String> =
        detail(error).getValue("fields").jsonArray.map {
            it.jsonObject
                .getValue("field")
                .jsonPrimitive.content
        }

    private fun assertInvalid(
        error: DomainError,
        pointer: String,
        label: String
    ) {
        assertEquals(ErrorCode.INVALID_REQUEST, error.code, "$label: ${error.message}")
        assertTrue(pointer in pointers(error), "$label: expected a violation at $pointer, got ${pointers(error)}")
    }

    /** The four provenance columns of a row, in the order decided_by, basis, relayed, within_autonomy. */
    private fun provenance(id: UUID): List<Any?> =
        row(id).let { listOf(it["answer_decided_by"], it["answer_basis"], it["answer_relayed"], it["answer_within_autonomy"]) }

    private suspend fun assertRefusedThenAnswerable(
        f: Fixture,
        d: DecisionRequest,
        caller: DecisionCaller,
        reason: String,
        label: String,
        controlCaller: DecisionCaller = caller
    ) {
        val before = frozen(d.id)
        val eventsBefore = decisionEventCount()

        val error = f.svc.answer(d.id, DecisionAnswerCommand(option = "a", decidedBy = DecisionDecidedBy.ORCHESTRATOR), caller).err()

        assertInvalid(error, "/decidedBy", label)
        assertTrue(detail(error).toString().contains(reason), "$label: expected reason containing '$reason', got ${detail(error)}")
        assertEquals(before, frozen(d.id), "$label: row unchanged")
        assertEquals(eventsBefore, decisionEventCount(), "$label: no decision event")
        // control: the same call without the claim is accepted
        f.svc.answer(d.id, DecisionAnswerCommand(option = "a"), controlCaller).ok()
        assertEquals("answered", row(d.id)["status"], "$label: control answered")
    }

    @Test
    fun `S1 a decide holder claiming orchestrator on an unrouted autonomy-answer decision is recorded orchestrator on the autonomy basis`(): Unit =
        runBlocking {
            val f = fixture()
            val d = f.raise("routine")

            val result = f.svc.answer(d.id, DecisionAnswerCommand(option = "a", decidedBy = DecisionDecidedBy.ORCHESTRATOR), agent).ok()

            assertEquals(listOf<Any?>("orchestrator", "autonomy", 0L, 1L), provenance(d.id))
            val answer = assertNotNull(result.answer)
            assertEquals(DecisionDecidedBy.ORCHESTRATOR, answer.decidedBy)
            assertEquals(DecisionAnswerBasis.AUTONOMY, answer.basis)
            assertEquals(false, answer.relayed)
            assertEquals(true, answer.withinAutonomy)
            val payload = data(events("decision.answered").single())
            assertEquals("orchestrator", payload.text("decidedBy"))
            assertEquals("autonomy", payload.text("basis"))
            assertEquals("false", payload.text("relayed"))
            assertEquals("true", payload.text("withinAutonomy"))
        }

    @Test
    fun `S2 an orchestrator claim on an ask class is refused on decidedBy naming autonomy answer`(): Unit =
        runBlocking {
            val f = fixture()
            assertRefusedThenAnswerable(f, f.raise("guarded"), agent, "autonomy answer", "orchestrator on an ask class")
        }

    @Test
    fun `S3 an orchestrator claim on a decision delegated to the director is refused as routed`(): Unit =
        runBlocking {
            val f = fixture()
            val d = f.raise("routine")
            f.svc.delegate(d.id, director).ok()
            assertRefusedThenAnswerable(f, d, agent, "waits on the director", "orchestrator on a delegated decision")
        }

    @Test
    fun `S4 an orchestrator claim on a decision escalated to the user is refused as routed, before autonomy`(): Unit =
        runBlocking {
            val f = fixture()
            val d = f.raise("guarded")
            f.svc.escalate(d.id, "needs the user", director).ok()
            assertRefusedThenAnswerable(f, d, agent, "waits on the user", "orchestrator on an escalated ask decision", human)
        }

    @Test
    fun `S5 a human claiming orchestrator is refused on decidedBy`(): Unit =
        runBlocking {
            val f = fixture()
            assertRefusedThenAnswerable(f, f.raise("routine"), human, "a human answers as the user", "human claiming orchestrator")
        }

    @Test
    fun `S6 a seat claiming orchestrator on an any-actor class is refused on decidedBy`(): Unit =
        runBlocking {
            val f = fixture(NO_CLASSES)
            assertRefusedThenAnswerable(f, f.raise("question"), seat(f), "seat answer", "seat claiming orchestrator")
        }

    @Test
    fun `S7 a caller without the decide capability claiming orchestrator on an any-actor class is refused on decidedBy`(): Unit =
        runBlocking {
            val f = fixture(NO_CLASSES)
            assertRefusedThenAnswerable(f, f.raise("question"), agentNoDecide, "without the decide capability", "no-decide claiming orchestrator")
        }

    @Test
    fun `S8 an orchestrator claim on a human-only class stays forbidden and writes nothing`(): Unit =
        runBlocking {
            val f = fixture()
            val d = f.raise("vetted")
            val before = frozen(d.id)
            val eventsBefore = decisionEventCount()

            val error = f.svc.answer(d.id, DecisionAnswerCommand(option = "a", decidedBy = DecisionDecidedBy.ORCHESTRATOR), agent).err()

            assertEquals(ErrorCode.FORBIDDEN, error.code)
            assertEquals(before, frozen(d.id))
            assertEquals(eventsBefore, decisionEventCount())
            // control: the human the class admits answers it
            f.svc.answer(d.id, DecisionAnswerCommand(option = "a"), human).ok()
            assertEquals("answered", row(d.id)["status"])
        }
}
