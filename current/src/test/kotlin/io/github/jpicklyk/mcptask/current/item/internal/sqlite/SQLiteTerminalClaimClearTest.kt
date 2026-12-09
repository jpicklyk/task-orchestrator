package io.github.jpicklyk.mcptask.current.item.internal.sqlite

import io.github.jpicklyk.mcptask.current.lifecycle.AdvanceOutcome
import io.github.jpicklyk.mcptask.current.lifecycle.AdvanceService
import io.github.jpicklyk.mcptask.current.model.claim.ActorClaim
import io.github.jpicklyk.mcptask.current.model.claim.ActorKind
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.model.proof.VerificationResult
import io.github.jpicklyk.mcptask.current.model.proof.VerificationStatus
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import io.github.jpicklyk.mcptask.current.test.testAdvanceService
import io.github.jpicklyk.mcptask.current.test.testClaimService
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.extension.RegisterExtension
import java.time.Instant
import java.time.temporal.ChronoUnit
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull

/**
 * Bug `3785f37a`, S12 (integration, SQLite): the terminal claim-clear performed inside
 * [AdvanceService.advance] / AdvanceService's apply step
 * must actually survive the round trip through [io.github.jpicklyk.mcptask.current.item.WorkItemRepository.update]
 * — a plain in-memory mock cannot prove that;
 * only a real persisted `update()` + re-fetch can. Uses real SQLite-backed
 * repositories (SqliteTestDatabase) (not mocks), which is why this lives in the repository test package rather than
 * alongside the service-level tests.
 *
 * EXISTING-SURFACE: no new production signature; a narrowest revert of the
 * AdvanceService apply step's claim-clear change alone turns these tests red.
 *
 * Oracles: O1 (`api-reference.md:1727`, terminal items cannot be claimed) and O3 (`reopen`
 * TERMINAL->QUEUE) from the frozen test-plan.
 */
class SQLiteTerminalClaimClearTest {
    @RegisterExtension
    @JvmField
    val sqliteDb = SqliteTestDatabase.perMethod()

    private val repositoryProvider get() = sqliteDb.repositoryProvider()

    private fun advanceService(): AdvanceService =
        testAdvanceService(
            workItemRepository = repositoryProvider.workItemRepository(),
            dependencyRepository = repositoryProvider.dependencyRepository(),
            noteRepository = repositoryProvider.noteRepository(),
            schemaResolver = { null },
            unitOfWork = sqliteDb.unitOfWork(),
            claimService = testClaimService(repositoryProvider.workItemRepository(), null, sqliteDb.unitOfWork())
        )

    /** Persists a WORK-role item already claimed by [claimedBy], via `create()`. */
    private suspend fun createClaimedItem(
        claimedBy: String,
        role: Role = Role.WORK
    ): WorkItem {
        val now = Instant.now().truncatedTo(ChronoUnit.MILLIS)
        val result =
            repositoryProvider.workItemRepository().create(
                WorkItem(
                    title = "Claimed persisted item",
                    role = role,
                    depth = 0,
                    claimedBy = claimedBy,
                    claimedAt = now,
                    claimExpiresAt = now.plusSeconds(900),
                    originalClaimedAt = now,
                ),
            )
        return result
    }

    @Test
    fun `S12 re-reading after a terminal advance shows all four claim columns null`(): Unit =
        runBlocking {
            val item = createClaimedItem(claimedBy = "agent-persisted")
            // enforceOwnership = true's ownership pre-check requires an actorClaim matching
            // claimedBy for a live claim — ownership success is a precondition here, not what
            // this scenario is proving.
            val actor = ActorClaim(id = "agent-persisted", kind = ActorKind.SUBAGENT)
            val verification = VerificationResult(status = VerificationStatus.UNCHECKED, verifier = "noop")

            val outcome =
                advanceService().advance(item, "complete", null, actor, verification)
            val success = assertIs<AdvanceOutcome.Success>(outcome)
            assertEquals(Role.TERMINAL, success.result.newRole)

            // The proof this file exists for: re-fetch from the DB, not the in-memory result —
            // confirms the clear was actually written by update(), not merely present on the
            // in-process return value.
            val reFetched = repositoryProvider.workItemRepository().getById(item.id)
            val persisted = reFetched
            assertNull(persisted!!.claimedBy, "claimedBy must be null on the re-fetched row")
            assertNull(persisted.claimedAt, "claimedAt must be null on the re-fetched row")
            assertNull(persisted.claimExpiresAt, "claimExpiresAt must be null on the re-fetched row")
            assertNull(persisted.originalClaimedAt, "originalClaimedAt must be null on the re-fetched row")
        }

    @Test
    fun `non-terminal transitions of a claimed item keep all four claim columns`(): Unit =
        runBlocking {
            val item = createClaimedItem(claimedBy = "agent-keeper", role = Role.QUEUE)
            val holder = ActorClaim(id = "agent-keeper", kind = ActorKind.SUBAGENT)
            val verification = VerificationResult(status = VerificationStatus.UNCHECKED, verifier = "noop")
            val repo = repositoryProvider.workItemRepository()
            val original = repo.getById(item.id)!!
            assertNotNull(original.claimedBy)

            for (trigger in listOf("start", "block", "resume")) {
                val current = repo.getById(item.id)!!
                assertIs<AdvanceOutcome.Success>(advanceService().advance(current, trigger, null, holder, verification), trigger)

                val persisted = repo.getById(item.id)!!
                assertEquals(original.claimedBy, persisted.claimedBy, "$trigger: claimedBy")
                assertEquals(original.claimedAt, persisted.claimedAt, "$trigger: claimedAt")
                assertEquals(original.claimExpiresAt, persisted.claimExpiresAt, "$trigger: claimExpiresAt")
                assertEquals(original.originalClaimedAt, persisted.originalClaimedAt, "$trigger: originalClaimedAt")
            }
        }

    /**
     * Ordering probe (test-plan §6): the previousRole == TERMINAL clause must also survive
     * persistence for a legacy terminal-and-still-claimed row, symmetric with the primary S12
     * case above. Confirms `reopen` does not merely null the fields on the transient result but
     * commits the clear to the same row a subsequent `getById` reads back.
     */
    @Test
    fun `reopen on a legacy claimed-terminal row persists the clear before the item is re-fetched`(): Unit =
        runBlocking {
            val item = createClaimedItem(claimedBy = "agent-legacy", role = Role.TERMINAL)
            assertNotNull(item.claimedBy, "fixture must model a pre-fix terminal-and-claimed row")

            // Ownership is always enforced, so the reopen is made as the claim's holder: ownership is
            // orthogonal to the previousRole == TERMINAL clause here.
            val holder = ActorClaim(id = "agent-legacy", kind = ActorKind.EXTERNAL)
            val outcome =
                advanceService().advance(item, "reopen", null, holder, null)
            val success = assertIs<AdvanceOutcome.Success>(outcome)
            assertEquals(Role.QUEUE, success.result.newRole)

            val reFetched = repositoryProvider.workItemRepository().getById(item.id)
            val persisted = reFetched
            assertNull(persisted!!.claimedBy)
            assertNull(persisted.claimedAt)
            assertNull(persisted.claimExpiresAt)
            assertNull(persisted.originalClaimedAt)
        }
}
