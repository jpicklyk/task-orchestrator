package io.github.jpicklyk.mcptask.current.architecture

import org.junit.jupiter.api.Test
import java.io.File
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Enforces the slice layout over the PRODUCTION source, one test per rule of [SliceRules]. There is no baseline: any
 * violation fails. Test sources are exempt (cross-slice fixtures and the REST harness break the rules by design).
 * A new slice needs no edit here or in the engine.
 */
class SliceArchitectureTest {
    private val sources = GuardSupport.productionSources()
    private val rules = SliceRules(sources)
    private val slices = sources.mapNotNull { GuardSupport.sliceOf(it.path) }.toSet()

    private fun assertClean(violations: List<SliceRules.Violation>) =
        assertEquals(emptyList(), violations.map { "${it.path}: ${it.detail}" })

    @Test
    fun `the scan sees the model, the platform, the host and the slices`() {
        for (area in listOf("model", "platform", "server")) {
            assertTrue(sources.any { it.path.startsWith("$area/") }, "no production file under $area/: misrooted scope?")
        }
        assertTrue(slices.isNotEmpty(), "no slice in scope")
    }

    @Test
    fun `M1 the model references only the model, java and kotlin`(): Unit = assertClean(rules.m1())

    @Test
    fun `M2 the model declares no service-shaped type and no suspend fun`(): Unit = assertClean(rules.m2())

    @Test
    fun `S1 nothing outside a slice references its internals`(): Unit = assertClean(rules.s1())

    @Test
    fun `S2 the slices and platform folders form no cycle`(): Unit = assertClean(rules.s2())

    @Test
    fun `S3 the platform stays below and only the host reaches the host and the tool contributions`(): Unit = assertClean(rules.s3())

    @Test
    fun `S4 a slice's layers point inward`(): Unit = assertClean(rules.s4())

    @Test
    fun `S6 Ktor and the MCP SDK stay in wire, platform and host`(): Unit = assertClean(rules.s6())

    @Test
    fun `S7 every file sits in a known folder and its package matches it`(): Unit = assertClean(rules.s7())

    @Test
    fun `the rule engine names no slice of the tree`() {
        val engine = File("src/test/kotlin/io/github/jpicklyk/mcptask/current/architecture/SliceRules.kt")
        val literals = GuardSupport.lex(engine.readText()).literals
        assertTrue("model" in literals, "vacuity: the engine's literals were read")
        assertEquals(emptyList(), literals.filter { it in slices })
    }
}
