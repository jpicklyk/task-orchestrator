package io.github.jpicklyk.mcptask.current.config

import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.lease.ResourceRequirement
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.run.SeatDispatchOverride
import io.github.jpicklyk.mcptask.current.model.schema.DispatchProfile
import io.github.jpicklyk.mcptask.current.model.schema.SeatDefinition

/**
 * Everything one `traits.<name>` entry of a config document declares. A trait named in the document's `traits:` map is
 * present even when it declares nothing, as a definition with every collection empty and every nullable field null.
 *
 * @property notes the trait's note schema entries.
 * @property seats the trait's `seats:` list. A per-root document that declares a trait replaces the server's definition
 *   of that name whole, so a trait declared without `seats:` contributes none.
 * @property dispatch per-phase dispatch routing profiles.
 * @property dispatchBySeat per-phase, per-seat dispatch overrides, parsed from `dispatch.<phase>.seats:`. Held beside
 *   [dispatch], never folded into it.
 * @property resources the trait's resource requirements.
 * @property descriptor the `description` and `applies_when` text; null when the trait declares neither. Descriptive
 *   only: the server never evaluates it.
 * @property builds the `builds` value; null when the trait does not set it, which is not the same as `true`.
 * @property orchestrator the trait's `orchestrator:` binding; null when it declares none.
 * @property seatRules a seat name to the rule keys the trait adds to that seat.
 */
data class TraitDefinition(
    val notes: List<NoteSchemaEntry> = emptyList(),
    val seats: List<SeatDefinition> = emptyList(),
    val dispatch: Map<Role, DispatchProfile> = emptyMap(),
    val dispatchBySeat: Map<Role, Map<String, SeatDispatchOverride>> = emptyMap(),
    val resources: List<ResourceRequirement> = emptyList(),
    val descriptor: TraitDescriptor? = null,
    val builds: Boolean? = null,
    val orchestrator: OrchestratorBinding? = null,
    val seatRules: Map<String, List<String>> = emptyMap(),
) {
    /**
     * One dimension the per-root trait shadow lint (L5) compares: [label] is the word the finding uses, [fields] the
     * [TraitDefinition] properties it covers, and [differs] whether two definitions disagree in it.
     */
    internal class ShadowDimension(
        val label: String,
        val fields: Set<String>,
        val differs: (TraitDefinition, TraitDefinition) -> Boolean,
    )

    companion object {
        /**
         * The dimensions L5 compares after the notes (which the linter diffs by key), in the order the finding lists
         * them. Every property of [TraitDefinition] other than `notes` belongs to one entry; a test fails when one does
         * not.
         */
        internal val SHADOW_DIMENSIONS: List<ShadowDimension> =
            listOf(
                ShadowDimension("seats", setOf("seats")) { a, b -> a.seats != b.seats },
                ShadowDimension("dispatch", setOf("dispatch", "dispatchBySeat")) { a, b ->
                    a.dispatch != b.dispatch || a.dispatchBySeat != b.dispatchBySeat
                },
                ShadowDimension("resources", setOf("resources")) { a, b -> a.resources != b.resources },
                ShadowDimension("description", setOf("descriptor")) { a, b -> a.descriptor?.description != b.descriptor?.description },
                ShadowDimension("applies_when", setOf("descriptor")) { a, b -> a.descriptor?.appliesWhen != b.descriptor?.appliesWhen },
                ShadowDimension("builds", setOf("builds")) { a, b -> a.builds != b.builds },
                ShadowDimension("orchestrator", setOf("orchestrator")) { a, b -> a.orchestrator != b.orchestrator },
                ShadowDimension("seat_rules", setOf("seatRules")) { a, b -> a.seatRules != b.seatRules },
            )
    }
}
