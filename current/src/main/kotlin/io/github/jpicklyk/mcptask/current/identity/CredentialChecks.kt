package io.github.jpicklyk.mcptask.current.identity

import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode

/**
 * The [CredentialResolver] of [authConfig]: bearer mode resolves against [tokenEntries] only, JWKS mode through
 * [jwksVerifier] only (null when that verifier is missing, so every JWT fails closed). Null for the modes that
 * resolve no credential.
 */
internal fun credentialResolverFor(
    authConfig: ApiAuthConfig,
    tokenEntries: Map<HashBytes, BearerTokenStore.TokenEntry>,
    jwksVerifier: JwksApiVerifier?,
    nonRootAnchors: suspend (Set<java.util.UUID>) -> Set<java.util.UUID>,
    clock: () -> java.time.Instant
): CredentialResolver? =
    when (authConfig) {
        is ApiAuthConfig.Bearer -> CredentialResolver(tokenEntries, null, nonRootAnchors, clock)
        is ApiAuthConfig.Jwks -> jwksVerifier?.let { CredentialResolver(emptyMap(), it, nonRootAnchors, clock) }
        // The SSE route resolves in Disabled mode too (tests wire it without the REST plugin); it then accepts
        // whichever source is configured, exactly as before the resolver existed.
        is ApiAuthConfig.Disabled -> CredentialResolver(tokenEntries, jwksVerifier, nonRootAnchors, clock)
        is ApiAuthConfig.Unauthenticated -> null
    }

/**
 * The `unauthenticated` error (401) of a rejected credential. The RFC 6750 `WWW-Authenticate` challenge the caller sets
 * next to it keeps its `error=` attribute; the body is the 4.0 error envelope.
 */
internal fun unauthenticated(message: String): DomainError = DomainError(ErrorCode.UNAUTHENTICATED, message)
