package io.github.jpicklyk.mcptask.current.server.mcp

import io.github.jpicklyk.mcptask.current.identity.SdkSessions
import io.modelcontextprotocol.kotlin.sdk.server.Server
import io.modelcontextprotocol.kotlin.sdk.server.StreamableHttpServerTransport
import org.slf4j.LoggerFactory
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.coroutines.cancellation.CancellationException

/**
 * The production [SdkSessions]: reads the public `Server.sessions` registry of every served [Server].
 *
 * Honest limit: liveness is the SDK registry, so an id is live from `initialize` until its transport closes (a
 * `DELETE`, [end], the SDK's idle sweep, or server shutdown). A client that disconnects loses its GET stream at once
 * (the SDK cancels it) and its session when the SDK's idle sweep expires it, or when `McpSessionPrincipals` evicts it
 * for capacity. Over HTTP on kotlin-sdk 0.16 a rejected request leaves no id-less session: the SDK closes it.
 */
class ServerSdkSessions : SdkSessions {
    private val logger = LoggerFactory.getLogger(ServerSdkSessions::class.java)
    private val servers = CopyOnWriteArrayList<Server>()

    /** Registers [server] (one per tool profile) as a source of sessions. */
    fun serve(server: Server) {
        servers.addIfAbsent(server)
    }

    override fun isLive(sessionId: String): Boolean =
        servers.any { server -> server.sessions.values.any { transportId(it.transport) == sessionId } }

    override suspend fun end(sessionId: String) {
        for (server in servers) {
            val session = server.sessions.values.firstOrNull { transportId(it.transport) == sessionId } ?: continue
            try {
                session.close()
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                logger.warn("Closing an MCP session during eviction failed", e)
            }
            return
        }
    }

    private fun transportId(transport: Any?): String? = (transport as? StreamableHttpServerTransport)?.sessionId
}
