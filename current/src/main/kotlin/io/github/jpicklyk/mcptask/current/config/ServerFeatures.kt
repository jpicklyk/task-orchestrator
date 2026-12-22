package io.github.jpicklyk.mcptask.current.config

/**
 * Server-wide feature flags advertised to clients (A1) - `features` on `items_read` `select=schema`, `GET /api/v1/info`, and the `.well-known` service descriptor.
 *
 * Advertised UNCONDITIONALLY (even for a seat-less config): a tools-only or REST-only client needs
 * a way to tell an old server (which never emits `seat`/`dispatchBySeat`/`missingBySeat` at all)
 * apart from a new server whose current config simply declares no seats — see A1 task-scope
 * "Alternatives" (f). Only ENFORCED/served facets are listed here — `independent_of` parsed and
 * served but was NOT enforced in A1 (A1 non-goals). A2 (independence attestation gate) now
 * enforces it, so `"independent_of"` joins the advertised list (A2-D2 = (a)). `"rules"` advertises
 * per-root rule text served by the `config` tool's `rules` op (A3),
 * so REST-only clients (which cannot see `tools/list`) can detect it too. `"seatSkills"` advertises a seat's `skills`
 * list in the served `seats` and the `callerSeat` member of `items_read` `context` and `advance` `transition`.
 * `"seatWrites"` advertises the `writes` member the served `seats` carry on every seat. `"orchestratorNotes"` advertises
 * that `orchestrator` is a reserved note owner in every seat-aware schema and that every served note entry carries its
 * computed `owningSeat`. `"resumeGate"` advertises that `advance` `resume` is refused (`gate_blocked`, violation
 * `decision-pending`) while the decision an `awaiting_decision` block names is open or acknowledged. `"terminalFromReview"`
 * advertises that an item whose schema has a review phase reaches terminal only from review (record 0025): `complete` from
 * queue or work is `invalid_transition`, and the complete cascade moves such an `auto` parent into review. `"answerProvenance"`
 * advertises that an answered decision records who decided it and why (`decidedBy`, `basis`, `relayed`, `withinAutonomy`)
 * and the cited `links`. `"waitingOn"` advertises that a pending decision records who it waits on (`waitingOn`,
 * `waitingReason`), set by `delegate` and `escalate`. `"decisionTools"` advertises the `decisions_read` and
 * `decisions_write` tools. `"decisionAuthority"`
 * advertises that director-or-human admits a seat-less caller whose credential grants decide on any profile, and that
 * decision classes carry an `autonomy`, recorded as `withinAutonomy`. `"profileSets"` advertises `decisions_read` and every
 * `report` select on the orchestration profile, and `runs_write` `open` not on the director profile. `"rank"` advertises the
 * item field `rank` and its place in `next`'s default order. `"createTreeExistingDeps"` advertises that `create_tree` `deps`
 * ends `fromId` and `toId` may name existing items. `"declaredTypes"` advertises `items_read` `schema` with neither `type`
 * nor `itemId`: the declared type names and their lifecycle.
 * `"orchestratorBinding"` advertises the `orchestrator` member (`rules`, `skills`, per-trait `traits`) of `items_read` `schema`
 * in every form and of `config` `effective` (top level and per trait). `"seatDispatch"` advertises that a served seat carries
 * its own `agent`, `model` and `effort` when declared, that a seat-less or schema-free item's `items_read` `schema` read
 * serves the server's default seats as `defaultSeats` (each `declared: false`), and that every `rules` and `skills` list is
 * a plain list (the `{add: [..]}` form was removed, decision 0024). `"notePurpose"` advertises that a served note entry
 * (`items_read` `schema`, `config` `effective`) carries its `purpose` when declared (decision 0015). `"acceptanceGate"`
 * advertises how an item's acceptance decisions follow it (decisions 0012, 0029): its own `cancel` withdraws the pending
 * ones, a cancel-origin cascade still checks the gated note, a `start` or `complete` into terminal with open children is
 * refused on a gated type, and a raise matching an answer from before the item last left terminal is refused. `"runSteps"` advertises the
 * top-level `run_steps:` config list and the `runSteps` member of `config` `effective`. `"refusalLog"` advertises the
 * REST-only `runs_write` `log` op (`guard.refused` and `rule.digest` events) and the `report` `refusals` select, so a plugin
 * on an older server skips reporting.
 */
object ServerFeatures {
    val ADVERTISED: List<String> =
        listOf(
            "seats",
            "dispatchBySeat",
            "independent_of",
            "rules",
            "seatSkills",
            "seatWrites",
            "orchestratorNotes",
            "resumeGate",
            "terminalFromReview",
            "answerProvenance",
            "decisionTools",
            "waitingOn",
            "decisionAuthority",
            "profileSets",
            "rank",
            "createTreeExistingDeps",
            "declaredTypes",
            "orchestratorBinding",
            "seatDispatch",
            "notePurpose",
            "acceptanceGate",
            "runSteps",
            "refusalLog"
        )
}
