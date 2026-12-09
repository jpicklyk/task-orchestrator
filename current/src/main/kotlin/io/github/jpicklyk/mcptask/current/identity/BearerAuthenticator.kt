package io.github.jpicklyk.mcptask.current.identity

import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.ErrorDetail
import io.github.jpicklyk.mcptask.current.model.error.ForbiddenScope
import io.github.jpicklyk.mcptask.current.platform.call.Principal
import io.github.jpicklyk.mcptask.current.platform.support.ScopeGuard
import org.slf4j.Logger
import java.time.Instant

/**
 * The HTTP surface a [BearerAuthenticator] serves. It decides one thing: which request path a `profile: director`
 * credential is admitted on ([BearerAuthenticator] is the only place that decides it).
 */
internal sealed interface BearerSurface {
    /** `/api/v1`: a director credential is admitted on `POST /api/v1/ops/director/{tool}` only. */
    data object Rest : BearerSurface

    /** `/mcp`: a director credential is admitted on [directorPath] only. */
    class Mcp(
        val directorPath: String
    ) : BearerSurface

    /** The `/api/v1/events` stream: no director path; a director credential is always refused. */
    data object Sse : BearerSurface
}

/** What [BearerAuthenticator.authenticate] decided about one request. */
internal sealed interface BearerOutcome {
    /** The request is admitted as [principal] (host already applied); [expiresAt] is the credential's expiry, if any. */
    data class Authenticated(
        val principal: Principal,
        val expiresAt: Instant?
    ) : BearerOutcome

    /**
     * The request is refused with [error] (the caller answers it as the 4.0 error envelope). [challenge] is the
     * `WWW-Authenticate` header value to send with it, null when none is sent.
     */
    data class Refused(
        val error: DomainError,
        val challenge: String?
    ) : BearerOutcome
}

/**
 * The ONE bearer authentication flow of every HTTP surface (REST, `/mcp`, the SSE stream): header parsing, the
 * optional `?token=` fallback, credential lookup through [resolver] (the one bearer pipeline, `CredentialResolver`),
 * principal construction and the director-path predicate live here and nowhere else. A surface only maps a
 * [BearerOutcome] onto its response.
 *
 * Refusals: no credential -> 401 `unauthenticated`, challenge `invalid_request`; an empty credential likewise; a
 * credential that does not resolve (unknown, expired, rejected JWT, or no resolver at all) -> 401 with challenge
 * `invalid_token`; an unavailable JWKS key set -> 503 `unavailable` with no challenge; a director-profile credential
 * outside its path -> 403 `forbidden {scope: capability, required: director}` with no challenge.
 *
 * @param resolver The credential resolver; null when the configured mode has none (JWKS without a verifier), which
 *   fails every credential closed.
 */
internal class BearerAuthenticator(
    private val resolver: CredentialResolver?,
    private val surface: BearerSurface,
    private val logger: Logger
) {
    /**
     * Authenticates one request.
     *
     * @param authorization The raw `Authorization` header value, or null.
     * @param queryToken The raw `?token=` value when the surface accepts one (the SSE stream, when enabled), else null.
     *   Used only when [authorization] does not carry a `Bearer` credential; blank counts as absent.
     * @param path The decoded request path (no query string), for the director-path predicate.
     * @param withHost Applies the request's client host to the resolved principal.
     */
    suspend fun authenticate(
        authorization: String?,
        queryToken: String?,
        path: String,
        withHost: (Principal) -> Principal
    ): BearerOutcome {
        val headerToken = authorization?.let { extractBearerToken(it) }
        val token = headerToken ?: queryToken?.trim()?.takeIf { it.isNotEmpty() }
        if (token == null) return refuse(unauthenticated("Missing Authorization header."), INVALID_REQUEST)
        if (token.isEmpty()) return refuse(unauthenticated("Empty token."), INVALID_REQUEST)

        val resolved =
            when (val decision = resolver?.resolve(token) ?: TrustDecision.Unauthenticated) {
                is TrustDecision.Trusted -> decision.resolved
                is TrustDecision.Unavailable -> return BearerOutcome.Refused(keySetUnavailable(decision), null)
                is TrustDecision.Unauthenticated -> {
                    if (resolver == null) logger.error("JWKS auth mode configured but no JwksApiVerifier provided")
                    return refuse(unauthenticated("Invalid or expired token."), INVALID_TOKEN)
                }
            }
        if (resolved.profile == DIRECTOR_CREDENTIAL_PROFILE && !admitsDirector(path)) {
            logger.debug("Director-profile credential '{}' refused outside the director path", resolved.principal.id)
            return BearerOutcome.Refused(ScopeGuard.forbidden(ForbiddenScope.CAPABILITY, DIRECTOR_CREDENTIAL_PROFILE), null)
        }
        return BearerOutcome.Authenticated(withHost(resolved.principal), resolved.expiresAt)
    }

    /**
     * The one director-path predicate: whether a director-profile credential may use [path] on this surface. REST: exactly
     * `/api/v1/ops/director/<tool>` with a lowercase snake_case tool name (no trailing slash, no percent-encoding, no dot
     * segment, no other casing: the raw path is checked, so anything a router might normalize differently is refused).
     * MCP: exactly the configured director path. SSE: never.
     */
    private fun admitsDirector(path: String): Boolean =
        when (surface) {
            is BearerSurface.Rest -> REST_DIRECTOR_PATH.matches(path)
            is BearerSurface.Mcp -> path == surface.directorPath
            is BearerSurface.Sse -> false
        }

    private fun keySetUnavailable(decision: TrustDecision.Unavailable): DomainError {
        logger.warn("Credential not judged, the JWKS key set is unavailable: {}", decision.reason)
        return DomainError(
            ErrorCode.UNAVAILABLE,
            "Authentication is temporarily unavailable; retry shortly.",
            ErrorDetail.Unavailable(decision.retryAfterMs)
        )
    }

    private fun refuse(
        error: DomainError,
        errorAttribute: String
    ): BearerOutcome.Refused = BearerOutcome.Refused(error, "Bearer error=\"$errorAttribute\"")

    private companion object {
        const val INVALID_REQUEST = "invalid_request"
        const val INVALID_TOKEN = "invalid_token"
        val REST_DIRECTOR_PATH = Regex("^/api/v1/ops/director/[a-z0-9_]+$")
    }
}

/**
 * Parses an `Authorization` header value for the `Bearer` auth-scheme (RFC 7235 s.2.1,
 * RFC 6750 s.2.1): `credentials = auth-scheme [ 1*SP ( token68 / #auth-param ) ]`.
 *
 * Returns `null` unless [headerValue] starts with the case-insensitive literal `Bearer` followed
 * by at least one space (`SP`, 0x20) - this codebase treats a single literal space as satisfying
 * `1*SP`. A tab, another separator, or no separator at all (bare `"Bearer"`, or a mismatched
 * scheme like `"Basic T"`) does not match and returns `null`.
 *
 * When it matches, returns everything after that one separator, trimmed of surrounding
 * whitespace - this MAY be `""` (e.g. `"Bearer   "` -> `""`); [BearerAuthenticator] refuses that as an empty token.
 *
 * Only ONE `Bearer`/`bearer` prefix is ever stripped: `"Bearer bearer T"` returns `"bearer T"`,
 * not `"T"`. RFC 6750's `b64token` grammar has no internal whitespace, so a value containing a
 * second, un-stripped `bearer ` prefix cannot be a valid token and is rejected as `invalid_token`.
 */
private fun extractBearerToken(headerValue: String): String? {
    val schemeLength = "Bearer".length
    if (headerValue.length <= schemeLength) return null
    if (!headerValue.regionMatches(0, "Bearer", 0, schemeLength, ignoreCase = true)) return null
    if (headerValue[schemeLength] != ' ') return null
    return headerValue.substring(schemeLength + 1).trim()
}
