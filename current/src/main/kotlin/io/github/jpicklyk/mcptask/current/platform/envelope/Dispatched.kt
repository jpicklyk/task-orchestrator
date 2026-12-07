package io.github.jpicklyk.mcptask.current.platform.envelope

/**
 * The result of one dispatched call: the [envelope] to send, and what the call log records about it:
 * [operation] (the select name, the single distinct op, `mixed`, `describe`, or null when the selector was
 * invalid) and [batchSize] (the `ops` array length for an ops tool, else null).
 */
data class Dispatched(
    val envelope: EncodedEnvelope,
    val operation: String?,
    val batchSize: Int?
)
