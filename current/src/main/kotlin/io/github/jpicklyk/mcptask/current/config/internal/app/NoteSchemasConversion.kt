package io.github.jpicklyk.mcptask.current.config.internal.app

/**
 * The conversion of a stored config document from the `note_schemas` section, removed in 5.0, to `work_item_schemas`.
 * It is the wrap the removed parser applied: `note_schemas.<type>: [notes]` becomes `work_item_schemas.<type>: {notes:
 * [notes]}`, which resolves to the lifecycle `auto` with no traits, seats or `builds: false`. A type whose value is not a
 * list gets no notes, a section that is not a map holds no types, and when `work_item_schemas` is also present it wins,
 * so `note_schemas` is dropped.
 */
internal object NoteSchemasConversion {
    const val LEGACY_KEY = "note_schemas"
    private const val CURRENT_KEY = "work_item_schemas"

    /** [root] in the `work_item_schemas` form, or null when it has no top-level `note_schemas`. */
    fun convert(root: Map<String, Any?>): Map<String, Any?>? {
        if (LEGACY_KEY !in root) return null
        val out = LinkedHashMap<String, Any?>(root)
        val legacy = out.remove(LEGACY_KEY)
        if (CURRENT_KEY !in out && legacy is Map<*, *>) {
            out[CURRENT_KEY] =
                legacy.entries.associate { (type, notes) ->
                    type.toString() to mapOf("notes" to (notes as? List<*> ?: emptyList<Any?>()))
                }
        }
        return out
    }
}
