package io.github.jpicklyk.mcptask.current.identity.internal.wire.rest

import io.github.jpicklyk.mcptask.current.identity.ApiAuthConfig
import io.github.jpicklyk.mcptask.current.identity.BearerTokenStore
import io.github.jpicklyk.mcptask.current.identity.HashBytes
import io.github.jpicklyk.mcptask.current.platform.call.ApiCapability
import io.github.jpicklyk.mcptask.current.platform.call.Principal
import io.github.jpicklyk.mcptask.current.platform.call.PrincipalKind
import io.github.jpicklyk.mcptask.current.platform.call.ProofStatus
import io.github.jpicklyk.mcptask.current.platform.port.AccessScope
import io.github.jpicklyk.mcptask.current.server.rest.sha256
import io.ktor.client.request.get
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCallPipeline
import io.ktor.server.application.call
import io.ktor.server.application.install
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.request.path
import io.ktor.server.response.respondText
import io.ktor.server.routing.get
import io.ktor.server.routing.routing
import io.ktor.server.testing.testApplication
import io.modelcontextprotocol.kotlin.sdk.types.McpJson
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNotEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.util.concurrent.CopyOnWriteArrayList

/**
 * The public prefix (`/.well-known/`) and the delegated prefix (`/mcp`) of [ApiBearerAuth] are matched against the request
 * path as received. A path that starts under one of them and climbs out with dot segments (plain or percent-encoded) must
 * never reach a protected handler without a credential, whatever the transport or routing does with the dots.
 */
class PublicAndDelegatedPrefixDotSegmentTest {
    companion object {
        private const val PROBE_TOKEN = "dot-segment-probe-token"
        private const val PROTECTED_BODY = "protected-ok"

        private val ESCAPES =
            listOf(
                "/.well-known/../api/v1/other",
                "/.well-known/%2e%2e/api/v1/other",
                "/.well-known/%2E%2E/api/v1/other",
                "/.well-known/.%2e/api/v1/other",
                "/.well-known/..%2fapi/v1/other",
                "/.well-known/..;/api/v1/other",
                "/mcp/../api/v1/other",
                "/mcp/%2e%2e/api/v1/other",
                "/mcp/%2E%2E/api/v1/other",
                "/mcp/.%2e/api/v1/other",
                "/mcp/..%2fapi/v1/other",
                "/mcp/..;/api/v1/other",
                "/mcp/./../api/v1/other",
            )
    }

    private val seenPaths = CopyOnWriteArrayList<String>()

    private fun bearerConfig(): ApiAuthConfig.Bearer {
        val principal =
            Principal(
                id = "dot-segment-probe-principal",
                scope = AccessScope.principal(rootIds = null, tagsInclude = emptySet()),
                capabilities = setOf(ApiCapability.READ),
                kind = PrincipalKind.SERVICE,
                proofStatus = ProofStatus.ISSUED,
            )
        return ApiAuthConfig.Bearer(
            tokens = mapOf(HashBytes(sha256(PROBE_TOKEN)) to BearerTokenStore.TokenEntry(principal, expiresAt = null))
        )
    }

    private fun Application.wireProbeApp() {
        val config = bearerConfig()
        install(ContentNegotiation) { json(McpJson) }
        install(ApiBearerAuth) {
            authConfig = config
            tokenEntries = config.tokens
            delegatedPrefixes = setOf("/mcp")
        }
        intercept(ApplicationCallPipeline.Setup) { seenPaths += call.request.path() }
        routing {
            get("/api/v1/other") { call.respondText(PROTECTED_BODY) }
            get("/.well-known/discovery") { call.respondText("wellknown-ok") }
            get("/mcp/probe") { call.respondText("delegated-ok") }
        }
    }

    @Test
    fun `dot-segment paths under the public or delegated prefix never reach a protected handler without a credential`(): Unit =
        testApplication {
            application { wireProbeApp() }
            for (path in ESCAPES) {
                seenPaths.clear()
                val response = client.get(path)
                val body = response.bodyAsText()
                assertNotEquals(PROTECTED_BODY, body, "$path ran the protected handler without a credential (status ${response.status})")
                assertTrue(response.status != HttpStatusCode.OK, "$path answered 200 without a credential: $body")
                assertTrue(
                    seenPaths.any { it.contains("..") || it.contains("%2e", ignoreCase = true) || it.contains(".;") },
                    "$path reached the server with its dot segments intact (the test would otherwise not probe them), saw $seenPaths",
                )
            }
        }

    @Test
    fun `controls the prefixes themselves still behave as documented`(): Unit =
        testApplication {
            application { wireProbeApp() }
            assertEquals("wellknown-ok", client.get("/.well-known/discovery").bodyAsText(), "the public prefix is open")
            assertEquals("delegated-ok", client.get("/mcp/probe").bodyAsText(), "the delegated prefix is left to its own plugin")
            assertEquals(HttpStatusCode.Unauthorized, client.get("/api/v1/other").status, "a protected path is 401 without a credential")
        }
}
