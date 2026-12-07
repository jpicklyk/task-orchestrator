package io.github.jpicklyk.mcptask.current.identity

import io.github.jpicklyk.mcptask.current.identity.internal.wire.ApiAuthConfigLoader
import io.github.jpicklyk.mcptask.current.identity.internal.wire.jwt.DefaultJwksKeySetProvider
import io.github.jpicklyk.mcptask.current.identity.internal.wire.jwt.toKeySource
import io.github.jpicklyk.mcptask.current.identity.internal.wire.mcp.mcpBearerAuth
import io.github.jpicklyk.mcptask.current.identity.internal.wire.rest.apiBearerAuth
import io.github.jpicklyk.mcptask.current.platform.rest.AppContribution
import io.github.jpicklyk.mcptask.current.platform.rest.RouteContribution
import java.nio.file.Path
import java.util.UUID

/** The identity slice's contributions to the server: the API auth settings, the verifier and the two auth plugins. */
object IdentityTools {
    /** The REST API authentication settings read through [envResolver]; throws `IllegalArgumentException` on a bad value. */
    fun loadApiAuthConfig(envResolver: (String) -> String?): ApiAuthConfig = ApiAuthConfigLoader(envResolver).load()

    /**
     * The REST JWT verifier of [config], resolving a `jwks_path` against [configBaseDir]. The caller closes it
     * ([JwksApiVerifier.close]) at shutdown.
     */
    fun jwksVerifier(
        config: ApiAuthConfig.Jwks,
        configBaseDir: Path
    ): JwksApiVerifier = JwksApiVerifier(config, DefaultJwksKeySetProvider(config.toKeySource(), configBaseDir))

    /** The route-scoped `/mcp` authentication; [directorPath] is the one path a director-profile credential may use. */
    fun mcpAuth(
        mode: McpAuthMode,
        sessions: McpSessionPrincipals,
        directorPath: String
    ): RouteContribution = mcpBearerAuth(mode, sessions, directorPath)

    /**
     * The application-level `/api/v1` authentication. [delegatedPrefixes] are authenticated by another plugin;
     * [extraPublicPaths] are added to the default public paths.
     */
    fun apiAuth(
        authConfig: ApiAuthConfig,
        tokenEntries: Map<HashBytes, BearerTokenStore.TokenEntry>,
        jwksVerifier: JwksApiVerifier?,
        nonRootAnchors: suspend (Set<UUID>) -> Set<UUID>,
        delegatedPrefixes: Set<String>,
        extraPublicPaths: Set<String>
    ): AppContribution = apiBearerAuth(authConfig, tokenEntries, jwksVerifier, nonRootAnchors, delegatedPrefixes, extraPublicPaths)
}
