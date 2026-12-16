package io.github.jpicklyk.mcptask.current.platform.settings

import org.slf4j.LoggerFactory
import kotlin.time.Duration
import kotlin.time.Duration.Companion.minutes

/**
 * `FTS_INTEGRITY`: whether startup runs the per-table FTS5 `integrity-check` (cost grows with the indexed bytes:
 * about 2.6 s at 100k notes). [OFF] skips only that check; the FTS inventory check always runs.
 */
enum class FtsIntegrityMode {
    STARTUP,
    OFF,
    ;

    companion object {
        private val logger = LoggerFactory.getLogger(FtsIntegrityMode::class.java)

        /**
         * Parses `FTS_INTEGRITY` (`startup` | `off`, case-insensitive, trimmed). Unset returns [STARTUP] silently; any
         * other value logs a WARN naming the variable and the raw value, then returns [STARTUP] (the [EnvBoolean.parse]
         * convention: a bad value never fails startup).
         */
        fun parse(raw: String?): FtsIntegrityMode {
            if (raw == null) return STARTUP
            return when (raw.trim().lowercase()) {
                "startup" -> STARTUP
                "off" -> OFF
                else -> {
                    logger.warn("Environment variable 'FTS_INTEGRITY' has unrecognized value '{}'; using default startup", raw)
                    STARTUP
                }
            }
        }
    }
}

/**
 * Immutable, typed snapshot of every environment variable the application reads.
 *
 * Historically each call site read its own environment variable inline via [System.getenv],
 * scattering defaults and parsing rules across the codebase (routes, services, config loaders,
 * the database layer). [AppConfig] consolidates those reads into a single startup snapshot so:
 *
 *  - the environment is read **once** at startup ([fromEnv]) and never mutated afterward,
 *  - defaults and precedence live in **one** place,
 *  - call sites receive typed values through constructors/parameters instead of reaching for
 *    [System.getenv], which makes them trivially testable without mutating the JVM environment.
 *
 * This is a **structural** refactor: every field below preserves the exact env-var name, default,
 * and parsing rule that previously lived at the call site. See the per-field docs for the original
 * source location.
 *
 * Validation that throws on misconfiguration (the REST API auth config) intentionally stays in its
 * existing loader class (`ApiAuthConfigLoader`);
 * it already accepts an injectable `envResolver`. The
 * composition root passes [envResolver] into it so it reads from the same source as this
 * snapshot, preserving its fail-fast behavior unchanged. `LOG_LEVEL` is read by `logback.xml`, not
 * through this snapshot.
 *
 * @property envResolver the raw resolver used to build this snapshot, retained so loaders that do
 *   their own validated parsing can be constructed against the same environment source.
 */
data class AppConfig(
    // ---- MCP server / transport (CurrentMcpServer) ----
    val mcpServerName: String,
    val mcpTransport: McpTransport,
    val mcpHttpHost: String,
    val mcpHttpPort: Int,
    /** `MCP_ALLOWED_HOSTS` — raw, unvalidated CSV of extra hosts for the Host-header allowlist;
     *  default empty (loopback-only). Validation and matching semantics live in
     *  `installHostAllowlist` (server.mcp). */
    val mcpAllowedHosts: List<String>,
    /** `MCP_ALLOW_UNAUTHENTICATED` -- the V9 opt-in: with `MCP_TRANSPORT=http` and the REST API disabled, `/mcp` serves as
     *  the local principal only when this is true; otherwise startup fails. Default false; parsed with
     *  [EnvBoolean.require], so an unrecognized value fails startup. Ignored by stdio and by a credential API mode. */
    val mcpAllowUnauthenticated: Boolean = false,
    // ---- Database (DatabaseManager) ----
    val databasePath: String,
    val agentConfigDir: String?,
    val databaseMaxConnections: Int,
    val databaseBusyTimeoutMs: Long,
    /** Raw, unparsed value of DATABASE_BUSY_TIMEOUT_MS: retained so DatabaseManager can log which case applied
     *  (set / unset; the below-floor case is [databaseBusyTimeoutClamped]) without re-reading env. */
    val databaseBusyTimeoutRaw: String?,
    /** True when DATABASE_BUSY_TIMEOUT_MS was set below the 100 ms floor and [databaseBusyTimeoutMs] is the floor instead. */
    val databaseBusyTimeoutClamped: Boolean = false,
    // ---- Flyway (FlywayDatabaseSchemaManager) ----
    val flywayRepair: Boolean,
    /** `DB_COMPACT_ON_UPGRADE` -- when true (default), [io.github.jpicklyk.mcptask.current.platform.sqlite.DatabaseManager.updateSchema]
     *  runs the one-time post-V17 startup compaction ([io.github.jpicklyk.mcptask.current.platform.sqlite.StartupCompaction])
     *  after a successful Flyway-mode schema update. Set to `false` to opt out (e.g. to run the
     *  offline compaction runbook manually instead). */
    val dbCompactOnUpgrade: Boolean = true,
    /** UPGRADE_BACKUP -- when true (default), a 3.x database file (schema version <= 17) is copied to <db>.pre-4.0.<UTC stamp>.bak and verified before the first 4.0 migration; a failed copy fails startup (Reason.UPGRADE_BACKUP). `false` skips with one WARN. */
    val upgradeBackup: Boolean = true,
    /** `USE_FLYWAY` is ignored (Flyway is the only schema path); true when it is set so startup can warn. Not a parsed boolean. */
    val ignoredUseFlywaySet: Boolean = false,
    /** Raw `SCHEMA_MODE` (`migrate` | `validate`); parsed by `SchemaMode.parse` where the schema manager is built, so a bad value still fails startup there. */
    val schemaModeRaw: String? = null,
    /** Raw `MCP_TOOL_PROFILE` (`knowledge` | `orchestration`); parsed by `ToolProfile.parse` at startup (infrastructure must not import the interfaces layer). Absent/blank means orchestration. */
    val mcpToolProfileRaw: String? = null,
    /** `FTS_INTEGRITY` (`startup` default | `off`) -- whether startup runs the FTS5 integrity check ([FtsIntegrityMode]). */
    val ftsIntegrity: FtsIntegrityMode = FtsIntegrityMode.STARTUP,
    /** `RESOURCE_LEASES_ENFORCED` -- the lease kill switch, read ONCE at startup (restart to change). Default true; false skips the lease gate and acquisition on every advance. */
    val resourceLeasesEnforced: Boolean = true,
    /** `RETENTION_CALL_LOG_DAYS` / `RETENTION_EVENTS_DAYS` / `RETENTION_AUDIT_EVENTS_DAYS` / `RETENTION_LEASE_HISTORY_DAYS` ([RetentionSettings.parse]); an invalid value fails startup. */
    val retention: RetentionSettings = RetentionSettings.DEFAULT,
    /** `MCP_SESSION_IDLE_TIMEOUT_MINUTES` (default 120): idle time after which the SDK closes an MCP session; also the idle TTL of `McpSessionPrincipals`. A blank, zero, negative or non-integer value fails startup. */
    val mcpSessionIdleTimeout: Duration = DEFAULT_MCP_SESSION_IDLE_TIMEOUT,
    // ---- REST API: SSE / events ----
    val apiAllowQueryTokenForSse: Boolean,
    val apiSseAuthCheckIntervalSeconds: Int,
    val apiSseBufferSize: Int,
    // ---- REST API: note attribution redaction ----
    val apiRedactNoteAttribution: Boolean,
    // ---- CORS (CorsConfig) ----
    val corsAllowedOrigins: List<String>,
    val corsAllowedMethods: List<String>,
    val corsAllowedHeaders: List<String>,
    val corsExposeHeaders: List<String>,
    val corsMaxAgeSeconds: Long,
    // ---- Readiness (ReadinessMarker, checked with `<runtime> exec <container> test -f`) ----
    val readinessFile: String,
    // ---- Raw env resolver (for validated loaders that parse env themselves) ----
    val envResolver: (String) -> String?,
) {
    companion object {
        private const val MCP_SESSION_IDLE_TIMEOUT_VAR = "MCP_SESSION_IDLE_TIMEOUT_MINUTES"

        /** The default of `MCP_SESSION_IDLE_TIMEOUT_MINUTES`: 2 hours. */
        val DEFAULT_MCP_SESSION_IDLE_TIMEOUT: Duration = 120.minutes

        /**
         * Parses `MCP_SESSION_IDLE_TIMEOUT_MINUTES`: unset is the default; anything but a positive whole number within
         * the Int range throws [IllegalArgumentException], as the `RETENTION_*` variables do. The Int bound also keeps
         * a huge value from overflowing to an infinite Duration, which would silently disable session expiry.
         */
        private fun parseMcpSessionIdleTimeout(raw: String?): Duration {
            if (raw == null) return DEFAULT_MCP_SESSION_IDLE_TIMEOUT
            val parsed = raw.trim().toIntOrNull()
            require(parsed != null && parsed > 0) {
                "Environment variable '$MCP_SESSION_IDLE_TIMEOUT_VAR' has invalid value '$raw': expected a positive whole number of minutes"
            }
            return parsed.minutes
        }

        // Readiness marker default — mirrors the Dockerfile's READINESS_FILE default.
        internal const val DEFAULT_READINESS_FILE = "/tmp/mcp-task-orchestrator.ready"

        // Default lists for CORS — mirror CorsConfig.configureCors.
        internal val DEFAULT_CORS_METHODS = listOf("GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS")
        internal val DEFAULT_CORS_HEADERS = listOf("Authorization", "Content-Type", "If-Match", "X-Client-Host")
        internal val DEFAULT_CORS_EXPOSE_HEADERS = listOf("ETag", "Last-Event-ID", "Retry-After", "X-Req-Id")

        /**
         * Reads the environment once and returns a typed snapshot.
         *
         * @param env the environment-variable resolver. Defaults to [System.getenv]; tests inject a
         *   fake (e.g. a map lookup) to avoid mutating the JVM environment.
         */
        fun fromEnv(env: (String) -> String? = System::getenv): AppConfig {
            val busyTimeout = resolveBusyTimeout(env("DATABASE_BUSY_TIMEOUT_MS"))
            return AppConfig(
                // MCP server / transport — preserves CurrentMcpServer defaults.
                mcpServerName = env("MCP_SERVER_NAME") ?: "mcp-task-orchestrator-current",
                mcpTransport = McpTransport.resolve(env("MCP_TRANSPORT")),
                mcpHttpHost = env("MCP_HTTP_HOST") ?: "0.0.0.0",
                mcpHttpPort = parseInt("MCP_HTTP_PORT", env("MCP_HTTP_PORT"), 3001),
                mcpAllowedHosts = parseCsv(env("MCP_ALLOWED_HOSTS")) ?: emptyList(),
                // V9 opt-in -- fail fast on an unrecognized value (EnvBoolean.require), like API_ENABLED.
                mcpAllowUnauthenticated =
                    EnvBoolean.require("MCP_ALLOW_UNAUTHENTICATED", env("MCP_ALLOW_UNAUTHENTICATED"), false),
                // Database.
                databasePath = env("DATABASE_PATH") ?: "data/current-tasks.db",
                agentConfigDir = env("AGENT_CONFIG_DIR"),
                databaseMaxConnections = parseInt("DATABASE_MAX_CONNECTIONS", env("DATABASE_MAX_CONNECTIONS"), 10),
                databaseBusyTimeoutMs = busyTimeout.ms,
                databaseBusyTimeoutRaw = env("DATABASE_BUSY_TIMEOUT_MS"),
                databaseBusyTimeoutClamped = busyTimeout.clamped,
                // Flyway.
                flywayRepair = EnvBoolean.parse("FLYWAY_REPAIR", env("FLYWAY_REPAIR"), false),
                dbCompactOnUpgrade = EnvBoolean.parse("DB_COMPACT_ON_UPGRADE", env("DB_COMPACT_ON_UPGRADE"), true),
                upgradeBackup = EnvBoolean.parse("UPGRADE_BACKUP", env("UPGRADE_BACKUP"), true),
                ignoredUseFlywaySet = env("USE_FLYWAY") != null,
                schemaModeRaw = env("SCHEMA_MODE"),
                mcpToolProfileRaw = env("MCP_TOOL_PROFILE"),
                ftsIntegrity = FtsIntegrityMode.parse(env("FTS_INTEGRITY")),
                resourceLeasesEnforced = EnvBoolean.parse("RESOURCE_LEASES_ENFORCED", env("RESOURCE_LEASES_ENFORCED"), true),
                // Retention windows -- an invalid value throws IllegalArgumentException and fails startup.
                retention = RetentionSettings.parse(env),
                mcpSessionIdleTimeout = parseMcpSessionIdleTimeout(env("MCP_SESSION_IDLE_TIMEOUT_MINUTES")),
                // REST API SSE / events.
                apiAllowQueryTokenForSse =
                    EnvBoolean.parse("API_ALLOW_QUERY_TOKEN_FOR_SSE", env("API_ALLOW_QUERY_TOKEN_FOR_SSE"), false),
                apiSseAuthCheckIntervalSeconds =
                    parseInt("API_SSE_AUTH_CHECK_INTERVAL_SECONDS", env("API_SSE_AUTH_CHECK_INTERVAL_SECONDS"), 30),
                apiSseBufferSize = parseInt("API_SSE_BUFFER_SIZE", env("API_SSE_BUFFER_SIZE"), 1000),
                // REST API redaction — default true (redact); unified EnvBoolean vocabulary
                // (true/1/yes vs false/0/no) now disables via "0"/"no" too, not only "false".
                apiRedactNoteAttribution =
                    EnvBoolean.parse("API_REDACT_NOTE_ATTRIBUTION", env("API_REDACT_NOTE_ATTRIBUTION"), true),
                // CORS — comma-separated lists, blank entries dropped; defaults mirror CorsConfig.
                corsAllowedOrigins = parseCsv(env("CORS_ALLOWED_ORIGINS")) ?: emptyList(),
                corsAllowedMethods = parseCsv(env("CORS_ALLOWED_METHODS")) ?: DEFAULT_CORS_METHODS,
                corsAllowedHeaders = parseCsv(env("CORS_ALLOWED_HEADERS")) ?: DEFAULT_CORS_HEADERS,
                corsExposeHeaders = parseCsv(env("CORS_EXPOSE_HEADERS")) ?: DEFAULT_CORS_EXPOSE_HEADERS,
                corsMaxAgeSeconds = parseLong("CORS_MAX_AGE_SECONDS", env("CORS_MAX_AGE_SECONDS"), 3600L),
                // Readiness marker — plain string, no boolean parsing involved.
                readinessFile = env("READINESS_FILE") ?: DEFAULT_READINESS_FILE,
                envResolver = env,
            )
        }

        /**
         * Resolves the directory that contains the `.taskorchestrator/` config folder, applying the
         * canonical `AGENT_CONFIG_DIR → user.dir` fallback. The composition root builds the base
         * directory ONCE from this and hands it to every consumer.
         */
        fun resolveConfigBaseDir(agentConfigDir: String?): String = agentConfigDir ?: System.getProperty("user.dir")

        // ---- Pure parsing helpers (preserve original call-site semantics exactly) ----

        /**
         * Comma-separated env list → trimmed, blank-filtered list, or `null` when unset so callers
         * can apply their own default. Mirrors the CorsConfig parsing.
         */
        internal fun parseCsv(raw: String?): List<String>? = raw?.split(",")?.map { it.trim() }?.filter { it.isNotBlank() }

        /** A whole-number variable: unset is [default]; a set value that is not a whole number throws [IllegalArgumentException]. */
        internal fun parseInt(
            name: String,
            raw: String?,
            default: Int
        ): Int {
            if (raw == null) return default
            return raw.trim().toIntOrNull() ?: throw invalidNumber(name, raw)
        }

        /** The [Long] counterpart of [parseInt]. */
        internal fun parseLong(
            name: String,
            raw: String?,
            default: Long
        ): Long {
            if (raw == null) return default
            return raw.trim().toLongOrNull() ?: throw invalidNumber(name, raw)
        }

        private fun invalidNumber(
            name: String,
            raw: String
        ) = IllegalArgumentException("Environment variable '$name' has invalid value '$raw': expected a whole number")

        /** The resolved `DATABASE_BUSY_TIMEOUT_MS` and whether the set value was raised to the floor. */
        internal class BusyTimeout(
            val ms: Long,
            val clamped: Boolean
        )

        /**
         * Resolves DATABASE_BUSY_TIMEOUT_MS: unset -> default 5000 ms, below the 100 ms floor -> 100 ms (clamped), not a
         * whole number -> [IllegalArgumentException].
         */
        internal fun resolveBusyTimeout(rawValue: String?): BusyTimeout {
            val parsed = parseLong("DATABASE_BUSY_TIMEOUT_MS", rawValue, DEFAULT_BUSY_TIMEOUT_MS)
            return if (parsed < MIN_BUSY_TIMEOUT_MS) BusyTimeout(MIN_BUSY_TIMEOUT_MS, true) else BusyTimeout(parsed, false)
        }

        internal fun resolveBusyTimeoutMs(rawValue: String?): Long = resolveBusyTimeout(rawValue).ms

        internal const val DEFAULT_BUSY_TIMEOUT_MS = 5000L
        internal const val MIN_BUSY_TIMEOUT_MS = 100L
    }
}
