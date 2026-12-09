package io.github.jpicklyk.mcptask.current.upgrade.internal.sqlite

import io.github.jpicklyk.mcptask.current.config.internal.app.CanonicalConfigJson
import io.github.jpicklyk.mcptask.current.platform.port.WriteScope
import io.github.jpicklyk.mcptask.current.upgrade.DataStep
import io.github.jpicklyk.mcptask.current.upgrade.DataStepKind
import io.github.jpicklyk.mcptask.current.upgrade.DataStepPhase
import org.jetbrains.exposed.v1.core.TextColumnType
import org.jetbrains.exposed.v1.core.VarCharColumnType
import org.jetbrains.exposed.v1.jdbc.transactions.TransactionManager
import org.slf4j.LoggerFactory

/**
 * Converts every stored config version whose canonical form still carries the `note_schemas` section, removed in 5.0,
 * to `work_item_schemas`, so the parser no longer needs to read the old form and items pinned to such a version stay
 * readable. A config version is read by its `canonical_json`, never its `yaml`, so only that column is rewritten:
 * `yaml` and `fingerprint` stay as stored (the version rows are history).
 *
 * The rewrite is the wrap the removed parser applied: `note_schemas.<type>: [notes]` becomes
 * `work_item_schemas.<type>: {notes: [notes]}`, which resolves to the lifecycle `auto` with no traits, seats or
 * `builds: false`. A type whose value is not a list gets no notes; a section that is not a map holds no types; and
 * when `work_item_schemas` is also present it wins, so `note_schemas` is dropped. A canonical form that does not decode
 * is left alone. Runs once, after `config-canonicalize` has filled the rows a 3.x upgrade left without one, over both
 * scopes and every version. Idempotent: a converted row no longer has the section.
 */
class NoteSchemasConvertStep : DataStep {
    override val name: String = NAME
    override val phase: DataStepPhase = DataStepPhase.CONFIG_CANONICALIZE
    override val kind: DataStepKind = DataStepKind.ONCE
    override val after: Set<String> = setOf("config-canonicalize")

    override suspend fun run(scope: WriteScope<*>): Int {
        val tx = TransactionManager.current()
        class Row(
            val id: String,
            val canonical: String
        )
        val candidates = mutableListOf<Row>()
        tx.exec("SELECT lower(hex(id)) AS id, canonical_json FROM config_versions WHERE canonical_json LIKE '%\"note_schemas\"%'") { rs ->
            while (rs.next()) candidates += Row(rs.getString("id"), rs.getString("canonical_json"))
        }

        val idType = VarCharColumnType(64)
        val jsonType = TextColumnType()
        var converted = 0
        for (row in candidates) {
            val root = CanonicalConfigJson.decode(row.canonical)
            if (root == null) {
                logger.warn("note-schemas-convert: config version {} has an undecodable canonical form; left as stored", row.id)
                continue
            }
            val rewritten = convert(root) ?: continue
            tx.exec(
                "UPDATE config_versions SET canonical_json = ? WHERE lower(hex(id)) = ?",
                args = listOf(jsonType to CanonicalConfigJson.encode(rewritten), idType to row.id)
            )
            converted++
        }
        logger.info("note-schemas-convert: converted {} config version(s)", converted)
        return converted
    }

    internal companion object {
        const val NAME = "note-schemas-convert"
        private const val LEGACY = "note_schemas"
        private const val CURRENT = "work_item_schemas"
        private val logger = LoggerFactory.getLogger(NoteSchemasConvertStep::class.java)

        /** [root] in the `work_item_schemas` form, or null when it has no top-level `note_schemas`. */
        fun convert(root: Map<String, Any?>): Map<String, Any?>? {
            if (LEGACY !in root) return null
            val out = LinkedHashMap<String, Any?>(root)
            val legacy = out.remove(LEGACY)
            if (CURRENT !in out && legacy is Map<*, *>) {
                out[CURRENT] =
                    legacy.entries.associate { (type, notes) ->
                        type.toString() to mapOf("notes" to (notes as? List<*> ?: emptyList<Any?>()))
                    }
            }
            return out
        }
    }
}
