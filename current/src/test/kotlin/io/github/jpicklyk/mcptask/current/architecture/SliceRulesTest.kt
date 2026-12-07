package io.github.jpicklyk.mcptask.current.architecture

import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Self-tests of [SliceRules] on a synthetic slice `zq` (and `zr`, its neighbour): each rule fires on a forbidden shape and
 * stays silent on an allowed one, so a green [SliceArchitectureTest] means "no violation", not "a rule that never fires".
 */
class SliceRulesTest {
    private val root = SliceRules.ROOT

    /** A synthetic file whose package line matches its folder, followed by [lines]. */
    private fun file(
        path: String,
        vararg lines: String
    ): GuardSupport.Source {
        val packageName = (listOf(root) + path.split('/').dropLast(1)).joinToString(".")
        return GuardSupport.Source(path, (listOf("package $packageName") + lines).joinToString("\n"))
    }

    private fun rules(vararg sources: GuardSupport.Source) = SliceRules(sources.toList())

    private fun List<SliceRules.Violation>.paths() = map { it.path }

    @Test
    fun `the synthetic slices are absent from the tree`() {
        val slices = GuardSupport.productionSources().mapNotNull { GuardSupport.sliceOf(it.path) }.toSet()
        assertTrue(slices.isNotEmpty())
        assertTrue("zq" !in slices && "zr" !in slices, "rename the synthetic slices: $slices")
    }

    @Test
    fun `M1 flags a model reference to anything but the model, java and kotlin`() {
        val path = "model/item/A.kt"
        for (line in listOf(
            "import $root.zq.R",
            "import $root.platform.port.Clock",
            "import kotlinx.serialization.json.JsonObject",
            "import java.sql.Connection",
            "import java.util.concurrent.ConcurrentHashMap",
            "val x: $root.server.Host? = null"
        )) {
            assertEquals(listOf(path), rules(file(path, line)).m1().paths(), line)
        }
        val clean =
            file(
                path,
                "import java.util.UUID",
                "import java.time.*",
                "import kotlin.reflect.KClass",
                "import $root.model.note.Note",
                "/** See [$root.zq.R]. */",
                "class A"
            )
        assertEquals(emptyList(), rules(clean).m1())
    }

    @Test
    fun `M2 flags a service-shaped type and a suspend fun in the model`() {
        val path = "model/item/A.kt"
        for (line in listOf(
            "class ItemService",
            "interface NoteStore",
            "object ItemRepository",
            "fun interface SaveHandler",
            "suspend fun load(): Int"
        )) {
            assertEquals(listOf(path), rules(file(path, line)).m2().paths(), line)
        }
        val clean = file(path, "class StoreKind", "val f: suspend () -> Unit = {}", "// class ItemService")
        assertEquals(emptyList(), rules(clean).m2())
        assertEquals(emptyList(), rules(file("zq/A.kt", "class ItemService", "suspend fun a() = 1")).m2())
    }

    @Test
    fun `S1 flags a reference to another slice's internal by import, qualified name and wildcard`() {
        val outsiders = listOf("zr/A.kt", "zr/internal/app/A.kt", "platform/call/A.kt", "server/A.kt")
        val references =
            listOf(
                "import $root.zq.internal.domain.R",
                "val x = $root.zq.internal.domain.R()",
                "import $root.zq.internal.app.X",
                "val y: $root.zq.internal.app.X? = null",
                "import $root.zq.internal.wire.*",
                "import $root.zq.*"
            )
        for (path in outsiders) {
            for (line in references) {
                assertEquals(listOf(path), rules(file(path, line)).s1().paths(), "$path: $line")
            }
        }
    }

    @Test
    fun `S1 leaves a slice's own internals, a public surface and comments alone`() {
        val own =
            file(
                "zq/internal/app/A.kt",
                "import $root.zq.internal.domain.R",
                "import $root.zq.*",
                "val x = $root.zq.internal.app.X()"
            )
        val other =
            file(
                "zr/A.kt",
                "import $root.zq.Surface",
                "import $root.model.item.*",
                "/** [$root.zq.internal.domain.R] */",
                "// import $root.zq.internal.domain.R",
                "val s = \"$root.zq.internal.domain.R\""
            )
        assertEquals(emptyList(), rules(own, other).s1())
    }

    @Test
    fun `a package line is not a reference`() {
        // A surface file's own package name has one segment under the root, which as a reference would name the host.
        val surface = rules(file("zq/A.kt", "class A"))
        assertEquals(emptyList(), surface.s3())
        // A package line naming another slice's internal is a folder mismatch (S7), never a reference (S1).
        val misplaced = rules(GuardSupport.Source("zr/A.kt", "package $root.zq.internal.domain\nclass A"))
        assertEquals(emptyList(), misplaced.s1())
    }

    @Test
    fun `S2 flags a cycle between slices and between a slice and a platform folder`() {
        val slices = rules(file("zq/A.kt", "import $root.zr.B"), file("zr/B.kt", "import $root.zq.A"))
        assertEquals(listOf("zq, zr"), slices.s2().paths())
        val mixed =
            rules(file("zq/A.kt", "import $root.platform.zp.P"), file("platform/zp/P.kt", "val a = $root.zq.A()"))
        assertEquals(listOf("platform/zp, zq"), mixed.s2().paths())
    }

    @Test
    fun `S2 leaves a chain, the model and the host out of cycles`() {
        val chain =
            rules(
                file("zq/A.kt", "import $root.zr.B", "import $root.model.item.WorkItem"),
                file("zr/B.kt", "import $root.platform.zp.P", "import $root.zr.internal.app.C"),
                file("platform/zp/P.kt", "class P"),
                file("server/H.kt", "import $root.zq.A")
            )
        assertEquals(emptyList(), chain.s2())
    }

    @Test
    fun `S3 flags a platform reference outside the model and platform`() {
        val path = "platform/zp/P.kt"
        for (line in listOf("import $root.zq.A", "import $root.server.Host", "val m = $root.main()")) {
            assertEquals(listOf(path), rules(file(path, line)).s3().paths(), line)
        }
        val clean = file(path, "import $root.model.item.WorkItem", "import $root.platform.port.Clock")
        assertEquals(emptyList(), rules(clean).s3())
    }

    @Test
    fun `S3 flags a non-host reference to the host or to another slice's tool contribution`() {
        val path = "zr/internal/wire/A.kt"
        for (line in listOf(
            "import $root.server.ToolExecutionContext",
            "import $root.CurrentMainKt",
            "import $root.zq.ZqTools",
            "val t = $root.zq.ZqTools.all"
        )) {
            assertEquals(listOf(path), rules(file(path, line)).s3().paths(), line)
        }
        val host = rules(file("server/H.kt", "import $root.zq.ZqTools"), file("CurrentMain.kt", "import $root.server.Host"))
        assertEquals(emptyList(), host.s3())
        val own = file("zq/internal/wire/A.kt", "import $root.zq.ZqTools", "import $root.zr.ZrToolServices")
        assertEquals(emptyList(), rules(own).s3())
    }

    @Test
    fun `S4 flags a layer reference that points outward`() {
        val adapter = file("platform/zp/P.kt", "import io.ktor.server.application.Application")
        val cases =
            listOf(
                "zq/internal/domain/A.kt" to "import $root.zq.internal.app.X",
                "zq/internal/domain/A.kt" to "import $root.zq.Surface",
                "zq/internal/domain/A.kt" to "import $root.platform.port.Clock",
                "zq/internal/app/A.kt" to "import $root.zq.internal.sqlite.X",
                "zq/internal/app/A.kt" to "val x = $root.zq.internal.wire.X()",
                "zq/internal/app/A.kt" to "import $root.platform.zp.P",
                "zq/internal/sqlite/A.kt" to "import $root.zq.internal.wire.X"
            )
        for ((path, line) in cases) {
            assertEquals(listOf(path), rules(adapter, file(path, line)).s4().paths(), "$path: $line")
        }
    }

    @Test
    fun `S4 names the adapter folder and the import that made it one`() {
        val violation =
            rules(
                file("platform/zp/P.kt", "import org.sqlite.JDBC"),
                file("zq/internal/app/A.kt", "import $root.platform.zp.P")
            ).s4().single()
        assertTrue("platform/zp" in violation.detail && "org.sqlite.JDBC" in violation.detail, violation.detail)
    }

    @Test
    fun `S4 allows inward references`() {
        val clean =
            rules(
                file("platform/zp/P.kt", "class P"),
                file("zq/internal/domain/A.kt", "import $root.model.item.WorkItem", "import $root.zq.internal.domain.B"),
                file("zq/internal/app/A.kt", "import $root.zq.internal.domain.B", "import $root.platform.zp.P"),
                file("zq/internal/sqlite/A.kt", "import $root.zq.internal.app.X", "import $root.zq.internal.domain.B"),
                file("zq/internal/wire/A.kt", "import $root.zq.internal.sqlite.X", "import $root.zq.internal.app.X")
            )
        assertEquals(emptyList(), clean.s4())
    }

    @Test
    fun `S6 flags Ktor and the MCP SDK outside wire, platform and host`() {
        for (path in listOf("zq/A.kt", "zq/internal/app/A.kt", "zq/internal/sqlite/A.kt", "model/item/A.kt")) {
            for (line in listOf(
                "import io.ktor.http.HttpStatusCode",
                "val s = io.ktor.http.HttpStatusCode.OK",
                "import io.modelcontextprotocol.kotlin.sdk.types.Tool"
            )) {
                assertEquals(listOf(path), rules(file(path, line)).s6().paths(), "$path: $line")
            }
        }
        for (path in listOf("zq/internal/wire/A.kt", "platform/zp/P.kt", "server/H.kt")) {
            assertEquals(emptyList(), rules(file(path, "import io.ktor.http.HttpStatusCode")).s6(), path)
        }
        assertEquals(emptyList(), rules(file("zq/A.kt", "import io.ktorx.Thing", "// io.ktor.http.HttpStatusCode")).s6())
    }

    @Test
    fun `S7 flags a misshaped slice folder and a package that differs from its folder`() {
        for (path in listOf("zq/internal/A.kt", "zq/util/A.kt", "zq/internal/util/A.kt", "zq/sqlite/repo/A.kt")) {
            assertEquals(listOf(path), rules(file(path)).s7().paths(), path)
        }
        val mismatch = GuardSupport.Source("zq/internal/app/A.kt", "package $root.zq.internal.ap\nclass A")
        assertEquals(listOf("zq/internal/app/A.kt"), rules(mismatch).s7().paths())
        assertEquals(emptyList(), rules(file("zq/internal/wire/jwt/A.kt"), file("CurrentMain.kt")).s7())
    }

    @Test
    fun `a clean slice yields nothing from any rule`() {
        val clean =
            rules(
                file("zq/ZqTools.kt", "import $root.zq.internal.wire.W"),
                file("zq/Surface.kt", "import $root.model.item.WorkItem", "import $root.zq.internal.domain.D"),
                file("zq/internal/domain/D.kt", "import $root.model.item.WorkItem"),
                file("zq/internal/app/U.kt", "import $root.zq.internal.domain.D", "import $root.zq.Surface"),
                file("zq/internal/sqlite/S.kt", "import $root.zq.internal.app.U"),
                file("zq/internal/wire/W.kt", "import io.ktor.http.HttpStatusCode", "import $root.zq.internal.app.U")
            )
        val all =
            clean.m1() + clean.m2() + clean.s1() + clean.s2() + clean.s3() + clean.s4() + clean.s6() + clean.s7()
        assertEquals(emptyList(), all)
    }

    @Test
    fun `lexing keeps a KDoc mention out of the platform graph`() {
        val sources = GuardSupport.productionSources()
        assertEquals(emptyList(), SliceRules(sources).s2())
        val raw = SliceRules(sources, codeOf = { it }).s2()
        assertTrue(
            raw.any { "platform/settings -> platform/sqlite" in it.detail && "platform/sqlite -> platform/settings" in it.detail },
            "with comments kept, the KDoc mention in settings closes a cycle with sqlite: $raw"
        )
    }
}
