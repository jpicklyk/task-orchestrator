package io.github.jpicklyk.mcptask.current.config.internal.wire

import io.github.jpicklyk.mcptask.current.config.ConfigSource
import io.github.jpicklyk.mcptask.current.config.ConfigStoreProvider
import io.github.jpicklyk.mcptask.current.config.ConfigToolServices
import io.github.jpicklyk.mcptask.current.config.OrchestratorBinding
import io.github.jpicklyk.mcptask.current.config.RunStep
import io.github.jpicklyk.mcptask.current.config.SchemaMatch
import io.github.jpicklyk.mcptask.current.config.TraitDescriptor
import io.github.jpicklyk.mcptask.current.model.error.ErrorCode
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.lease.ResourceRequirement
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.schema.DispatchProfile
import io.github.jpicklyk.mcptask.current.model.schema.SkillMode
import io.github.jpicklyk.mcptask.current.platform.call.ApiCapability
import io.github.jpicklyk.mcptask.current.platform.request.Doc
import io.github.jpicklyk.mcptask.current.platform.rest.dto.DispatchProfileDto
import io.github.jpicklyk.mcptask.current.platform.rest.dto.EffectiveConfigDto
import io.github.jpicklyk.mcptask.current.platform.rest.dto.EffectiveSchemaDto
import io.github.jpicklyk.mcptask.current.platform.rest.dto.NoteSchemaEntryDto
import io.github.jpicklyk.mcptask.current.platform.rest.dto.OrchestratorBindingDto
import io.github.jpicklyk.mcptask.current.platform.rest.dto.ResourceRequirementDto
import io.github.jpicklyk.mcptask.current.platform.rest.dto.RunStepDto
import io.github.jpicklyk.mcptask.current.platform.rest.dto.SatisfiedByDto
import io.github.jpicklyk.mcptask.current.platform.rest.dto.TraitDto
import io.github.jpicklyk.mcptask.current.platform.support.IdRef
import io.github.jpicklyk.mcptask.current.platform.tool.OpSpec
import io.github.jpicklyk.mcptask.current.platform.tool.orchestration
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.serializer
import java.util.UUID

private val effectiveJson = Json

/** A `config` `effective` element: the resolved config view of one root, or of the server set. */
@Serializable
data class ConfigEffectiveRequest(
    @Doc(ConfigDocs.ROOT_ID) val rootId: IdRef? = null
)

internal val configEffectiveOp =
    OpSpec<ConfigToolServices, ConfigEffectiveRequest, JsonElement, ConfigStoreProvider>(
        name = "effective",
        doc =
            "The resolved config view: every type's schema, the traits, the status graph and the layer fingerprints. With " +
                "rootId it is that root's config layered over the server's; without it, the server config alone.",
        profiles = orchestration(),
        capability = ApiCapability.READ,
        services = ConfigToolServices::class,
        stores = ConfigStoreProvider::class,
        request = serializer<ConfigEffectiveRequest>(),
        errors = setOf(ErrorCode.NOT_FOUND, ErrorCode.AMBIGUOUS_ID, ErrorCode.FORBIDDEN, ErrorCode.CONFIG_INVALID),
        execute = { env, ctx, req ->
            val rootId: UUID? =
                if (req.rootId == null) {
                    null
                } else {
                    when (val r = ConfigSupport.resolveRoot(env, ctx, req.rootId)) {
                        is Outcome.Err -> return@OpSpec r
                        is Outcome.Ok -> r.value
                    }
                }
            ConfigSupport.guarded {
                val layered = env.configResolver.layered(rootId)
                val entries = layered.typeKeys().mapNotNull { key -> layered.resolveTypeSchema(key)?.let { key to it } }
                val traits =
                    layered.traitNames().mapNotNull { name ->
                        val notes = layered.traitNotes(name) ?: return@mapNotNull null
                        traitDto(
                            name,
                            notes,
                            layered.traitDispatch(name),
                            layered.traitResources(name),
                            layered.traitDescriptor(name),
                            layered.traitBuilds(name),
                            layered.traitOrchestratorBinding(name),
                        )
                    }
                val dto =
                    EffectiveConfigDto(
                        rootId = rootId?.toString(),
                        schemas = entries.map { (key, match) -> match.toDto(key) },
                        traits = traits,
                        types = entries.map { (key, _) -> key },
                        statusGraph =
                            env.statusGraphs.buildStatusGraph(
                                LinkedHashMap(
                                    entries.associate { (key, match) ->
                                        key to match.schema
                                    }
                                )
                            ),
                        defaultSchema = entries.firstOrNull { (key, _) -> key == "default" }?.second?.toDto("default"),
                        globalFingerprint = layered.global.fingerprint(),
                        perRootFingerprint = layered.perRoot?.fingerprint,
                        orchestrator = layered.orchestratorBinding().toDto(),
                        runSteps = layered.runSteps()?.map { it.toDto() }
                    )
                Outcome.Ok(effectiveJson.encodeToJsonElement(EffectiveConfigDto.serializer(), dto))
            }
        }
    )

private fun NoteSchemaEntry.toDto(): NoteSchemaEntryDto =
    NoteSchemaEntryDto(
        key = key,
        role = role.name.lowercase(),
        required = required,
        description = description,
        guidance = guidance,
        skill = skill,
        skills = skills.takeIf { it.size >= 2 },
        skillMode = skillMode.takeIf { it == SkillMode.METHOD_ON_DIFF }?.wire,
        maxLength = maxLength,
        shared = shared.takeIf { it },
        purpose = purpose?.wire,
        satisfiedBy =
            satisfiedBy?.let {
                SatisfiedByDto(it.decisionClass, it.options, it.conditionalOptions.takeIf { keys -> keys.isNotEmpty() })
            }
    )

private fun RunStep.toDto(): RunStepDto = RunStepDto(step = step, runWhen = runWhen, skill = skill, rule = rule, appliesTo = appliesTo)

private fun DispatchProfile.toDto(): DispatchProfileDto = DispatchProfileDto(agent = agent, model = model, effort = effort)

private fun ResourceRequirement.toDto(): ResourceRequirementDto =
    ResourceRequirementDto(key = key, mode = mode.name.lowercase(), ttlSeconds = ttlSeconds)

/**
 * `dispatch`, `resources`, `description` and `appliesWhen` are omitted (null), never empty, when the trait declares none;
 * `builds` is emitted only when false.
 */
private fun traitDto(
    name: String,
    notes: List<NoteSchemaEntry>,
    dispatch: Map<Role, DispatchProfile>,
    resources: List<ResourceRequirement>,
    descriptor: TraitDescriptor?,
    builds: Boolean?,
    orchestrator: OrchestratorBinding?
): TraitDto =
    TraitDto(
        name = name,
        notes = notes.map { it.toDto() },
        dispatch =
            if (dispatch.isEmpty()) {
                null
            } else {
                dispatch.entries.associate { (role, profile) ->
                    role.name.lowercase() to
                        profile.toDto()
                }
            },
        resources = if (resources.isEmpty()) null else resources.map { it.toDto() },
        description = descriptor?.description,
        appliesWhen = descriptor?.appliesWhen,
        builds = if (builds == false) false else null,
        orchestrator = orchestrator?.toDto()
    )

/** Null when the binding declares nothing, so the member is omitted. */
private fun OrchestratorBinding.toDto(): OrchestratorBindingDto? =
    if (isEmpty) {
        null
    } else {
        OrchestratorBindingDto(
            rules = rules,
            skills = skills
        )
    }

private fun SchemaMatch.toDto(queriedType: String): EffectiveSchemaDto =
    EffectiveSchemaDto(
        type = queriedType,
        matchedType = schema.type,
        configSource = if (source == ConfigSource.PER_ROOT) "per-root" else "global",
        configFingerprint = fingerprint,
        lifecycleMode = schema.lifecycleMode.name.lowercase(),
        hasReviewPhase = schema.hasReviewPhase(),
        notes = schema.notes.map { it.toDto() },
        defaultTraits = schema.defaultTraits,
        builds = if (schema.builds) null else false
    )
