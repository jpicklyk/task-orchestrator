package io.github.jpicklyk.mcptask.current.identity.internal.wire.rest

import io.github.jpicklyk.mcptask.current.event.internal.wire.ApiEventBus
import io.github.jpicklyk.mcptask.current.event.internal.wire.eventRoutes
import io.github.jpicklyk.mcptask.current.identity.ApiAuthConfig
import io.github.jpicklyk.mcptask.current.identity.BearerTokenStore
import io.github.jpicklyk.mcptask.current.identity.CredentialResolver
import io.github.jpicklyk.mcptask.current.identity.HashBytes
import io.github.jpicklyk.mcptask.current.identity.McpAuthMode
import io.github.jpicklyk.mcptask.current.identity.McpSessionPrincipals
import io.github.jpicklyk.mcptask.current.identity.internal.wire.mcp.McpBearerAuth
import io.github.jpicklyk.mcptask.current.identity.internal.wire.mcp.fakeSdkSessions
import io.github.jpicklyk.mcptask.current.platform.call.ApiCapability
import io.github.jpicklyk.mcptask.current.platform.call.Principal
import io.github.jpicklyk.mcptask.current.platform.call.PrincipalKind
import io.github.jpicklyk.mcptask.current.platform.call.ProofStatus
import io.github.jpicklyk.mcptask.current.platform.port.AccessScope
import io.github.jpicklyk.mcptask.current.server.rest.sha256
import io.github.jpicklyk.mcptask.current.test.InMemoryEventStore
import io.ktor.client.HttpClient
import io.ktor.client.request.header
import io.ktor.client.request.prepareGet
import io.ktor.client.request.preparePost
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.Application
import io.ktor.server.application.install
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.response.respondText
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import io.ktor.server.sse.SSE
import io.ktor.server.testing.testApplication
import io.modelcontextprotocol.kotlin.sdk.types.McpJson
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.api.Test
import java.time.Instant
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.seconds

/**
 * The three bearer surfaces (REST `ApiBearerAuth`, `/mcp` `McpBearerAuth`, the SSE stream of `eventRoutes`) are one
 * authentication flow: given the same token entries they must accept and refuse the same `Authorization` headers with the
 * same status, error code, message and `WWW-Authenticate` challenge, and a director-profile credential must be confined
 * to the same kind of path on each. Each surface is mounted over one shared token set and probed over HTTP.
 */
class BearerSurfaceParityTest {
    private companion object {
        const val READER = "parity-reader-token"
        const val DIRECTOR = "parity-director-token"
        const val EXPIRED = "parity-expired-token"
        const val UNKNOWN = "parity-unknown-token"

        const val REST_PATH = "/api/v1/items"
        const val REST_DIRECTOR_PATH = "/api/v1/ops/director/items_read"
        const val MCP_PATH = "/mcp"
        const val MCP_DIRECTOR_PATH = "/mcp/director"
        const val SSE_PATH = "/sse/events"
    }

    /** What a surface answered: status, the refusal's error code and message (null when admitted), the challenge. */
    private data class Reply(
        val status: HttpStatusCode,
        val code: String?,
        val message: String?,
        val challenge: String?
    )

    private fun principal(id: String) =
        Principal(
            id = id,
            scope = AccessScope.principal(rootIds = null, tagsInclude = emptySet()),
            capabilities = setOf(ApiCapability.READ),
            kind = PrincipalKind.SERVICE,
            proofStatus = ProofStatus.ISSUED
        )

    private val entries: Map<HashBytes, BearerTokenStore.TokenEntry> =
        mapOf(
            HashBytes(sha256(READER)) to BearerTokenStore.TokenEntry(principal("reader"), expiresAt = null),
            HashBytes(sha256(DIRECTOR)) to BearerTokenStore.TokenEntry(principal("director"), expiresAt = null, profile = "director"),
            HashBytes(sha256(EXPIRED)) to BearerTokenStore.TokenEntry(principal("expired"), Instant.now().minusSeconds(60))
        )

    private fun Application.wireAllSurfaces() {
        install(ContentNegotiation) { json(McpJson) }
        install(SSE)
        install(ApiBearerAuth) {
            authConfig = ApiAuthConfig.Bearer(entries)
            tokenEntries = entries
            delegatedPrefixes = setOf("/mcp")
            publicPrefixes = setOf("/sse")
        }
        routing {
            get(REST_PATH) { call.respondText("ok") }
            post(REST_DIRECTOR_PATH) { call.respondText("ok") }
            route("/mcp") {
                install(McpBearerAuth) {
                    mode = McpAuthMode.Credential(CredentialResolver(entries, null))
                    sessions = McpSessionPrincipals(redactNoteAttribution = true, sdkSessions = fakeSdkSessions())
                    directorPath = MCP_DIRECTOR_PATH
                }
                get { call.respondText("ok") }
                get("/director") { call.respondText("ok") }
            }
            route("/sse") {
                eventRoutes(ApiEventBus(source = InMemoryEventStore()), entries, redactAttribution = true)
            }
        }
    }

    private suspend fun HttpClient.probe(
        path: String,
        authorization: String?
    ): Reply =
        withTimeout(10.seconds) {
            val configure: io.ktor.client.request.HttpRequestBuilder.() -> Unit = {
                if (authorization != null) header(HttpHeaders.Authorization, authorization)
            }
            val statement =
                if (path == REST_DIRECTOR_PATH) preparePost(path, configure) else prepareGet(path, configure)
            statement.execute { response ->
                val status = response.status
                if (status == HttpStatusCode.OK) {
                    Reply(status, null, null, null)
                } else {
                    val error = Json.parseToJsonElement(response.bodyAsText()).jsonObject["error"] as? JsonObject
                    Reply(
                        status,
                        error?.get("code")?.jsonPrimitive?.contentOrNull,
                        error?.get("message")?.jsonPrimitive?.contentOrNull,
                        response.headers[HttpHeaders.WWWAuthenticate]
                    )
                }
            }
        }

    private val headers: List<Pair<String, String?>> =
        listOf(
            "a valid token" to "Bearer $READER",
            "a lower-case scheme" to "bearer $READER",
            "extra spaces before the token" to "Bearer   $READER",
            "a wrong token" to "Bearer $UNKNOWN",
            "an expired token" to "Bearer $EXPIRED",
            "a missing header" to null,
            "another scheme" to "Basic $READER",
            "a bare scheme" to "Bearer",
            "a tab separator" to "Bearer\t$READER",
            "an empty credential" to "Bearer   ",
            "a doubled scheme" to "Bearer bearer $READER"
        )

    @Test
    fun `REST, MCP and SSE answer every header the same way`(): Unit =
        testApplication {
            application { wireAllSurfaces() }
            val mismatches = mutableListOf<String>()
            for ((label, authorization) in headers) {
                val rest = client.probe(REST_PATH, authorization)
                val mcp = client.probe(MCP_PATH, authorization)
                val sse = client.probe(SSE_PATH, authorization)
                if (rest != mcp || rest != sse) mismatches += "$label: REST=$rest MCP=$mcp SSE=$sse"
            }
            assertTrue(mismatches.isEmpty(), "the surfaces disagree:\n" + mismatches.joinToString("\n"))
        }

    @Test
    fun `all three surfaces admit the valid token and refuse the others with 401`(): Unit =
        testApplication {
            application { wireAllSurfaces() }
            for (path in listOf(REST_PATH, MCP_PATH, SSE_PATH)) {
                assertEquals(HttpStatusCode.OK, client.probe(path, "Bearer $READER").status, "valid token on $path")
                for (label in listOf("a wrong token", "an expired token", "a missing header", "another scheme", "a tab separator")) {
                    val reply = client.probe(path, headers.first { it.first == label }.second)
                    assertEquals(HttpStatusCode.Unauthorized, reply.status, "$label on $path")
                    assertEquals("unauthenticated", reply.code, "$label on $path")
                }
            }
        }

    @Test
    fun `a director-profile credential is confined to the director path on REST and MCP and refused on the stream`(): Unit =
        testApplication {
            application { wireAllSurfaces() }
            val bearer = "Bearer $DIRECTOR"
            assertEquals(HttpStatusCode.OK, client.probe(REST_DIRECTOR_PATH, bearer).status, "REST director path")
            assertEquals(HttpStatusCode.OK, client.probe(MCP_DIRECTOR_PATH, bearer).status, "MCP director path")

            val refusals =
                listOf(
                    "REST non-director path" to client.probe(REST_PATH, bearer),
                    "MCP non-director path" to client.probe(MCP_PATH, bearer),
                    "SSE stream" to client.probe(SSE_PATH, bearer)
                )
            for ((where, reply) in refusals) {
                assertEquals(HttpStatusCode.Forbidden, reply.status, where)
                assertEquals("forbidden", reply.code, where)
                assertEquals(null, reply.challenge, "$where sends no challenge")
            }
            assertEquals(1, refusals.map { it.second }.toSet().size, "every surface refuses with the identical reply")
        }

    @Test
    fun `a credential without director capability is admitted on the director paths too`(): Unit =
        testApplication {
            application { wireAllSurfaces() }
            val bearer = "Bearer $READER"
            assertEquals(HttpStatusCode.OK, client.probe(REST_DIRECTOR_PATH, bearer).status)
            assertEquals(HttpStatusCode.OK, client.probe(MCP_DIRECTOR_PATH, bearer).status)
        }

    @Test
    fun `the director paths themselves refuse a bad token like the other paths`(): Unit =
        testApplication {
            application { wireAllSurfaces() }
            for ((label, authorization) in headers.filter { it.first != "a valid token" && it.first != "a lower-case scheme" }) {
                if (label == "extra spaces before the token") continue
                val rest = client.probe(REST_DIRECTOR_PATH, authorization)
                val mcp = client.probe(MCP_DIRECTOR_PATH, authorization)
                assertEquals(rest, mcp, "REST and MCP director path, $label")
            }
        }
}
