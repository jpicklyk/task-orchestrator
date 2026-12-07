package io.github.jpicklyk.mcptask.current.architecture

/**
 * The slice-layout rule engine behind [SliceArchitectureTest], kept pure (paths and texts in, violations out) so
 * [SliceRulesTest] can prove each rule on synthetic input.
 *
 * Every fact comes from the path (relative to the `current/` source root): `model/` is the shared model, `platform/<folder>/`
 * the platform, `server/` and a root file the host, and any other first folder is a slice. `<s>/F.kt` is the slice's public
 * surface; below it only `<s>/internal/{domain,app,sqlite,wire}/..` exists. A top declaration whose name ends in `Tools` is a
 * tool contribution. A platform folder is an adapter when one of its files imports Exposed, SQLite, Ktor or the MCP SDK.
 *
 * A reference is an import, or a fully qualified name on a code line, read from the lexed text (comments gone, literal
 * contents blanked); the `package` line is never one.
 *
 * - M1: the model references only the model, `kotlin.*` and the `java.time` and `java.util` packages (no subpackage).
 * - M2: the model declares no `*Service`, `*Store`, `*Repository` or `*Handler` type and no `suspend fun`.
 * - S1: nothing outside a slice references its `internal` packages, or wildcard-imports any package of it.
 * - S2: the graph of slices and platform folders has no cycle.
 * - S3: the platform references only the model and the platform; only the host references the host or another slice's
 *   tool contribution.
 * - S4: `internal/domain` references only the model and itself; `internal/app` references no `internal/sqlite` or
 *   `internal/wire` of its slice and no platform adapter; `internal/sqlite` references no `internal/wire` of its slice.
 * - S6: Ktor and the MCP SDK appear only in `internal/wire`, the platform and the host.
 * - S7: a slice has no other folder than those above, and every file's package equals its folder.
 *
 * S5 (dialect confinement) is [DialectNeutralityTest].
 *
 * [codeOf] turns a file's text into what is scanned; a test replaces it to show what the lexing keeps out.
 */
internal class SliceRules(
    sources: List<GuardSupport.Source>,
    codeOf: (String) -> String = { GuardSupport.lex(it).code }
) {
    data class Violation(
        val path: String,
        val detail: String
    )

    private enum class Area { MODEL, PLATFORM, HOST, SLICE }

    /** Where a file or a referenced name lives. [folder] is the platform folder; [layer] is null for a misshaped slice path. */
    private data class Place(
        val area: Area,
        val slice: String? = null,
        val folder: String? = null,
        val layer: String? = null,
        val declaration: String? = null
    ) {
        /** The node of the dependency graph, or null for the model and the host. */
        val node: String? get() = slice ?: folder?.let { "platform/$it" }
    }

    private class Parsed(
        val path: String,
        val place: Place,
        val code: String,
        val packageName: String?,
        val imports: List<String>,
        val qualified: List<String>
    ) {
        val references: List<String> get() = imports + qualified
    }

    private val files: List<Parsed> = sources.map { parse(it.path, codeOf(it.text)) }

    /** The platform folders that are adapters, each with the file import that made it one. */
    private val adapters: Map<String, String> =
        files
            .filter { it.place.area == Area.PLATFORM }
            .flatMap { f -> f.imports.filter { name -> ADAPTER_PACKAGES.any { name.under(it) } }.map { f.place.folder!! to it } }
            .toMap()

    private fun parse(
        path: String,
        code: String
    ): Parsed {
        val lines = code.lines()
        val imports = lines.mapNotNull { IMPORT.find(it)?.groupValues?.get(1) }
        val qualified =
            lines
                .filterNot { IMPORT.containsMatchIn(it) || PACKAGE.containsMatchIn(it) }
                .flatMap { line -> QUALIFIED.findAll(line).map { it.value } }
        val packageName = lines.firstNotNullOfOrNull { PACKAGE.find(it)?.groupValues?.get(1) }
        return Parsed(path, placeOfPath(path), code, packageName, imports, qualified)
    }

    private fun placeOfPath(path: String): Place {
        val parts = path.split('/')
        val slice = GuardSupport.sliceOf(path)
        return when {
            slice != null -> Place(Area.SLICE, slice = slice, layer = layerOfPath(parts))
            parts.size > 1 && parts[0] == MODEL -> Place(Area.MODEL)
            parts.size > 1 && parts[0] == PLATFORM -> Place(Area.PLATFORM, folder = if (parts.size > 2) parts[1] else "")
            else -> Place(Area.HOST)
        }
    }

    private fun layerOfPath(parts: List<String>): String? =
        when {
            parts.size == 2 -> SURFACE
            parts.size >= 4 && parts[1] == INTERNAL -> parts[2].takeIf { it in LAYERS }
            else -> null
        }

    /** Where the referenced [name] lives, or null for a name outside this server. */
    private fun placeOfName(name: String): Place? {
        if (!name.under(ROOT)) return null
        val parts = name.removePrefix("$ROOT.").split('.')
        val first = parts[0]
        return when {
            first == MODEL -> Place(Area.MODEL)
            first == PLATFORM ->
                Place(Area.PLATFORM, folder = parts.getOrNull(1)?.takeIf { it.first().isLowerCase() }.orEmpty())
            first == HOST || parts.size < 2 || !first.first().isLowerCase() -> Place(Area.HOST)
            parts[1] == INTERNAL -> Place(Area.SLICE, slice = first, layer = parts.getOrNull(2).orEmpty())
            else -> Place(Area.SLICE, slice = first, layer = SURFACE, declaration = parts[1])
        }
    }

    private fun check(
        applies: (Parsed) -> Boolean,
        problem: (Parsed, String) -> String?
    ): List<Violation> =
        files.filter(applies).flatMap { f ->
            f.references.distinct().mapNotNull { name -> problem(f, name)?.let { Violation(f.path, it) } }
        }

    fun m1(): List<Violation> =
        check({ it.place.area == Area.MODEL }) { _, name ->
            val allowed =
                placeOfName(name)?.area == Area.MODEL ||
                    name.substringBeforeLast('.') in MODEL_JAVA_PACKAGES ||
                    name.startsWith("kotlin.")
            if (allowed) null else "M1: the model references $name"
        }

    fun m2(): List<Violation> =
        files.filter { it.place.area == Area.MODEL }.flatMap { f ->
            val types =
                SERVICE_TYPE.findAll(f.code).map { Violation(f.path, "M2: the model declares ${it.groupValues[1]}") }
            val suspending = SUSPEND_FUN.findAll(f.code).map { Violation(f.path, "M2: the model declares a suspend fun") }
            (types + suspending).toList()
        }

    fun s1(): List<Violation> =
        check({ true }) { f, name ->
            val target = placeOfName(name)
            when {
                target?.slice == null || target.slice == f.place.slice -> null
                target.layer != SURFACE -> "S1: $name is internal to ${target.slice}"
                name.endsWith(".*") -> "S1: wildcard import of ${target.slice}: $name"
                else -> null
            }
        }

    fun s2(): List<Violation> {
        val graph = mutableMapOf<String, MutableSet<String>>()
        files.forEach { f ->
            val from = f.place.node ?: return@forEach
            f.references.mapNotNull { placeOfName(it)?.node }.filter { it != from }.forEach { to ->
                graph.getOrPut(from) { sortedSetOf() } += to
            }
        }

        fun reachable(start: String): Set<String> {
            val seen = mutableSetOf<String>()
            val queue = ArrayDeque(graph[start].orEmpty())
            while (queue.isNotEmpty()) {
                val node = queue.removeFirst()
                if (seen.add(node)) queue.addAll(graph[node].orEmpty())
            }
            return seen
        }
        val reach = graph.keys.associateWith { reachable(it) }
        val cycles =
            reach.keys
                .filter { it in reach.getValue(it) }
                .map { node -> reach.getValue(node).filter { node in reach[it].orEmpty() }.sorted() }
                .distinct()
        return cycles.map { group ->
            val edges = group.flatMap { from -> graph[from].orEmpty().filter { it in group }.map { "$from -> $it" } }
            Violation(group.joinToString(", "), "S2: cycle: ${edges.joinToString("; ")}")
        }
    }

    fun s3(): List<Violation> =
        check({ it.place.area != Area.HOST }) { f, name ->
            val target = placeOfName(name) ?: return@check null
            val platformOutward = f.place.area == Area.PLATFORM && target.area != Area.MODEL && target.area != Area.PLATFORM
            val contribution = target.slice != f.place.slice && target.declaration?.endsWith(CONTRIBUTION_SUFFIX) == true
            when {
                platformOutward -> "S3: the platform references $name"
                target.area == Area.HOST -> "S3: only the host references the host: $name"
                contribution -> "S3: only the host references a tool contribution: $name"
                else -> null
            }
        }

    fun s4(): List<Violation> =
        check({ it.place.area == Area.SLICE }) { f, name ->
            val target = placeOfName(name) ?: return@check null
            val own = target.slice == f.place.slice
            when (f.place.layer) {
                DOMAIN ->
                    if (target.area == Area.MODEL || (own && target.layer == DOMAIN)) null else "S4: internal/domain references $name"
                APP -> {
                    val adapterImport = target.folder?.let { adapters[it] }
                    when {
                        own && (target.layer == SQLITE || target.layer == WIRE) -> "S4: internal/app references $name"
                        adapterImport != null ->
                            "S4: internal/app references $name; platform/${target.folder} is an adapter (it imports $adapterImport)"
                        else -> null
                    }
                }
                SQLITE -> if (own && target.layer == WIRE) "S4: internal/sqlite references $name" else null
                else -> null
            }
        }

    fun s6(): List<Violation> =
        check({ it.place.area == Area.MODEL || (it.place.area == Area.SLICE && it.place.layer != WIRE) }) { _, name ->
            if (TRANSPORTS.any { name.under(it) }) "S6: transport reference $name" else null
        }

    fun s7(): List<Violation> =
        files.flatMap { f ->
            val folder = f.path.split('/').dropLast(1)
            val expected = (listOf(ROOT) + folder).joinToString(".")
            val problems = mutableListOf<String>()
            if (f.place.area == Area.SLICE && f.place.layer == null) {
                problems += "S7: a slice holds only top files and internal/{${LAYERS.joinToString(",")}}/.."
            }
            if (f.packageName != expected) problems += "S7: package ${f.packageName} does not match the folder ($expected)"
            problems.map { Violation(f.path, it) }
        }

    private fun String.under(prefix: String): Boolean = this == prefix || startsWith("$prefix.")

    companion object {
        const val ROOT = "io.github.jpicklyk.mcptask.current"
        private const val MODEL = "model"
        private const val PLATFORM = "platform"
        private const val HOST = "server"
        private const val INTERNAL = "internal"
        private const val SURFACE = "surface"
        private const val DOMAIN = "domain"
        private const val APP = "app"
        private const val SQLITE = "sqlite"
        private const val WIRE = "wire"
        private const val CONTRIBUTION_SUFFIX = "Tools"
        private val LAYERS = listOf(DOMAIN, APP, SQLITE, WIRE)
        private val MODEL_JAVA_PACKAGES = setOf("java.time", "java.util")
        private val TRANSPORTS = listOf("io.ktor", "io.modelcontextprotocol")
        private val ADAPTER_PACKAGES = listOf("org.jetbrains.exposed", "org.sqlite") + TRANSPORTS

        private val IMPORT = Regex("""^\s*import\s+([\w.]+(?:\*)?)""")
        private val PACKAGE = Regex("""^\s*package\s+([\w.]+)""")
        private val QUALIFIED =
            Regex(
                "(?<![\\w.])(?:" + (TRANSPORTS + ROOT).joinToString("|") { Regex.escape(it) } + ")(?:\\.\\w+)+"
            )
        private val SERVICE_TYPE = Regex("""\b(?:class|interface|object|typealias)\s+(\w*(?:Service|Store|Repository|Handler))\b""")
        private val SUSPEND_FUN = Regex("""\bsuspend\s+(?:(?:inline|operator|infix|tailrec)\s+)*fun\b""")
    }
}
