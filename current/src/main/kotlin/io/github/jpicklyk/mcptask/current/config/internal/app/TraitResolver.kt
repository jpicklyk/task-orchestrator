package io.github.jpicklyk.mcptask.current.config.internal.app

import io.github.jpicklyk.mcptask.current.config.OrchestratorBinding
import io.github.jpicklyk.mcptask.current.model.item.Role
import io.github.jpicklyk.mcptask.current.model.lease.ResourceMode
import io.github.jpicklyk.mcptask.current.model.lease.ResourceRequirement
import io.github.jpicklyk.mcptask.current.model.note.NoteSchemaEntry
import io.github.jpicklyk.mcptask.current.model.run.SeatDispatchOverride
import io.github.jpicklyk.mcptask.current.model.schema.DispatchProfile
import io.github.jpicklyk.mcptask.current.model.schema.SeatDefinition
import io.github.jpicklyk.mcptask.current.model.schema.WorkItemSchema
import org.slf4j.Logger
import org.slf4j.LoggerFactory

/**
 * The ONE place every cross-trait merge happens: schema notes and seats, resource requirements,
 * dispatch by role and dispatch by seat. Each trait's own entry comes from [layers] (which decides,
 * per trait name, whether the per-root or the server declaration applies — see [LayeredConfig]).
 *
 * ## Trait order
 *
 * Item traits first, then the schema's `default_traits`, deduplicated with the first position kept
 * ([order]). Every dimension uses this one order.
 *
 * ## Merge rules
 *
 * - **Notes**: base notes first, then trait notes in trait order, one entry per key. A key's content
 *   (role, description, guidance, skill, maxLength, seat, independentOf, purpose) comes from its FIRST
 *   declaration (the base schema before any trait); `required` is true when ANY declaration marks it. `satisfiedBy` comes
 *   from the first declaration that HAS one, and makes the entry required: a plain declaration never drops a gate.
 * - **Seats**: base seats first, then trait seats in trait order; the first declaration of a name
 *   wins (later ones are dropped with a WARN), and a second `enters: true` seat in a phase that
 *   already has one is demoted to non-entering (WARN).
 *   A trait's `seat_rules:` then adds rule keys to a seat of the merged list, whichever layer declared the seat: the
 *   seat's own `rules` (null as empty) followed by the keys, distinct with the first position kept, in trait order.
 *   A seat name not on the item is skipped with a WARN.
 * - **Resources**: the union of keys; on a duplicate key EXCLUSIVE beats ADVISORY, and `ttlSeconds`
 *   keeps the first-seen value.
 * - **Builds**: false when the base schema or ANY trait sets `builds: false` (false wins; `true` changes nothing).
 * - **Dispatch by role**: the first trait to declare a role wins.
 * - **Dispatch by seat**: per (phase, seat) the first MODEL-SELECTING override in trait order wins (see
 *   [isModelSelecting]), so `[delegated, complex-implementation]` resolves like `[complex-implementation,
 *   delegated]`; with none, the first override in trait order wins. The winner replaces the others whole
 *   (no field merge).
 *
 * Traits are plain names here (`List<String>`), never a work item, so callers decide where the item
 * traits come from.
 */
class TraitResolver(
    private val layers: LayeredConfig,
) {
    /**
     * [base] merged with its traits ([order] of [itemTraits] and [base]'s `default_traits`). Unknown
     * traits WARN (naming [subject], e.g. the item id) and are skipped. Returns [base] unchanged when
     * no trait contributes a note, a seat or `builds: false`.
     */
    fun mergeSchema(
        base: WorkItemSchema,
        itemTraits: List<String>,
        subject: Any? = null,
    ): WorkItemSchema = merge(base, itemTraits, subject).also { warnPurposeDuplicates(it, subject) }

    /** One WARN per group of notes sharing a purpose and an owning seat in [schema]; nothing is dropped or thrown. */
    private fun warnPurposeDuplicates(
        schema: WorkItemSchema,
        subject: Any?,
    ) {
        for (duplicate in schema.purposeDuplicates()) {
            logger.warn(
                "Notes {} on '{}' share the purpose '{}' and the owning seat '{}'; keeping all of them",
                duplicate.keys,
                subject ?: schema.type,
                duplicate.purpose.wire,
                duplicate.owningSeat ?: "unowned",
            )
        }
    }

    private fun merge(
        base: WorkItemSchema,
        itemTraits: List<String>,
        subject: Any?,
    ): WorkItemSchema {
        val traits = order(itemTraits, base.defaultTraits)
        if (traits.isEmpty()) return base

        val traitNoteEntries = mutableListOf<NoteSchemaEntry>()
        val traitSeatEntries = mutableListOf<SeatDefinition>()
        val seatRuleEntries = mutableListOf<Map<String, List<String>>>()
        var builds = base.builds
        for (traitName in traits) {
            val notes = layers.traitNotes(traitName)
            if (notes == null) {
                logger.warn("Unknown trait '{}' on item '{}'; skipping", traitName, subject)
                continue
            }
            traitNoteEntries.addAll(notes)
            traitSeatEntries.addAll(layers.traitSeats(traitName))
            layers.traitSeatRules(traitName).takeIf { it.isNotEmpty() }?.let { seatRuleEntries.add(it) }
            if (layers.traitBuilds(traitName) == false) builds = false
        }

        // Builds is folded before this return, so a trait carrying only `builds: false` still applies.
        if (traitNoteEntries.isEmpty() && traitSeatEntries.isEmpty() && seatRuleEntries.isEmpty()) {
            return if (builds == base.builds) base else base.copy(builds = builds)
        }

        return base.copy(
            notes = mergeNotes(base.notes, traitNoteEntries),
            seats = mergeSeatRules(mergeSeats(base.seats, traitSeatEntries, subject), seatRuleEntries, subject),
            builds = builds,
        )
    }

    /**
     * Each trait's `orchestrator:` binding over [traits] (already in [order]), kept per trait and never merged; a trait
     * that declares none is absent.
     */
    fun orchestratorBindings(traits: List<String>): Map<String, OrchestratorBinding> {
        val result = LinkedHashMap<String, OrchestratorBinding>()
        for (traitName in traits) {
            layers.traitOrchestratorBinding(traitName)?.let { result[traitName] = it }
        }
        return result
    }

    /** Resource requirements over [traits] (already in [order]); see the class kdoc. */
    fun resources(traits: List<String>): List<ResourceRequirement> {
        val merged = LinkedHashMap<String, ResourceRequirement>()
        for (traitName in traits) {
            for (requirement in layers.traitResources(traitName)) {
                val existing = merged[requirement.key]
                if (existing == null) {
                    merged[requirement.key] = requirement
                } else if (existing.mode != ResourceMode.EXCLUSIVE && requirement.mode == ResourceMode.EXCLUSIVE) {
                    merged[requirement.key] = existing.copy(mode = ResourceMode.EXCLUSIVE)
                }
            }
        }
        return merged.values.toList()
    }

    /** Dispatch by role over [traits] (already in [order]): the first trait with a profile for a role wins. */
    fun dispatch(traits: List<String>): Map<Role, DispatchProfile> {
        val result = LinkedHashMap<Role, DispatchProfile>()
        for (traitName in traits) {
            for ((role, profile) in layers.traitDispatch(traitName)) {
                if (role !in result) result[role] = profile
            }
        }
        return result
    }

    /**
     * Dispatch by seat over [traits] (already in [order]), keyed by phase then seat name, filtered to
     * [seats]. For each (phase, seat) pair the first model-selecting override (a seat-only trait's
     * override that sets a model and neither sets nor clears the agent) in trait order wins, else the
     * first override in trait order; that override is laid over the phase's [dispatch] profile via [SeatDispatchOverride.applyTo]. A seat with
     * neither an override nor a phase profile is omitted.
     *
     * With [withSeatEntries] the seat entry's own dispatch ([SeatDefinition.dispatch], decision 0024) is the lowest layer:
     * each field the trait resolution above leaves unset (absent, or cleared by an override's explicit `null`, which
     * clears only the traits' value) takes the seat's value. That is what a client sees when it lays the served
     * `dispatchBySeat` (which omits unset fields) over the seat entry. A seat whose resolved profile has no field set is
     * omitted. The served `dispatchBySeat` does not pass it: a seat's own dispatch is served on the seat.
     */
    fun dispatchBySeat(
        traits: List<String>,
        seats: List<SeatDefinition>,
        withSeatEntries: Boolean = false,
    ): Map<Role, Map<String, DispatchProfile>> {
        if (seats.isEmpty()) return emptyMap()

        val phaseDefaults = dispatch(traits)

        val overridesByRole = LinkedHashMap<Role, LinkedHashMap<String, SeatDispatchOverride>>()
        val selectingByRole = LinkedHashMap<Role, LinkedHashMap<String, SeatDispatchOverride>>()
        for (traitName in traits) {
            val bySeat = layers.traitDispatchBySeat(traitName)
            val seatOnly = bySeat.isNotEmpty() && layers.traitDispatch(traitName).isEmpty()
            for ((role, seatMap) in bySeat) {
                val roleOverrides = overridesByRole.getOrPut(role) { LinkedHashMap() }
                val roleSelecting = selectingByRole.getOrPut(role) { LinkedHashMap() }
                for ((seatName, override) in seatMap) {
                    if (seatName !in roleOverrides) roleOverrides[seatName] = override
                    if (seatOnly && isModelSelecting(override) && seatName !in roleSelecting) {
                        roleSelecting[seatName] = override
                    }
                }
            }
        }

        val result = LinkedHashMap<Role, Map<String, DispatchProfile>>()
        for (role in Role.entries) {
            val seatsInOrder = seats.filter { it.phase == role }
            if (seatsInOrder.isEmpty()) continue
            val roleOverrides = overridesByRole[role] ?: emptyMap()
            val profiles = LinkedHashMap<String, DispatchProfile>()
            for (seat in seatsInOrder) {
                val seatName = seat.name
                val phaseDefault = phaseDefaults[role]
                val override = selectingByRole[role]?.get(seatName) ?: roleOverrides[seatName]
                val fromTraits =
                    when {
                        override != null -> override.applyTo(phaseDefault)
                        else -> phaseDefault
                    }
                val profile = if (withSeatEntries) overlay(fromTraits, seat.dispatch) else fromTraits
                profile?.let { profiles[seatName] = it }
            }
            if (profiles.isNotEmpty()) result[role] = profiles
        }
        return result
    }

    /** [top]'s fields, each falling back to [base]'s; null when neither sets any field. */
    private fun overlay(
        top: DispatchProfile?,
        base: DispatchProfile,
    ): DispatchProfile? {
        val profile =
            DispatchProfile(
                agent = top?.agent ?: base.agent,
                model = top?.model ?: base.model,
                effort = top?.effort ?: base.effort,
            )
        return profile.takeUnless { it.agent == null && it.model == null && it.effort == null }
    }

    private fun mergeNotes(
        baseNotes: List<NoteSchemaEntry>,
        traitNotes: List<NoteSchemaEntry>,
    ): List<NoteSchemaEntry> {
        val byKey = LinkedHashMap<String, NoteSchemaEntry>()
        for (note in baseNotes + traitNotes) {
            val existing = byKey[note.key]
            if (existing == null) {
                byKey[note.key] = note
            } else {
                val satisfiedBy = existing.satisfiedBy ?: note.satisfiedBy
                byKey[note.key] =
                    existing.copy(
                        required = existing.required || note.required || satisfiedBy != null,
                        satisfiedBy = satisfiedBy,
                    )
            }
        }
        return byKey.values.toList()
    }

    /** Appends each trait's `seat_rules` keys to the seat of that name in [seats]; a name that is no seat is skipped (WARN). */
    private fun mergeSeatRules(
        seats: List<SeatDefinition>,
        seatRuleEntries: List<Map<String, List<String>>>,
        subject: Any?,
    ): List<SeatDefinition> {
        if (seatRuleEntries.isEmpty()) return seats
        val rulesBySeat = seats.associateTo(LinkedHashMap()) { it.name to it.rules }
        for (entry in seatRuleEntries) {
            for ((seatName, keys) in entry) {
                if (keys.isEmpty()) continue
                if (seatName !in rulesBySeat) {
                    logger.warn("Trait seat_rules names seat '{}', which is not on item '{}'; skipping", seatName, subject)
                    continue
                }
                rulesBySeat[seatName] = (rulesBySeat[seatName].orEmpty() + keys).distinct()
            }
        }
        return seats.map { if (rulesBySeat[it.name] == it.rules) it else it.copy(rules = rulesBySeat[it.name]) }
    }

    private fun mergeSeats(
        baseSeats: List<SeatDefinition>,
        traitSeats: List<SeatDefinition>,
        subject: Any?,
    ): List<SeatDefinition> {
        if (traitSeats.isEmpty()) return baseSeats
        val existingNames = baseSeats.map { it.name }.toMutableSet()
        val entersPhases = baseSeats.filter { it.enters }.map { it.phase }.toMutableSet()
        val merged = baseSeats.toMutableList()
        for (seat in traitSeats) {
            if (seat.name in existingNames) {
                logger.warn(
                    "Trait seat '{}' on item '{}' duplicates an existing seat name; the first declaration wins, " +
                        "dropping this one",
                    seat.name,
                    subject
                )
                continue
            }
            var effectiveSeat = seat
            if (seat.enters) {
                if (seat.phase in entersPhases) {
                    logger.warn(
                        "Trait seat '{}' on item '{}' also enters phase '{}', which already has an entering seat; " +
                            "demoting to non-entering",
                        seat.name,
                        subject,
                        seat.phase.name.lowercase()
                    )
                    effectiveSeat = seat.copy(enters = false)
                } else {
                    entersPhases.add(seat.phase)
                }
            }
            merged.add(effectiveSeat)
            existingNames.add(seat.name)
        }
        return merged
    }

    companion object {
        /**
         * True when [override] (declared by a seat-only trait) selects a model without touching the
         * agent: `model` is set, `agent` is not set, and `"agent"` is not cleared.
         */
        fun isModelSelecting(override: SeatDispatchOverride): Boolean =
            override.model != null && override.agent == null && "agent" !in override.cleared

        /**
         * The one trait order: [itemTraits] first, then [defaultTraits], deduplicated with the first
         * position kept.
         */
        fun order(
            itemTraits: List<String>,
            defaultTraits: List<String>,
        ): List<String> = (itemTraits + defaultTraits).distinct()

        private val logger: Logger = LoggerFactory.getLogger(TraitResolver::class.java)
    }
}
