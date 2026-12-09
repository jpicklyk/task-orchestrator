package io.github.jpicklyk.mcptask.current.platform.support

import io.github.jpicklyk.mcptask.current.model.config.PerRootConfigUnavailableException
import io.github.jpicklyk.mcptask.current.model.error.DomainError
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.platform.port.UnitOfWork
import io.github.jpicklyk.mcptask.current.platform.port.WriteScope

/**
 * Runs [block] as one write unit [op] and rethrows a per-root config fault for the caller's `config_unavailable`
 * mapping. The fault is caught INSIDE the unit block, the unit is rolled back with an [Outcome.Err], and the
 * exception is rethrown only after the unit returns: thrown out of the block, the outermost unit runner would
 * translate it by its SQL cause into a store fault instead.
 */
suspend fun <S, R> UnitOfWork<S>.writeRethrowingConfigFault(
    op: String,
    block: suspend WriteScope<S>.() -> Outcome<R>
): Outcome<R> {
    var configFault: PerRootConfigUnavailableException? = null
    val outcome =
        write(op) {
            configFault = null
            try {
                block()
            } catch (e: PerRootConfigUnavailableException) {
                configFault = e
                Outcome.Err(rolledBackByConfigFault(op, e))
            }
        }
    configFault?.let { throw it }
    return outcome
}

/**
 * [writeUnit] with the same config-fault handling as [writeRethrowingConfigFault]: a per-root config fault inside
 * [block] rolls the unit back and is rethrown after the unit returns, instead of becoming an [onFault] result.
 */
suspend fun <S, R> UnitOfWork<S>.writeUnitRethrowingConfigFault(
    op: String,
    onFault: (DomainError) -> R,
    block: suspend WriteScope<S>.() -> UnitResult<R>
): R {
    var configFault: PerRootConfigUnavailableException? = null
    val result =
        writeUnit(op, onFault) {
            configFault = null
            try {
                block()
            } catch (e: PerRootConfigUnavailableException) {
                configFault = e
                UnitResult.Rollback(onFault(rolledBackByConfigFault(op, e)))
            }
        }
    configFault?.let { throw it }
    return result
}

private fun rolledBackByConfigFault(
    op: String,
    e: PerRootConfigUnavailableException
): DomainError = DomainError(ErrorCode.INTERNAL, "Unit '$op' rolled back: ${e.message}")
