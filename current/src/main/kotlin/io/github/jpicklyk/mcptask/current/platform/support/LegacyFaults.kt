package io.github.jpicklyk.mcptask.current.platform.support

import io.github.jpicklyk.mcptask.current.model.config.PerRootConfigInvalidException
import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.EntityKind
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.ErrorDetail
import io.github.jpicklyk.mcptask.current.model.error.VersionConflictException
import java.sql.SQLException

/**
 * Classifies a store fault as a [DomainError] and gives its message. [fault] maps a thrown fault: an unloadable
 * config head keeps its own domain error (fail closed), an optimistic-locking conflict becomes `version_conflict`,
 * anything else `internal`. [message] is the fault's text: the innermost SQL exception text, or the fixed
 * version-conflict text.
 *
 * A write fault arrives as the [DomainError] the unit boundary translated; a read fault (outside a unit)
 * arrives as the thrown exception, mapped by [legacyReadFault]. A missing row is not a fault: stores return null.
 */
object LegacyFaults {
    /** The message of a unit fault (the fixed version-conflict text for `version_conflict`). */
    fun message(error: DomainError): String = if (isVersionConflict(error)) VersionConflictException.MESSAGE else error.message

    /** The message of a thrown store fault: the innermost SQL exception text, else the throwable's own. */
    fun message(fault: Throwable): String {
        var innermostSql: SQLException? = null
        var current: Throwable? = fault
        var depth = 0
        while (current != null && depth < MAX_CHAIN) {
            if (current is SQLException) innermostSql = current
            if (current is VersionConflictException) return VersionConflictException.MESSAGE
            current = current.cause.takeIf { it !== current }
            depth++
        }
        return innermostSql?.message?.takeIf { it.isNotBlank() }
            ?: fault.message?.takeIf { it.isNotBlank() }
            ?: fault.javaClass.simpleName
    }

    /**
     * A fault THROWN out of a unit (one the boundary does not translate: a non-SQL exception, or any
     * exception under a no-transaction unit of work) as a [DomainError]: a [VersionConflictException]
     * becomes `version_conflict`, anything else `internal` carrying [message].
     */
    fun fault(e: Throwable): DomainError {
        var current: Throwable? = e
        var depth = 0
        while (current != null && depth < MAX_CHAIN) {
            // An unloadable config head is a permanent data fault, never `internal` (fail closed).
            if (current is PerRootConfigInvalidException) return current.toDomainError()
            if (current is VersionConflictException) {
                val id = current.id.toString()
                return DomainError(
                    code = ErrorCode.VERSION_CONFLICT,
                    message = VersionConflictException.MESSAGE,
                    detail = ErrorDetail.VersionConflict(EntityKind.ITEM, id, current.expected, current.actual),
                    fixArgs = mapOf("kind" to "item", "id" to id, "actual" to current.actual.toString())
                )
            }
            current = current.cause.takeIf { it !== current }
            depth++
        }
        return DomainError(ErrorCode.INTERNAL, message(e))
    }

    /** True when [error] is an optimistic-locking conflict. */
    private fun isVersionConflict(error: DomainError): Boolean = error.code == ErrorCode.VERSION_CONFLICT

    private const val MAX_CHAIN = 32
}

/**
 * The READ mapper: runs [block], a store read, and hands a thrown store fault to [onFault] as the
 * [DomainError] [LegacyFaults.fault] classifies it as (its `message` is the innermost SQL text); [onFault] returns
 * the site's existing error response (typically a non-local `return`). Cancellation is rethrown. A missing row is
 * not a fault: stores return null for it.
 */
inline fun <T> legacyReadFault(
    onFault: (error: DomainError) -> Nothing,
    block: () -> T
): T =
    try {
        block()
    } catch (e: Exception) {
        e.rethrowIfCancellation()
        onFault(LegacyFaults.fault(e))
    }

/**
 * The DEGRADING read: runs [block] (an optional, best-effort store read, e.g. a page total or an
 * `include=` decoration) and returns null on a store fault.
 * Cancellation is rethrown.
 */
inline fun <T> legacyReadOrNull(block: () -> T): T? =
    try {
        block()
    } catch (e: Exception) {
        e.rethrowIfCancellation()
        null
    }
