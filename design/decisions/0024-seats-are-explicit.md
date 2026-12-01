# 0024 Seats are explicit: bindings and dispatch declared on the seat; no defaults by seat name, no add form

**Status:** Accepted | **Date:** 2026-12-01 | **Source:** [Schema tradeoff analysis](../schema-tradeoff/analysis.md) (couplings U2 and S1 in [coupling-matrix.md](../schema-tradeoff/coupling-matrix.md), scenarios B2, E3 and G2); owner discussion 2026-12-01. Amends [0016](0016-seat-capability-and-orchestrator-notes.md), [0017](0017-orchestrator-binding.md), [0018](0018-content-placement.md) and [0021](0021-parsed-formats.md); withdraws [0022](0022-additive-binding-lists.md). None of them has shipped in a release.

**Amended 2026-12-01:** the run tooling recognises an independent author from its note's `independent_of`, not from the seat name `test-author`. Why: that name was the one seat-name meaning the first draft left in place.

## Decision

Everything a seat or the orchestrator is bound to is resolved from what the config declares, and nothing from a table the config does not show. A seat's `skills:` and `rules:` and the orchestrator binding's `rules:` and `skills:` are plain lists that state the whole binding; a seat or binding that declares no list is bound to nothing. The plugin keeps no defaults by seat name and no orchestrator defaults row, and the `{ add: [...] }` form is removed. Setup templates ([0009](0009-setup-applies-tested-templates.md)) write the plugin's recommended lists into a project's config once, where they are visible and pinned.

A seat's dispatch is declared the same way. A seat entry carries `agent`, `model` and `effort`, the dispatch profile a trait's `dispatch` already uses; a trait's `dispatch` still overrides it for the items that carry the trait. Nothing falls back to a class chosen by the seat's name or phase: a seat whose dispatch resolves without a model or an effort is reported by `config validate` and refused by the run planner, as the dispatch guard already refuses such an Agent call.

The plugin identifies a seat from what the server serves, never from a list of known seat names: the caller's `callerSeat` first; else a declared seat whose name matches the agent type's last segment; else, in the main session, the seat that enters the item's phase. A fix-cycle seat (`<seat>-a<n>`) resolves to its base seat's declared entry.

The run tooling recognises an independent author from the same served facts, never from the name `test-author`. A seat that owns a note declaring `independent_of: [<seat>]` authors independently of that seat: the run inserts the declarations extractor over the named seat's changes before it, gives it the independent-author return contract, and verify checks that its commits follow the named seat's and that the two seats' file ranges do not overlap. The note-level `independent_of` already exists and the server already enforces it as an attestation gate; the trait that brings such a seat, `needs-test-author` in this project, declares it on the seat's note.

Across the two config layers, every field is inherited whole or replaced whole: a per-root config that is silent on a list inherits the server config's list exactly, and one that declares a list gets exactly that list, as a per-root type already replaces a server type of the same name.

## What stays

- **Protocol rules** stay chosen by the plugin from the seat's declared `enters` and `writes` (0016) and, for the orchestrator, `protocol.orchestrator`. They are worked out from declared facts by a fixed, published rule, and they are tool mechanics no project can usefully choose otherwise (0018, 0021).
- **Trait composition** stays: a trait's notes, seats and orchestrator list join the items that carry it ([0017](0017-orchestrator-binding.md)). Both the trait and the base are declared in the config, and the item's trait list says which apply, so reading the config and the item gives the whole answer. This is composition of declared parts, not a default.
- **Rule and skill text resolved by key** stays: a bound key names a bundled rule, a project rule or a skill, as a reference names a library. What is bound is explicit; where its text lives is the key's resolution.
- **The server's default seats for a seat-less item** (`planner`, `implementer`, plus `reviewer` when the schema has a review note) stay, because a schema-free or seat-less item has no schema to declare them in. They carry no bindings and no dispatch: a project that wants skills, rules or a model on its seats declares the seats. The server serves these default seats' facts (phase, `enters`, `writes`) on the item's schema read, so the plugin reads them like declared seats instead of keeping its own copy (today `DEFAULT_SEAT_PHASE` and `unlistedSeatPhase` in the seat-skill hooks mirror them).
- **Dispatch classes for work that is not a seat** (research agents, retrospectives, audits) stay in the dispatch policy; they are outside the schema.

## Context

The analysis measured what a seat reads before its first useful action: about 33-43 KB of skills and rules, most of it bound by the plugin's defaults by seat name and invisible in the project's `config.yaml` (an implementer reads about 28 KB of skills, of which the config names one). A plugin release can change what every seat reads without the project's config changing, and an owner cannot review a seat's cold reading from the schema. The add form ([0022](0022-additive-binding-lists.md), #854) made extending those defaults cheap but left them hidden, and mixing the two list forms produced a silent loss: the dogfood planners declare a plain `rules: [red-first]`, which replaces the planner defaults, while every other seat uses the add form (matrix S1).

The token cost of explicit lists is small. The config file is 35.7 KB, of which note guidance is 19.6 KB; explicit lists for every seat and the orchestrator add about 1.5 KB to the file and a few skill names per seat to a served schema, while the skill bodies a seat reads are the same whichever form binds them. Explicit lists make that larger cost visible, so it can be reviewed and trimmed.

A seat's model and effort follow the same hidden path today: a trait's `dispatchBySeat`, else its phase `dispatch`, else a class picked by the seat's name (`SEAT_CLASS` in `scripts/run-planner-lib.mjs`: planner -> planning, implementer -> implementation, test-author -> test-authoring, reviewer -> review), else by phase, resolved through the plugin's dispatch policy and the project's `.taskorchestrator/dispatch-policy.json` overlay. Which model runs a seat, the largest cost lever in the value stream map (the planner on opus at high effort is the costliest seat), cannot be read from the schema.

The seat-skill hooks also name seats from fixed lists: `KNOWN_SEATS` (planner, implementer, reviewer, test-author) to read a subagent's seat from its agent type, `PHASE_SEAT` (queue -> planner, work -> implementer, review -> reviewer) to name the main session's seat, and `DEFAULT_SEAT_PHASE` for a seat with no schema entry (`hooks/lib/seat-skills.mjs:13-14`, `hooks/seat-skill-hint.mjs:59, 131-135, 193, 217`, `hooks/lib/seat-skill-state.mjs:41`). A project whose seats have other names gets no skill hint or gate, and the main-session guess is wrong for any schema whose entering seats are not named that way. Only the first source, `callerSeat`, comes from the server.

The run tooling also gives one seat name a meaning of its own: a seat named exactly `test-author` gets the `test-author-v1` return contract and a declarations extractor before it (`scripts/run-planner-lib.mjs` `isTestAuthorSeat`, about lines 1026-1086), verify keys the ownership check on that stage (`scripts/run-exec-lib.mjs` `hasTestAuthorStage`, about 1444), and run-wave's test-owner check looks for it (`workflows/implement-wave.js` `noTestOwner`, about 1084). A project that names its independent author anything else gets none of these, and the schema does not say that the name matters.

Neither defaults table (`hooks/lib/seat-rules.json` defaults rows, `hooks/lib/seat-skill-defaults.json`) exists in v4.0.2, the latest release, so no released project depends on them. The server's global config declares types only, so no project inherits a list across layers today.

## Alternatives rejected

- **Keep defaults and the add form (0022 as accepted).** Short config and automatic plugin improvements, at the cost of a schema that does not say what its seats read, and of silent changes on plugin upgrade.
- **Keep defaults, remove the add form.** A seat with no list still reads what the plugin chooses, and the only way to add to it is to restate the defaults by hand; this keeps the hidden lookup and makes extending it harder.
- **Explicit lists, and no inheritance across layers (every root states every list).** Fully readable from one file, but it gives up a shared floor of orchestrator rules for several projects on one server, a capability that costs nothing to keep while inheritance is whole-field.
- **A `kind` field keying defaults (held in 0016).** Retired: with no defaults, nothing is keyed.
- **Declare every seat's dispatch in a default trait's `dispatch` block** (for example `delegated`). Needs no new config keys, since trait dispatch already takes `agent`, `model` and `effort` per phase and per seat, but it splits one seat across two places: its bindings on the type, its model on a trait. The seat entry is where an owner looks.
- **A new seat field marking the independent author** (for example `blind: true`). Explicit, but new config language for a fact the note-level `independent_of` already declares and the server already enforces; two declarations of one fact can disagree.
- **A note purpose for the test manifest.** [0015](0015-note-purpose.md) rejected that purpose because no mechanism needed it; finding the seat through its note's `independent_of` needs no new value.
- **Keep the seat-name lists in the hooks as a fallback after the served facts.** Keeps hints for agents dispatched outside a run with a familiar agent type, but it is the same hidden lookup, and the agent type can be matched against the declared seat names instead.

## Consequences

**Records, amended in place (unreleased):**
- 0016: drop "Rule and skill defaults are keyed by seat name, and a seat whose name has no defaults row gets none" and the matching consequence; retire the held `kind` and its reopen trigger.
- 0017: "The root list replaces the plugin's orchestrator defaults" becomes "the root list is the orchestrator's whole binding"; the plugin rule table loses its `orchestrator` defaults row and keeps `protocol.orchestrator`.
- 0018: the "Where config is silent" binding source goes; "Seat default" leaves the rule classes, which become protocol rules and bound rules; generic conduct rules stay in `bundled-rules/` as text a binding names.
- 0021: "conduct defaults" become bundled conduct rules that setup templates bind; its principle stands, since a parsed format still lives only in a protocol rule or a mechanics skill.
- 0022: withdrawn, with a pointer here; its settled questions (no `remove:` form; a note's `skill:` stays a single value) carry over unchanged.

**Code:**
- Server: the add form in the parser and model (`BindingListMode.kt`, `BindingListJson.kt`, `SeatDefinition.kt`, `YamlSchemaParser.kt`, `LayeredConfig.kt` list composition, `ConfigDocument.kt`, `ConfigValidator.kt`, `ServerFeatures.kt` `bindingListAdd`, `resources/config/config.schema.json`), and their tests. `LayeredConfig` keeps whole-field inheritance.
- Plugin: the defaults rows and `orchestrator` defaults in `hooks/lib/seat-rules.json` (the protocol capability table stays), `hooks/lib/seat-skill-defaults.json`, their resolution in `hooks/lib/seat-rules.mjs`, `hooks/lib/seat-skills.mjs` and `hooks/lib/orchestrator-binding.mjs`, the name-keyed phase map in the seat-skill hooks, and the readers in `scripts/run-planner-lib.mjs`, `workflows/implement-wave.js` and `workflows/review-wave.js`; their tests.
- A `config validate` advisory for a seat that declares no `skills` (a warning, not a refusal).
- Dispatch: the server's seat entry key set (`YamlSchemaParser.kt` `SEAT_ENTRY`) gains `agent`, `model` and `effort`, parsed and served like the dispatch profile; `config validate` reports a seat whose dispatch resolves without a model or an effort. In the plugin, `SEAT_CLASS`, `PHASE_CLASS` and `policyClassFor` go from `scripts/run-planner-lib.mjs`, `resolveDispatch` reads the seat entry and then trait overrides, and the run planner refuses a seat with no model or effort. `.taskorchestrator/dispatch-policy.json` keeps only classes for work that is not a seat.
- Independent author: `isTestAuthorSeat` in `scripts/run-planner-lib.mjs`, `hasTestAuthorStage` in `scripts/run-exec-lib.mjs` and `noTestOwner` in `workflows/implement-wave.js` read the served `independent_of` of the seat's owned notes instead of the seat name; the `test-author-v1` contract is renamed for what it is (an independent-author contract) when the code changes. The `phase-guard.mjs` fallback `TEST_AUTHOR_OWNED_KEYS` goes, since the server's note owner already decides.
- Hooks: `KNOWN_SEATS`, `PHASE_SEAT` and `DEFAULT_SEAT_PHASE` go from `hooks/lib/seat-skills.mjs`, `hooks/seat-skill-hint.mjs` and `hooks/lib/seat-skill-state.mjs`; seat identity follows the order in the Decision, and the "Binding source: plugin default" label goes, since every binding is the schema's. The server serves the default seats of a seat-less item on the schema read.

**Config and templates:**
- This project's `.taskorchestrator/config.yaml` states full lists, `model` and `effort` on every seat, and the root orchestrator binding's full list (reverses #855); the `delegated` trait's phase agents move onto the seats it routes; the `needs-test-author` trait's `test-manifest` declares `independent_of: [implementer]`; the planners' `rules: [red-first]` question (S1) is decided by what the list says, with [0023](0023-test-ownership-follows-the-trait.md) and the T3 cleanup.
- The manage-schemas example schemas and setup templates carry the recommended full lists.

**Documents** stating defaults or the add form, updated to point here: `design/seat-model.md`, `design/config-layering.md`, `design/seams.md` (S71), `design/run-execution.md`, `design/architecture-breakdown.md` (P12, P14), `design/agile-journey-walkthrough.md`, `design/journey-overlay.md`, `design/journey-config-fit.html`, `design/evidence/config-catalogue.md`, `design/evidence/journey-knowledge-base.md`, `design/README.md`; `current/docs/config-reference.md`, `current/docs/api-reference.md`; the manage-schemas references `config-format.md`, `example-schemas.md`, `workflow-patterns.md`, `audit-workflow.md`, `layer-test.md`; `skills/run-wave/references/snapshot.md`; `hooks/README.md`. (Swept at `origin/main` `8d839687f`.)

## Reopen when

A project needs to extend a server-level list rather than replace it, or plugin default improvements are repeatedly missed because projects do not re-apply templates.
