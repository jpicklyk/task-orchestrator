package io.github.jpicklyk.mcptask.current.lifecycle.internal.domain

import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.note.Note
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.proof.VerificationStatus
import io.github.jpicklyk.mcptask.current.model.schema.IndependenceConstraint
import io.github.jpicklyk.mcptask.current.model.schema.IndependenceMode
import io.github.jpicklyk.mcptask.current.model.schema.IndependencePolicy
import io.github.jpicklyk.mcptask.current.model.schema.IndependenceViolation
import io.github.jpicklyk.mcptask.current.model.schema.WorkItemSchema

/**
 * Pure, JSON-free gate-check predicate shared by the MCP advance tool and the REST advance route.
 *
 * The gate predicate answers: given a [WorkItemSchema], the item's current [Role] and the notes, which
 * independent_of independence-attestation violations exist for a trigger (start: the current phase;
 * complete: every phase). Which required notes a trigger covers is `inScope` (NoteScope.kt), over
 * `requiredEntries()`. No JSON is produced here.
 *
 * What "filled" means -- a non-blank body, or for a `satisfied_by` entry an answered decision -- is [filledNoteKeys].
 *
 * Whether a violation list blocks a transition is the NOTE gate's decision (`evaluateNotes` in
 * lifecycle/TransitionPolicy.kt), not this object's.
 */
object GatePredicate {
    /**
     * The frozen waiver marker (A2-D1): a declaring note's body first line (split on newline, one
     * trailing carriage return stripped, then trimmed) equal to exactly this string, case-sensitive,
     * marks its same_actor findings waived: true when the note's createdAt is strictly after every
     * conflicting note's createdAt sharing its identity. Never waives missing_actor or unverified.
     */
    const val TEMPORAL_ONLY_WAIVER = "independence: temporal-only"

    /**
     * The note keys that count as "filled". This is the single source of truth for fill-check logic (AR-92: the one
     * predicate every gate, preview and phase-note view uses). A key of a plain entry (and one off the schema) is filled
     * by a note with a non-blank body. A key of a `satisfied_by` entry among [entries] is never filled by a body: it is
     * filled only when [acceptance] is given (the evaluation reaches terminal) and its decision counts (decision 0012).
     */
    fun filledNoteKeys(
        entries: List<NoteSchemaEntry>,
        notes: List<Note>,
        acceptance: AcceptanceFacts?
    ): Set<String> {
        val gated = entries.filter { it.satisfiedBy != null }
        val byBody = notes.filter { it.body.isNotBlank() }.mapTo(LinkedHashSet()) { it.key }
        byBody.removeAll(gated.mapTo(HashSet()) { it.key })
        if (acceptance != null) {
            gated
                .filter { entry -> entry.satisfiedBy?.let { decisionCounts(it, acceptance) } == true }
                .forEach { byBody.add(it.key) }
        }
        return byBody
    }

    /**
     * A2 independence violations for a start trigger: only declaring entries (non-empty
     * independentOf) whose role equals [currentRole] are evaluated.
     *
     * @return null iff [policy]'s mode is OFF, or [schema] has no entry with non-empty
     *   independentOf in ANY phase; otherwise a (possibly empty) list.
     */
    fun violationsForStart(
        schema: WorkItemSchema,
        currentRole: Role,
        notes: List<Note>,
        policy: IndependencePolicy
    ): List<IndependenceViolation>? = computeViolations(schema, notes, policy, roleFilter = setOf(currentRole))

    /**
     * A2 independence violations for a complete cascade into REVIEW (record 0025): the declaring entries of [currentRole]
     * and of WORK, the phases the cascade's note gate covers, never a review-phase entry.
     *
     * @return null iff [policy]'s mode is OFF, or [schema] has no entry with non-empty independentOf in ANY phase;
     *   otherwise a (possibly empty) list.
     */
    fun violationsThroughWork(
        schema: WorkItemSchema,
        currentRole: Role,
        notes: List<Note>,
        policy: IndependencePolicy
    ): List<IndependenceViolation>? = computeViolations(schema, notes, policy, roleFilter = setOf(currentRole, Role.WORK))

    /**
     * A2 independence violations for a complete trigger (or a cascade-to-terminal/start): every
     * declaring entry, across ALL phases, is evaluated.
     *
     * @return null iff [policy]'s mode is OFF, or [schema] has no entry with non-empty
     *   independentOf in ANY phase; otherwise a (possibly empty) list.
     */
    fun violationsForComplete(
        schema: WorkItemSchema,
        notes: List<Note>,
        policy: IndependencePolicy
    ): List<IndependenceViolation>? = computeViolations(schema, notes, policy, roleFilter = null)

    /**
     * Shared computation for [violationsForStart] ([roleFilter] = the current role), [violationsThroughWork] (the current
     * role and WORK) and [violationsForComplete] ([roleFilter] = null, meaning every phase).
     *
     * Deterministic per-N order: for each declaring entry N (schema order, filtered by
     * [roleFilter] when non-null) whose note is filled -- (1) N actor-less -> missing_actor;
     * (2) requireVerified and N not VERIFIED -> unverified; then for each seat S in N's
     * independentOf (duplicates collapsed, first wins) with at least one FILLED note owned by S
     * ([io.github.jpicklyk.mcptask.current.model.note.OwningSeat]; excluding N itself) --
     * (3) any S-note actor-less -> missing_actor (conflictingSeat=S);
     * (4) N has an actor and any S-note's identity equals N's identity -> same_actor
     * (conflictingSeat=S, waiver applied here); (5) requireVerified and any S-note not VERIFIED ->
     * unverified (conflictingSeat=S). At most one entry per (key, constraint, conflictingSeat).
     */
    private fun computeViolations(
        schema: WorkItemSchema,
        notes: List<Note>,
        policy: IndependencePolicy,
        roleFilter: Set<Role>?
    ): List<IndependenceViolation>? {
        if (policy.mode == IndependenceMode.OFF) return null
        val declaringEntries = schema.notes.filter { it.independentOf.isNotEmpty() }
        if (declaringEntries.isEmpty()) return null

        val notesByKey = notes.associateBy { it.key }
        val result = mutableListOf<IndependenceViolation>()
        val seen = mutableSetOf<Triple<String, IndependenceConstraint, String?>>()

        fun addEntry(violation: IndependenceViolation) {
            if (seen.add(Triple(violation.key, violation.constraint, violation.conflictingSeat))) {
                result.add(violation)
            }
        }

        for (entry in declaringEntries) {
            if (roleFilter != null && entry.role !in roleFilter) continue
            val n = notesByKey[entry.key] ?: continue
            if (n.body.isBlank()) continue

            if (n.actorClaim == null) {
                addEntry(IndependenceViolation(entry.key, entry.seat, IndependenceConstraint.MISSING_ACTOR, null))
            }
            if (policy.requireVerified && !isVerified(n)) {
                addEntry(IndependenceViolation(entry.key, entry.seat, IndependenceConstraint.UNVERIFIED, null))
            }

            val nIdentity = identityOf(n)
            for (seat in entry.independentOf.distinct()) {
                val sNotes = filledNotesForSeat(schema, notes, seat, entry.key)
                if (sNotes.isEmpty()) continue

                if (sNotes.any { it.actorClaim == null }) {
                    addEntry(IndependenceViolation(entry.key, entry.seat, IndependenceConstraint.MISSING_ACTOR, seat))
                }
                if (n.actorClaim != null) {
                    val matchingIdentity = sNotes.filter { identityOf(it) == nIdentity }
                    if (matchingIdentity.isNotEmpty()) {
                        val waived =
                            isTemporalOnlyWaiver(n.body) && matchingIdentity.all { n.createdAt.isAfter(it.createdAt) }
                        addEntry(
                            IndependenceViolation(
                                entry.key,
                                entry.seat,
                                IndependenceConstraint.SAME_ACTOR,
                                seat,
                                waived = waived
                            )
                        )
                    }
                }
                if (policy.requireVerified && sNotes.any { !isVerified(it) }) {
                    addEntry(IndependenceViolation(entry.key, entry.seat, IndependenceConstraint.UNVERIFIED, seat))
                }
            }
        }

        return result
    }

    /**
     * Every FILLED note owned by [seat] ([io.github.jpicklyk.mcptask.current.model.note.OwningSeat]), excluding the
     * note keyed [excludeKey].
     */
    private fun filledNotesForSeat(
        schema: WorkItemSchema,
        notes: List<Note>,
        seat: String,
        excludeKey: String
    ): List<Note> {
        val keysForSeat = schema.noteKeysOwnedBy(seat)
        if (keysForSeat.isEmpty()) return emptyList()
        return notes.filter { it.key in keysForSeat && it.key != excludeKey && it.body.isNotBlank() }
    }

    /**
     * Identity of a note: the attribution pair (principal identity, seat). The principal identity is
     * verification.proofClaims.sub when the verification is a cryptographic proof (`status == VERIFIED`) and that sub is
     * non-null, else actorClaim.id (may be null when the note is actor-less); the seat is the attribution seat of the
     * note's latest write ([Note.seat], R22), null for a write made without a seat token. Ownership (`ownerId`,
     * `ownerSeat`) is never read here. Two notes of one principal written under
     * different seats are different identities; a token-less note and a seat note of the same principal are different
     * pairs too (strict enforcement of that gap is R23's seat gate).
     */
    private fun identityOf(note: Note): Pair<String?, String?> = principalIdentityOf(note) to note.seat

    private fun principalIdentityOf(note: Note): String? {
        val verification = note.verification
        if (verification != null && verification.status == VerificationStatus.VERIFIED) {
            verification.proofClaims?.sub?.let { return it }
        }
        return note.actorClaim?.id
    }

    /**
     * True only for a cryptographic proof. A note's stored status is [VerificationStatus.VERIFIED] exactly when its
     * proof status is `verified` (the stored vocabulary does not distinguish `verified_stale`, and the audit
     * records a stale-verified principal as VERIFIED); `issued` (a server-issued token: UNCHECKED, `api-bearer`),
     * `none` and `rejected` are all unverified, on purpose: attestation wants cryptographic proof.
     */
    private fun isVerified(note: Note): Boolean = note.verification?.status == VerificationStatus.VERIFIED

    /** True when [body]'s first line, CR-stripped and trimmed, equals [TEMPORAL_ONLY_WAIVER] exactly. */
    private fun isTemporalOnlyWaiver(body: String): Boolean {
        val firstLine = body.substringBefore('\n')
        val stripped = if (firstLine.endsWith("\r")) firstLine.dropLast(1) else firstLine
        return stripped.trim() == TEMPORAL_ONLY_WAIVER
    }
}
