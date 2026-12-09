package io.github.jpicklyk.mcptask.current.server

import io.github.jpicklyk.mcptask.current.config.LayerBackedGlobalLookup
import io.github.jpicklyk.mcptask.current.platform.settings.AppConfig
import io.github.jpicklyk.mcptask.current.platform.shutdown.ShutdownCoordinator
import io.github.jpicklyk.mcptask.current.test.sqlite.SqliteTestDatabase
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.extension.RegisterExtension
import kotlin.test.assertIs
import kotlin.test.assertSame
import kotlin.test.assertTrue

/**
 * Independently authored against the frozen `task-scope`/`test-plan` notes on item `f2c50e6d` —
 * scenario S3. Oracle: `task-scope`'s Build section ("Pass `configResolver = configResolver` to the
 * TEC... Add two fields to `CompositionResult`... `advanceServiceFactory` (=
 * `toolContext.advanceServiceFactory()`)... LayerBacked switch — decided YES") and the declarations'
 * confirmation: "`toolContext.configResolver === configResolver === advanceServiceFactory.configResolver`
 * ... and `configResolver.global is LayerBackedGlobalLookup(globalConfigFile.layer())`".
 *
 * EXISTING-SURFACE per the test-plan label (`ServerComposition`/`CompositionResult` already exist).
 * Narrowest revert per the frozen plan: "drop configResolver= arg to TEC" — this makes
 * [io.github.jpicklyk.mcptask.current.server.ToolExecutionContext] fall back to its own
 * default resolver, which reads no stored versions, reddening the `pinsEnabled` assertion below. The composition no
 * longer exposes its resolver or advance service factory, so the identities are checked through the tool context.
 */
class ServerCompositionResolverWiringTest {
    @RegisterExtension
    val db = SqliteTestDatabase.perMethod()

    /** A test snapshot with the REST API disabled (the default), built from an empty environment. */
    private fun disabledApiConfig(): AppConfig = AppConfig.fromEnv { null }

    @Test
    fun `S3 - toolContext and its advanceServiceFactory share one LayerBacked EffectiveConfigResolver over the stored config`() {
        val composition =
            ServerComposition(
                appConfig = disabledApiConfig(),
                databaseManager = db.databaseManager,
                shutdownCoordinator = ShutdownCoordinator(),
            ).build()

        val configResolver = composition.toolContext.configResolver
        assertTrue(
            configResolver.pinsEnabled,
            "the composition's resolver reads stored versions, so it is the one wired into the tool context, not its default",
        )
        assertSame(
            configResolver,
            composition.toolContext.advanceServiceFactory().configResolver,
            "the tool context's configResolver must be the SAME instance wired into the advance service factory",
        )
        assertSame(
            composition.toolContext.advanceServiceFactory(),
            composition.toolContext.advanceServiceFactory(),
            "the tool context builds its advance service factory once",
        )
        assertIs<LayerBackedGlobalLookup>(
            runBlocking { configResolver.layered(null) }.global,
            "production composition must resolve global config through LayerBackedGlobalLookup, not ServiceBackedGlobalLookup",
        )
    }
}
