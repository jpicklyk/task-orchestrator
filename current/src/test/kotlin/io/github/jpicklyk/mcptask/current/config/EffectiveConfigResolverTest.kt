package io.github.jpicklyk.mcptask.current.config

import io.github.jpicklyk.mcptask.current.config.internal.app.GlobalConfigLookup
import io.github.jpicklyk.mcptask.current.config.internal.wire.GlobalConfigFile
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.Trigger
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.model.lease.ResourceDefinition
import io.github.jpicklyk.mcptask.current.model.lease.ResourceRequirement
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.schema.DispatchProfile
import io.github.jpicklyk.mcptask.current.model.schema.WorkItemSchema
import io.github.jpicklyk.mcptask.current.test.traitDefinitionsOf
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertNull

/**
 * S6 — reproduces the LEGACY precedence facets already characterized by S1-S3 of
 * `LegacyPrecedenceCharacterizationTest`, but calling [EffectiveConfigResolver] directly with a
 * [LayerBackedGlobalLookup] and a hand-written fake [PerRootConfigSource] — no
 * `ToolExecutionContext` involved anywhere in this file. Oracle: item `ce346f52`'s frozen
 * `task-scope` quirks Q1/Q3/Q4 (type/tag precedence) and Q6-Q12 (facet merge rules), restated by
 * `test-plan` S6 as "reproduces S1-S3. No revert red; substitute: orchestrator mutation (Q1 order
 * swap; Q8 early return removed) must redden S1/S4/S6."
 *
 * NEW-SURFACE (test-plan S6): [EffectiveConfigResolver] and [LayerBackedGlobalLookup] are
 * introduced by this feature, so no source revert can yield behavioral red here — the red-proof
 * for this file is the orchestrator-run mutation named above, applied to
 * `EffectiveConfigResolver`/`LayeredConfig` and re-run against these same assertions.
 */
class EffectiveConfigResolverTest {
    private fun writeGlobalYaml(content: String): Path {
        val path = Files.createTempFile("effective-config-resolver-global", ".yaml")
        Files.writeString(path, content)
        return path
    }

    // Deliberately no "default" schema, so a total type+tag miss can be observed as a clean null
    // (S2's "resolveTypeSchema returns null on a total type miss" mirror).
    private val globalNoDefaultYaml =
        """
        work_item_schemas:
          feature-task:
            notes:
              - key: base-note-global
                role: queue
                required: false
                description: "base-global"
          container:
            notes:
              - key: container-note
                role: queue
                required: false
                description: "c"
          bug-fix:
            notes:
              - key: bug-fix-note-global
                role: queue
                required: false
                description: "bug-fix-global"
        traits:
          trait-a:
            resources: [global-resource]
            dispatch:
              work: { agent: global-agent }
            notes:
              - key: trait-a-global-note
                role: queue
                required: false
                description: "pg"
          trait-b:
            notes:
              - key: trait-b-note
                role: queue
                required: false
                description: "b"
        note_limits:
          mode: warn
        status_labels:
          start: "global-started"
          complete: "global-done"
          cascade: "global-cascaded"
        resources:
          shared-key:
            description: "global version"
            defaultTtlSeconds: 222
        """.trimIndent()

    private lateinit var globalLookup: GlobalConfigLookup

    @BeforeEach
    fun setUp() {
        val path = writeGlobalYaml(globalNoDefaultYaml)
        globalLookup =
            LayerBackedGlobalLookup(GlobalConfigFile(path).layer())
    }

    private class FakePerRootConfigSource(
        private val layers: Map<UUID, ConfigLayer?>
    ) : PerRootConfigSource {
        override suspend fun layer(rootId: UUID): ConfigLayer? = layers[rootId]
    }

    // Trait notes: [defaultTraits then item traits, distinct]; per-root trait list replaces
    // global wholesale (Q6). Resources: per-root trait entry wins the union (Q7). Dispatch:
    // per-root role map replaces global wholesale (Q8). Registry: global wins collision (Q9).
    // note_limits: per-root explicit wins (Q10). Status labels: per-root explicit null wins,
    // absent trigger falls through (Q11). availableTraits: per-root keys then global (Q12).
    private val perRootDoc =
        ConfigDocument(
            workItemSchemas =
                mapOf(
                    "feature-task" to
                        WorkItemSchema(
                            type = "feature-task",
                            defaultTraits = listOf("trait-a"),
                            notes = listOf(NoteSchemaEntry(key = "base-note", role = Role.QUEUE))
                        ),
                    "bug-fix" to
                        WorkItemSchema(
                            type = "bug-fix",
                            notes = listOf(NoteSchemaEntry(key = "bug-fix-note", role = Role.QUEUE))
                        )
                ),
            traits =
                traitDefinitionsOf(
                    notes = mapOf("trait-a" to listOf(NoteSchemaEntry(key = "trait-a-per-root-note", role = Role.QUEUE))),
                    dispatch =
                        mapOf(
                            "trait-a" to mapOf(Role.WORK to DispatchProfile(agent = "per-root-agent"))
                        ),
                    resources =
                        mapOf(
                            "trait-a" to listOf(ResourceRequirement(key = "per-root-resource"))
                        )
                ),
            resourceRegistry =
                mapOf(
                    "shared-key" to
                        ResourceDefinition(key = "shared-key", description = "per-root version", defaultTtlSeconds = 111)
                ),
            noteLimitsMode = "reject",
            statusLabels = mapOf("start" to "root-started", "complete" to null)
        )

    private fun resolverWithRoot(rootId: UUID): EffectiveConfigResolver =
        EffectiveConfigResolver(
            globalLookup,
            FakePerRootConfigSource(mapOf(rootId to ConfigLayer(perRootDoc, "pr-fp", ConfigSource.PER_ROOT)))
        )

    private fun makeItem(
        type: String?,
        tags: List<String>,
        rootId: UUID?
    ): WorkItem =
        WorkItem(
            id = UUID.randomUUID(),
            title = "S6 item",
            type = type,
            tags = if (tags.isEmpty()) null else tags.joinToString(","),
            rootId = rootId,
            depth = 0
        )

    @Test
    fun `S6 - resolveSchemaWithSource picks the per-root exact type match over global (Q1), notes trait-merged per resolveSchema`(): Unit =
        runBlocking {
            val rootId = UUID.randomUUID()
            val resolver = resolverWithRoot(rootId)

            val item = makeItem(type = "feature-task", tags = emptyList(), rootId = rootId)
            val result = resolver.resolveSchemaWithSource(item)!!

            // Per the pre-existing resolveSchemaWithSource KDoc: "Same resolution as [resolveSchema]
            // ... Trait notes are merged in identically to [resolveSchema] ... [ResolvedSchema.source]
            // and [ResolvedSchema.fingerprint] describe the base schema's provenance only." The item's
            // resolved type (feature-task) carries defaultTraits=[trait-a], so the per-root trait-a
            // note is merged in (Q6) even though source/fingerprint stay base-only (PER_ROOT / the
            // per-root row's fingerprint).
            assertEquals(ConfigSource.PER_ROOT, result.source)
            assertEquals(listOf("base-note", "trait-a-per-root-note"), result.schema.notes.map { it.key })
            assertEquals("pr-fp", result.fingerprint)
        }

    @Test
    fun `S6 - resolveSchemaWithSource falls through to the global exact type when per-root misses (Q1)`(): Unit =
        runBlocking {
            val rootId = UUID.randomUUID()
            val resolver = resolverWithRoot(rootId)

            val item = makeItem(type = "container", tags = emptyList(), rootId = rootId)
            val result = resolver.resolveSchemaWithSource(item)!!

            assertEquals(ConfigSource.GLOBAL, result.source)
            assertEquals(listOf("container-note"), result.schema.notes.map { it.key })
        }

    @Test
    fun `S6 - resolveSchemaWithSource never resolves through a tag (tags never select a schema)`(): Unit =
        runBlocking {
            val rootId = UUID.randomUUID()
            val resolver = resolverWithRoot(rootId)

            val item = makeItem(type = null, tags = listOf("container"), rootId = rootId)

            assertNull(resolver.resolveSchemaWithSource(item), "a null type uses only the default chain, and no default exists here")
        }

    @Test
    fun `S6 - neither resolveTypeSchema nor resolveSchema falls back to tags`(): Unit =
        runBlocking {
            val rootId = UUID.randomUUID()
            val resolver = resolverWithRoot(rootId)

            val typeOnly = resolver.resolveTypeSchema("unknown", rootId)
            assertNull(typeOnly, "no default schema anywhere in this fixture, and resolveTypeSchema must not consult tags")

            val itemWithTag = makeItem(type = "unknown", tags = listOf("container"), rootId = rootId)
            assertNull(resolver.resolveSchema(itemWithTag), "resolveSchema must not consult tags either")
        }

    @Test
    fun `S6 - resolveSchema merges the per-root trait wholesale over the global one, base key first (Q6)`(): Unit =
        runBlocking {
            val rootId = UUID.randomUUID()
            val resolver = resolverWithRoot(rootId)

            val item = makeItem(type = "feature-task", tags = emptyList(), rootId = rootId)
            val resolved = resolver.resolveSchema(item)!!

            assertEquals(listOf("base-note", "trait-a-per-root-note"), resolved.notes.map { it.key })
        }

    @Test
    fun `S6 - resolveResourceRequirements takes the per-root trait entry over global (Q7)`(): Unit =
        runBlocking {
            val rootId = UUID.randomUUID()
            val resolver = resolverWithRoot(rootId)

            val item = makeItem(type = "feature-task", tags = emptyList(), rootId = rootId)
            val reqs = resolver.resolveResourceRequirements(item)

            assertEquals(listOf("per-root-resource"), reqs.map { it.key })
        }

    @Test
    fun `S6 - resolveDispatchProfile takes the per-root trait entry over global (Q8)`(): Unit =
        runBlocking {
            val rootId = UUID.randomUUID()
            val resolver = resolverWithRoot(rootId)

            val item = makeItem(type = "feature-task", tags = emptyList(), rootId = rootId)
            val schema = resolver.resolveSchema(item)
            val profile = resolver.resolveDispatchProfile(item, Role.WORK, schema)

            assertEquals(DispatchProfile(agent = "per-root-agent"), profile)
        }

    @Test
    fun `S6 - resolveResourceRegistry is the server registry only, a per-root registry is ignored`(): Unit =
        runBlocking {
            val rootId = UUID.randomUUID()
            val resolver = resolverWithRoot(rootId)

            val registry = resolver.resolveResourceRegistry(rootId)

            assertEquals(1, registry.size)
            assertEquals("global version", registry["shared-key"]?.description, "the server definition is the only one")
            assertEquals(222, registry["shared-key"]?.defaultTtlSeconds)
        }

    @Test
    fun `S6 - resolveNoteLimitsMode prefers an explicit per-root value over global (Q10)`(): Unit =
        runBlocking {
            val rootId = UUID.randomUUID()
            val resolver = resolverWithRoot(rootId)

            assertEquals("reject", resolver.resolveNoteLimitsMode(rootId))
        }

    @Test
    fun `S6 - labelFor honors an explicit per-root null and falls through for a missing trigger (Q11)`(): Unit =
        runBlocking {
            val rootId = UUID.randomUUID()
            val resolver = resolverWithRoot(rootId)

            assertEquals("root-started", resolver.labelFor(rootId, Trigger.User.START, Role.WORK))
            assertNull(
                resolver.labelFor(rootId, Trigger.User.COMPLETE, Role.TERMINAL),
                "an explicit per-root null must win over the global label, not fall through"
            )
            assertEquals(
                "global-cascaded",
                resolver.labelFor(rootId, Trigger.Cascade.Complete(), Role.TERMINAL),
                "a trigger absent from the per-root map must fall through to global"
            )
        }

    @Test
    fun `S6 - availableTraits unions per-root keys then global, distinct (Q12)`(): Unit =
        runBlocking {
            val rootId = UUID.randomUUID()
            val resolver = resolverWithRoot(rootId)

            val traits = resolver.availableTraits(listOf(rootId))

            assertEquals(setOf("trait-a", "trait-b"), traits.toSet())
        }

    // Discriminates the Q1 order (PR[type] ?: PR["default"], and only then global): the per-root
    // layer here defines BOTH the item's exact type AND a "default" schema with a distinct note
    // key, and the global layer also defines that same type with a third, distinct note key. Only
    // the correctly-ordered lookup returns the per-root EXACT type's notes; a swap that checks the
    // per-root default first, or falls to global before the per-root default, would return a
    // different key set here.
    @Test
    fun `S6 - resolveSchemaWithSource and resolveTypeSchema pick the per-root EXACT type over the per-root default (Q1 order)`(): Unit =
        runBlocking {
            val rootId = UUID.randomUUID()
            val perRootWithDefault =
                ConfigDocument(
                    workItemSchemas =
                        mapOf(
                            "bug-fix" to
                                WorkItemSchema(
                                    type = "bug-fix",
                                    notes = listOf(NoteSchemaEntry(key = "per-root-exact-note", role = Role.QUEUE))
                                ),
                            "default" to
                                WorkItemSchema(
                                    type = "default",
                                    notes = listOf(NoteSchemaEntry(key = "per-root-default-note", role = Role.QUEUE))
                                )
                        ),
                    traits = emptyMap()
                )
            val resolver =
                EffectiveConfigResolver(
                    globalLookup,
                    FakePerRootConfigSource(mapOf(rootId to ConfigLayer(perRootWithDefault, "pr-default-fp", ConfigSource.PER_ROOT)))
                )

            val item = makeItem(type = "bug-fix", tags = emptyList(), rootId = rootId)
            val viaFull = resolver.resolveSchemaWithSource(item)!!
            assertEquals(ConfigSource.PER_ROOT, viaFull.source)
            assertEquals(listOf("per-root-exact-note"), viaFull.schema.notes.map { it.key })
            assertEquals("pr-default-fp", viaFull.fingerprint)

            val viaTypeOnly = resolver.resolveTypeSchema("bug-fix", rootId)!!
            assertEquals(ConfigSource.PER_ROOT, viaTypeOnly.source)
            assertEquals(listOf("per-root-exact-note"), viaTypeOnly.schema.notes.map { it.key })
        }

    // Discriminates the Q8 early return ("with an empty trait list it returns BEFORE any per-root
    // read"): a counting fake PerRootConfigSource proves zero layer() calls for an empty trait
    // list, with a one-trait call as the control showing the counter does register a real read.
    @Test
    fun `S6 - resolveDispatchProfilesForType returns before any per-root read when traits are empty (Q8 early return)`(): Unit =
        runBlocking {
            val rootId = UUID.randomUUID()
            var callCount = 0
            val countingSource =
                object : PerRootConfigSource {
                    override suspend fun layer(rootId: UUID): ConfigLayer? {
                        callCount++
                        return ConfigLayer(perRootDoc, "pr-fp", ConfigSource.PER_ROOT)
                    }
                }
            val resolver = EffectiveConfigResolver(globalLookup, countingSource)

            val emptyResult = resolver.resolveDispatchProfilesForType(emptyList(), rootId)
            assertEquals(0, callCount, "an empty trait list must return before any per-root read (Q8)")
            assertEquals(emptyMap(), emptyResult)

            val withTrait = resolver.resolveDispatchProfilesForType(listOf("trait-a"), rootId)
            assertEquals(1, callCount, "control: a non-empty trait list performs exactly one per-root read")
            assertEquals(mapOf(Role.WORK to DispatchProfile(agent = "per-root-agent")), withTrait)
        }

    // Same Q8 early return via the 3-arg resolveDispatchProfile(item, role, resolvedSchema)
    // overload: a trait-less item combined with a resolvedSchema carrying no defaultTraits must
    // never touch the per-root source.
    @Test
    fun `S6 - resolveDispatchProfile 3-arg overload returns before any per-root read for a trait-less item (Q8 early return)`(): Unit =
        runBlocking {
            val rootId = UUID.randomUUID()
            var callCount = 0
            val countingSource =
                object : PerRootConfigSource {
                    override suspend fun layer(rootId: UUID): ConfigLayer? {
                        callCount++
                        return ConfigLayer(perRootDoc, "pr-fp", ConfigSource.PER_ROOT)
                    }
                }
            val resolver = EffectiveConfigResolver(globalLookup, countingSource)

            val item = makeItem(type = "bug-fix", tags = emptyList(), rootId = rootId)
            val schemaWithNoDefaultTraits =
                WorkItemSchema(type = "bug-fix", notes = listOf(NoteSchemaEntry(key = "bug-fix-note", role = Role.QUEUE)))

            val profile = resolver.resolveDispatchProfile(item, Role.WORK, schemaWithNoDefaultTraits)

            assertEquals(
                0,
                callCount,
                "a trait-less item and a defaultTraits-free schema must return before any per-root read (Q8)"
            )
            assertNull(profile)
        }
}
