package io.github.jpicklyk.mcptask.current.identity

import com.fasterxml.jackson.core.JsonFactory
import com.fasterxml.jackson.core.JsonProcessingException
import com.fasterxml.jackson.core.StreamReadFeature
import com.nimbusds.jwt.JWTClaimsSet
import io.github.jpicklyk.mcptask.current.identity.internal.app.ScopeClaimParser
import io.github.jpicklyk.mcptask.current.identity.internal.wire.jwt.FailureKind
import io.github.jpicklyk.mcptask.current.identity.internal.wire.jwt.JwksKeySetProvider
import io.github.jpicklyk.mcptask.current.identity.internal.wire.jwt.JwtPolicy
import io.github.jpicklyk.mcptask.current.identity.internal.wire.jwt.JwtVerdict
import io.github.jpicklyk.mcptask.current.identity.internal.wire.jwt.JwtVerifier
import io.github.jpicklyk.mcptask.current.identity.internal.wire.jwt.LogFloodLimiter
import io.github.jpicklyk.mcptask.current.platform.call.ApiCapability
import io.github.jpicklyk.mcptask.current.platform.call.Principal
import io.github.jpicklyk.mcptask.current.platform.call.PrincipalKind
import io.github.jpicklyk.mcptask.current.platform.call.ProofStatus
import io.github.jpicklyk.mcptask.current.platform.port.AccessScope
import io.github.jpicklyk.mcptask.current.platform.support.rethrowIfCancellation
import org.slf4j.LoggerFactory
import java.time.Clock
import java.time.Instant

/**
 * A successfully verified API JWT: the resolved [Principal] plus the token's own expiry.
 *
 * [expiresAt] is non-null by construction -- the pipeline rejects a JWT without an `exp` claim
 * before this is built -- so callers holding a long-lived connection (the SSE endpoint) always have
 * an instant to schedule an expiry check against.
 *
 * @param principal The principal resolved from the JWT's `sub` / `to_kind` / `to_scope` / `to_capabilities`.
 * @param expiresAt The JWT's `exp` claim, as a whole-second [Instant].
 */
data class VerifiedApiToken(
    val principal: Principal,
    val expiresAt: Instant,
)

/**
 * The verdict on one presented JWT: [Verified] (a principal and its expiry), [Rejected] (the token itself is
 * invalid: the credential proves nothing, answered 401), or [Unavailable] (the verifier could not decide because the
 * key set is unavailable: never fetched, or past `max_stale_seconds`; answered 503, retryable). Fail closed either way.
 */
sealed class ApiTokenVerdict {
    data class Verified(
        val token: VerifiedApiToken
    ) : ApiTokenVerdict()

    data object Rejected : ApiTokenVerdict()

    /** [reason] is the verifier's own description (never the token). */
    data class Unavailable(
        val reason: String
    ) : ApiTokenVerdict()
}

/**
 * Verifies `Authorization: Bearer <jwt>` tokens for the REST API layer through the shared
 * [JwtVerifier] pipeline under [JwtPolicy.forApi]: algorithm allowlist, `kid` key selection,
 * signature, required `exp`, `nbf`, lifetime cap, `iss`, `aud` and a required `sub`. A verified
 * token is then mapped to a [Principal] from its custom claims (`to_kind`, `to_scope.root_ids`,
 * `to_scope.tags_include`, `to_capabilities`), defaulting to read-only unrestricted scope when
 * those claims are absent.
 *
 * Kind: `to_kind` (`human`, `agent` or `service`, trimmed, case-insensitive). Absent (or null), it is
 * [PrincipalKind.SERVICE], except for a self-issued DID subject (`sub == iss` and `sub` starts with `did:`), which is
 * [PrincipalKind.AGENT]. A non-string or unknown `to_kind` rejects the token (fail-closed, like `to_scope`).
 * Proof: [ProofStatus.VERIFIED], or [ProofStatus.VERIFIED_STALE] when the verifying key set was served from the
 * stale cache.
 *
 * `exp` is REQUIRED: RFC 7519 section 4.1.4 makes it optional, but an API credential that never
 * expires cannot be revoked short of key rotation, and a non-null expiry is what lets long-lived
 * connections (SSE) run an expiry watchdog for the life of the stream.
 *
 * Fail-closed: a rejected token and an unavailable key set are distinct [ApiTokenVerdict]s, neither a principal.
 *
 * @param config The JWKS auth configuration (URL, issuer, audience, algorithms, TTL).
 * @param keyProvider The [JwksKeySetProvider] key material is fetched from.
 * @param clock Injectable clock for unit testing of expiry/nbf logic.
 */
class JwksApiVerifier(
    private val config: ApiAuthConfig.Jwks,
    private val keyProvider: JwksKeySetProvider,
    private val clock: Clock = Clock.systemUTC(),
) {
    private val logger = LoggerFactory.getLogger(JwksApiVerifier::class.java)
    private val rejectionLimiter = LogFloodLimiter()
    private val claimDefectLimiter = LogFloodLimiter()
    private val jwtVerifier = JwtVerifier(JwtPolicy.forApi(config), keyProvider, clock, logger = logger)

    /** Releases the key provider's resources. */
    fun close() = keyProvider.close()

    /**
     * Verifies [jwtString] and returns the resolved [Principal] on success, or null on any
     * failure (rejected or unavailable). Delegates to [verifyWithExpiry] and discards the expiry and the distinction.
     * Production resolves REST credentials through `CredentialResolver` only.
     */
    suspend fun verify(jwtString: String): Principal? = (verifyWithExpiry(jwtString) as? ApiTokenVerdict.Verified)?.token?.principal

    /**
     * Verifies [jwtString]: [ApiTokenVerdict.Verified] with the resolved principal and the token's `exp`;
     * [ApiTokenVerdict.Rejected] on any token defect (invalid signature, missing/past `exp`, wrong iss/aud,
     * malformed `to_scope` or `to_kind`, an unexpected verifier fault, etc.); [ApiTokenVerdict.Unavailable] when the
     * key set cannot be had (never fetched, or past `max_stale_seconds`).
     *
     * Each rejection also emits one flood-limited INFO line (see [LogFloodLimiter]) carrying only the reason
     * code, verifier kind and key-source kind, never the token, a claim value or the free-text reason; the DEBUG
     * lines keep the detail. The caller logs an unavailable key set once at WARN (it answers 503).
     */
    suspend fun verifyWithExpiry(jwtString: String): ApiTokenVerdict =
        try {
            verifyInternal(jwtString)
        } catch (e: Exception) {
            e.rethrowIfCancellation()
            logger.debug("Unexpected exception during API JWT verification: {}", e.message)
            logRejection(FailureKind.INTERNAL.wire)
            ApiTokenVerdict.Rejected
        }

    private suspend fun verifyInternal(jwtString: String): ApiTokenVerdict =
        when (val verdict = jwtVerifier.verify(jwtString)) {
            is JwtVerdict.Rejected -> {
                logger.debug("API JWT rejected ({}): {}", verdict.failureKind.wire, verdict.reason)
                logRejection(verdict.failureKind.wire)
                ApiTokenVerdict.Rejected
            }
            is JwtVerdict.Unavailable -> ApiTokenVerdict.Unavailable(verdict.reason)
            is JwtVerdict.Verified ->
                if (hasDuplicateKey(verdict.payload)) {
                    logClaimDefect(PAYLOAD, DUPLICATE_KEY, "rejected")
                    logRejection(FailureKind.CLAIMS.wire)
                    ApiTokenVerdict.Rejected
                } else {
                    toVerifiedApiToken(verdict.claims, verdict.cacheState.fromStaleCache)
                        ?.let { ApiTokenVerdict.Verified(it) }
                        ?: run {
                            logRejection(FailureKind.CLAIMS.wire)
                            ApiTokenVerdict.Rejected
                        }
                }
        }

    /**
     * True when [payload] repeats an object key at any depth. The claims parser already rejects a repeated top-level
     * key but takes the last value of a repeated nested key, so a nested `to_scope` member could be shadowed. The text
     * already parsed once, so the strict pass can only fail on a duplicate; the detail goes to DEBUG only.
     */
    private fun hasDuplicateKey(payload: String): Boolean =
        try {
            STRICT_JSON.createParser(payload).use { parser ->
                while (parser.nextToken() != null) {
                    // Drain: the strict-duplicate feature throws on a repeated key.
                }
            }
            false
        } catch (e: JsonProcessingException) {
            logger.debug("API JWT payload has a duplicate key: {}", e.originalMessage)
            true
        }

    /** One INFO line per rejection, flood-limited per reason code. Fixed format: no token, claim or free text. */
    private fun logRejection(reason: String) {
        val suppressed = rejectionLimiter.tryAcquire(reason, clock.instant()) ?: return
        logger.info(
            "API JWT rejected: reason={} verifier={} keySource={} suppressed={}",
            reason,
            VERIFIER_KIND,
            KEY_SOURCE_KIND,
            suppressed,
        )
    }

    /**
     * One WARN per claim defect, flood-limited per `<claim>.<reason>` key. [claim], [reason] and [action] are always
     * code constants, never derived from the token; the free-text detail goes to DEBUG at the call site.
     */
    private fun logClaimDefect(
        claim: String,
        reason: String,
        action: String
    ) {
        val suppressed = claimDefectLimiter.tryAcquire("$claim.$reason", clock.instant()) ?: return
        logger.warn("API JWT claim defect: claim={} reason={} action={} suppressed={}", claim, reason, action, suppressed)
    }

    private fun toVerifiedApiToken(
        claims: JWTClaimsSet,
        fromStaleCache: Boolean
    ): VerifiedApiToken? {
        // The pipeline guarantees sub (requireSub) and exp are present on a Verified verdict.
        val sub = claims.subject ?: return null
        val expiry = claims.expirationTime ?: return null

        val scope =
            extractScope(claims) ?: run {
                logger.debug("JWT rejected: malformed to_scope claim")
                return null
            }
        val kind = extractKind(claims, sub) ?: return null
        val capabilities = extractCapabilities(claims) ?: return null

        return VerifiedApiToken(
            principal =
                Principal(
                    id = sub,
                    kind = kind,
                    proofStatus = if (fromStaleCache) ProofStatus.VERIFIED_STALE else ProofStatus.VERIFIED,
                    scope = scope,
                    capabilities = capabilities,
                ),
            expiresAt = expiry.toInstant(),
        )
    }

    /**
     * The principal kind from the `to_kind` claim. Absent or null: [PrincipalKind.AGENT] on a self-issued DID subject
     * (`sub == iss` and `sub` starts with `did:`), else [PrincipalKind.SERVICE]. A non-string or unknown value
     * returns null so the caller rejects the whole JWT; a WARN names the claim and a reason code, never the JWT.
     */
    private fun extractKind(
        claims: JWTClaimsSet,
        sub: String
    ): PrincipalKind? {
        val raw = claims.getClaim(TO_KIND)
        if (raw == null) {
            return if (sub == claims.issuer && sub.startsWith(DID_PREFIX)) PrincipalKind.AGENT else PrincipalKind.SERVICE
        }
        val text =
            raw as? String ?: run {
                logClaimDefect(TO_KIND, "not_string", "rejected")
                return null
            }
        return PrincipalKind.parse(text) ?: run {
            logClaimDefect(TO_KIND, "unknown_value", "rejected")
            null
        }
    }

    /**
     * Extracts scope from the `to_scope` JWT claim via [ScopeClaimParser].
     *
     * If `to_scope` is absent, returns unrestricted scope (null rootIds, empty tags). If
     * `to_scope` is present but malformed (not a JSON object, an unknown key, or a malformed
     * `root_ids`/`tags_include` shape -- see [ScopeClaimParser]), returns null so the caller
     * fails the whole JWT closed rather than silently widening access. A single flood-limited WARN is logged
     * naming the claim and a reason code; it never includes the JWT, a claim value or the parser message (DEBUG keeps that).
     */
    private fun extractScope(claims: JWTClaimsSet): AccessScope? {
        // Only an absent claim is unrestricted; an explicit null (or {}) is a malformed restriction.
        if (!claims.claims.containsKey(TO_SCOPE)) return AccessScope.unrestricted()
        val raw = claims.getClaim(TO_SCOPE)
        if (raw != null && raw !is Map<*, *>) {
            logger.debug("to_scope claim is not a JSON object: {}", raw::class.simpleName)
            logClaimDefect(TO_SCOPE, "not_object", "rejected")
            return null
        }

        return try {
            ScopeClaimParser.parse(claims.claims, TO_SCOPE)
        } catch (e: IllegalArgumentException) {
            logger.debug("to_scope claim is malformed: {}", e.message)
            logClaimDefect(TO_SCOPE, "malformed", "rejected")
            null
        }
    }

    /**
     * Extracts capabilities from the `to_capabilities` JWT claim.
     *
     * Only a MISSING claim defaults, to `[READ]`. A present claim that is not a list of strings (an explicit null
     * included), is an empty list, or holds no known value returns null so the caller rejects the whole JWT, like an
     * unusable `to_kind`: a defect never turns into read access the issuer did not grant. A list with at least one known
     * value keeps the known ones and drops the unknown (capability semantics are unchanged); a token that drops any
     * element logs one flood-limited WARN. Every defect logs naming `to_capabilities` and a reason code, never a value.
     */
    private fun extractCapabilities(claims: JWTClaimsSet): Set<ApiCapability>? {
        if (!claims.claims.containsKey(TO_CAPABILITIES)) return setOf(ApiCapability.READ)
        val rawCaps =
            try {
                claims.getStringListClaim(TO_CAPABILITIES)
            } catch (e: Exception) {
                e.rethrowIfCancellation()
                logger.debug("to_capabilities claim is not a string list: {}", e.message)
                null
            }
        if (rawCaps == null) {
            logClaimDefect(TO_CAPABILITIES, "not_string_list", "rejected")
            return null
        }
        if (rawCaps.isEmpty()) {
            logClaimDefect(TO_CAPABILITIES, "empty", "rejected")
            return null
        }

        var dropped = false
        val capabilities =
            rawCaps
                .mapNotNull { capStr ->
                    try {
                        ApiCapability.fromConfigString(capStr)
                    } catch (e: IllegalArgumentException) {
                        logger.debug("Ignoring unknown value in JWT to_capabilities: '{}'", capStr)
                        dropped = true
                        null
                    }
                }.toSet()
        if (capabilities.isEmpty()) {
            logClaimDefect(TO_CAPABILITIES, "no_known_value", "rejected")
            return null
        }
        // One WARN per token however many elements were dropped.
        if (dropped) logClaimDefect(TO_CAPABILITIES, "unknown_value", "ignored")
        return capabilities
    }

    private companion object {
        const val TO_KIND = "to_kind"
        const val TO_SCOPE = "to_scope"
        const val TO_CAPABILITIES = "to_capabilities"
        const val PAYLOAD = "payload"
        const val DUPLICATE_KEY = "duplicate_key"
        const val DID_PREFIX = "did:"
        const val VERIFIER_KIND = "api"

        /** Thread-safe; rejects a repeated object key at any depth. */
        val STRICT_JSON: JsonFactory = JsonFactory.builder().enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION).build()

        // ApiAuthConfig.Jwks carries only a url, which maps to a JWKS URI key source by construction.
        const val KEY_SOURCE_KIND = "jwks_uri"
    }
}
