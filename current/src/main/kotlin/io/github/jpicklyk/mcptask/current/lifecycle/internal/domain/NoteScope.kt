package io.github.jpicklyk.mcptask.current.lifecycle.internal.domain

import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.item.Trigger
import io.github.jpicklyk.mcptask.current.model.item.Trigger.Cascade
import io.github.jpicklyk.mcptask.current.model.item.Trigger.User

/**
 * Which required notes and independence findings a trigger's note gate covers. [THROUGH_WORK] covers the current
 * phase and the work phase: the notes a parent must hold before a complete cascade moves it into review.
 */
internal enum class NoteScope { CURRENT_PHASE, ALL_PHASES, THROUGH_WORK }

/**
 * START and the start cascade check the current phase; COMPLETE and a non-cancel-origin complete cascade check every
 * phase, except that a complete cascade into REVIEW (the review requirement, [target]) checks the parent's current phase and
 * work, as a `start` into review from work would, without the review notes its reviewer has yet to write. Every other
 * trigger, and a cancel-origin complete cascade, skips the note gate.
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
                trigger.cancelOrigin -> null
                target == Role.REVIEW -> NoteScope.THROUGH_WORK
                else -> NoteScope.ALL_PHASES
            }
        Cascade.Start -> NoteScope.CURRENT_PHASE
        else -> null
    }

/**
 * The entries a note gate of [scope] covers: those of [role] for [NoteScope.CURRENT_PHASE], all of them for
 * [NoteScope.ALL_PHASES], those of [role] and of WORK for [NoteScope.THROUGH_WORK]. The one selector every note gate
 * and phase view uses.
 */
internal fun <E> List<E>.inScope(
    scope: NoteScope,
    role: Role?,
    roleOf: (E) -> Role
): List<E> =
    when (scope) {
        NoteScope.CURRENT_PHASE -> filter { roleOf(it) == role }
        NoteScope.ALL_PHASES -> this
        NoteScope.THROUGH_WORK -> filter { roleOf(it) == role || roleOf(it) == Role.WORK }
    }
