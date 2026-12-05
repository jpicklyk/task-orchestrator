package io.github.jpicklyk.mcptask.current.platform.support

import kotlin.coroutines.cancellation.CancellationException

/**
 * Rethrows this throwable when it is a [CancellationException]; otherwise returns normally.
 * First statement of every catch-all in code that can run on a coroutine, so cancellation is
 * never swallowed or translated into a failure.
 */
fun Throwable.rethrowIfCancellation() {
    if (this is CancellationException) throw this
}

/** Like [runCatching], but a [CancellationException] propagates instead of being captured. */
inline fun <T> runCatchingNonCancellation(block: () -> T): kotlin.Result<T> =
    try {
        kotlin.Result.success(block())
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        kotlin.Result.failure(e)
    }
