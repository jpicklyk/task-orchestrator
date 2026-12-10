package io.github.jpicklyk.mcptask.current.server.mcp

import io.github.jpicklyk.mcptask.current.config.internal.app.PerRootConfigService
import io.github.jpicklyk.mcptask.current.identity.ApiAuthConfig
import io.github.jpicklyk.mcptask.current.identity.BearerTokenStore
import io.github.jpicklyk.mcptask.current.identity.HashBytes
import io.github.jpicklyk.mcptask.current.identity.McpAuthMode
import io.github.jpicklyk.mcptask.current.identity.McpAuthResolution
import io.github.jpicklyk.mcptask.current.platform.call.ApiCapability
import io.github.jpicklyk.mcptask.current.platform.call.Principal
import io.github.jpicklyk.mcptask.current.platform.call.PrincipalKind
import io.github.jpicklyk.mcptask.current.platform.call.ProofStatus
import io.github.jpicklyk.mcptask.current.platform.port.AccessScope
import io.github.jpicklyk.mcptask.current.platform.settings.AppConfig
import io.github.jpicklyk.mcptask.current.platform.settings.McpTransport
import io.github.jpicklyk.mcptask.current.server.ToolExecutionContext
import io.github.jpicklyk.mcptask.current.server.installMcpStreamableHttp
import io.github.jpicklyk.mcptask.current.server.installRestApiRoutes
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.isSuccess
import io.ktor.server.application.ApplicationCallPipeline
import io.ktor.server.application.call
import io.ktor.server.request.path
import io.ktor.server.testing.testApplication
import io.modelcontextprotocol.kotlin.sdk.server.Server
import io.modelcontextprotocol.kotlin.sdk.server.ServerOptions
import io.modelcontextprotocol.kotlin.sdk.types.Implementation
import io.modelcontextprotocol.kotlin.sdk.types.ServerCapabilities
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNotEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.extension.RegisterExtension
import java.security.MessageDigest
import java.time.Instant
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.assertIs

/**
 * Dot-segment paths under the public prefix (`/.well-known/`) or the delegated prefix (`/mcp`) must not bypass the
 * authentication `/api/v1` and `/mcp` require. Wired through the production functions ([installMcpStreamableHttp] +
 * [installRestApiRoutes]) in bearer mode, so the application-level `ApiBearerAuth` and the route-scoped `McpBearerAuth` both run.
 * The control pairs each refusal with a 200 for the same protected target under a valid token, so a server that refuses
 * everything fails the pair.
 */
class AuthDotSegmentFullWiringTest {
    @RegisterExtension
    val db = SqliteTestDatabase.perMethod()

    private val token = "dot-segment-full-wiring-token"

    private val escapes =
        listOf(
            "/.well-known/../api/v1/resources/leases",
            "/.well-known/%2e%2e/api/v1/resources/leases",
            "/.well-known/%2E%2E/api/v1/resources/leases",
            "/.well-known/.%2e/api/v1/resources/leases",
            "/.well-known/..%2fapi/v1/resources/leases",
            "/mcp/../api/v1/resources/leases",
            "/mcp/%2e%2e/api/v1/resources/leases",
            "/mcp/%2E%2E/api/v1/resources/leases",
            "/mcp/..%2fapi/v1/resources/leases",
            "/.well-known/../mcp",
            "/.well-known/%2e%2e/mcp",
            "/mcp/../mcp",
            "/mcp/%2e%2e/mcp",
        )

    private fun sha256(s: String): ByteArray = MessageDigest.getInstance("SHA-256").digest(s.toByteArray(Charsets.UTF_8))

    private fun emptyServer(): Server =
        Server(
            serverInfo = Implementation(name = "dot-segment-test", version = "1.0.0"),
            options = ServerOptions(capabilities = ServerCapabilities(tools = ServerCapabilities.Tools(listChanged = true))),
        )

    @Test
    fun `dot-segment paths never reach a protected route without a credential`(): Unit =
        testApplication {
            val principal =
                Principal(
                    id = "test",
                    scope = AccessScope.principal(rootIds = null, tagsInclude = emptySet()),
                    capabilities = setOf(ApiCapability.READ),
                    kind = PrincipalKind.SERVICE,
                    proofStatus = ProofStatus.ISSUED,
                )
            val key = HashBytes(sha256(token))
            val entries = mapOf(key to BearerTokenStore.TokenEntry(principal, expiresAt = null))
            val apiConfig = ApiAuthConfig.Bearer(tokens = entries)
            val provider = db.repositoryProvider()
            val mcpAuth =
                assertIs<McpAuthResolution.Resolved>(
                    McpAuthMode.resolve(McpTransport.HTTP, apiConfig, entries, null, { emptySet() }, { Instant.now() }, false)
                ).mode
            val seenPaths = CopyOnWriteArrayList<String>()
            application {
                // Records the path the server received, so the test cannot pass because something normalised the dots away.
                intercept(ApplicationCallPipeline.Setup) { seenPaths += call.request.path() }
                installMcpStreamableHttp(emptyServer(), appConfig = AppConfig.fromEnv { null }, mcpAuth = mcpAuth)
                installRestApiRoutes(
                    apiConfig = apiConfig,
                    eventBus = null,
                    provider = provider,
                    apiTokenEntries = entries,
                    allowQueryToken = false,
                    serverName = "dot-segment-test",
                    serverVersion = "1.0.0",
                    toolContext =
                        ToolExecutionContext(
                            provider,
                            perRootConfigService = PerRootConfigService(provider.configStore()),
                            unitOfWork = db.unitOfWork()
                        ),
                    appConfig = AppConfig.fromEnv { null },
                )
            }

            val authorised = client.get("/api/v1/resources/leases") { header(HttpHeaders.Authorization, "Bearer $token") }
            assertEquals(HttpStatusCode.OK, authorised.status, "control: the protected route answers 200 under a valid token")
            val protectedBody = authorised.bodyAsText()
            assertEquals(HttpStatusCode.Unauthorized, client.get("/api/v1/resources/leases").status, "control: 401 without a token")

            for (path in escapes) {
                seenPaths.clear()
                val response = client.get(path)
                assertTrue(
                    seenPaths.any { it.contains("..") || it.contains("%2e", ignoreCase = true) },
                    "$path reached the server with its dot segments intact (else the test does not probe them), saw $seenPaths",
                )
                val status = response.status
                assertTrue(!status.isSuccess(), "$path answered $status without a credential")
                assertNotEquals(protectedBody, response.bodyAsText(), "$path returned the protected body without a credential")
            }
        }
}
