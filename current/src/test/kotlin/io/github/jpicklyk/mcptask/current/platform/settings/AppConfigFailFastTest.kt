package io.github.jpicklyk.mcptask.current.platform.settings

// repo-read: exempt - no file is read, the environment is a fake resolver

import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.ValueSource
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * A numeric or transport value that is set but unusable fails startup, naming the variable and the bad value; an unset
 * variable still takes its default. The configuration used to fall back to the default silently, so a typo in
 * `MCP_HTTP_PORT` served on 3001 with no sign of it.
 */
class AppConfigFailFastTest {
    private fun configOf(vararg pairs: Pair<String, String>): AppConfig {
        val map = pairs.toMap()
        return AppConfig.fromEnv { map[it] }
    }

    private fun assertRejects(
        name: String,
        value: String
    ) {
        val e = assertFailsWith<IllegalArgumentException>("$name=$value") { configOf(name to value) }
        val message = e.message.orEmpty()
        assertTrue(name in message, "the message names the variable: $message")
        assertTrue("'$value'" in message, "the message quotes the bad value: $message")
    }

    @ParameterizedTest
    @ValueSource(
        strings = [
            "MCP_HTTP_PORT",
            "DATABASE_MAX_CONNECTIONS",
            "API_SSE_AUTH_CHECK_INTERVAL_SECONDS",
            "API_SSE_BUFFER_SIZE",
            "CORS_MAX_AGE_SECONDS",
            "DATABASE_BUSY_TIMEOUT_MS"
        ]
    )
    fun `an unparseable numeric value fails startup naming the variable and the value`(name: String) {
        assertRejects(name, "not-a-number")
        assertRejects(name, "")
        assertRejects(name, "12.5")
        assertRejects(name, "99999999999999999999")
    }

    @Test
    fun `a padded numeric value is accepted`() {
        assertEquals(8080, configOf("MCP_HTTP_PORT" to " 8080 ").mcpHttpPort)
        assertEquals(7200L, configOf("CORS_MAX_AGE_SECONDS" to " 7200").corsMaxAgeSeconds)
    }

    @Test
    fun `an unset numeric variable keeps its default`() {
        val c = configOf()
        assertEquals(3001, c.mcpHttpPort)
        assertEquals(10, c.databaseMaxConnections)
        assertEquals(5000L, c.databaseBusyTimeoutMs)
        assertEquals(30, c.apiSseAuthCheckIntervalSeconds)
        assertEquals(1000, c.apiSseBufferSize)
        assertEquals(3600L, c.corsMaxAgeSeconds)
    }

    @ParameterizedTest
    @ValueSource(strings = ["sse", " http ", "", "stdio\n", "2"])
    fun `an unknown MCP_TRANSPORT fails startup listing the valid values`(value: String) {
        val e = assertFailsWith<IllegalArgumentException> { configOf("MCP_TRANSPORT" to value) }
        val message = e.message.orEmpty()
        assertTrue("MCP_TRANSPORT" in message && "'$value'" in message, message)
        assertTrue("stdio" in message && "http" in message, "the message lists the valid values: $message")
    }

    @Test
    fun `the busy timeout is flagged clamped only when the number is below the floor`() {
        for (fine in listOf("0500", "+5000", "05000", "0100", "100", "7200")) {
            val c = configOf("DATABASE_BUSY_TIMEOUT_MS" to fine)
            assertFalse(c.databaseBusyTimeoutClamped, "'$fine' is not below the floor")
            assertEquals(fine.trim().toLong(), c.databaseBusyTimeoutMs, fine)
        }
        for (low in listOf("99", "-5", "0")) {
            val c = configOf("DATABASE_BUSY_TIMEOUT_MS" to low)
            assertTrue(c.databaseBusyTimeoutClamped, "'$low' is below the floor")
            assertEquals(100L, c.databaseBusyTimeoutMs, low)
        }
        assertFalse(configOf().databaseBusyTimeoutClamped, "unset is never clamped")
    }
}
