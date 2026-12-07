package io.github.jpicklyk.mcptask.current.event

import io.github.jpicklyk.mcptask.current.identity.ApiAuthConfig
import io.github.jpicklyk.mcptask.current.identity.BearerTokenStore
import io.github.jpicklyk.mcptask.current.identity.HashBytes
import io.github.jpicklyk.mcptask.current.identity.JwksApiVerifier
import io.github.jpicklyk.mcptask.current.item.WorkItemRepository
import io.github.jpicklyk.mcptask.current.platform.port.EventCommitListener
import io.github.jpicklyk.mcptask.current.platform.rest.RouteContribution
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import java.util.UUID
import kotlin.time.Duration
import kotlin.time.Duration.Companion.seconds

/**
 * The SSE stream over the `events` table: the recorder's commit listener, with the cross-process poll and the
 * `GET /events` route.
 */
interface EventStream : EventCommitListener {
    /** Launches the cross-process poll in [scope]; cancel the returned job (or the scope) to stop it. */
    fun startTailer(
        scope: CoroutineScope,
        pollInterval: Duration = 1.seconds
    ): Job

    /** The `/events` route over this stream, with its own pre-flight authentication. */
    fun routes(
        tokenEntries: Map<HashBytes, BearerTokenStore.TokenEntry>,
        allowQueryToken: Boolean,
        jwksVerifier: JwksApiVerifier?,
        nonRootAnchors: suspend (Set<UUID>) -> Set<UUID>,
        authCheckIntervalSeconds: Int,
        authConfig: ApiAuthConfig,
        workItemRepository: WorkItemRepository?,
        redactAttribution: Boolean
    ): RouteContribution
}
