package io.github.jpicklyk.mcptask.current.upgrade.internal.app.steps

import io.github.jpicklyk.mcptask.current.config.ConfigAppend
import io.github.jpicklyk.mcptask.current.config.ConfigService
import io.github.jpicklyk.mcptask.current.config.ConfigStore
import io.github.jpicklyk.mcptask.current.config.ConfigValidator
import io.github.jpicklyk.mcptask.current.config.internal.app.PerRootConfigService
import io.github.jpicklyk.mcptask.current.config.internal.wire.YamlConfigDocumentParser
import io.github.jpicklyk.mcptask.current.model.config.ConfigAppendOutcome
import io.github.jpicklyk.mcptask.current.model.config.ConfigScope
import io.github.jpicklyk.mcptask.current.model.config.ConfigVersion
import io.github.jpicklyk.mcptask.current.model.config.ConfigVersionSource
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.model.item.LifecycleMode
import io.github.jpicklyk.mcptask.current.model.item.WorkItem
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import io.github.jpicklyk.mcptask.current.upgrade.DataStepKind
import io.github.jpicklyk.mcptask.current.upgrade.DataStepPhase
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import org.junit.jupiter.api.extension.RegisterExtension
import java.time.Instant
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

/**
 * The 5.0 conversion of stored config in the removed `note_schemas` form. Oracles are written by hand from the legacy
 * parser's wrap: every type became `WorkItemSchema(type, AUTO, notes)` (no traits, no seats, `builds` true), a non-list
 * type value meant no notes, a non-map section meant no types, and `work_item_schemas` won when both were present.
 */
@Timeout(value = 180, unit = TimeUnit.SECONDS)
class NoteSchemasConvertStepTest {
    @RegisterExtension
    @JvmField
    val sqlite = SqliteTestDatabase.perMethod()

    private val provider get() = sqlite.repositoryProvider()
    private val store: ConfigStore get() = provider.configStore()
    private val service get() = ConfigService(provider, YamlConfigDocumentParser, sqlite.unitOfWork(), validator = ConfigValidator())

    private val legacyYaml = "note_schemas:\n  bug-fix:\n    - key: legacy\n      role: queue\n      required: true\n"
    private val legacyCanonical = "{\"note_schemas\":{\"bug-fix\":[{\"key\":\"legacy\",\"required\":true,\"role\":\"queue\"}]}}"
    private val convertedCanonical =
        "{\"work_item_schemas\":{\"bug-fix\":{\"notes\":[{\"key\":\"legacy\",\"required\":true,\"role\":\"queue\"}]}}}"

    private suspend fun newRoot(title: String = "Root"): UUID =
        provider.workItemRepository().create(WorkItem(title = title, type = "project", depth = 0)).id

    private var tick = 0L

    private suspend fun seed(
        root: UUID?,
        yaml: String,
        canonical: String?
    ): ConfigVersion {
        val outcome =
            store.append(
                scope = if (root == null) ConfigScope.SERVER else ConfigScope.ROOT,
                rootId = root,
                append =
                    ConfigAppend(
                        yaml = yaml,
                        fingerprint = store.computeFingerprint(yaml),
                        canonicalJson = canonical,
                        modelVersion = canonical?.let { 1 },
                        source = ConfigVersionSource.MIGRATION,
                        principalId = null,
                        reqId = null,
                        warnings = emptyList()
                    ),
                now = Instant.parse("2026-03-01T10:00:00.000Z").plusMillis(tick++)
            )
        return assertIs<ConfigAppendOutcome.Applied>(outcome).version
    }

    private suspend fun runStep(): Int {
        var affected = -1
        val outcome =
            sqlite.unitOfWork().write("NoteSchemasConvertStepTest.step") {
                affected = NoteSchemasConvertStep(service).run(this)
                Outcome.Ok(Unit)
            }
        assertIs<Outcome.Ok<Unit>>(outcome)
        return affected
    }

    private suspend fun canonicalOf(version: ConfigVersion): String? = store.version(version.id)?.canonicalJson

    @Test
    fun `the step is a once step in the canonicalize phase, after config-canonicalize`() {
        val step = NoteSchemasConvertStep(service)
        assertEquals("note-schemas-convert", step.name)
        assertEquals(DataStepPhase.CONFIG_CANONICALIZE, step.phase)
        assertEquals(DataStepKind.ONCE, step.kind)
        assertEquals(setOf("config-canonicalize"), step.after)
    }

    @Test
    fun `a stored root version in the note_schemas form becomes work_item_schemas, keeps its yaml and fingerprint, and is served as the same schema`(): Unit =
        runBlocking {
            val root = newRoot()
            val legacy = seed(root, legacyYaml, legacyCanonical)

            assertEquals(1, runStep())

            val after = assertNotNull(store.version(legacy.id))
            assertEquals(convertedCanonical, after.canonicalJson)
            assertEquals(legacy.yaml, after.yaml, "version rows are history: the yaml stays as stored")
            assertEquals(legacy.fingerprint, after.fingerprint)
            val schema = assertNotNull(PerRootConfigService(store).layerAt(legacy.id)).document.workItemSchemas.getValue("bug-fix")
            assertEquals(LifecycleMode.AUTO, schema.lifecycleMode)
            assertEquals(listOf("legacy" to true), schema.notes.map { it.key to it.required })
            assertTrue(schema.builds && schema.defaultTraits.isEmpty() && schema.seats.isEmpty(), "the wrap added nothing else")
        }

    @Test
    fun `the server scope and a non-head version convert too, and a second run changes nothing`(): Unit =
        runBlocking {
            val root = newRoot()
            val oldVersion = seed(root, legacyYaml, legacyCanonical)
            val head = seed(root, "work_item_schemas: {}\n", "{\"work_item_schemas\":{}}")
            val server = seed(null, legacyYaml, legacyCanonical)

            assertEquals(2, runStep())

            assertEquals(convertedCanonical, canonicalOf(oldVersion))
            assertEquals(convertedCanonical, canonicalOf(server))
            assertEquals("{\"work_item_schemas\":{}}", canonicalOf(head), "a version already in the current form is untouched")
            assertEquals(0, runStep(), "idempotent")
        }

    @Test
    fun `both forms present keep work_item_schemas and drop note_schemas, a non-list type value means no notes, a non-map section means no types`(): Unit =
        runBlocking {
            val root = newRoot()
            val both =
                seed(
                    root,
                    "x: 1\n",
                    "{\"note_schemas\":{\"a\":[{\"key\":\"k\",\"role\":\"queue\"}]},\"work_item_schemas\":{\"b\":{\"notes\":[]}}}"
                )
            val nonList = seed(root, "x: 2\n", "{\"note_schemas\":{\"a\":\"oops\",\"b\":[{\"key\":\"k\",\"role\":\"work\"}]}}")
            val nonMap = seed(root, "x: 3\n", "{\"note_schemas\":[1,2],\"traits\":{}}")

            assertEquals(3, runStep())

            assertEquals("{\"work_item_schemas\":{\"b\":{\"notes\":[]}}}", canonicalOf(both))
            assertEquals(
                "{\"work_item_schemas\":{\"a\":{\"notes\":[]},\"b\":{\"notes\":[{\"key\":\"k\",\"role\":\"work\"}]}}}",
                canonicalOf(nonList)
            )
            assertEquals("{\"traits\":{}}", canonicalOf(nonMap))
        }

    @Test
    fun `a legacy yaml row still waiting for its canonical form converts after config-canonicalize`(): Unit =
        runBlocking {
            val root = newRoot()
            val pending = seed(root, legacyYaml, null)

            service.canonicalizeMissing()
            assertEquals(1, runStep())

            assertEquals(convertedCanonical, canonicalOf(pending))
            assertEquals(
                listOf(
                    "legacy"
                ),
                PerRootConfigService(store).layerAt(pending.id)?.document?.workItemSchemas?.get("bug-fix")?.notes?.map {
                    it.key
                }
            )
        }

    @Test
    fun `an unreadable canonical form is left alone and a row without note_schemas is not rewritten`(): Unit =
        runBlocking {
            val root = newRoot()
            val broken = seed(root, "x: 1\n", "{\"note_schemas\": [")
            val plain = seed(root, "x: 2\n", "{\"traits\":{}}")

            assertEquals(0, runStep())

            assertEquals("{\"note_schemas\": [", canonicalOf(broken))
            assertEquals("{\"traits\":{}}", canonicalOf(plain))
        }

    @Test
    fun `after the step a root whose head was in the old form takes a new push`(): Unit =
        runBlocking {
            val root = newRoot()
            seed(root, legacyYaml, legacyCanonical)
            runStep()

            val result =
                service.push(
                    root,
                    "work_item_schemas:\n  bug-fix:\n    notes:\n      - key: legacy\n        role: queue\n        required: true\n" +
                        "      - key: more\n        role: work\n"
                )

            assertTrue(result is io.github.jpicklyk.mcptask.current.config.ConfigPushResult.Success, "push: $result")
        }
}
