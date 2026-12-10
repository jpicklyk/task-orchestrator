package io.github.jpicklyk.mcptask.current.identity.internal.wire

import io.github.jpicklyk.mcptask.current.identity.ApiAuthConfig
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows

/** `API_JWKS_CACHE_TTL_SECONDS`: unset takes the default, any set value that is not a positive whole number fails startup. */
class ApiAuthConfigLoaderCacheTtlTest {
    private fun load(ttl: String?): ApiAuthConfig {
        val map =
            mapOf(
                "API_ENABLED" to "true",
                "API_AUTH_MODE" to "jwks",
                "API_JWKS_URL" to "https://idp.example.com/.well-known/jwks.json",
                "API_JWKS_ISSUER" to "https://idp.example.com",
                "API_JWKS_AUDIENCE" to "task-orchestrator-api",
                "API_JWKS_ALGORITHMS" to "RS256",
                "API_JWKS_CACHE_TTL_SECONDS" to ttl,
            )
        return ApiAuthConfigLoader(envResolver = { map[it] }).load()
    }

    @Test
    fun `unset keeps the default of 300`() {
        assertEquals(300L, (load(null) as ApiAuthConfig.Jwks).cacheTtlSeconds)
    }

    @Test
    fun `a whole number is accepted`() {
        assertEquals(600L, (load(" 600 ") as ApiAuthConfig.Jwks).cacheTtlSeconds)
    }

    @Test
    fun `an unparseable or empty value fails startup naming the variable and the value`() {
        for (bad in listOf("abc", "", "  ", "1.5", "99999999999999999999")) {
            val e = assertThrows<IllegalArgumentException>("value '$bad'") { load(bad) }
            val message = e.message.orEmpty()
            assertTrue("API_JWKS_CACHE_TTL_SECONDS" in message, message)
            assertTrue("'$bad'" in message, message)
        }
    }

    @Test
    fun `a non-positive value still fails startup`() {
        assertThrows<IllegalArgumentException> { load("0") }
        assertThrows<IllegalArgumentException> { load("-5") }
    }
}
