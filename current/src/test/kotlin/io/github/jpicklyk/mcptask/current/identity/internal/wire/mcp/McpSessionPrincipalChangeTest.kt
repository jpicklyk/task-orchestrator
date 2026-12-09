package io.github.jpicklyk.mcptask.current.identity.internal.wire.mcp

import io.github.jpicklyk.mcptask.current.identity.BindOutcome
import io.github.jpicklyk.mcptask.current.identity.McpSessionPrincipals
import io.github.jpicklyk.mcptask.current.platform.call.ApiCapability
import io.github.jpicklyk.mcptask.current.platform.call.Principal
import io.github.jpicklyk.mcptask.current.platform.call.PrincipalKind
import io.github.jpicklyk.mcptask.current.platform.call.ProofStatus
import io.github.jpicklyk.mcptask.current.platform.port.AccessScope
import io.github.jpicklyk.mcptask.current.test.SettableClock
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.Test
import java.time.Duration
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * A session bound to a principal keeps exactly that principal: a request that names the same audited id with a different
 * scope, capability set or kind (a re-minted token) is refused as [BindOutcome.OTHER_PRINCIPAL], leaves the binding as it
 * was and does not refresh the idle clock. The proof status and the client host may differ between requests and are not
 * part of the comparison.
 */
class McpSessionPrincipalChangeTest {
    private val ttl: Duration = Duration.ofHours(1)
    private val rootA = UUID.randomUUID()
    private val rootB = UUID.randomUUID()

    private fun principal(
        id: String = "alice",
        kind: PrincipalKind = PrincipalKind.AGENT,
        proofStatus: ProofStatus = ProofStatus.ISSUED,
        scope: AccessScope = AccessScope.principal(setOf(rootA, rootB), emptySet()),
        capabilities: Set<ApiCapability> = setOf(ApiCapability.READ, ApiCapability.WRITE_ITEMS),
        host: String? = null
    ) = Principal(id, kind, proofStatus, scope, capabilities, host)

    private fun store(
        fake: FakeSdkSessions,
        clock: SettableClock = SettableClock()
    ) = McpSessionPrincipals(redactNoteAttribution = true, sdkSessions = fake, clock = clock, idleTtl = ttl, maxSessions = 8)

    private fun assertRefusedAndUnchanged(changed: Principal) {
        runBlocking {
            val sessions = store(fakeSdkSessions("s1"))
            val original = principal()
            assertEquals(BindOutcome.BOUND, sessions.bind("s1", original))
            assertEquals(BindOutcome.OTHER_PRINCIPAL, sessions.bind("s1", changed))
            assertEquals(original, sessions.principalOf("s1"), "the first binding is kept as it was")
            val access = sessions.access("s1")
            assertEquals(original.capabilities, access.capabilities)
            assertEquals(original.scope, access.scope)
            assertEquals(1, sessions.size)
        }
    }

    @Test
    fun `a re-minted token with a narrower scope on a bound session is refused and the binding keeps its scope`() {
        assertRefusedAndUnchanged(principal(scope = AccessScope.principal(setOf(rootA), emptySet())))
    }

    @Test
    fun `a re-minted token with fewer capabilities on a bound session is refused and the binding keeps its capabilities`() {
        assertRefusedAndUnchanged(principal(capabilities = setOf(ApiCapability.READ)))
    }

    @Test
    fun `a re-minted token of another kind on a bound session is refused`() {
        assertRefusedAndUnchanged(principal(kind = PrincipalKind.SERVICE))
    }

    @Test
    fun `a re-minted token with a wider scope or more capabilities is refused too, any difference is a different principal`() {
        assertRefusedAndUnchanged(principal(scope = AccessScope.unrestricted()))
        assertRefusedAndUnchanged(principal(capabilities = setOf(ApiCapability.READ, ApiCapability.WRITE_ITEMS, ApiCapability.WRITE_NOTES)))
    }

    @Test
    fun `a refused changed principal does not refresh the idle clock, so the session still expires on schedule`() {
        runBlocking {
            val fake = fakeSdkSessions("s1", "s2")
            val clock = SettableClock()
            val sessions = store(fake, clock)
            assertEquals(BindOutcome.BOUND, sessions.bind("s1", principal()))
            clock.advance(ttl.minusMillis(1))
            assertEquals(BindOutcome.OTHER_PRINCIPAL, sessions.bind("s1", principal(capabilities = setOf(ApiCapability.READ))))
            clock.advance(Duration.ofMillis(1))
            assertEquals(BindOutcome.BOUND, sessions.bind("s2", principal("bob")))
            assertNull(sessions.principalOf("s1"), "idle for idleTtl since its last accepted request, so it is evicted")
            assertEquals(listOf("s1"), fake.ended.toList())
        }
    }

    @Test
    fun `the same principal still binds and refreshes the idle clock, whatever its proof status or client host`() {
        runBlocking {
            val fake = fakeSdkSessions("s1", "s2")
            val clock = SettableClock()
            val sessions = store(fake, clock)
            assertEquals(BindOutcome.BOUND, sessions.bind("s1", principal(proofStatus = ProofStatus.VERIFIED, host = "client-a")))
            clock.advance(ttl.minusMillis(1))
            assertEquals(
                BindOutcome.BOUND,
                sessions.bind("s1", principal(proofStatus = ProofStatus.VERIFIED_STALE, host = "client-b")),
                "a key-set refresh flapping VERIFIED to VERIFIED_STALE is legitimate"
            )
            assertEquals(BindOutcome.BOUND, sessions.bind("s1", principal(proofStatus = ProofStatus.VERIFIED, host = "client-a")))
            clock.advance(ttl.minusMillis(1))
            assertEquals(BindOutcome.BOUND, sessions.bind("s2", principal("bob")))
            assertNotNull(sessions.principalOf("s1"), "the accepted requests refreshed the idle clock")
            assertTrue(fake.ended.isEmpty())
        }
    }
}
