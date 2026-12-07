package io.github.jpicklyk.mcptask.current.lifecycle.internal.domain

import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.note.Note
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.note.requiredEntries
import io.github.jpicklyk.mcptask.current.model.schema.SkillMode
import io.github.jpicklyk.mcptask.current.model.schema.WorkItemSchema

/**
 * Snapshot of an item's required-note status for its current workflow phase.
 *
 * Computed from the item's role, its note schema, and the current state of its notes.
 * Used by `items_read select=context` (gateStatus + guidanceKey, and its health view's stalled items) and the advance
 * tool (guidanceKey, full guidancePointer on a gate failure).
 *
 * @property guidancePointer Full guidance text for the first unfilled required note, or null if all
 *   filled or the note has no guidance. Only serialized in gate-failure payloads (the 3.x
 *   `manage_notes` `itemContext` block is gone with `notes_write`); all other tools emit [guidanceKey].
 * @property guidanceKey Key of the first unfilled required note that has guidance, or null.
 *   Reference-based counterpart of [guidancePointer]: non-null exactly when guidancePointer is
 *   non-null. Agents resolve the key to full text via `items_read` `select=schema`.
 * @property skillPointer Skill name for the first unfilled required note, or null if none specified (its first skill)
 * @property skillPointers Every skill of that note in invocation order; empty when it names none
 * @property skillMode That note's skill mode when it names a skill, else null
 * @property missingKeys Keys of required notes that are not filled ([GatePredicate.filledNoteKeys])
 * @property filled Count of required notes in this phase that are filled
 * @property remaining Count of required notes in this phase that are not filled
 * @property total Total count of required notes in this phase
 */
data class PhaseNoteContext(
    val guidancePointer: String?,
    val guidanceKey: String?,
    val skillPointer: String?,
    val skillPointers: List<String> = emptyList(),
    val skillMode: SkillMode? = null,
    val missingKeys: List<String>,
    val filled: Int,
    val remaining: Int,
    val total: Int
)

/**
 * Computes the [PhaseNoteContext] for an item given its current role, schema, and notes.
 *
 * Returns null when no meaningful phase context exists:
 * - Terminal items (cannot advance)
 * - Lifecycle-free items (null [role]: no phase)
 * - Items with no matching schema (schema-free mode)
 *
 * @param role The item's current role
 * @param schema The note schema entries for the item's tags, or null if no schema matches
 * @param notesByKey Map of existing notes keyed by their note key
 * @param target The role a `start` from [role] reaches; a `satisfied_by` entry is part of the phase only when it is
 *   terminal
 * @param acceptance The facts that decide a `satisfied_by` entry, read when [target] is terminal
 */
fun computePhaseNoteContext(
    role: Role?,
    schema: List<NoteSchemaEntry>?,
    notesByKey: Map<String, Note>,
    target: Role? = null,
    acceptance: AcceptanceFacts? = null
): PhaseNoteContext? {
    if (role == null || role == Role.TERMINAL || schema == null) return null

    val required =
        schema.requiredEntries().inScope(NoteScope.CURRENT_PHASE, role, target, { it.satisfiedBy != null }) { it.role }
    // "Filled" is the gate's own definition (GatePredicate.filledNoteKeys), never a second blank-body test.
    val filledKeys = GatePredicate.filledNoteKeys(schema, notesByKey.values.toList(), acceptance)
    val missing = required.filter { entry -> entry.key !in filledKeys }

    val firstMissing = missing.firstOrNull()
    return PhaseNoteContext(
        guidancePointer = firstMissing?.guidance,
        guidanceKey = firstMissing?.takeIf { it.guidance != null }?.key,
        skillPointer = firstMissing?.skill,
        skillPointers = firstMissing?.skills ?: emptyList(),
        skillMode = firstMissing?.takeIf { it.skill != null }?.skillMode,
        missingKeys = missing.map { it.key },
        filled = required.size - missing.size,
        remaining = missing.size,
        total = required.size
    )
}

/**
 * Overload of [computePhaseNoteContext] that accepts a [WorkItemSchema] instead of a raw
 * list of [NoteSchemaEntry] objects. Delegates to the primary overload using [WorkItemSchema.notes].
 *
 * @param role The item's current role
 * @param schema The [WorkItemSchema] for the item's type
 * @param notesByKey Map of existing notes keyed by their note key
 * @param target As on the primary overload
 * @param acceptance As on the primary overload
 */
fun computePhaseNoteContext(
    role: Role?,
    schema: WorkItemSchema,
    notesByKey: Map<String, Note>,
    target: Role? = null,
    acceptance: AcceptanceFacts? = null
): PhaseNoteContext? = computePhaseNoteContext(role, schema.notes, notesByKey, target, acceptance)
