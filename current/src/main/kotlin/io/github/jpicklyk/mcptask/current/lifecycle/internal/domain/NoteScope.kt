package io.github.jpicklyk.mcptask.current.lifecycle.internal.domain

import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.Trigger
import io.github.jpicklyk.mcptask.current.model.item.Trigger.Cascade
import io.github.jpicklyk.mcptask.current.model.item.Trigger.User
import io.github.jpicklyk.mcptask.current.model.schema.SchemaFacts
import io.github.jpicklyk.mcptask.current.model.schema.WorkItemSchema

/**
 * Which required notes and independence findings a trigger's note gate covers. [THROUGH_WORK] covers the current
 * phase and the work phase: the notes a parent must hold before a complete cascade moves it into review.
 * [ACCEPTANCE_ONLY] covers only the entries satisfied by a decision, and no independence findings.
 */
internal enum class NoteScope { CURRENT_PHASE, ALL_PHASES, THROUGH_WORK, ACCEPTANCE_ONLY }

/**
 * START and the start cascade check the current phase; COMPLETE and a non-cancel-origin complete cascade check every
 * phase, except that a complete cascade into REVIEW (the review requirement, [target]) checks the parent's current phase and
 * work, as a `start` into review from work would, without the review notes its reviewer has yet to write. A
 * cancel-origin complete cascade checks only the decided entries (decision 0012: cancelling the last child accepts
 * nothing). Every other trigger skips the note gate.
 */
internal fun noteScopeOf(
    trigger: Trigger,
    target: Role?
): NoteScope? =
    when (trigger) {
        User.START -> NoteScope.CURRENT_PHASE
        User.COMPLETE -> NoteScope.ALL_PHASES
        is Cascade.Complete ->
            when {
                trigger.cancelOrigin -> NoteScope.ACCEPTANCE_ONLY
                target == Role.REVIEW -> NoteScope.THROUGH_WORK
                else -> NoteScope.ALL_PHASES
            }
        Cascade.Start -> NoteScope.CURRENT_PHASE
        else -> null
    }

/** The role a `start` from [role] reaches under [schema], or null when the table refuses it. */
internal fun startTargetOf(
    role: Role,
    schema: WorkItemSchema
): Role? = (TransitionTable.resolve(role, User.START, SchemaFacts.of(schema), null) as? TransitionTable.Resolution.To)?.role

/**
 * The entries a note gate of [scope] covers: those of [role] for [NoteScope.CURRENT_PHASE], all of them for
 * [NoteScope.ALL_PHASES], those of [role] and of WORK for [NoteScope.THROUGH_WORK], none for
 * [NoteScope.ACCEPTANCE_ONLY]. An entry [decidedOf] marks (one
 * satisfied by a decision) follows the gate's [target] instead of its own role: it is covered only by a gate into
 * terminal, and by every such gate (decision 0012). Schema order is kept. The one selector every note gate and phase
 * view uses.
 */
internal fun <E> List<E>.inScope(
    scope: NoteScope,
    role: Role?,
    target: Role?,
    decidedOf: (E) -> Boolean,
    roleOf: (E) -> Role
): List<E> =
    filter {
        if (decidedOf(it)) {
            target == Role.TERMINAL
        } else {
            when (scope) {
                NoteScope.CURRENT_PHASE -> roleOf(it) == role
                NoteScope.ALL_PHASES -> true
                NoteScope.THROUGH_WORK -> roleOf(it) == role || roleOf(it) == Role.WORK
                NoteScope.ACCEPTANCE_ONLY -> false
            }
        }
    }
