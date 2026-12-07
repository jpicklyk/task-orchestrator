package io.github.jpicklyk.mcptask.current.config

import io.github.jpicklyk.mcptask.current.config.internal.app.PerRootConfigService
import io.github.jpicklyk.mcptask.current.config.internal.wire.ConfigSupport
import io.github.jpicklyk.mcptask.current.config.internal.wire.GlobalConfigFile
import io.github.jpicklyk.mcptask.current.config.internal.wire.checkRemovedServerConfig
import io.github.jpicklyk.mcptask.current.config.internal.wire.configEffectiveOp
import io.github.jpicklyk.mcptask.current.config.internal.wire.configGetOp
import io.github.jpicklyk.mcptask.current.config.internal.wire.configHistoryOp
import io.github.jpicklyk.mcptask.current.config.internal.wire.configPushOp
import io.github.jpicklyk.mcptask.current.config.internal.wire.configResetOp
import io.github.jpicklyk.mcptask.current.config.internal.wire.configRollbackOp
import io.github.jpicklyk.mcptask.current.config.internal.wire.configRulesOp
import io.github.jpicklyk.mcptask.current.config.internal.wire.configSchemaRoute
import io.github.jpicklyk.mcptask.current.config.internal.wire.configValidateOp
import io.github.jpicklyk.mcptask.current.config.internal.wire.productionConfigValidator
import io.github.jpicklyk.mcptask.current.model.error.Outcome
import io.github.jpicklyk.mcptask.current.platform.idempotency.JsonElementCodec
import io.github.jpicklyk.mcptask.current.platform.rest.RouteContribution
import io.github.jpicklyk.mcptask.current.platform.tool.OpsToolSpec
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonObject
import java.nio.file.Path

/** The `config` tool name. */
const val CONFIG_TOOL = "config"

/** The config slice's contributions to the server: the `config` tool, its schema route and its config sources. */
object ConfigTools {
    /** The route that publishes the config JSON Schema. */
    fun schemaRoute(): RouteContribution = RouteContribution { it.configSchemaRoute() }

    /**
     * The mounted global config file at [path], loaded and checked now: a broken file or a removed server setting
     * ([envResolver] reads the environment) throws here, so startup fails before anything else is wired.
     */
    fun globalConfigFile(
        path: Path,
        envResolver: (String) -> String?
    ): ConfigFileSource {
        val file = GlobalConfigFile(path)
        file.layer()
        checkRemovedServerConfig(file, envResolver)
        return file
    }

    /** The reader of the stored config versions over [store]; one instance holds the last-known-good cache. */
    fun storedConfig(store: ConfigStore): StoredConfigSource = PerRootConfigService(store)

    /**
     * The stored server config head's warnings (empty without a [configService]), with an unreadable or unloadable
     * head as the config tool's typed errors.
     */
    suspend fun serverHeadWarnings(configService: ConfigService?): Outcome<List<String>> =
        ConfigSupport.guarded { Outcome.Ok(configService?.serverHead()?.warnings ?: emptyList()) }

    /** The admission check for pushed config, with the published JSON Schema pass. */
    fun validator(): ConfigValidator = productionConfigValidator()

    /**
     * The `config` tool (plan section 4.1, Q23): read, validate, write and inspect per-root config and rule text in
     * one `ops[]` call. It replaces `manage_project_config`, `query_rules` and the per-root config, rule and
     * config-discovery REST routes. Each op lives in its own file; every op is orchestration-only.
     */
    fun tool(): OpsToolSpec<JsonElement> =
        OpsToolSpec(
            name = CONFIG_TOOL,
            description =
                "Per-root config and rules. Each ops[] element has an op: get, history, push, validate, rollback, reset " +
                    "(a root's versioned config document), effective (the resolved view), or rules (rule text). Reads need " +
                    "the read capability, push, rollback and reset the write-config capability. rootId is a depth-0 item.",
            ops =
                listOf(
                    configGetOp,
                    configHistoryOp,
                    configPushOp,
                    configValidateOp,
                    configRollbackOp,
                    configResetOp,
                    configEffectiveOp,
                    configRulesOp
                ),
            codec = JsonElementCodec,
            element = { it.jsonObject }
        )
}
