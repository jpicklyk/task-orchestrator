package io.github.jpicklyk.mcptask.current.platform.support

import io.github.jpicklyk.mcptask.current.model.config.PerRootConfigUnavailableException
import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.ErrorDetail

/** How long a caller waits before retrying after a per-root config read failed with no last-known-good config. */
const val CONFIG_RETRY_AFTER_MS = 1000L

/** The text of [configUnavailableError] when the fault carries none. */
private const val CONFIG_UNAVAILABLE_FALLBACK = "The project config could not be read; retry shortly."

/**
 * The one `unavailable` error (the legacy `config_unavailable` condition) of an unreadable per-root config: shed with
 * a [CONFIG_RETRY_AFTER_MS] retry hint. The text is [message] when it is not blank, else a fixed sentence.
 */
fun configUnavailableError(message: String?): DomainError =
    DomainError(
        code = ErrorCode.UNAVAILABLE,
        message = message?.takeIf { it.isNotBlank() } ?: CONFIG_UNAVAILABLE_FALLBACK,
        detail = ErrorDetail.Unavailable(CONFIG_RETRY_AFTER_MS)
    )

/** The envelope error of this fault: see [configUnavailableError]. */
fun PerRootConfigUnavailableException.toDomainError(): DomainError = configUnavailableError(message)
