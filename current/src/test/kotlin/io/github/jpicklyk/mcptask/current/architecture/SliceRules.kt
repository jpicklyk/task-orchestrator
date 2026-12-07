package io.github.jpicklyk.mcptask.current.architecture

/** Stub of the slice rule engine: every rule is empty, so [SliceRulesTest] shows which of its cases can fail. */
internal class SliceRules(
    private val sources: List<GuardSupport.Source>,
    private val codeOf: (String) -> String = { GuardSupport.lex(it).code }
) {
    data class Violation(
        val path: String,
        val detail: String
    )

    private fun none(): List<Violation> = emptyList<Violation>().also { sources.forEach { codeOf(it.text) } }

    fun m1(): List<Violation> = none()

    fun m2(): List<Violation> = none()

    fun s1(): List<Violation> = none()

    fun s2(): List<Violation> = none()

    fun s3(): List<Violation> = none()

    fun s4(): List<Violation> = none()

    fun s6(): List<Violation> = none()

    fun s7(): List<Violation> = none()

    companion object {
        const val ROOT = "io.github.jpicklyk.mcptask.current"
    }
}
