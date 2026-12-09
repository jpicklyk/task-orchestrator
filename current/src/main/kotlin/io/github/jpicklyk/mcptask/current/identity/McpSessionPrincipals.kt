package io.github.jpicklyk.mcptask.current.identity

import io.github.jpicklyk.mcptask.current.platform.call.Principal
import io.github.jpicklyk.mcptask.current.platform.call.auditId
import io.github.jpicklyk.mcptask.current.platform.port.Clock
import io.github.jpicklyk.mcptask.current.platform.rest.ops.toCallAccess
import io.github.jpicklyk.mcptask.current.platform.tool.CallAccess
import java.time.Duration
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap

/** The result of [McpSessionPrincipals.bind]. */
enum class BindOutcome {
    /** The session is bound to the same audited principal (newly or already). */
    BOUND,

    /** The session belongs to another principal; the caller must refuse the request. */
    OTHER_PRINCIPAL,

    /** The SDK does not serve this session id; nothing was bound. */
    UNKNOWN
}

/**
 * The principal each MCP-over-HTTP session runs as (R14), bounded.
 *
 * `McpBearerAuth` resolves the caller on EVERY `/mcp` request and binds the session to it: from the `Mcp-Session-Id`
 * response header of the `initialize` request, or on the first request that carries the session id, whichever comes
 * first. Only an id the SDK serves ([SdkSessions.isLive]) is ever bound; an unknown id is [BindOutcome.UNKNOWN] and
 * stores nothing (the SDK answers its own 404). Once bound, a session belongs to that principal: another principal on
 * it is [BindOutcome.OTHER_PRINCIPAL] (compared by the audited id, kind, scope and capabilities; a refused request leaves
 * the binding and its idle clock as they were). A tool call reads the binding through [access]; an
 * unbound session gets an access with no principal, which the dispatcher refuses (fail closed). `DELETE /mcp` forgets
 * the binding.
 *
 * Lifecycle: a bound id is trusted until forgotten or evicted (the liveness check runs on the first bind only). The SDK
 * itself sweeps idle sessions every few seconds (`sessionIdleTimeout`) and cancels a GET stream when its client
 * disconnects; this map still evicts on a new bind, for capacity, and drops bindings whose SDK session closed. On a
 * new bind, eviction drops bindings whose SDK session already closed, then ends and drops sessions idle for at least
 * [idleTtl], then ends and drops the least-recently-seen binding of the principal holding the most sessions (the binder counted
 * with the bind in progress; ties go to the older binding) until there is room under [maxSessions], so one credential's
 * flood ends its own sessions first. Ending closes the SDK
 * session, so the client's next request is the spec's 404 and it re-initializes.
 *
 * @param redactNoteAttribution `API_REDACT_NOTE_ATTRIBUTION`: the same note-attribution rule as REST.
 * @param sdkSessions the SDK's view of its sessions (no default: a forgotten argument must not fail open).
 */
class McpSessionPrincipals(
    private val redactNoteAttribution: Boolean,
    private val sdkSessions: SdkSessions,
    private val clock: Clock = Clock.SYSTEM,
    private val idleTtl: Duration = DEFAULT_IDLE_TTL,
    private val maxSessions: Int = DEFAULT_MAX_SESSIONS
) {
    init {
        require(!idleTtl.isZero && !idleTtl.isNegative) { "idleTtl must be positive" }
        require(maxSessions >= 1) { "maxSessions must be at least 1" }
    }

    private class Entry(
        val principal: Principal,
        @Volatile var lastSeen: Instant
    )

    private val bindings = ConcurrentHashMap<String, Entry>()

    /** The number of bound sessions. */
    val size: Int get() = bindings.size

    /** Binds [sessionId] to [principal] if it is unbound and the SDK serves it; every call on a bound id refreshes its idle clock. */
    suspend fun bind(
        sessionId: String,
        principal: Principal
    ): BindOutcome {
        val now = clock.now()
        bindings[sessionId]?.let { return compare(it, principal, now) }
        if (!sdkSessions.isLive(sessionId)) return BindOutcome.UNKNOWN
        evict(now, keep = sessionId, binder = principal)
        val existing = bindings.putIfAbsent(sessionId, Entry(principal, now)) ?: return BindOutcome.BOUND
        return compare(existing, principal, now)
    }

    private fun compare(
        entry: Entry,
        principal: Principal,
        now: Instant
    ): BindOutcome =
        if (sameBoundPrincipal(entry.principal, principal)) {
            entry.lastSeen = now
            BindOutcome.BOUND
        } else {
            BindOutcome.OTHER_PRINCIPAL
        }

    /**
     * Whether [candidate] is the principal [bound] was bound as: the same audited id and the same kind, scope and
     * capabilities. A token re-minted under the same id with another scope, capability set or kind is a different
     * principal, so it can neither keep nor widen the old binding. The proof status is left out (a JWT flaps between
     * verified and verified-stale as the key set refreshes) and so is the client host.
     */
    private fun sameBoundPrincipal(
        bound: Principal,
        candidate: Principal
    ): Boolean =
        bound.auditId() == candidate.auditId() &&
            bound.kind == candidate.kind &&
            bound.scope == candidate.scope &&
            bound.capabilities == candidate.capabilities

    private suspend fun evict(
        now: Instant,
        keep: String,
        binder: Principal
    ) {
        for (id in bindings.keys.toList()) {
            if (id != keep && !sdkSessions.isLive(id)) bindings.remove(id)
        }
        for ((id, entry) in bindings.entries.toList()) {
            if (id != keep && Duration.between(entry.lastSeen, now) >= idleTtl) {
                bindings.remove(id)
                sdkSessions.end(id)
            }
        }
        val binderHolder = binder.auditId()
        while (bindings.size >= maxSessions) {
            val candidates = bindings.entries.filter { it.key != keep }
            val counts = candidates.groupingBy { it.value.principal.auditId() }.eachCount().toMutableMap()
            counts[binderHolder] = (counts[binderHolder] ?: 0) + 1
            val largest = counts.values.max()
            val victim =
                candidates
                    .filter { counts.getValue(it.value.principal.auditId()) == largest }
                    .minByOrNull { it.value.lastSeen } ?: break
            bindings.remove(victim.key)
            sdkSessions.end(victim.key)
        }
    }

    /** Ends SDK sessions that never completed `initialize` within the grace; returns how many were ended. */
    suspend fun sweepOrphans(): Int = sdkSessions.endOrphans()

    /** The principal [sessionId] is bound to, or null. */
    fun principalOf(sessionId: String): Principal? = bindings[sessionId]?.principal

    /**
     * The [CallAccess] of a tool call made in [sessionId]: the bound principal's access (its scope, its capabilities,
     * the note-attribution rule) carrying the session id, or an access with no principal when the session is unknown or
     * unbound.
     */
    fun access(sessionId: String?): CallAccess {
        val principal = sessionId?.let { bindings[it]?.principal } ?: return CallAccess.unauthenticated(sessionId)
        return principal.toCallAccess(redactNoteAttribution).copy(sessionId = sessionId)
    }

    /** Forgets [sessionId]'s binding (the session ended). */
    fun forget(sessionId: String) {
        bindings.remove(sessionId)
    }

    companion object {
        /** Sessions idle this long are ended on the next new bind (production passes `MCP_SESSION_IDLE_TIMEOUT_MINUTES`). */
        val DEFAULT_IDLE_TTL: Duration = Duration.ofHours(2)

        /** The most sessions bound at once; the least-recently-seen is ended to make room. */
        const val DEFAULT_MAX_SESSIONS: Int = 1024
    }
}
