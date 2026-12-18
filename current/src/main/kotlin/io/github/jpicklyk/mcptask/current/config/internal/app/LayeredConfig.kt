package io.github.jpicklyk.mcptask.current.config.internal.app

import io.github.jpicklyk.mcptask.current.config.ConfigDocument
import io.github.jpicklyk.mcptask.current.config.ConfigLayer
import io.github.jpicklyk.mcptask.current.config.ConfigSource
import io.github.jpicklyk.mcptask.current.config.DecisionClassConfig
import io.github.jpicklyk.mcptask.current.config.OrchestratorBinding
import io.github.jpicklyk.mcptask.current.config.RunStep
import io.github.jpicklyk.mcptask.current.config.RunsConfig
import io.github.jpicklyk.mcptask.current.config.SchemaMatch
import io.github.jpicklyk.mcptask.current.config.TraitDescriptor
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.lease.ResourceDefinition
import io.github.jpicklyk.mcptask.current.model.lease.ResourceRequirement
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.run.Run
import io.github.jpicklyk.mcptask.current.model.run.RunBudget
import io.github.jpicklyk.mcptask.current.model.run.SeatDispatchOverride
import io.github.jpicklyk.mcptask.current.model.schema.DispatchProfile
import io.github.jpicklyk.mcptask.current.model.schema.IndependencePolicy
import io.github.jpicklyk.mcptask.current.model.schema.PinLayer
import io.github.jpicklyk.mcptask.current.model.schema.SeatDefinition
import io.github.jpicklyk.mcptask.current.model.schema.WorkItemSchema
import org.slf4j.LoggerFactory
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Both config layers visible to one root, and the per-layer LOOKUPS every facet reads. Pure and
 * synchronous: the per-root layer was already fetched (by `EffectiveConfigResolver.layered`) before
 * this object exists, and the server side is a [GlobalConfigLookup] consulted lazily, only at the
 * point a facet needs it. Cross-trait merging is not done here: it belongs to [TraitResolver].
 *
 * [perRoot] is null when [rootId] is null, no per-root source is wired, or the root has no usable
 * per-root config (no row, or an unparseable row).
 *
 * ## ONE PRECEDENCE RULE
 *
 * A specific declaration beats a generic one, and per-root beats the server at the same level:
 *
 * | Facet | Rule |
 * |---|---|
 * | Schema for a type | per-root exact type -> server exact type -> per-root `"default"` -> server `"default"` -> none. A null type uses only the two `"default"` steps. Tags are never consulted. |
 * | Trait (every dimension) | when the per-root `traits:` map contains the name, notes, seats, resources, dispatch (by role and by seat), description, applies_when, builds and orchestrator ALL come from the per-root entry, and a dimension it does not declare is empty; otherwise all come from the server entry |
 * | orchestrator (root) | per FIELD (`rules` and `skills`), each list whole: a per-root list that is declared replaces the server's, a silent one inherits the server's exactly, else unset (bound to nothing) |
 * | Resource registry | server only (a per-root `resources:` section is ignored) |
 * | note_limits.mode | per-root explicit value, else server |
 * | independence (A2) | per-root block wins WHOLESALE (both `mode` and `require_verified` together), else server |
 * | runs | per FIELD (`stall_after` and each budget ceiling): per-root value, else server, else default (600 / unlimited) |
 * | decision_classes | per KEY: a per-root entry replaces the server entry of the same class name (the built-ins are merged per field later, by `DecisionClasses`) |
 * | run_steps | a per-root list (an empty one included) replaces the server's whole, else the server's, else none |
 * | Status labels | per-root map wins per trigger by key presence (an explicit null included), else server |
 * | Trait names | per-root keys first, then server, distinct |
 * | Type keys | union of both layers' schema keys, sorted |
 *
 * ## Pinned resolution
 *
 * A [LayeredConfig] built for a pinned item (`EffectiveConfigResolver.forItem`) holds the pinned versions as its two
 * layers and a non-null [pinnedBase]: the base schema is then exactly the pinned key in the pinned layer (no
 * precedence walk), and a pinned key the pinned document does not declare, or a schema-free pin, resolves schema-free.
 * Every other facet reads the two layers by the table above.
 */
class LayeredConfig(
    val rootId: UUID?,
    val perRoot: ConfigLayer?,
    val global: GlobalConfigLookup,
    val pinnedBase: PinnedBase? = null,
) {
    private val perRootDocument: ConfigDocument? get() = perRoot?.document

    /**
     * The base schema (no trait merging) for an item of [type], with the supplying layer and that
     * layer's fingerprint; see the precedence table. Null when no layer has a match.
     */
    fun resolveBaseSchema(type: String?): SchemaMatch? {
        val (schema, source) = baseSchema(type) ?: return null
        return SchemaMatch(schema, source, fingerprintFor(source))
    }

    /** [resolveBaseSchema] for a known type name. */
    fun resolveTypeSchema(type: String): SchemaMatch? = resolveBaseSchema(type)

    /**
     * Every schema key an item of this root may be typed with: the per-root document's `work_item_schemas` keys plus
     * the server keys, sorted and distinct. `"default"` is a key like any other. Empty when nothing is declared.
     */
    fun typeKeys(): List<String> {
        val perRootKeys = perRootDocument?.workItemSchemas?.keys.orEmpty()
        return (perRootKeys + global.schemaKeys()).distinct().sorted()
    }

    /** True when the per-root document declares trait [name] at all: its `traits:` map contains the name. */
    fun perRootDeclaresTrait(name: String): Boolean = perRootDocument?.traits?.containsKey(name) == true

    /** Trait notes for [name] from the declaring layer (see the table); null when the trait is unknown to both. */
    fun traitNotes(name: String): List<NoteSchemaEntry>? =
        if (perRootDeclaresTrait(name)) perRootDocument?.traits?.get(name)?.notes else global.traitNotes(name)

    /** Trait resource requirements for [name] from the declaring layer; empty when that layer declares none. */
    fun traitResources(name: String): List<ResourceRequirement> =
        if (perRootDeclaresTrait(name)) {
            perRootDocument
                ?.traits
                ?.get(name)
                ?.resources
                .orEmpty()
        } else {
            global.traitResources(name)
        }

    /** Trait dispatch role map for [name] from the declaring layer; empty when that layer declares none. */
    fun traitDispatch(name: String): Map<Role, DispatchProfile> =
        if (perRootDeclaresTrait(name)) {
            perRootDocument
                ?.traits
                ?.get(name)
                ?.dispatch
                .orEmpty()
        } else {
            global.traitDispatch(name)
        }

    /** Trait by-seat dispatch overrides for [name] from the declaring layer; empty when that layer declares none. */
    fun traitDispatchBySeat(name: String): Map<Role, Map<String, SeatDispatchOverride>> =
        if (perRootDeclaresTrait(name)) {
            perRootDocument
                ?.traits
                ?.get(name)
                ?.dispatchBySeat
                .orEmpty()
        } else {
            global.traitDispatchBySeat(name)
        }

    /** Trait description and applies_when for [name] from the declaring layer; null when that layer declares neither. */
    fun traitDescriptor(name: String): TraitDescriptor? =
        if (perRootDeclaresTrait(name)) perRootDocument?.traits?.get(name)?.descriptor else global.traitDescriptor(name)

    /** Trait `builds` value for [name] from the declaring layer; null when that layer does not set it. */
    fun traitBuilds(name: String): Boolean? =
        if (perRootDeclaresTrait(name)) perRootDocument?.traits?.get(name)?.builds else global.traitBuilds(name)

    /** Trait `orchestrator:` binding for [name] from the declaring layer; null when that layer declares none. */
    fun traitOrchestratorBinding(name: String): OrchestratorBinding? =
        if (perRootDeclaresTrait(name)) perRootDocument?.traits?.get(name)?.orchestrator else global.traitOrchestratorBinding(name)

    /** Trait `seat_rules` for [name] from the declaring layer; empty when that layer declares none. */
    fun traitSeatRules(name: String): Map<String, List<String>> =
        if (perRootDeclaresTrait(name)) {
            perRootDocument
                ?.traits
                ?.get(name)
                ?.seatRules
                .orEmpty()
        } else {
            global.traitSeatRules(name)
        }

    /**
     * The effective root `orchestrator:` binding, resolved per FIELD, each list whole (decision 0024): the per-root
     * `rules` when declared, else the server's; the same for `skills`. Never null; a null field means no layer sets it.
     */
    fun orchestratorBinding(): OrchestratorBinding {
        val local = perRootDocument?.orchestrator
        val server = global.orchestratorBinding()
        return OrchestratorBinding(rules = local?.rules ?: server?.rules, skills = local?.skills ?: server?.skills)
    }

    /** Trait seats for [name] from the declaring layer; empty when that layer declares none. */
    fun traitSeats(name: String): List<SeatDefinition> =
        if (perRootDeclaresTrait(name)) {
            perRootDocument
                ?.traits
                ?.get(name)
                ?.seats
                .orEmpty()
        } else {
            global.traitSeats(name)
        }

    /**
     * The resource registry visible to [rootId]: the server's `resources:` registry only. A resource key is a
     * server-global lock/lease namespace, so a per-root `resources:` section is never honored.
     */
    fun resourceRegistry(): Map<String, ResourceDefinition> = global.resourceRegistry()

    /** `note_limits.mode`: the per-root explicit value, else the server mode. */
    fun noteLimitsMode(): String = perRootDocument?.noteLimitsMode ?: global.noteLimitsMode()

    /**
     * The effective `independence:` policy (A2): the per-root block wins WHOLESALE (both `mode`
     * and `require_verified` together), else the server policy.
     */
    fun independencePolicy(): IndependencePolicy = perRootDocument?.independence ?: global.independencePolicy()

    /**
     * The effective `runs:` settings, resolved per FIELD: the per-root value, else the server value, else the default
     * ([Run.DEFAULT_STALL_AFTER_SECONDS] for `stall_after`; unlimited for every budget ceiling). The result always
     * carries a non-null `stallAfterSeconds`; `budgets` is null when no layer sets any ceiling.
     */
    fun runsConfig(): RunsConfig {
        val local = perRootDocument?.runs
        val server = global.runsConfig()
        val localBudgets = local?.budgets
        val serverBudgets = server?.budgets
        val budgets =
            RunBudget(
                attemptsPerSeat = localBudgets?.attemptsPerSeat ?: serverBudgets?.attemptsPerSeat,
                maxActiveSeats = localBudgets?.maxActiveSeats ?: serverBudgets?.maxActiveSeats,
            )
        return RunsConfig(
            stallAfterSeconds = local?.stallAfterSeconds ?: server?.stallAfterSeconds ?: Run.DEFAULT_STALL_AFTER_SECONDS,
            budgets = budgets.takeUnless { it.isUnlimited },
        )
    }

    /**
     * The declared `decision_classes:` entries, merged per KEY: the server entries, with every per-root entry
     * replacing the server entry of the same name. Empty when no layer declares any. The built-in classes are not
     * merged here.
     */
    fun decisionClasses(): Map<String, DecisionClassConfig> =
        global.decisionClasses().orEmpty() + perRootDocument?.decisionClasses.orEmpty()

    /**
     * The effective `run_steps:` list: the per-root list when the key is declared there (empty included), else the
     * server's. Null when no layer declares the key.
     */
    fun runSteps(): List<RunStep>? = perRootDocument?.runSteps ?: global.runSteps()

    /**
     * Status label for [trigger]: the per-root `status_labels` map wins only when it contains
     * [trigger] as a key (its value may be an explicit null); otherwise the server label.
     */
    fun statusLabel(trigger: String): String? {
        val perRootLabels = perRootDocument?.statusLabels
        return if (perRootLabels != null && perRootLabels.containsKey(trigger)) {
            perRootLabels[trigger]
        } else {
            global.statusLabel(trigger)
        }
    }

    /** Trait names visible to [rootId]: per-root keys first, then the server names, distinct. */
    fun traitNames(): List<String> {
        val perRootTraits = perRootDocument?.traits?.keys.orEmpty()
        return (perRootTraits + global.traitNames()).distinct()
    }

    /**
     * Base schema and supplying layer, without fetching any fingerprint (the server fingerprint is
     * fetched lazily, only when a caller needs provenance).
     */
    internal fun baseSchema(type: String?): Pair<WorkItemSchema, ConfigSource>? = baseSchemaEntry(type)?.let { it.schema to it.source }

    /**
     * The base schema for an item of [type] with the schema KEY it was found under and the supplying layer: the
     * precedence table, or exactly [pinnedBase] when this config is pinned. Null when nothing matches.
     */
    fun baseSchemaEntry(type: String?): BaseSchemaEntry? {
        val snapshot = perRootDocument
        pinnedBase?.let { pinned ->
            val key = pinned.key ?: return null
            val entry =
                when (pinned.layer) {
                    PinLayer.ROOT -> snapshot?.workItemSchemas?.get(key)?.let { BaseSchemaEntry(key, it, ConfigSource.PER_ROOT) }
                    PinLayer.SERVER -> global.exactSchema(key)?.let { BaseSchemaEntry(key, it, ConfigSource.GLOBAL) }
                    null -> null
                }
            // A pinned key the pinned document lacks resolves schema-free (D7): the one place gates drop without
            // failing closed, so it is surfaced once per (root, layer, key).
            if (entry == null && warnedAbsentPins.add("$rootId/${pinned.layer?.wire}/$key")) {
                logger.warn(
                    "Pinned schema '{}' ({} layer) is absent from the pinned config of root {}: resolving schema-free",
                    key,
                    pinned.layer?.wire,
                    rootId
                )
            }
            return entry
        }
        if (type != null) {
            snapshot?.workItemSchemas?.get(type)?.let { return BaseSchemaEntry(type, it, ConfigSource.PER_ROOT) }
            global.exactSchema(type)?.let { return BaseSchemaEntry(type, it, ConfigSource.GLOBAL) }
        }
        snapshot?.workItemSchemas?.get(DEFAULT_TYPE)?.let { return BaseSchemaEntry(DEFAULT_TYPE, it, ConfigSource.PER_ROOT) }
        return global.exactSchema(DEFAULT_TYPE)?.let { BaseSchemaEntry(DEFAULT_TYPE, it, ConfigSource.GLOBAL) }
    }

    /** Fingerprint of the layer that supplied a base schema; the server one is fetched only for GLOBAL. */
    internal fun fingerprintFor(source: ConfigSource): String? =
        when (source) {
            ConfigSource.PER_ROOT -> perRoot?.fingerprint
            ConfigSource.GLOBAL -> global.fingerprint()
        }

    private companion object {
        /** The `"default"` schema key, the generic last resort in each layer. */
        const val DEFAULT_TYPE = "default"

        private val logger = LoggerFactory.getLogger(LayeredConfig::class.java)

        /** The absent pinned keys already warned about (bounded by the distinct pins in the database). */
        private val warnedAbsentPins: MutableSet<String> = ConcurrentHashMap.newKeySet()
    }
}

/** The base schema a pinned item resolves to: [key] in [layer], or schema-free when [key] is null. */
data class PinnedBase(
    val key: String?,
    val layer: PinLayer?
)

/** A resolved base schema: the [schema] declared under [key] by the [source] layer. */
data class BaseSchemaEntry(
    val key: String,
    val schema: WorkItemSchema,
    val source: ConfigSource
)
