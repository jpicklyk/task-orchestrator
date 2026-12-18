package io.github.jpicklyk.mcptask.current.platform.support

import io.github.jpicklyk.mcptask.current.model.config.PerRootConfigUnavailableException
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.ErrorDetail
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

class ConfigUnavailableErrorTest {
    @Test
    fun `the fault maps to unavailable with its own message and the one retry hint`() {
        val error = PerRootConfigUnavailableException(null, "Config of root r is temporarily unavailable (read failed)").toDomainError()

        assertEquals(ErrorCode.UNAVAILABLE, error.code)
        assertEquals("Config of root r is temporarily unavailable (read failed)", error.message)
        assertEquals(ErrorDetail.Unavailable(CONFIG_RETRY_AFTER_MS), error.detail)
    }

    @Test
    fun `a missing or blank message falls back to the fixed sentence`() {
        listOf(null, "", "  ").forEach { message ->
            val error = configUnavailableError(message)

            assertEquals("The project config could not be read; retry shortly.", error.message)
            assertEquals(ErrorDetail.Unavailable(1000L), error.detail)
        }
    }
}
