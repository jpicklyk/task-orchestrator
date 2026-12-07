package io.github.jpicklyk.mcptask.current.platform.port

import io.github.jpicklyk.mcptask.current.model.error.BatchResult
import kotlinx.serialization.json.JsonElement

/**
 * One request element of a batch write: the decoded [payload], its raw [json] (the idempotency
 * fingerprint input), and the optional client [idempotencyKey].
 */
data class BatchElement<E>(
    val payload: E,
    val json: JsonElement,
    val idempotencyKey: String? = null
)

/** A finished batch: the per-element [result] and the indices served from a stored idempotency record. */
data class BatchExecution<T>(
    val result: BatchResult<T>,
    val replayed: Set<Int>
)
