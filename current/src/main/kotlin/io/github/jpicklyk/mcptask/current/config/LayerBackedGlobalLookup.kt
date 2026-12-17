package io.github.jpicklyk.mcptask.current.config

import io.github.jpicklyk.mcptask.current.config.internal.app.GlobalConfigLookup
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.lease.ResourceDefinition
import io.github.jpicklyk.mcptask.current.model.lease.ResourceRequirement
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.run.SeatDispatchOverride
import io.github.jpicklyk.mcptask.current.model.schema.DispatchProfile
import io.github.jpicklyk.mcptask.current.model.schema.IndependencePolicy
import io.github.jpicklyk.mcptask.current.model.schema.SeatDefinition
import io.github.jpicklyk.mcptask.current.model.schema.WorkItemSchema

/**
 * [GlobalConfigLookup] answered from one already-parsed server [ConfigLayer]:
 *
 * - schema lookups are exact document lookups (no `"default"` fold; `LayeredConfig` owns that step);
 * - `note_limits.mode` falls back to `"warn"` when the document does not opine;
 * - status labels: no `status_labels` section means [NoOpStatusLabelService] defaults; a present
 *   section maps a trigger to its (possibly explicitly null) value, and an absent trigger to null.
 *
 * A null [layer] (no server config file) behaves as an empty document with a null fingerprint.
 */
class LayerBackedGlobalLookup(
    private val layer: ConfigLayer?,
) : GlobalConfigLookup {
    private val document: ConfigDocument = layer?.document ?: ConfigDocument.EMPTY

    override fun exactSchema(key: String): WorkItemSchema? = document.workItemSchemas[key]

    override fun schemaKeys(): Set<String> = document.workItemSchemas.keys

    override fun traitNotes(name: String): List<NoteSchemaEntry>? = document.traits[name]?.notes

    override fun traitResources(name: String): List<ResourceRequirement> = document.traits[name]?.resources.orEmpty()

    override fun traitDispatch(name: String): Map<Role, DispatchProfile> = document.traits[name]?.dispatch.orEmpty()

    override fun traitSeats(name: String): List<SeatDefinition> = document.traits[name]?.seats.orEmpty()

    override fun traitSeatRules(name: String): Map<String, List<String>> = document.traits[name]?.seatRules.orEmpty()

    override fun traitDispatchBySeat(name: String): Map<Role, Map<String, SeatDispatchOverride>> =
        document.traits[name]?.dispatchBySeat.orEmpty()

    override fun traitDescriptor(name: String): TraitDescriptor? = document.traits[name]?.descriptor

    override fun traitBuilds(name: String): Boolean? = document.traits[name]?.builds

    override fun orchestratorBinding(): OrchestratorBinding? = document.orchestrator

    override fun traitOrchestratorBinding(name: String): OrchestratorBinding? = document.traits[name]?.orchestrator

    override fun resourceRegistry(): Map<String, ResourceDefinition> = document.resourceRegistry

    override fun noteLimitsMode(): String = document.noteLimitsMode ?: DEFAULT_NOTE_LIMITS_MODE

    override fun independencePolicy(): IndependencePolicy = document.independence ?: IndependencePolicy.DEFAULT

    override fun runsConfig(): RunsConfig? = document.runs

    override fun decisionClasses(): Map<String, DecisionClassConfig>? = document.decisionClasses

    override fun runSteps(): List<RunStep>? = document.runSteps

    override fun fingerprint(): String? = layer?.fingerprint

    override fun versionId(): java.util.UUID? = layer?.versionId

    override fun version(): Int? = layer?.version

    override fun traitNames(): List<String> = document.traits.keys.toList()

    override fun statusLabel(trigger: String): String? {
        val labels = document.statusLabels ?: return NoOpStatusLabelService.resolveLabel(trigger)
        return if (labels.containsKey(trigger)) labels[trigger] else null
    }

    private companion object {
        const val DEFAULT_NOTE_LIMITS_MODE = "warn"
    }
}
