package io.github.jpicklyk.mcptask.current.model.schema

/**
 * The answered decision that satisfies a note entry (`satisfied_by`; glossary: "Acceptance"; decision 0012).
 * The server parses, validates and serves it.
 *
 * @property decisionClass the decision class the decision is raised under.
 * @property options the option keys that satisfy the entry; never empty.
 * @property conditionalOptions the option keys that satisfy it only on a condition; no key is also in [options].
 */
data class SatisfiedBy(
    val decisionClass: String,
    val options: List<String>,
    val conditionalOptions: List<String> = emptyList()
)
