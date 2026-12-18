package io.github.jpicklyk.mcptask.current.test

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.EffectiveConfigResolver
import io.github.jpicklyk.mcptask.current.config.LayerBackedGlobalLookup
import io.github.jpicklyk.mcptask.current.config.PerRootConfigSource
import io.github.jpicklyk.mcptask.current.config.TraitDefinition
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
 * A server config a test fills in AFTER building its context (e.g. a context built once in `@BeforeEach`, with each
 * test declaring the schemas it needs). Every lookup reads the CURRENT [document] through a fresh
 * [LayerBackedGlobalLookup], so resolution follows the production rules over a real [ConfigDocument].
 */
class MutableServerConfig {
    val schemas: MutableMap<String, WorkItemSchema> = linkedMapOf()
    val traits: MutableMap<String, List<NoteSchemaEntry>> = linkedMapOf()
    val traitResources: MutableMap<String, List<ResourceRequirement>> = linkedMapOf()
    val traitDispatch: MutableMap<String, Map<Role, DispatchProfile>> = linkedMapOf()
    val resourceRegistry: MutableMap<String, ResourceDefinition> = linkedMapOf()
    var fingerprint: String? = null
    var noteLimitsMode: String? = null
    var statusLabels: Map<String, String?>? = null

    /** Declares [type] with [notes] (and optional [defaultTraits]). */
    fun schema(
        type: String,
        notes: List<NoteSchemaEntry>,
        defaultTraits: List<String> = emptyList(),
    ) {
        schemas[type] = WorkItemSchema(type = type, notes = notes, defaultTraits = defaultTraits)
    }

    // One definition per trait named in any of the three maps, the `traits` keys first.
    private fun traitDefinitions(): Map<String, TraitDefinition> =
        (traits.keys + traitResources.keys + traitDispatch.keys).associateWith { name ->
            TraitDefinition(
                notes = traits[name].orEmpty(),
                resources = traitResources[name].orEmpty(),
                dispatch = traitDispatch[name].orEmpty(),
            )
        }

    /** The current server document. */
    fun document(): ConfigDocument =
        ConfigDocument(
            workItemSchemas = LinkedHashMap(schemas),
            traits = traitDefinitions(),
            resourceRegistry = LinkedHashMap(resourceRegistry),
            noteLimitsMode = noteLimitsMode,
            statusLabels = statusLabels,
        )

    /** A [GlobalConfigLookup] that reads the current [document] on every call. */
    val lookup: GlobalConfigLookup =
        object : GlobalConfigLookup {
            private fun now() = LayerBackedGlobalLookup(TestConfigResolver.layer(document(), fingerprint))

            override fun exactSchema(key: String): WorkItemSchema? = now().exactSchema(key)

            override fun schemaKeys(): Set<String> = now().schemaKeys()

            override fun traitNotes(name: String): List<NoteSchemaEntry>? = now().traitNotes(name)

            override fun traitResources(name: String): List<ResourceRequirement> = now().traitResources(name)

            override fun traitDispatch(name: String): Map<Role, DispatchProfile> = now().traitDispatch(name)

            override fun traitSeats(name: String): List<SeatDefinition> = now().traitSeats(name)

            override fun traitDispatchBySeat(name: String): Map<Role, Map<String, SeatDispatchOverride>> = now().traitDispatchBySeat(name)

            override fun resourceRegistry(): Map<String, ResourceDefinition> = now().resourceRegistry()

            override fun noteLimitsMode(): String = now().noteLimitsMode()

            override fun independencePolicy(): IndependencePolicy = now().independencePolicy()

            override fun fingerprint(): String? = now().fingerprint()

            override fun traitNames(): List<String> = now().traitNames()

            override fun statusLabel(trigger: String): String? = now().statusLabel(trigger)
        }

    /** A resolver over this server config and [perRoot]. */
    fun resolver(perRoot: PerRootConfigSource? = null): EffectiveConfigResolver = EffectiveConfigResolver(lookup, perRoot)
}
