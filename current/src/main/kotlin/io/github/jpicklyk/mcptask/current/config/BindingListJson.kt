package io.github.jpicklyk.mcptask.current.config

import io.github.jpicklyk.mcptask.current.model.schema.BindingListMode
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The served wire form of a rule or skill binding list: a JSON array for [BindingListMode.REPLACE], the closed object
 * `{"add": [..]}` for [BindingListMode.ADD]. One helper for every serializer (seats, the orchestrator binding in
 * `items_read schema` and in `config effective`), so the two forms never drift apart.
 */
fun bindingListJson(
    entries: List<String>,
    mode: BindingListMode
): JsonElement {
    val array = JsonArray(entries.map { JsonPrimitive(it) })
    return if (mode == BindingListMode.ADD) JsonObject(mapOf("add" to array)) else array
}
