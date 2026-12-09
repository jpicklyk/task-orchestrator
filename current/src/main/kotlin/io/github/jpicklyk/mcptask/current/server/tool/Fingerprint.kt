package io.github.jpicklyk.mcptask.current.server.tool

import io.github.jpicklyk.mcptask.current.platform.security.sha256Hex
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The request fingerprint of an idempotent call: a pure function of the request content.
 *
 * SHA-256, lowercase hex, over the UTF-8 canonical JSON of the input: object keys sorted by
 * [String.compareTo], arrays in order, no whitespace, primitives rendered by [JsonPrimitive.toString]
 * (so `1` and `1.0` differ), nulls kept. Every member is kept: no request body carries an identity.
 */
object Fingerprint {
    fun of(element: JsonElement): String {
        val canonical = StringBuilder()
        append(canonical, element)
        return sha256Hex(canonical.toString())
    }

    private fun append(
        out: StringBuilder,
        element: JsonElement
    ) {
        when (element) {
            is JsonNull -> out.append("null")
            is JsonPrimitive -> out.append(element.toString())
            is JsonArray -> {
                out.append('[')
                element.forEachIndexed { i, child ->
                    if (i > 0) out.append(',')
                    append(out, child)
                }
                out.append(']')
            }
            is JsonObject -> {
                val members = element.entries.sortedBy { it.key }
                out.append('{')
                members.forEachIndexed { i, (key, value) ->
                    if (i > 0) out.append(',')
                    out.append(JsonPrimitive(key).toString()).append(':')
                    append(out, value)
                }
                out.append('}')
            }
        }
    }
}
