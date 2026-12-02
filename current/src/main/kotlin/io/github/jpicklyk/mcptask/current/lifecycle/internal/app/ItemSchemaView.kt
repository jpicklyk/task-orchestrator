package io.github.jpicklyk.mcptask.current.lifecycle.internal.app

import io.github.jpicklyk.mcptask.current.config.ConfigSource
import io.github.jpicklyk.mcptask.current.config.EffectiveConfigResolver
import io.github.jpicklyk.mcptask.current.config.EffectiveOrchestratorBinding
import io.github.jpicklyk.mcptask.current.config.OrchestratorBinding
import io.github.jpicklyk.mcptask.current.config.SchemaMatch
import io.github.jpicklyk.mcptask.current.config.SchemaPinService
import io.github.jpicklyk.mcptask.current.config.ServerFeatures
import io.github.jpicklyk.mcptask.current.model.item.LifecycleMode
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.model.lease.ResourceRequirement
import io.github.jpicklyk.mcptask.current.model.run.RunSeat
import io.github.jpicklyk.mcptask.current.model.schema.DispatchProfile
import io.github.jpicklyk.mcptask.current.model.schema.PinView
import io.github.jpicklyk.mcptask.current.model.schema.WorkItemSchema
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import java.util.UUID

/**
 * The ONE builder behind the `items_read` `select=schema` view (MCP and
 * `POST /api/v1/ops/items_read`) - a surface that shows a schema must reuse [buildItemSchemaJson]
 * rather than replicate this shape, per A1 task-scope §6 AC3. Pure and JSON-in/JSON-out: no tool or
 * route framework types appear here, so REST can call it directly.
 *
 * Response shape (both entry points): `{ type, configFingerprint, configSource, schemaVersion?, stale?, notes: [...],
 * dispatch?, resources?, seats?, defaultSeats?, dispatchBySeat?, orchestrator?, features }`. `schemaVersion` (and `stale: true` when stale) is present only
 * for a pinned item (never for the type-only form); `configFingerprint` is then the PINNED layer's fingerprint. Every field beyond the pre-A1 set
 * (`seats`, `dispatchBySeat`, per-note `seat`/`independentOf`) is present only for a seat-aware
 * schema, EXCEPT `features`, which is always present (A1 task-scope §6, §9 "Alternatives" (f)).
 *
 * `defaultSeats?` is served instead of `seats` for a schema that has no seat, its default traits merged, and has a
 * lifecycle (decision 0024):
 * the server's default seats ([RunSeat.defaultSeatDefinitions], in the `seats` entry shape with `declared: false`), so a
 * client reads their phase, `enters` and `writes` from the server rather than keeping its own copy. They carry no
 * bindings and no dispatch. A seat-less schema stays seat-less: no `seats`, `dispatchBySeat` or per-note `seat`.
 *
 * `orchestrator?` is `{rules?, skills?, traits?: [{name, rules?, skills?}]}`: the layered root binding and the traits that
 * declare one, omitted when nothing is declared. A third form, [buildDeclaredTypesJson], answers
 * `{ types: [{type, lifecycle}], orchestrator?, features }` (root binding only) for neither type nor item. With no
 * matching schema [buildItemSchemaFreeJson] and [buildTypeSchemaFreeJson] answer `{schemaFree: true, defaultSeats,
 * orchestrator?, features}` (`planner` and `implementer`: no schema, so no review phase).
 */
object ItemSchemaView {
    /**
     * Builds the schema-view JSON for [item] via [resolver], or `null` when the item is in
     * schema-free mode (no schema matches its type/tags). Resolves dispatch and resource
     * requirements from the ITEM's own traits (per-item traits first, then the resolved schema's
     * `defaultTraits` — see [EffectiveConfigResolver.resolveDispatchProfile]).
     */
    suspend fun buildItemSchemaJson(
        item: WorkItem,
        resolver: EffectiveConfigResolver
    ): JsonObject? {
        val resolved = resolver.resolveSchemaWithSource(item) ?: return null
        val schema = resolved.schema
        val dispatchByRole = resolver.resolveDispatchProfiles(item, schema)
        val resourcesList = resolver.resolveResourceRequirements(item)
        val dispatchBySeat = resolver.resolveDispatchBySeat(item, schema)
        val pin = SchemaPinService(resolver).view(item)
        val binding = resolver.resolveOrchestratorBinding(item)
        return buildSchemaJson(resolved, dispatchByRole, resourcesList, dispatchBySeat, binding, pin)
    }

    /**
     * Type-only counterpart to [buildItemSchemaJson]: no item, so dispatch/resources resolve from
     * [WorkItemSchema.defaultTraits] alone (no per-item trait merge, no per-item trait order). `null`
     * when no config layer resolves [type] (its own schema or a `"default"`) under [rootId].
     */
    suspend fun buildTypeSchemaJson(
        type: String,
        rootId: UUID?,
        resolver: EffectiveConfigResolver
    ): JsonObject? {
        val resolved = resolver.resolveTypeSchema(type, rootId) ?: return null
        val schema = resolved.schema
        val dispatchByRole = resolver.resolveDispatchProfilesForType(schema.defaultTraits, rootId)
        val resourcesList = resolver.resolveResourceRequirementsForType(schema.defaultTraits, rootId)
        val dispatchBySeat = resolver.resolveDispatchBySeatForType(schema.defaultTraits, schema.seats, rootId)
        val binding = resolver.resolveOrchestratorBindingForType(schema.defaultTraits, rootId)
        val withDefaultTraits = resolver.typeSchemaWithDefaultTraits(schema, rootId)
        return buildSchemaJson(resolved, dispatchByRole, resourcesList, dispatchBySeat, binding, defaultSeatsBasis = withDefaultTraits)
    }

    /** `{schemaFree: true, defaultSeats, orchestrator?, features}` for an item no schema matches: the root binding and the item's own traits. */
    suspend fun buildItemSchemaFreeJson(
        item: WorkItem,
        resolver: EffectiveConfigResolver
    ): JsonObject = schemaFreeJson(resolver.resolveOrchestratorBinding(item))

    /** `{schemaFree: true, defaultSeats, orchestrator?, features}` for a type no schema matches: the root binding alone. */
    suspend fun buildTypeSchemaFreeJson(
        rootId: UUID?,
        resolver: EffectiveConfigResolver
    ): JsonObject = schemaFreeJson(resolver.resolveOrchestratorBindingForType(emptyList(), rootId))

    private fun schemaFreeJson(binding: EffectiveOrchestratorBinding): JsonObject =
        buildJsonObject {
            put("schemaFree", JsonPrimitive(true))
            buildDefaultSeatsJson(RunSeat.defaultSeatDefinitions(hasReviewPhase = false))?.let { put("defaultSeats", it) }
            orchestratorJson(binding)?.let { put("orchestrator", it) }
            put("features", featuresJson())
        }

    /**
     * The third form of the schema view: `{types: [{type, lifecycle}], features}` for the types declared under [rootId]
     * (server types alone when null), in key order; no notes, seats, dispatch or fingerprint. `lifecycle` is the
     * supplying layer's raw mode, lowercased. `types` is empty when nothing is declared.
     */
    suspend fun buildDeclaredTypesJson(
        rootId: UUID?,
        resolver: EffectiveConfigResolver
    ): JsonObject {
        val binding = resolver.resolveOrchestratorBindingForType(emptyList(), rootId)
        val types =
            resolver.declaredTypeLifecycles(rootId).map { (type, mode) ->
                buildJsonObject {
                    put("type", JsonPrimitive(type))
                    put("lifecycle", JsonPrimitive(mode.name.lowercase()))
                }
            }
        return buildJsonObject {
            put("types", JsonArray(types))
            orchestratorJson(binding.copy(traits = emptyMap()))?.let { put("orchestrator", it) }
            put("features", featuresJson())
        }
    }

    private fun featuresJson(): JsonArray = JsonArray(ServerFeatures.ADVERTISED.map { JsonPrimitive(it) })

    private fun buildSchemaJson(
        resolved: SchemaMatch,
        dispatchByRole: Map<Role, DispatchProfile>,
        resourcesList: List<ResourceRequirement>,
        dispatchBySeat: Map<Role, Map<String, DispatchProfile>>,
        binding: EffectiveOrchestratorBinding,
        pin: PinView? = null,
        defaultSeatsBasis: WorkItemSchema = resolved.schema
    ): JsonObject {
        val (schema, source, fingerprint) = resolved
        val seatAware = schema.isSeatAware()
        // The default seats go only to a schema that has no seat even with its default traits merged (the type path
        // serves the unmerged base schema), and that has a lifecycle.
        val defaultSeats =
            if (defaultSeatsBasis.isSeatAware() || defaultSeatsBasis.lifecycleMode == LifecycleMode.NONE) {
                emptyList()
            } else {
                RunSeat.defaultSeatDefinitions(defaultSeatsBasis.hasReviewPhase())
            }
        return buildJsonObject {
            put("type", JsonPrimitive(schema.type))
            put("configFingerprint", fingerprint?.let { JsonPrimitive(it) } ?: kotlinx.serialization.json.JsonNull)
            put("configSource", JsonPrimitive(if (source == ConfigSource.PER_ROOT) "per-root" else "global"))
            pin?.let { put("schemaVersion", schemaVersionJson(it)) }
            if (pin?.stale == true) put("stale", JsonPrimitive(true))
            put("notes", buildFullSchemaEntriesJson(schema.notes, schema.seats))
            buildDispatchByRoleJson(dispatchByRole)?.let { put("dispatch", it) }
            buildResourcesJson(resourcesList)?.let { put("resources", it) }
            if (seatAware) {
                buildSeatsJson(schema.seats)?.let { put("seats", it) }
                buildDispatchBySeatJson(dispatchBySeat)?.let { put("dispatchBySeat", it) }
            } else {
                buildDefaultSeatsJson(defaultSeats)?.let { put("defaultSeats", it) }
            }
            orchestratorJson(binding)?.let { put("orchestrator", it) }
            put("features", featuresJson())
        }
    }

    /**
     * `{rules?, skills?, traits?: [{name, rules?, skills?}]}`, or null when the root declares nothing and no trait is
     * listed. A declared empty list is served as `[]`; an absent list has no member.
     */
    private fun orchestratorJson(binding: EffectiveOrchestratorBinding): JsonObject? {
        if (binding.root.isEmpty && binding.traits.isEmpty()) return null
        return buildJsonObject {
            putBinding(binding.root)
            if (binding.traits.isNotEmpty()) {
                put(
                    "traits",
                    JsonArray(
                        binding.traits.map { (name, trait) ->
                            buildJsonObject {
                                put("name", JsonPrimitive(name))
                                putBinding(trait)
                            }
                        }
                    )
                )
            }
        }
    }

    private fun JsonObjectBuilder.putBinding(binding: OrchestratorBinding) {
        binding.rules?.let { rules -> put("rules", JsonArray(rules.map { JsonPrimitive(it) })) }
        binding.skills?.let { skills -> put("skills", JsonArray(skills.map { JsonPrimitive(it) })) }
    }

    /** `{server?, root?, key?, layer?}`: the pinned config version numbers and base schema, each omitted when null. */
    private fun schemaVersionJson(pin: PinView): JsonObject =
        buildJsonObject {
            pin.serverVersion?.let { put("server", JsonPrimitive(it)) }
            pin.rootVersion?.let { put("root", JsonPrimitive(it)) }
            pin.key?.let { put("key", JsonPrimitive(it)) }
            pin.layer?.let { put("layer", JsonPrimitive(it.wire)) }
        }
}
