package io.github.jpicklyk.mcptask.current.test

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.OrchestratorBinding
import io.github.jpicklyk.mcptask.current.config.TraitDefinition
import io.github.jpicklyk.mcptask.current.config.TraitDescriptor
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.lease.ResourceRequirement
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.run.SeatDispatchOverride
import io.github.jpicklyk.mcptask.current.model.schema.DispatchProfile
import io.github.jpicklyk.mcptask.current.model.schema.SeatDefinition

/**
 * The `traits` of a test [io.github.jpicklyk.mcptask.current.config.ConfigDocument], written one dimension at a time:
 * one [TraitDefinition] per key of [notes], in its order. A dimension entry naming a trait that [notes] lacks is a
 * fixture error, since a document holds a trait's dimensions only under a declared trait.
 */
fun traitDefinitionsOf(
    notes: Map<String, List<NoteSchemaEntry>> = emptyMap(),
    seats: Map<String, List<SeatDefinition>> = emptyMap(),
    dispatch: Map<String, Map<Role, DispatchProfile>> = emptyMap(),
    dispatchBySeat: Map<String, Map<Role, Map<String, SeatDispatchOverride>>> = emptyMap(),
    resources: Map<String, List<ResourceRequirement>> = emptyMap(),
    descriptors: Map<String, TraitDescriptor> = emptyMap(),
    builds: Map<String, Boolean> = emptyMap(),
    orchestrator: Map<String, OrchestratorBinding> = emptyMap(),
    seatRules: Map<String, Map<String, List<String>>> = emptyMap(),
): Map<String, TraitDefinition> {
    val undeclared =
        (
            seats.keys + dispatch.keys + dispatchBySeat.keys + resources.keys + descriptors.keys + builds.keys + orchestrator.keys +
                seatRules.keys
        ) -
            notes.keys
    require(undeclared.isEmpty()) { "trait dimensions for traits missing from notes: $undeclared" }
    return notes.mapValues { (name, traitNotes) ->
        TraitDefinition(
            notes = traitNotes,
            seats = seats[name].orEmpty(),
            dispatch = dispatch[name].orEmpty(),
            dispatchBySeat = dispatchBySeat[name].orEmpty(),
            resources = resources[name].orEmpty(),
            descriptor = descriptors[name],
            builds = builds[name],
            orchestrator = orchestrator[name],
            seatRules = seatRules[name].orEmpty(),
        )
    }
}

/** The `orchestrator:` binding of each trait that declares one. */
fun ConfigDocument.orchestratorByTrait(): Map<String, OrchestratorBinding> =
    traits.mapNotNull { (name, trait) -> trait.orchestrator?.let { name to it } }.toMap()

/** The `seat_rules:` of each trait that declares any. */
fun ConfigDocument.seatRulesByTrait(): Map<String, Map<String, List<String>>> =
    traits.filterValues { it.seatRules.isNotEmpty() }.mapValues { it.value.seatRules }
