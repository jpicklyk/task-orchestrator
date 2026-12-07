package io.github.jpicklyk.mcptask.current.architecture

import org.junit.jupiter.api.Test
import java.io.File
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Write-confinement guard (introduced by item 0f3eec2d, test-plan S1-S11; path rules from item b8c590f9). It replaces the receiver-name
 * regex guards ClaimWriteConfinementTest and StoreWriteConfinementTest, which a scope function, an extension receiver, a
 * store-returning call, a delegation or a callable reference could bypass.
 *
 * The mechanism is the compiler's own type resolution: the confined port methods carry a `@RequiresOptIn(level = ERROR)`
 * marker (`StoreWrite` for the item, note, dependency, config, document and link stores; `ClaimWrite` for the
 * claim and lease stores), so a call, override or callable reference through ANY receiver form fails to compile unless the
 * caller opts in. This guard confines where the marker may be named, opted into or suppressed, so the compiler guarantee
 * cannot be quietly widened. Every allowance comes from the path, so a new slice, service, port or store implementation
 * needs no edit here. A slice's public surface is `<s>/F.kt`; `<s>/internal/sqlite/..` holds its store implementations:
 *  - the marker names appear only in `platform/port/WriteConfinement.kt` (which declares them), a public surface and a
 *    slice's `internal/sqlite/`;
 *  - an OPT-IN of a marker is narrower: StoreWrite only in a public-surface `*Service.kt`, ClaimWrite only in
 *    `claim/ClaimService.kt` (the single claim writer). Outside its owner a file names a marker only in an `import` or as a
 *    bare `@M` on a function, so every opt-in spelling (use-site target, bracket form, an aliased OptIn) is refused;
 *  - no file aliases a marker (`typealias` or `import .. as`), and no file puts a marker it opts in to on a declaration, so
 *    a port or store never unlocks its own marker;
 *  - a confined port is an interface declared in a public surface with a member carrying a marker; [CONFINED] is the minimum the
 *    tree must still declare, with every overload of each listed method carrying exactly its marker;
 *  - every production override of a confined method carries the marker itself, never an `@OptIn`;
 *  - no production source suppresses the opt-in diagnostics;
 *  - no production class or object implements a confined port outside a slice's `internal/sqlite/`;
 *  - build.gradle.kts opts in to the markers for test compilation only.
 *
 * Zero tolerance, no baseline (item 0f3eec2d AC4): a violation is a finding to route through the owning service, never an allowance change.
 *
 * Oracle: item b8c590f9 task-scope (Build 1-5, Red-proofs) and AC 1-4, with review finding B1 for the opt-in spellings
 * (the Kotlin opt-in rules). The matchers are proven on synthetic sources, each
 * with a positive and a negative control, and the scans on the real tree are proven non-vacuous.
 */
internal class WriteConfinementTest {
    internal class Confined(
        val port: String,
        val marker: String,
        val methods: Set<String>
    )

    internal class Decl(
        val kind: String,
        val name: String,
        val supertypes: List<String>,
        val bodyStart: Int,
        val bodyEnd: Int
    )

    internal class Model(
        val path: String,
        val code: String,
        val decls: List<Decl>
    )

    internal class OverrideReport(
        val problems: List<String>,
        val examined: Int
    )

    internal class Member(
        val name: String,
        val isOverride: Boolean,
        val pre: String
    )

    companion object {
        const val STORE_WRITE = "StoreWrite"
        const val CLAIM_WRITE = "ClaimWrite"

        /** The file declaring both marker annotations, in the platform port folder. */
        const val MARKER_FILE = "platform/port/WriteConfinement.kt"

        /** The one file that may opt in to ClaimWrite. */
        const val CLAIM_SERVICE = "claim/ClaimService.kt"

        /** The write contract by port name: the minimum the confined ports found in the tree must still meet. */
        val CONFINED =
            listOf(
                Confined("ItemStore", STORE_WRITE, setOf("create", "update", "delete", "deleteAll", "writePins")),
                Confined("NoteStore", STORE_WRITE, setOf("upsert", "delete", "deleteByItemId")),
                Confined("DependencyStore", STORE_WRITE, setOf("create", "createBatch", "delete", "deleteByItemId")),
                Confined("ConfigStore", STORE_WRITE, setOf("append", "fillCanonical")),
                Confined("DocumentStore", STORE_WRITE, setOf("insert", "updateCurrent", "appendVersion", "setArchived", "delete")),
                Confined(
                    "LinkStore",
                    STORE_WRITE,
                    setOf("insert", "deleteFrom", "deleteFromAny", "deleteToAny", "restampRoot", "deleteByIds", "resolve", "unresolveTo")
                ),
                Confined("ClaimStore", CLAIM_WRITE, setOf("claim", "release", "clear")),
                Confined("LeaseStore", CLAIM_WRITE, setOf("acquireAll", "releaseAllForItem", "releaseAllForItems", "forceReleaseByKey"))
            )

        // ---------------------------------------------------------------------------------------------------------
        // Path predicates (S11)
        // ---------------------------------------------------------------------------------------------------------

        private fun norm(path: String): String = GuardSupport.normalizedPath(path)

        /** True when [p] is `<s>/F.kt` of a slice, its public surface. */
        private fun isSliceTop(p: String): Boolean = GuardSupport.sliceOf(p) != null && p.split('/').size == 2

        /** True when [p] is `<s>/internal/sqlite/..` of a slice. */
        private fun isSliceSqlite(p: String): Boolean {
            val parts = p.split('/')
            return GuardSupport.sliceOf(p) != null && parts.size >= 4 && parts[1] == "internal" && parts[2] == "sqlite"
        }

        fun isImplDir(path: String): Boolean = isSliceSqlite(norm(path))

        /** Marker USE (a bare annotation on a declaration) and mentions, for either marker. Opt-ins are narrower. */
        fun markerAllowed(path: String): Boolean {
            val p = norm(path)
            return p == MARKER_FILE || isSliceTop(p) || isSliceSqlite(p)
        }

        // ---------------------------------------------------------------------------------------------------------
        // Lexer: comments removed, string contents blanked (or kept), char literals neutralised
        // ---------------------------------------------------------------------------------------------------------

        private fun skipString(
            text: String,
            start: Int
        ): Int {
            val n = text.length
            if (text.startsWith("\"\"\"", start)) {
                val end = text.indexOf("\"\"\"", start + 3)
                if (end < 0) return n
                var e = end + 3
                while (e < n && text[e] == '"') e++
                return e
            }
            var j = start + 1
            while (j < n) {
                val c = text[j]
                if (c == '\\') {
                    j += 2
                } else if (c == '"') {
                    return j + 1
                } else if (c == '\n') {
                    return j
                } else if (c == '$' && j + 1 < n && text[j + 1] == '{') {
                    j = skipTemplate(text, j + 1)
                } else {
                    j++
                }
            }
            return n
        }

        private fun skipTemplate(
            text: String,
            start: Int
        ): Int {
            var depth = 0
            var j = start
            while (j < text.length) {
                val c = text[j]
                if (c == '{') {
                    depth++
                } else if (c == '}') {
                    depth--
                    if (depth == 0) return j + 1
                } else if (c == '"') {
                    j = skipString(text, j)
                    continue
                }
                j++
            }
            return text.length
        }

        private fun skipChar(
            text: String,
            i: Int,
            out: StringBuilder
        ): Int {
            if (i + 1 < text.length && text[i + 1] == '\\') {
                val j = text.indexOf('\'', i + 3)
                if (j > 0) {
                    out.append("''")
                    return j + 1
                }
            } else if (i + 2 < text.length && text[i + 2] == '\'') {
                out.append("''")
                return i + 3
            }
            out.append('\'')
            return i + 1
        }

        /** [text] without comments; string contents blanked to `""` unless [keepStrings]; char literals blanked. */
        fun clean(
            text: String,
            keepStrings: Boolean
        ): String {
            val out = StringBuilder(text.length)
            val n = text.length
            var i = 0
            while (i < n) {
                val c = text[i]
                if (c == '/' && i + 1 < n && text[i + 1] == '/') {
                    while (i < n && text[i] != '\n') i++
                } else if (c == '/' && i + 1 < n && text[i + 1] == '*') {
                    var depth = 1
                    i += 2
                    while (i < n && depth > 0) {
                        if (text.startsWith("/*", i)) {
                            depth++
                            i += 2
                        } else if (text.startsWith("*/", i)) {
                            depth--
                            i += 2
                        } else {
                            if (text[i] == '\n') out.append('\n')
                            i++
                        }
                    }
                } else if (c == '"') {
                    val e = skipString(text, i)
                    if (keepStrings) out.append(text, i, e) else out.append("\"\"")
                    i = e
                } else if (c == '\'') {
                    i = skipChar(text, i, out)
                } else {
                    out.append(c)
                    i++
                }
            }
            return out.toString()
        }

        // ---------------------------------------------------------------------------------------------------------
        // Declaration model (class / object / interface headers and bodies)
        // ---------------------------------------------------------------------------------------------------------

        private val DECL_KEYWORD = Regex("""(?<![\w.:])(class|object|interface)\b""")
        private val DECL_NAME = Regex("""^\s*(\w+)""")
        private val SUPERTYPE_NAME = Regex("""^\s*([\w.]+)""")
        private val FUN = Regex("""\bfun\s+(?:<[^>]*>\s*)?(?:[\w.<>?, ]+\.)?(\w+)\s*\(""")
        private val OVERRIDE = Regex("""\boverride\b""")
        private val ANNOTATION_ONLY = Regex("""^(?:@(?:file:)?[\w.]+(?:\([^)]*\))?\s*)+$""")
        private val OPT_IN_NAMING_MARKER = Regex("""@(?:[\w.]*\.)?OptIn\s*\([^)]*\b(?:StoreWrite|ClaimWrite)\b""")

        private fun markerAnnotation(marker: String): Regex = Regex("""@(?:[\w.]*\.)?$marker\b""")

        private fun matchingBrace(
            code: String,
            open: Int
        ): Int {
            var depth = 0
            var i = open
            while (i < code.length) {
                if (code[i] == '{') {
                    depth++
                } else if (code[i] == '}') {
                    depth--
                    if (depth == 0) return i
                }
                i++
            }
            return code.length
        }

        private fun continuesHeader(
            code: String,
            from: Int,
            newline: Int
        ): Boolean {
            val last = code.substring(from, newline).trimEnd().lastOrNull()
            var k = newline + 1
            while (k < code.length && code[k].isWhitespace()) k++
            val next = code.getOrNull(k)
            return last == ':' || last == ',' || next == ':' || next == ',' || code.startsWith("where ", k)
        }

        private fun supertypesOf(header: String): List<String> {
            var parens = 0
            var angles = 0
            var colon = -1
            for ((idx, c) in header.withIndex()) {
                if (c == '(') {
                    parens++
                } else if (c == ')') {
                    if (parens > 0) parens--
                } else if (parens == 0 && c == '<') {
                    angles++
                } else if (parens == 0 && c == '>') {
                    if (angles > 0) angles--
                } else if (parens == 0 && angles == 0 && c == ':') {
                    colon = idx
                    break
                }
            }
            if (colon < 0) return emptyList()
            val rest = header.substring(colon + 1).substringBefore(" where ")
            val parts = mutableListOf<String>()
            val current = StringBuilder()
            var p = 0
            var a = 0
            for (c in rest) {
                if (c == '(') p++
                if (c == ')' && p > 0) p--
                if (c == '<') a++
                if (c == '>' && a > 0) a--
                if (c == ',' && p == 0 && a == 0) {
                    parts += current.toString()
                    current.clear()
                } else {
                    current.append(c)
                }
            }
            parts += current.toString()
            return parts.mapNotNull {
                SUPERTYPE_NAME
                    .find(it)
                    ?.groupValues
                    ?.get(1)
                    ?.substringAfterLast('.')
            }
        }

        fun declarations(code: String): List<Decl> {
            val result = mutableListOf<Decl>()
            for (m in DECL_KEYWORD.findAll(code)) {
                val from = m.range.last + 1
                var i = from
                var parens = 0
                var bodyStart = -1
                while (i < code.length) {
                    val c = code[i]
                    if (c == '(') {
                        parens++
                    } else if (c == ')') {
                        if (parens > 0) parens--
                    } else if (c == '{' && parens == 0) {
                        bodyStart = i
                        break
                    } else if (c == ';' && parens == 0) {
                        break
                    } else if (c == '\n' && parens == 0 && !continuesHeader(code, from, i)) {
                        break
                    }
                    i++
                }
                val header = code.substring(from, i)
                val name =
                    DECL_NAME
                        .find(header)
                        ?.groupValues
                        ?.get(1)
                        .orEmpty()
                val bodyEnd = if (bodyStart >= 0) matchingBrace(code, bodyStart) else -1
                result += Decl(m.groupValues[1], name, supertypesOf(header), bodyStart, bodyEnd)
            }
            return result
        }

        fun model(source: GuardSupport.Source): Model {
            val code = clean(source.text, keepStrings = false)
            return Model(norm(source.path), code, declarations(code))
        }

        /** For a type name, the [confined] ports among itself and all its transitive supertypes (simple-name resolution). */
        private fun ancestorsResolver(
            models: List<Model>,
            confined: Set<String>
        ): (String) -> Set<String> {
            val supers = HashMap<String, MutableSet<String>>()
            models.forEach { m ->
                m.decls.forEach { d -> if (d.name.isNotEmpty()) supers.getOrPut(d.name) { mutableSetOf() }.addAll(d.supertypes) }
            }
            val cache = HashMap<String, Set<String>>()

            fun visit(
                name: String,
                seen: MutableSet<String>,
                acc: MutableSet<String>
            ) {
                if (!seen.add(name)) return
                if (name in confined) acc += name
                supers[name]?.forEach { visit(it, seen, acc) }
            }
            return { name -> cache.getOrPut(name) { mutableSetOf<String>().also { visit(name, mutableSetOf(), it) } } }
        }

        private fun innermost(
            decls: List<Decl>,
            pos: Int
        ): Decl? =
            decls
                .filter { it.bodyStart in 0 until pos && pos < it.bodyEnd }
                .minByOrNull { it.bodyEnd - it.bodyStart }

        /** The declaration head (modifiers before `fun` on its line) plus the annotation-only lines directly above it. */
        private fun preamble(
            code: String,
            funStart: Int
        ): String {
            val lineStart = code.lastIndexOf('\n', funStart) + 1
            val sb = StringBuilder(code.substring(lineStart, funStart))
            var end = lineStart
            while (end > 0) {
                val newline = end - 1
                val prevStart = code.lastIndexOf('\n', newline - 1) + 1
                val line = code.substring(prevStart, newline).trim()
                if (line.isEmpty()) {
                    end = prevStart
                } else if (ANNOTATION_ONLY.matches(line)) {
                    sb.append(' ').append(line)
                    end = prevStart
                } else {
                    break
                }
            }
            return sb.toString()
        }

        // ---------------------------------------------------------------------------------------------------------
        // Marker mentions (S1, S6, S10, S11)
        // ---------------------------------------------------------------------------------------------------------

        fun mentions(
            code: String,
            marker: String
        ): Int = Regex("""\b$marker\b""").findAll(code).count()

        private val IMPORT_LINE = Regex("""(?m)^[ \t]*import[ \t]+[\w.`]+(?:[ \t]+as[ \t]+\S+)?[ \t]*$""")
        private const val MODIFIERS =
            "override|suspend|public|internal|private|protected|open|final|abstract|operator|inline|infix|tailrec|external|actual|expect"
        private val UNTIL_FUN = Regex("""^(?:\s|@[\w.]+(?:\([^)]*\))?|(?:$MODIFIERS)\b)*fun\b""")

        /**
         * Mentions of [marker] in cleaned [code] that are neither in an `import` line nor a bare `@M` / `@pkg.M` annotation on
         * a function: an opt-in in any spelling (use-site target, bracket form, an aliased OptIn) or any other use of the name.
         */
        fun nonUseMentions(
            code: String,
            marker: String
        ): Int {
            val imports = IMPORT_LINE.findAll(code).map { it.range }.toList()
            val bareOnFun =
                markerAnnotation(marker)
                    .findAll(code)
                    .filter { UNTIL_FUN.containsMatchIn(code.substring(it.range.last + 1)) }
                    .map { it.range.last + 1 - marker.length }
                    .toSet()
            return Regex("""\b$marker\b""")
                .findAll(code)
                .count { m -> m.range.first !in bareOnFun && imports.none { m.range.first in it } }
        }

        /**
         * Marker-name mentions in [text] that the path rules refuse: every mention in a file whose [path] may not name a
         * marker; elsewhere, outside [MARKER_FILE], each mention of a marker the file is no opt-in owner of that is not an
         * import or a bare annotation on a function. The second rule refuses every opt-in spelling Kotlin accepts.
         */
        fun markerViolations(
            path: String,
            text: String
        ): Int {
            val code = clean(text, keepStrings = false)
            if (!markerAllowed(path)) return mentions(code, STORE_WRITE) + mentions(code, CLAIM_WRITE)
            if (norm(path) == MARKER_FILE) return 0
            val store = if (storeWriteOptInAllowed(path)) 0 else nonUseMentions(code, STORE_WRITE)
            val claim = if (claimWriteOptInAllowed(path)) 0 else nonUseMentions(code, CLAIM_WRITE)
            return store + claim
        }

        // ---------------------------------------------------------------------------------------------------------
        // Opt-ins of a marker (S12)
        // ---------------------------------------------------------------------------------------------------------

        private val OPT_IN = Regex("""@(?:file:)?(?:[\w.]*\.)?OptIn\s*\(([^)]*)\)""")

        /** An OPT-IN of StoreWrite is allowed only in a public-surface `*Service.kt` (marker USE: see [markerAllowed]). */
        fun storeWriteOptInAllowed(path: String): Boolean = norm(path).let { p -> isSliceTop(p) && p.endsWith("Service.kt") }

        /** An OPT-IN of ClaimWrite is allowed only in [CLAIM_SERVICE]. */
        fun claimWriteOptInAllowed(path: String): Boolean = norm(path) == CLAIM_SERVICE

        /**
         * Marker names inside an `@OptIn(...)`, `@file:OptIn(...)` or `@kotlin.OptIn(...)` argument list (any line layout) in
         * [text] whose file is not a sanctioned owner of that marker. Other opt-in spellings (a use-site target, the bracket
         * form, an aliased OptIn) are refused by [markerViolations], which admits only an import or a bare use outside an owner.
         */
        fun optInViolations(
            path: String,
            text: String
        ): Int {
            val code = clean(text, keepStrings = false)
            var n = 0
            for (m in OPT_IN.findAll(code)) {
                val args = m.groupValues[1]
                if (!storeWriteOptInAllowed(path)) n += mentions(args, STORE_WRITE)
                if (!claimWriteOptInAllowed(path)) n += mentions(args, CLAIM_WRITE)
            }
            return n
        }

        /** True when cleaned [code] opts in to [marker] in any spelling: it names it other than in an import or a bare use. */
        fun optsIn(
            code: String,
            marker: String
        ): Boolean = nonUseMentions(code, marker) > 0

        // ---------------------------------------------------------------------------------------------------------
        // Aliases and own-marker use (W-alias, W-own)
        // ---------------------------------------------------------------------------------------------------------

        private val MARKER_ALIAS =
            Regex(
                """\btypealias\s+(?:`[^`]*`|\w+)\s*=\s*(?:[\w.]*\.)?(?:StoreWrite|ClaimWrite)\b""" +
                    """|\bimport\s+(?:[\w.]*\.)?(?:StoreWrite|ClaimWrite)\s+as\b"""
            )

        /** `typealias` and `import .. as` renames of a marker in [text]: an alias hides the name every other check reads. */
        fun aliasViolations(text: String): Int = MARKER_ALIAS.findAll(clean(text, keepStrings = false)).count()

        /** Bare `@M` annotations in a [text] that also opts in to M, which would unlock the declaration's own marker. */
        fun ownMarkerViolations(text: String): Int {
            val code = clean(text, keepStrings = false)
            return listOf(STORE_WRITE, CLAIM_WRITE)
                .filter { optsIn(code, it) }
                .sumOf { markerAnnotation(it).findAll(code).count() }
        }

        // ---------------------------------------------------------------------------------------------------------
        // Opt-in diagnostic suppression (S7)
        // ---------------------------------------------------------------------------------------------------------

        private val SUPPRESS = Regex("""@(?:file:)?(?:[\w.]*\.)?Suppress\s*\(([^)]*)\)""")
        private val OPT_IN_DIAGNOSTICS =
            Regex("""\b(?:OPT_IN_(?:USAGE|OVERRIDE)\w*|EXPERIMENTAL_(?:API_USAGE|OVERRIDE)\w*)\b""")

        /** Opt-in diagnostic ids named inside a `@Suppress(...)` or `@file:Suppress(...)` argument list in [text]. */
        fun suppressionViolations(text: String): Int {
            val code = clean(text, keepStrings = true)
            return SUPPRESS.findAll(code).sumOf { OPT_IN_DIAGNOSTICS.findAll(it.groupValues[1]).count() }
        }

        // ---------------------------------------------------------------------------------------------------------
        // Confined port implementors (S8)
        // ---------------------------------------------------------------------------------------------------------

        /** Every class or object (named or anonymous) whose supertypes reach a confined port, as (path, description). */
        fun confinedImplementors(sources: List<GuardSupport.Source>): List<Pair<String, String>> {
            val models = sources.map { model(it) }
            val ancestors = ancestorsResolver(models, confinedPorts(models).keys)
            return models.flatMap { m ->
                m.decls
                    .filter { it.kind != "interface" && it.supertypes.flatMap(ancestors).isNotEmpty() }
                    .map { m.path to "${it.kind} '${it.name}' implements ${it.supertypes.flatMap(ancestors).toSortedSet()}" }
            }
        }

        fun implementorProblems(sources: List<GuardSupport.Source>): List<String> =
            confinedImplementors(sources).filter { !isImplDir(it.first) }.map { "${it.first}: ${it.second}" }

        // ---------------------------------------------------------------------------------------------------------
        // Port declarations (S2)
        // ---------------------------------------------------------------------------------------------------------

        private fun membersOf(
            m: Model,
            d: Decl
        ): List<Member> =
            FUN
                .findAll(m.code)
                .filter { it.range.first > d.bodyStart && it.range.first < d.bodyEnd }
                .filter { f ->
                    val between = m.code.substring(d.bodyStart + 1, f.range.first)
                    between.count { it == '{' } == between.count { it == '}' }
                }.map { f ->
                    val pre = preamble(m.code, f.range.first)
                    Member(f.groupValues[1], OVERRIDE.containsMatchIn(pre), pre)
                }.toList()

        private fun carries(
            pre: String,
            marker: String
        ): Boolean = markerAnnotation(marker).containsMatchIn(pre)

        /**
         * The confined ports, read from the tree: each interface declared in a public surface with a member carrying a marker,
         * as port name to (member name to the markers its overloads carry).
         */
        fun confinedPorts(models: List<Model>): Map<String, Map<String, Set<String>>> {
            val ports = mutableMapOf<String, MutableMap<String, MutableSet<String>>>()
            for (m in models.filter { isSliceTop(it.path) }) {
                for (d in m.decls.filter { it.kind == "interface" && it.bodyStart >= 0 }) {
                    for (member in membersOf(m, d)) {
                        listOf(STORE_WRITE, CLAIM_WRITE).filter { carries(member.pre, it) }.forEach { marker ->
                            ports.getOrPut(d.name) { mutableMapOf() }.getOrPut(member.name) { mutableSetOf() } += marker
                        }
                    }
                }
            }
            return ports
        }

        /** What the [CONFINED] minimum finds wrong: a listed port not declared once, or a listed method not marked. */
        fun portProblems(sources: List<GuardSupport.Source>): List<String> {
            val portModels = sources.map { model(it) }.filter { isSliceTop(it.path) }
            val problems = mutableListOf<String>()
            for (c in CONFINED) {
                val other = if (c.marker == STORE_WRITE) CLAIM_WRITE else STORE_WRITE
                val found =
                    portModels.flatMap { m ->
                        m.decls.filter { it.kind == "interface" && it.name == c.port && it.bodyStart >= 0 }.map { m to it }
                    }
                if (found.size != 1) {
                    problems += "${c.port}: expected exactly one declaration in a public surface, found ${found.size}"
                    continue
                }
                val (m, d) = found.single()
                val byName = membersOf(m, d).filter { !it.isOverride }.groupBy { it.name }
                for (name in c.methods) {
                    val overloads = byName[name]
                    if (overloads == null) {
                        problems += "${c.port}.$name: not declared"
                        continue
                    }
                    overloads.forEach {
                        if (!carries(it.pre, c.marker) || carries(it.pre, other)) {
                            problems += "${c.port}.$name: an overload does not carry exactly @${c.marker}"
                        }
                    }
                }
            }
            return problems
        }

        // ---------------------------------------------------------------------------------------------------------
        // Overrides of confined methods (S3)
        // ---------------------------------------------------------------------------------------------------------

        fun overrideReport(sources: List<GuardSupport.Source>): OverrideReport {
            val models = sources.map { model(it) }
            val ports = confinedPorts(models)
            val ancestors = ancestorsResolver(models, ports.keys)
            val problems = mutableListOf<String>()
            var examined = 0
            for (m in models) {
                for (f in FUN.findAll(m.code)) {
                    val pos = f.range.first
                    val lineStart = m.code.lastIndexOf('\n', pos) + 1
                    if (!OVERRIDE.containsMatchIn(m.code.substring(lineStart, pos))) continue
                    val owner = innermost(m.decls, pos) ?: continue
                    val reached = owner.supertypes.flatMap(ancestors).toSet()
                    if (reached.isEmpty()) continue
                    val name = f.groupValues[1]
                    val markers = reached.flatMap { ports[it]?.get(name).orEmpty() }.toSortedSet()
                    if (markers.isEmpty()) continue
                    examined++
                    val pre = preamble(m.code, pos)
                    val site = "${m.path}: ${owner.name.ifEmpty { "<anonymous>" }}.$name"
                    val missing = markers.filterNot { carries(pre, it) }
                    if (OPT_IN_NAMING_MARKER.containsMatchIn(pre)) {
                        problems += "$site: override uses @OptIn instead of carrying ${markers.map { "@$it" }}"
                    } else if (missing.isNotEmpty()) {
                        problems += "$site: override is missing ${missing.map { "@$it" }}"
                    }
                }
            }
            return OverrideReport(problems, examined)
        }

        // ---------------------------------------------------------------------------------------------------------
        // Build script (S9)
        // ---------------------------------------------------------------------------------------------------------

        private val TEST_COMPILE_BLOCK = Regex("""\bcompileTestKotlin\b"?\s*\)?\s*\{""")
        private val MARKER_NAME = Regex("""\b(StoreWrite|ClaimWrite)\b""")

        private fun testCompileRanges(code: String): List<IntRange> =
            TEST_COMPILE_BLOCK
                .findAll(code)
                .map { m ->
                    val open = m.range.last
                    open..matchingBrace(code, open)
                }.toList()

        /** Marker names in [script] outside any `compileTestKotlin` configuration block: main compilation must never opt in. */
        fun buildScriptViolations(script: String): Int {
            val code = clean(script, keepStrings = true)
            val ranges = testCompileRanges(code)
            return MARKER_NAME.findAll(code).count { m -> ranges.none { m.range.first in it } }
        }

        /** The marker names the script opts in to inside its `compileTestKotlin` configuration block. */
        fun buildScriptTestOptIns(script: String): Set<String> {
            val code = clean(script, keepStrings = true)
            val ranges = testCompileRanges(code)
            return MARKER_NAME
                .findAll(code)
                .filter { m -> ranges.any { m.range.first in it } }
                .map { it.value }
                .toSet()
        }
    }

    // =========================================================================================================
    // Synthetic-source helpers
    // =========================================================================================================

    private fun src(
        path: String,
        text: String
    ) = GuardSupport.Source(path, text)

    private fun marked(
        c: Confined,
        name: String
    ) = "@${c.marker} suspend fun $name(x: Int): Int"

    private fun unmarked(name: String) = "suspend fun $name(x: Int): Int"

    /** A correct synthetic port tree: one interface per confined port; [member] renders each method (null omits it). */
    private fun portFixture(member: (Confined, String) -> String? = { c, n -> marked(c, n) }): List<GuardSupport.Source> =
        CONFINED.map { c ->
            val body =
                c.methods
                    .sorted()
                    .mapNotNull { member(c, it) }
                    .joinToString("\n") { "    $it" }
            src("zq/${c.port}.kt", "package x\n\ninterface ${c.port} {\n$body\n}\n")
        }

    private val compositePort =
        src("zq/WorkItemRepository.kt", "package x\n\ninterface WorkItemRepository : ItemStore, HierarchyStore, ClaimStore\n")

    private val noteRepositoryPort = src("zq/NoteRepository.kt", "package x\n\ninterface NoteRepository : NoteStore\n")

    private val createOverride = "override suspend fun create(x: Int): Int = x"

    private fun implOf(vararg members: String) = "class Impl : ItemStore {\n" + members.joinToString("\n") { "    $it" } + "\n}"

    private val implPath = "zq/internal/sqlite/SqliteX.kt"

    private val storePortPath = "zq/ItemStore.kt"
    private val storeImplPath = "zq/internal/sqlite/SqliteItemStore.kt"
    private val claimImplPath = "zq/internal/sqlite/SqliteClaimStore.kt"
    private val portPackage = "io.github.jpicklyk.mcptask.current.platform.port"

    // =========================================================================================================
    // Real-tree scans
    // =========================================================================================================

    @Test
    fun `S1 no production file names a write marker outside the paths that may`() {
        val actual = GuardSupport.countByFile(GuardSupport.productionSources()) { markerViolations(it.path, it.text) }
        assertEquals(emptyMap(), actual, "write marker named where the path rules refuse it (file to mentions): $actual")
    }

    @Test
    fun `S12 no production file opts in to a write marker outside its owner paths`() {
        val actual = GuardSupport.countByFile(GuardSupport.productionSources()) { optInViolations(it.path, it.text) }
        assertEquals(emptyMap(), actual, "write marker opted into outside its owner paths (file to opt-ins): $actual")
    }

    @Test
    fun `W-alias no production file aliases a write marker`() {
        val actual = GuardSupport.countByFile(GuardSupport.productionSources()) { aliasViolations(it.text) }
        assertEquals(emptyMap(), actual, "write marker aliased (file to aliases): $actual")
    }

    @Test
    fun `W-own no production file puts a marker it opts in to on a declaration`() {
        val actual = GuardSupport.countByFile(GuardSupport.productionSources()) { ownMarkerViolations(it.text) }
        assertEquals(emptyMap(), actual, "own marker used under an opt-in (file to uses): $actual")
    }

    @Test
    fun `S1 no production file suppresses the opt-in diagnostics`() {
        val actual = GuardSupport.countByFile(GuardSupport.productionSources()) { suppressionViolations(it.text) }
        assertEquals(emptyMap(), actual, "opt-in diagnostic suppressed in production (file to count): $actual")
    }

    @Test
    fun `S8 no production class or object implements a confined port outside the SQLite implementation directories`() {
        val problems = implementorProblems(GuardSupport.productionSources())
        assertEquals(emptyList(), problems, "confined port implemented outside the impl dirs")
    }

    @Test
    fun `S2 every listed port method is declared and carries its marker`() {
        val problems = portProblems(GuardSupport.productionSources())
        assertEquals(emptyList(), problems, "port marker placement")
    }

    @Test
    fun `S3 every production override of a confined method carries the marker and never an OptIn`() {
        val report = overrideReport(GuardSupport.productionSources())
        assertEquals(emptyList(), report.problems, "override marker propagation")
    }

    @Test
    fun `S4 the real-tree scans are not vacuous`() {
        val sources = GuardSupport.productionSources()
        val cleaned = sources.associate { GuardSupport.normalizedPath(it.path) to clean(it.text, keepStrings = false) }

        fun declaresAnnotation(marker: String) =
            cleaned.any { (p, c) -> p == MARKER_FILE && Regex("""annotation\s+class\s+$marker\b""").containsMatchIn(c) }
        assertTrue(declaresAnnotation(STORE_WRITE), "control: the StoreWrite annotation class is declared in $MARKER_FILE")
        assertTrue(declaresAnnotation(CLAIM_WRITE), "control: the ClaimWrite annotation class is declared in $MARKER_FILE")

        val storeOwners = cleaned.filter { (p, c) -> storeWriteOptInAllowed(p) && optsIn(c, STORE_WRITE) }
        assertTrue(storeOwners.size >= 2, "control: service files opt in to StoreWrite; saw ${storeOwners.keys}")
        val claimService = cleaned[CLAIM_SERVICE] ?: error("$CLAIM_SERVICE must exist")
        assertTrue(mentions(claimService, CLAIM_WRITE) > 0, "control: ClaimService.kt names ClaimWrite")

        val derived = confinedPorts(sources.map { model(it) })
        CONFINED.forEach { c ->
            c.methods.forEach { name ->
                assertEquals(setOf(c.marker), derived[c.port]?.get(name), "control: ${c.port}.$name is found in the tree")
            }
        }

        val report = overrideReport(sources)
        assertTrue(report.examined >= 20, "control: the override scan examined real overrides, saw ${report.examined}")
        val implementors = confinedImplementors(sources).filter { isImplDir(it.first) }
        assertTrue(implementors.size >= 5, "control: the implementor scan sees the SQLite impls, saw ${implementors.map { it.first }}")
    }

    @Test
    fun `S9 the real build script opts in to the markers for test compilation only`() {
        val file = File("build.gradle.kts")
        assertTrue(file.isFile, "fixture: build.gradle.kts is read relative to the Gradle working directory (current/)")
        val script = file.readText()
        assertEquals(0, buildScriptViolations(script), "a marker is named outside the compileTestKotlin configuration block")
        assertEquals(
            setOf(STORE_WRITE, CLAIM_WRITE),
            buildScriptTestOptIns(script),
            "control: both markers are opted in inside compileTestKotlin"
        )
    }

    // =========================================================================================================
    // Matcher self-tests
    // =========================================================================================================

    @Test
    fun `S6 the marker matcher flags every spelling of a marker mention in a refused path`() {
        val denied = "zq/internal/wire/X.kt"
        val port = "io.github.jpicklyk.mcptask.current.platform.port"
        listOf(
            "@OptIn(StoreWrite::class)\nclass A",
            "@file:OptIn(ClaimWrite::class)\npackage x",
            "@StoreWrite fun f() {}",
            "@StoreWrite\nfun f() {}",
            "import $port.StoreWrite",
            "import $port.ClaimWrite as W",
            "typealias W = ClaimWrite",
            "@$port.StoreWrite fun f() {}",
            "@OptIn($port.ClaimWrite::class)\nclass A",
            "@OptIn(\n    StoreWrite::class\n)\nclass A",
            "@OptIn(\n    ClaimWrite::class,\n)\nclass A"
        ).forEach { assertEquals(1, markerViolations(denied, it), "not flagged: $it") }
        val twice = "@OptIn(StoreWrite::class)\n@OptIn(StoreWrite::class)\nclass A"
        assertEquals(2, markerViolations(denied, twice), "duplicate mentions count each")
        assertEquals(2, markerViolations(denied, "@OptIn(StoreWrite::class, ClaimWrite::class)\nclass A"), "both markers count each")
    }

    @Test
    fun `S10 the marker matcher ignores look-alikes comments and strings`() {
        val denied = "zq/internal/wire/X.kt"
        listOf(
            "val a = StoreWriter()",
            "val b = ClaimWriteResult.Ok",
            "val storewrite = 1",
            "val c = MyStoreWrite",
            "// @OptIn(StoreWrite::class)",
            "val x = 1 // @OptIn(ClaimWrite::class)",
            "/**\n * [StoreWrite] is mentioned in docs only\n */\nclass A",
            "/* ClaimWrite */ class A",
            "val msg = \"route through StoreWrite owners\"",
            "@OptIn(ExperimentalSerializationApi::class)\nclass A",
            "@Suppress(\"UNCHECKED_CAST\")\nfun f() {}"
        ).forEach { assertEquals(0, markerViolations(denied, it), "wrongly flagged: $it") }
    }

    @Test
    fun `S11 the marker path rules match directory and file boundaries`() {
        val uses = listOf("@StoreWrite fun f() {}", "@ClaimWrite fun f() {}")
        listOf(
            "zq/ZqStore.kt",
            "zq/ZqService.kt",
            "zq/internal/sqlite/a/B.kt",
            MARKER_FILE,
            "zq\\ZqService.kt"
        ).forEach { path ->
            uses.forEach { assertEquals(0, markerViolations(path, it), "must be allowed in $path: $it") }
        }
        listOf(
            "zq/internal/app/A.kt",
            "zq/internal/wire/A.kt",
            "zq/internal/domain/A.kt",
            "zq/internal/sqlitex/A.kt",
            "zq/sqlite/A.kt",
            "zq/nested/A.kt",
            "platform/aa/A.kt",
            "platform/internal/sqlite/A.kt",
            "model/x/A.kt",
            "server/A.kt",
            "CurrentMain.kt",
            "zq\\internal\\wire\\A.kt"
        ).forEach { path ->
            uses.forEach { assertEquals(1, markerViolations(path, it), "must be denied in $path: $it") }
        }

        assertEquals(1, optInViolations("zq/ZqService.kt", "@OptIn(ClaimWrite::class)\nclass A"), "ClaimWrite outside ClaimService")
        assertEquals(1, optInViolations("zq/Other.kt", "@OptIn(StoreWrite::class)\nclass A"), "StoreWrite outside a service")
        assertEquals(0, optInViolations("claim\\ClaimService.kt", "@OptIn(ClaimWrite::class)\nclass A"), "the backslash form")
    }

    @Test
    fun `S12a a file opt-in of StoreWrite in a port is a violation`() {
        assertEquals(1, optInViolations(storePortPath, "@file:OptIn(StoreWrite::class)\npackage x"), "(a) file opt-in in a port")
    }

    @Test
    fun `S12b a file opt-in of StoreWrite in a SQLite store implementation is a violation`() {
        assertEquals(1, optInViolations(storeImplPath, "@file:OptIn(StoreWrite::class)\npackage x"), "(b) file opt-in in a store impl")
    }

    @Test
    fun `S12c an opt-in of ClaimWrite in the SQLite claim store is a violation`() {
        assertEquals(1, optInViolations(claimImplPath, "@OptIn(ClaimWrite::class)\nclass A"), "(c) opt-in in the claim store impl")
    }

    @Test
    fun `S12d a multi-line opt-in of StoreWrite in a port is a violation`() {
        assertEquals(1, optInViolations(storePortPath, "@OptIn(\n  StoreWrite::class\n)\ninterface A"), "(d) multi-line opt-in in a port")
    }

    @Test
    fun `S12e an owner file opt-in and a bare marker use in ports and impls stay allowed`() {
        val storePort = storePortPath
        val storeImpl = storeImplPath
        val fileOptIn = "@file:OptIn(StoreWrite::class)\npackage x"
        val portUse = "interface ItemStore {\n    @StoreWrite suspend fun update(x: Int): Int\n}"
        assertEquals(0, optInViolations("itemwrite/ItemCommandService.kt", fileOptIn), "(e)")
        assertEquals(0, markerViolations(storePort, portUse), "(f) marker use in a port")
        assertEquals(0, optInViolations(storePort, portUse), "(f) marker use is not an opt-in")
        val implUse = "class A {\n    @StoreWrite override suspend fun update(x: Int): Int = x\n}"
        assertEquals(0, optInViolations(storeImpl, implUse), "use in impl")
    }

    @Test
    fun `S12 every spelling of an opt-in is flagged outside the owner files and allowed inside them`() {
        val storePort = storePortPath

        // every spelling is flagged outside the owner files
        listOf(
            "@OptIn(StoreWrite::class)\nclass A",
            "@file:OptIn(StoreWrite::class)\npackage x",
            "@kotlin.OptIn(StoreWrite::class)\nclass A",
            "@OptIn($portPackage.StoreWrite::class)\nclass A",
            "@OptIn(\n    StoreWrite::class,\n)\nclass A",
            "@OptIn(ExperimentalStdlibApi::class, StoreWrite::class)\nclass A",
            "@OptIn(markerClass = [StoreWrite::class])\nclass A"
        ).forEach {
            assertEquals(1, optInViolations("zq/internal/wire/X.kt", it), "StoreWrite opt-in not flagged: $it")
            assertEquals(1, optInViolations(storePort, it), "StoreWrite opt-in not flagged in a port: $it")
        }
        val claimOptIn = "@OptIn(ClaimWrite::class)\nclass A"
        val bothOptIn = "@OptIn(ClaimWrite::class, StoreWrite::class)\nclass A"
        assertEquals(1, optInViolations("lifecycle/AdvanceService.kt", claimOptIn), "ClaimWrite in a service")
        assertEquals(1, optInViolations("itemwrite/ItemCommandService.kt", bothOptIn), "only ClaimWrite is denied in a service")
        assertEquals(2, optInViolations("zq/internal/wire/X.kt", bothOptIn), "both counted")

        // owner files stay green
        listOf(
            "lifecycle/AdvanceService.kt",
            "config/ConfigService.kt",
            "knowledge/DocumentService.kt",
            "knowledge/LinkService.kt"
        ).forEach { assertEquals(0, optInViolations(it, "@file:OptIn(StoreWrite::class)\npackage x"), "StoreWrite owner: $it") }
        assertEquals(0, optInViolations(CLAIM_SERVICE, bothOptIn), "ClaimService owns both")
        assertEquals(
            0,
            optInViolations("dependency/DependencyCommandService.kt", "@file:OptIn(StoreWrite::class)\npackage x"),
            "owner file"
        )
        assertEquals(
            1,
            optInViolations("dependency/Other.kt", "@file:OptIn(StoreWrite::class)\npackage x"),
            "a dependency slice file is no owner"
        )
        assertEquals(1, optInViolations("knowledge/LinkService.kt", claimOptIn), "knowledge: no claim")
        assertEquals(
            1,
            optInViolations("knowledge/internal/wire/X.kt", "@file:OptIn(StoreWrite::class)\npackage x"),
            "a knowledge wire file is no owner"
        )

        // lexer conventions: comments and strings are not opt-ins; unrelated opt-ins are fine
        listOf(
            "// @OptIn(StoreWrite::class)",
            "/**\n * @file:OptIn(StoreWrite::class)\n */\nclass A",
            "val msg = \"@OptIn(StoreWrite::class)\"",
            "@OptIn(ExperimentalSerializationApi::class)\nclass A",
            "@StoreWrite fun f() {}"
        ).forEach { assertEquals(0, optInViolations(storePort, it), "wrongly flagged: $it") }
    }

    @Test
    fun `S7 the suppression matcher flags every spelling of an opt-in diagnostic suppression`() {
        listOf(
            "@Suppress(\"OPT_IN_USAGE_ERROR\")\nclass A",
            "@file:Suppress(\"OPT_IN_USAGE\")\npackage x",
            "@Suppress(\"X\", \"OPT_IN_OVERRIDE_ERROR\")\nfun f() {}",
            "@Suppress(\"OPT_IN_OVERRIDE\")\nfun f() {}",
            "@Suppress(\n    \"UNCHECKED_CAST\",\n    \"OPT_IN_USAGE_ERROR\"\n)\nfun f() {}",
            "@kotlin.Suppress(\"OPT_IN_USAGE_ERROR\")\nfun f() {}",
            "@Suppress(names = [\"OPT_IN_USAGE_ERROR\"])\nfun f() {}",
            "@Suppress(\"EXPERIMENTAL_API_USAGE_ERROR\")\nfun f() {}",
            "@Suppress(\"EXPERIMENTAL_OVERRIDE\")\nfun f() {}"
        ).forEach { assertEquals(1, suppressionViolations(it), "not flagged: $it") }
        assertEquals(2, suppressionViolations("@Suppress(\"OPT_IN_USAGE\", \"OPT_IN_USAGE_ERROR\")\nfun f() {}"), "each id counts")
        listOf(
            "@Suppress(\"UNCHECKED_CAST\")\nfun f() {}",
            "@Suppress(\"UNUSED_PARAMETER\", \"DEPRECATION\")\nfun f() {}",
            "// @Suppress(\"OPT_IN_USAGE_ERROR\")",
            "/**\n * @Suppress(\"OPT_IN_USAGE\")\n */\nclass A",
            "val msg = \"OPT_IN_USAGE_ERROR\"",
            "@OptIn(ExperimentalSerializationApi::class)\nclass A"
        ).forEach { assertEquals(0, suppressionViolations(it), "wrongly flagged: $it") }
    }

    @Test
    fun `S8 the implementor matcher flags every way to implement a confined port outside the impl dirs`() {
        val outside = "zq/internal/wire/X.kt"
        listOf(
            "class X(i: NoteStore) : NoteStore by i",
            "class X(i: NoteStore) : NoteStore by i {\n}",
            "fun f() = object : LinkStore {\n}",
            "class Y : WorkItemRepository {\n}",
            "class Z(\n    private val a: Int,\n    private val b: String = \"x\"\n) : Closeable,\n    NoteStore by delegate {\n}",
            "class W<T : Any>(val x: T) : LinkStore",
            "class V :\n    ClaimStore {\n}",
            "class U(val r: NoteRepository) : NoteRepository by r"
        ).forEach {
            val problems = implementorProblems(portFixture() + compositePort + noteRepositoryPort + src(outside, it))
            assertEquals(1, problems.size, "not flagged: $it")
        }
        listOf(
            "class Plain(private val store: NoteStore) : Closeable {\n}",
            "class Plain2(private val store: NoteStore)",
            "fun f() = object : Runnable {\n}",
            "class Other : RoleTransitionRepository {\n}",
            "interface Sub : NoteStore",
            "val k = NoteStore::class",
            "val s = \"class X : NoteStore\""
        ).forEach {
            assertEquals(emptyList(), implementorProblems(portFixture() + compositePort + src(outside, it)), "wrongly flagged: $it")
        }
        listOf("zq/internal/sqlite/SqliteX.kt", "zq/internal/sqlite/nested/SqliteY.kt").forEach {
            val text = "class Impl : NoteStore {\n}\nclass R : WorkItemRepository {\n}"
            val problems = implementorProblems(portFixture() + compositePort + src(it, text))
            assertEquals(emptyList(), problems, "impl dirs may implement confined ports: $it")
        }
    }

    @Test
    fun `S2 the port matcher requires every overload of every listed method`() {
        assertEquals(emptyList(), portProblems(portFixture()), "control: a correct tree has no problems")
        assertEquals(
            emptyList(),
            portProblems(portFixture { c, n -> "@${c.marker}\n    suspend fun $n(x: Int): Int" }),
            "an annotation on its own line counts"
        )
        assertEquals(
            emptyList(),
            portProblems(portFixture { c, n -> if (n == "releaseAllForItems") "${marked(c, n)} { return x }" else marked(c, n) }),
            "a default body does not disturb the next member"
        )

        val missing = portProblems(portFixture { c, n -> if (c.port == "NoteStore" && n == "upsert") unmarked(n) else marked(c, n) })
        assertEquals(1, missing.size, "missing marker: $missing")
        assertTrue(missing.single().contains("NoteStore.upsert"), missing.single())

        val overload =
            portProblems(
                portFixture { c, n ->
                    if (c.port == "NoteStore" && n == "delete") "${marked(c, n)}\n    suspend fun $n(id: String): Boolean" else marked(c, n)
                }
            )
        assertEquals(1, overload.size, "an unmarked overload next to a marked one: $overload")

        val wrongKind =
            portProblems(portFixture { c, n -> if (n == "claim") "@$STORE_WRITE suspend fun $n(x: Int): Int" else marked(c, n) })
        assertEquals(1, wrongKind.size, "StoreWrite on a claim method: $wrongKind")

        val extra =
            portProblems(
                portFixture { c, n ->
                    if (c.port == "LinkStore" && n == "resolve") "${marked(c, n)}\n    ${marked(c, "findFrom")}" else marked(c, n)
                }
            )
        assertEquals(emptyList(), extra, "a marker on an unlisted method only over-confines")

        val absent = portProblems(portFixture { c, n -> if (c.port == "LinkStore" && n == "resolve") null else marked(c, n) })
        assertEquals(1, absent.size, "a listed method that is not declared: $absent")

        val otherPort = src("zq/Other.kt", "interface Other {\n    @StoreWrite suspend fun get(id: Int): Int\n}\n")
        assertEquals(emptyList(), portProblems(portFixture() + otherPort), "a marked unlisted port is no problem")

        val noInterface = portProblems(portFixture().filterNot { it.path.endsWith("/DocumentStore.kt") })
        assertEquals(1, noInterface.size, "a listed port that is not declared: $noInterface")

        val plainPort = src("zq/Other.kt", "interface Other {\n    suspend fun get(id: Int): Int\n}\n")
        assertEquals(emptyList(), portProblems(portFixture() + plainPort), "an unmarked method of an unlisted port is fine")
    }

    @Test
    fun `S3 the override matcher requires the marker itself on every override and rejects an OptIn`() {
        val ports = portFixture() + compositePort + noteRepositoryPort

        fun report(text: String) = overrideReport(ports + src(implPath, text))

        val ok = report(implOf("@StoreWrite", createOverride))
        assertEquals(emptyList(), ok.problems, "control: a marked override is accepted")
        assertEquals(1, ok.examined, "control: the override was examined")

        assertEquals(1, report(implOf(createOverride)).problems.size, "unmarked override")
        assertEquals(1, report(implOf("@OptIn(StoreWrite::class)", createOverride)).problems.size, "OptIn instead of the marker")
        val both = "@StoreWrite @OptIn(StoreWrite::class) $createOverride"
        assertEquals(1, report(implOf(both)).problems.size, "OptIn next to the marker is still an OptIn")
        assertEquals(1, report(implOf("@ClaimWrite $createOverride")).problems.size, "the wrong marker kind")
        assertEquals(0, report(implOf("@StoreWrite internal $createOverride")).problems.size, "visibility modifier between marker and fun")
        val reordered = "@StoreWrite suspend override fun create(x: Int): Int = x"
        assertEquals(0, report(implOf(reordered)).problems.size, "modifier order")
        val unrelatedOptIn = report(implOf("@OptIn(ExperimentalStdlibApi::class)", "@StoreWrite", createOverride))
        assertEquals(0, unrelatedOptIn.problems.size, "an unrelated OptIn next to the marker")

        val composite =
            report(
                "class R : WorkItemRepository {\n" +
                    "    @ClaimWrite override suspend fun release(x: Int): Int = x\n" +
                    "    @StoreWrite override suspend fun update(x: Int): Int = x\n" +
                    "    override suspend fun clear(x: Int): Int = x\n}"
            )
        assertEquals(1, composite.problems.size, "composite port: only the unmarked clear: ${composite.problems}")
        assertEquals(3, composite.examined, "composite port: all three examined")

        val unrelated = report("class U : Runnable, RoleTransitionRepository {\n    $createOverride\n}")
        assertEquals(emptyList(), unrelated.problems, "an override in a class that implements no confined port")
        assertEquals(0, unrelated.examined, "unrelated class is not examined")

        assertEquals(0, report(implOf("suspend fun create(x: Int): Int = x")).problems.size, "a non-override with the same name")
        val toString = "override fun toString(): String = \"x\""
        val mixed = report(implOf("@StoreWrite $createOverride", toString))
        assertEquals(0, mixed.problems.size, "a non-confined override in a confined class")

        val nested =
            report(
                "class Outer : ItemStore {\n    @StoreWrite $createOverride\n" +
                    "    class Inner : Runnable {\n        override fun create(x: Int): Int = x\n    }\n}"
            )
        assertEquals(emptyList(), nested.problems, "an unrelated nested class is attributed to itself")

        val anonymousText =
            "class Host {\n    fun f() = object : LinkStore {\n        override suspend fun insert(x: Int): Int = x\n    }\n}"
        val anonymous = overrideReport(ports + src("zq/internal/wire/Y.kt", anonymousText))
        assertEquals(1, anonymous.problems.size, "an anonymous object implementing a confined port: ${anonymous.problems}")

        val chainedText = "class N : NoteRepository {\n    override suspend fun upsert(x: Int): Int = x\n}"
        assertEquals(1, report(chainedText).problems.size, "an override reached through an intermediate interface")
    }

    @Test
    fun `S9 the build script matcher flags a marker outside the test compile block only`() {
        val testBlock =
            "tasks.named<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>(\"compileTestKotlin\") {\n" +
                "    compilerOptions {\n        optIn.addAll(\n            \"io.x.port.StoreWrite\",\n" +
                "            \"io.x.port.ClaimWrite\",\n        )\n    }\n}\n"
        val mainStore = "kotlin {\n    compilerOptions { optIn.add(\"io.x.port.StoreWrite\") }\n}\n"
        val mainClaim = "kotlin {\n    compilerOptions { optIn.add(\"io.x.port.ClaimWrite\") }\n}\n"
        assertEquals(0, buildScriptViolations(testBlock), "control: the test compile block alone is fine")
        assertEquals(setOf(STORE_WRITE, CLAIM_WRITE), buildScriptTestOptIns(testBlock), "control: both markers are read inside the block")

        assertEquals(1, buildScriptViolations(mainStore), "main-level optIn")
        assertEquals(1, buildScriptViolations(testBlock + mainStore), "main-level optIn after the test block")
        assertEquals(1, buildScriptViolations(mainClaim + testBlock), "main-level optIn before the test block")
        val mainTask =
            "tasks.named<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>(\"compileKotlin\") {\n" +
                "    compilerOptions { optIn.add(\"io.x.port.StoreWrite\") }\n}\n"
        assertEquals(1, buildScriptViolations(mainTask), "the main compile task is not the test compile task")
        val allTasks =
            "tasks.withType<KotlinCompile>().configureEach {\n" +
                "    compilerOptions { freeCompilerArgs.add(\"-opt-in=io.x.port.StoreWrite\") }\n}\n"
        assertEquals(1, buildScriptViolations(allTasks), "a compiler argument form for all compile tasks")
        val dependsOn = "tasks.named(\"test\") {\n    dependsOn(\"compileTestKotlin\")\n}\n"
        assertEquals(1, buildScriptViolations(dependsOn + mainClaim), "a dependsOn mention does not open an allowed block")
        val accessor = "tasks.compileTestKotlin {\n    compilerOptions { optIn.add(\"io.x.port.StoreWrite\") }\n}\n"
        assertEquals(0, buildScriptViolations(accessor), "the accessor form")
        val commented = "// optIn.add(\"io.x.port.StoreWrite\") is for tests only\nplugins { }\n"
        assertEquals(0, buildScriptViolations(commented), "a comment mention")
        assertEquals(0, buildScriptViolations("tasks.test { jvmArgs(\"-Dx=StoreWriter\") }\n"), "a look-alike identifier")
        assertEquals(emptySet(), buildScriptTestOptIns(mainStore), "no test block, no test opt-ins")
    }

    // =========================================================================================================
    // The synthetic slice zq: the path rules and the ports found from the tree
    // =========================================================================================================

    private val zqStore = src("zq/ZqStore.kt", "interface ZqStore {\n    @StoreWrite suspend fun put(x: Int): Int\n}\n")

    private val zqSlice =
        listOf(
            zqStore,
            src(
                "zq/ZqService.kt",
                "@file:OptIn(StoreWrite::class)\n\nimport $portPackage.StoreWrite\n\n" +
                    "class ZqService(private val store: ZqStore) {\n    suspend fun save(x: Int): Int = store.put(x)\n}\n"
            ),
            src(
                "zq/internal/sqlite/SqliteZqStore.kt",
                "import $portPackage.StoreWrite\n\n" +
                    "class SqliteZqStore : ZqStore {\n    @StoreWrite override suspend fun put(x: Int): Int = x\n}\n"
            ),
            src("zq/internal/app/ZqPlan.kt", "class ZqPlan(private val service: ZqService)\n"),
            src("zq/internal/wire/ZqOp.kt", "class ZqOp(private val service: ZqService)\n")
        )

    /** Every text check on one file, summed: what the guard as a whole says about it. */
    private fun fileViolations(
        path: String,
        text: String
    ): Int =
        markerViolations(path, text) +
            optInViolations(path, text) +
            suppressionViolations(text) +
            aliasViolations(text) +
            ownMarkerViolations(text)

    @Test
    fun `the synthetic slice is absent from the tree`() {
        val slices = GuardSupport.productionSources().mapNotNull { GuardSupport.sliceOf(it.path) }.toSet()
        assertTrue(slices.isNotEmpty())
        assertTrue("zq" !in slices, "rename the synthetic slice: $slices")
    }

    @Test
    fun `W-alias an import alias of a marker cannot hide an opt-in in a port`() {
        val text = "@file:OptIn(W::class)\n\npackage x\n\nimport $portPackage.StoreWrite as W\n"
        assertEquals(1, fileViolations("item/ItemStore.kt", text), "an aliased opt-in passed every check")
    }

    @Test
    fun `W-alias flags a typealias and an import alias of either marker and nothing else`() {
        listOf(
            "typealias W = StoreWrite",
            "typealias W = $portPackage.ClaimWrite",
            "private typealias `W x` =\n    StoreWrite",
            "import $portPackage.StoreWrite as W",
            "import $portPackage.ClaimWrite as W"
        ).forEach { assertEquals(1, aliasViolations(it), "not flagged: $it") }
        listOf(
            "import $portPackage.StoreWrite",
            "import $portPackage.ClaimWrite",
            "import a.b.StoreWriter as W",
            "typealias W = StoreWriteResult",
            "typealias W = List<String>",
            "// typealias W = StoreWrite",
            "val s = \"import a.StoreWrite as W\""
        ).forEach { assertEquals(0, aliasViolations(it), "wrongly flagged: $it") }
    }

    @Test
    fun `W-own a file cannot opt in to a marker it also puts on a declaration`() {
        val own =
            "@file:OptIn(StoreWrite::class)\n\npackage x\n\n" +
                "interface ZqStore {\n    @StoreWrite suspend fun put(x: Int): Int\n}\n"
        assertEquals(1, fileViolations("itemwrite/ItemCommandService.kt", own), "a service unlocked its own marker")
        assertEquals(1, ownMarkerViolations(own))
        assertEquals(1, ownMarkerViolations("@OptIn(ClaimWrite::class)\nclass A {\n    @$portPackage.ClaimWrite fun f() {}\n}"))
        assertEquals(0, ownMarkerViolations("@file:OptIn(StoreWrite::class)\npackage x"), "an opt-in alone")
        assertEquals(0, ownMarkerViolations("interface A {\n    @StoreWrite fun f()\n}"), "a marker use alone")
        assertEquals(0, ownMarkerViolations("@file:OptIn(ClaimWrite::class)\nclass A { @StoreWrite fun f() {} }"), "another marker")
    }

    @Test
    fun `only a slice-top service of a new slice may opt in to StoreWrite and never to ClaimWrite`() {
        val store = "@file:OptIn(StoreWrite::class)\npackage x"
        listOf(
            "zq/internal/app/ZqService.kt",
            "zq/internal/wire/ZqOp.kt",
            "zq/internal/sqlite/SqliteZq.kt",
            "zq/ZqStore.kt",
            "zq/nested/ZqService.kt",
            "platform/aa/AService.kt",
            "model/x/XService.kt",
            "server/XService.kt"
        ).forEach { assertEquals(1, optInViolations(it, store), "not flagged: $it") }
        assertEquals(1, optInViolations("zq/ZqService.kt", "@file:OptIn(ClaimWrite::class)\npackage x"), "ClaimWrite")
        assertEquals(0, optInViolations("zq/ZqService.kt", store), "control: a new service owns StoreWrite")
    }

    /** Opt-in spellings the compiler accepts beyond `@OptIn` and `@file:OptIn`, plus a plain class reference; `%s` is the marker. */
    private val unusualOptIns =
        listOf(
            "@get:OptIn(%s::class)\nval a = 1",
            "@set:OptIn(%s::class)\nvar a = 1",
            "@property:OptIn(%s::class)\nval a = 1",
            "class A(@param:OptIn(%s::class) val a: Int)",
            "@[OptIn(%s::class)]\nclass A",
            "@file:[OptIn(%s::class)]\npackage x",
            "import kotlin.OptIn as O\n\n@O(%s::class)\nclass A",
            "typealias O = OptIn\n\n@O(%s::class)\nclass A",
            "val k = %s::class"
        )

    @Test
    fun `B1 a file that is not a marker's opt-in owner names it only in an import or a bare annotation on a function`() {
        val store = unusualOptIns.map { it.format(STORE_WRITE) }
        val claim = unusualOptIns.map { it.format(CLAIM_WRITE) }
        listOf("zq/Other.kt", "zq/ZqStore.kt", "zq/internal/sqlite/SqliteZq.kt").forEach { path ->
            store.forEach { assertEquals(1, fileViolations(path, it), "StoreWrite not refused in $path: $it") }
        }
        listOf("zq/ZqService.kt", "zq/ZqStore.kt", "zq/internal/sqlite/SqliteZq.kt").forEach { path ->
            claim.forEach { assertEquals(1, fileViolations(path, it), "ClaimWrite not refused in $path: $it") }
        }

        // controls: the owners keep every spelling, and a non-owner keeps the import and the bare use on a function
        store.forEach { assertEquals(0, fileViolations("zq/ZqService.kt", it), "StoreWrite owner: $it") }
        claim.forEach { assertEquals(0, fileViolations(CLAIM_SERVICE, it), "ClaimWrite owner: $it") }
        listOf(
            "import $portPackage.StoreWrite\n\ninterface A {\n    @StoreWrite\n    suspend fun f(x: Int): Int\n}",
            "class A : B {\n    @StoreWrite override suspend fun f(x: Int): Int = x\n}",
            "class A : B {\n    @StoreWrite\n    @Throws(E::class)\n    internal override suspend fun f(x: Int): Int = x\n}",
            "interface A {\n    @$portPackage.StoreWrite fun f()\n}"
        ).forEach { assertEquals(0, fileViolations("zq/ZqStore.kt", it), "a bare use on a function: $it") }
    }

    @Test
    fun `B1 a file cannot opt in to a marker in any spelling and also put it on a declaration`() {
        val member = "\n\ninterface ZqStore {\n    @StoreWrite suspend fun put(x: Int): Int\n}\n"
        listOf(
            "@file:[OptIn(StoreWrite::class)]\npackage x",
            "import kotlin.OptIn as O\n\n@O(StoreWrite::class)\nclass A",
            "@get:OptIn(StoreWrite::class)\nval a = 1"
        ).forEach {
            assertEquals(1, fileViolations("zq/ZqService.kt", it + member), "a service unlocked its own marker: $it")
        }
    }

    @Test
    fun `S8 a confined port found from the tree is checked without a listing`() {
        val zqImpl = "class X : ZqStore"
        assertEquals(1, implementorProblems(listOf(zqStore, src("zq/internal/app/X.kt", zqImpl))).size, "derived port")
        val itemStore = src("zq/ItemStore.kt", "interface ItemStore {\n    @StoreWrite suspend fun update(x: Int): Int\n}\n")
        val platformImpl = src("platform/sqlite/Y.kt", "class Y : ItemStore")
        assertEquals(1, implementorProblems(listOf(itemStore, platformImpl)).size, "platform implementor")
        assertEquals(
            emptyList(),
            implementorProblems(listOf(zqStore, itemStore, src("zq/internal/sqlite/X.kt", "$zqImpl\nclass Y : ItemStore"))),
            "control: the impl dir"
        )
    }

    @Test
    fun `S3 an unmarked override of a derived port method is flagged`() {
        val impl = src("zq/internal/sqlite/X.kt", "class X : ZqStore {\n    override suspend fun put(x: Int): Int = x\n}")
        val report = overrideReport(listOf(zqStore, impl))
        assertEquals(1, report.examined)
        assertEquals(1, report.problems.size, "derived port override: ${report.problems}")
    }

    @Test
    fun `S2 the floor flags an unmarked listed method and ignores an unlisted marked port`() {
        assertEquals(emptyList(), portProblems(portFixture() + zqStore), "an unlisted marked port")
        val problems =
            portProblems(portFixture { c, n -> if (c.port == "ItemStore" && n == "update") unmarked(n) else marked(c, n) })
        assertEquals(1, problems.size, "unmarked ItemStore.update: $problems")
    }

    @Test
    fun `a new slice added to the real sources passes every check with no edit to the guard`() {
        val production = GuardSupport.productionSources()
        val tree = production + zqSlice
        assertEquals(emptyMap(), GuardSupport.countByFile(tree) { fileViolations(it.path, it.text) })
        assertEquals(emptyList(), implementorProblems(tree))
        assertEquals(emptyList(), portProblems(tree))
        val report = overrideReport(tree)
        assertEquals(emptyList(), report.problems)
        assertEquals(overrideReport(production).examined + 1, report.examined, "control: the zq override is examined")
        assertTrue(
            confinedImplementors(tree).any { it.first == "zq/internal/sqlite/SqliteZqStore.kt" },
            "control: the zq store is a confined implementor"
        )
    }

    @Test
    fun `the lexer keeps declaration spans correct around braces in comments strings and literals`() {
        val quotes = "\"\"\""
        val text =
            "class A : NoteStore {\n" +
                "    val s = \"}\"\n" +
                "    val c = '}'\n" +
                "    val e = '\\''\n" +
                "    // }\n" +
                "    /* } /* } */ } */\n" +
                "    val r = $quotes\n        }\n    $quotes\n" +
                "    override suspend fun upsert(x: Int): Int = x\n" +
                "}\n" +
                "class B : Runnable {\n    override fun upsert(x: Int): Int = x\n}\n"
        val report = overrideReport(portFixture() + src(implPath, text))
        assertEquals(1, report.problems.size, "A's unmarked override is found, B's is not: ${report.problems}")
        assertTrue(report.problems.single().contains("A.upsert"), report.problems.single())
        assertEquals(1, report.examined)
        assertEquals("val s = \"\"", clean("val s = \"abc{\"", keepStrings = false).trim())
        assertEquals("val s = \"abc\"", clean("val s = \"abc\" // tail", keepStrings = true).trim())
    }
}
