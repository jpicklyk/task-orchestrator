package io.github.jpicklyk.mcptask.current.config

import io.github.jpicklyk.mcptask.current.model.error.ConfigViolation
import io.github.jpicklyk.mcptask.current.model.lease.ResourceDefinition
import io.github.jpicklyk.mcptask.current.model.run.DecisionAutonomy
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestAnswerers
import io.github.jpicklyk.mcptask.current.model.run.DecisionRequestSeverity
import io.github.jpicklyk.mcptask.current.model.run.RunBudget
import io.github.jpicklyk.mcptask.current.model.schema.IndependencePolicy
import io.github.jpicklyk.mcptask.current.model.schema.WorkItemSchema

/**
 * One parsed config document — the shared, layer-agnostic shape produced by parsing either the
 * global `.taskorchestrator/config.yaml` file or a single per-root pushed config YAML document.
 *
 * Absence is always encoded as `null` (or an empty map/list where a map/list is the natural
 * "nothing here" value): a `null` [noteLimitsMode] means "this document does not opine on
 * note_limits", not "warn" — a caller layering this document over another reads the `null` to
 * decide whether to fall through, and applies its own default (e.g. `"warn"`) only once it knows
 * no layer opined at all.
 *
 * This type is pure data: no `kotlinx.serialization` imports, only shared model types and Kotlin
 * stdlib collections.
 *
 * The 3.x `schema_resolution` key is no longer modeled: a document carrying it still parses, with one
 * finding saying the key was removed, and the key has no effect.
 *
 * @property warnings the warnings as plain text, one per finding ([warningViolations] with the paths dropped).
 * @property errors the findings that [ParseMode.STRICT] classified as errors (a former soft skip), each with its JSON
 *   Pointer path; always empty for a document parsed in [ParseMode.MIGRATION].
 * @property warningViolations the warnings with their JSON Pointer paths: every finding in [ParseMode.MIGRATION],
 *   only the advisory ones in [ParseMode.STRICT].
 * @property traits the `traits:` entries by name; a trait the document names is present even when it declares nothing.
 * @property noteLimitsMode the resolved `note_limits.mode` string ("warn"/"reject") when the
 *   top-level `note_limits` key is present in the document (even if its own `mode` sub-key was
 *   itself absent, empty, or invalid — in which case this still holds the resolved default);
 *   `null` only when the top-level `note_limits` key itself is absent from the document.
 * @property statusLabels `null` when the document has no top-level `status_labels` key at all;
 *   otherwise the parsed trigger->label map. A value of `null` for a given trigger key means
 *   "explicitly clear this trigger's label" — only an absent KEY in this map falls through to
 *   another layer.
 * @property presentSections the top-level keys of the document, in document order (a
 *   `LinkedHashSet`), untransformed.
 * @property orchestrator the top-level `orchestrator:` binding, or `null` when the document declares none.
 * @property independence the resolved top-level `independence:` block (A2), or `null` when the
 *   document has no `independence` key at all — a layering caller uses that `null` to fall through
 *   to another layer (mirrors [noteLimitsMode]'s null-means-absent contract), applying
 *   [IndependencePolicy.DEFAULT] only once it knows no layer opined at all. A present-but-malformed
 *   `independence` block still resolves to a non-null [IndependencePolicy] (defaults applied
 *   per-field), with a load warning.
 */
data class ConfigDocument(
    val workItemSchemas: Map<String, WorkItemSchema>,
    val traits: Map<String, TraitDefinition>,
    val resourceRegistry: Map<String, ResourceDefinition> = emptyMap(),
    val noteLimitsMode: String? = null,
    val independence: IndependencePolicy? = null,
    val statusLabels: Map<String, String?>? = null,
    val presentSections: Set<String> = emptySet(),
    val warnings: List<String> = emptyList(),
    val errors: List<ConfigViolation> = emptyList(),
    val warningViolations: List<ConfigViolation> = emptyList(),
    val runs: RunsConfig? = null,
    val decisionClasses: Map<String, DecisionClassConfig>? = null,
    val orchestrator: OrchestratorBinding? = null,
    val runSteps: List<RunStep>? = null,
) {
    companion object {
        /** The empty document: no schemas, no traits, no opinion on any other facet. */
        val EMPTY: ConfigDocument = ConfigDocument(workItemSchemas = emptyMap(), traits = emptyMap())
    }
}

/**
 * An `orchestrator:` block, at the config root or under a trait: the rule keys and skill names that bind the
 * orchestrator. Each declared list is the whole list (decision 0024). A null list means "not set" (a root binding then
 * inherits the server layer's list whole; with none the orchestrator is bound to nothing); an empty list means none.
 */
data class OrchestratorBinding(
    val rules: List<String>? = null,
    val skills: List<String>? = null,
) {
    /** True when the block declares nothing: no list set. An empty list is a declaration, an absent one is not. */
    val isEmpty: Boolean get() = rules == null && skills == null
}

/**
 * The resolved orchestrator binding served to clients: the layered [root] binding and, in trait order, the
 * bindings of the traits that declare one ([traits] holds only bindings that are not [OrchestratorBinding.isEmpty]).
 */
data class EffectiveOrchestratorBinding(
    val root: OrchestratorBinding,
    val traits: Map<String, OrchestratorBinding>,
)

/**
 * One entry of the top-level `run_steps:` list ([ConfigDocument.runSteps], null when the document declares no such key,
 * empty when it declares none): a step a client runs around a run's end. [runWhen] is the `when` value (`post-run`,
 * `post-merge` or `accept`). At least one of [skill] and [rule] is set. [appliesTo] holds repo-relative file patterns,
 * null when the step always applies. The server validates and serves the list and never runs or enforces it.
 */
data class RunStep(
    val step: String,
    val runWhen: String,
    val skill: String? = null,
    val rule: String? = null,
    val appliesTo: List<String>? = null,
)

/**
 * The top-level `runs:` block. In one document a null field means "this document does not set it" (a layering caller
 * falls through to the next layer); `LayeredConfig.runsConfig` resolves each field separately and applies the
 * defaults only when no layer sets it: [stallAfterSeconds] 600, every budget ceiling unlimited. Budgets are opt-in:
 * a null [budgets] (or a null field inside it) never caps anything.
 */
data class RunsConfig(
    val stallAfterSeconds: Int? = null,
    val budgets: RunBudget? = null,
)

/**
 * One entry of the top-level `decision_classes:` block. A null field means "this entry does not set it": the field
 * keeps the built-in class's value (or the default of a class that is not built in), see
 * `io.github.jpicklyk.mcptask.current.run.internal.app.DecisionClasses`. [expiresAfterSeconds] is the
 * `expires_after` value in seconds; [onExpiry] is always `escalate` when set.
 */
data class DecisionClassConfig(
    val answerers: DecisionRequestAnswerers? = null,
    val severity: DecisionRequestSeverity? = null,
    val expiresAfterSeconds: Long? = null,
    val onExpiry: String? = null,
    val freeform: Boolean? = null,
    val autonomy: DecisionAutonomy? = null,
)

/**
 * Descriptive text a trait declares about itself (`description`, `applies_when`). Both are optional,
 * trimmed, never blank; served as text and never evaluated by the server.
 */
data class TraitDescriptor(
    val description: String?,
    val appliesWhen: String?,
)
