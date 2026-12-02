# Coupling matrix

Which part of the system reads, enforces, assumes or decides which part of the work-item schema, and which of those couplings the schema itself does not declare. It is the evidence for the D, E and B scenarios of [analysis.md](analysis.md). It extends [enforcement-map.md](../enforcement-map.md) (where each check sits) and [seat-model.md](../seat-model.md) (where each seat attribute comes from) with the dependencies between elements; it cites them rather than restating them.

Every source is at `origin/main` `8d839687f` (2026-12-01; config version 23 on the server is the same document). Built from three read-only passes (server, plugin code, rules and skills) at `8b6136e86`, then re-checked at `8d839687f`. Line numbers go stale as the code moves.

Path prefixes: `KT/` is `current/src/main/kotlin/io/github/jpicklyk/mcptask/current/`; `PLUG/` is `claude-plugins/task-orchestrator/`; `B/` is `PLUG/bundled-rules/`; `R/` is `.taskorchestrator/rules/`; `C` is `.taskorchestrator/config.yaml`; `IW` is `PLUG/workflows/implement-wave.js`; `RPL` is `PLUG/scripts/run-planner-lib.mjs`; `RE` is `PLUG/scripts/run-exec-lib.mjs`; `RS` is `PLUG/scripts/lib/run-step.mjs`.

Relations: **enforces** (refuses or holds when it does not hold), **decides** (chooses a path at run time), **reads** (takes a value from), **assumes** (works only if the other holds, without checking), **hard-codes** (uses a literal name instead of reading the schema), **restates** (says again what another element says).

## The layers

| Layer | What it holds | Who reads it |
|---|---|---|
| Schema, enforced | Seat `name`, `phase`, `enters`, `transitions`; note `role`, `required`, `seat`, `maxLength` (with `note_limits`), independence fields; trait `resources`; type `lifecycle`, `builds`; the item's pin | The server's gates and note writes (`KT/lifecycle/TransitionPolicy.kt:116-125,268-304`; `KT/note/internal/domain/NoteSeatRule.kt:30-42`; `KT/note/NoteCommandService.kt:176-195`) |
| Schema, served only | Seat `after`, `reads_exclude`, `rules`, `skills`, `writes`; note `guidance`, `skill`, `skill_mode`; trait `description`, `applies_when`, `orchestrator`; `extensions` | The plugin and the agents; the server never acts on them (`KT/model/schema/SeatDefinition.kt:46-77`) |
| Plugin defaults by seat name | Default rules and skills per seat name and the orchestrator row | `PLUG/hooks/lib/seat-rules.json`, `PLUG/hooks/lib/seat-skill-defaults.json`; replaced by a declared list, extended by `{ add: [...] }` ([seat-model.md](../seat-model.md) "Defaults by seat name") |
| Rules | Bundled generic rules in `B/`; this project's rules in `R/` | Agents, fetched by key |
| Seat-bound skills | Method skills named by a note's `skill` or a seat's `skills` | Agents, read cold at seat start |
| Plugin code | Run planner, run executor, run step, run-wave workflow, hooks | The orchestrator's tooling |
| Project client files | `.taskorchestrator/run-profile.json`, `.taskorchestrator/dispatch-policy.json` | Plugin code only; never pushed to the server |

## Undeclared couplings

Each row is a place where the process an item follows is decided outside the schema, so reading `C` does not tell the owner what will happen. Scenario ids are from [analysis.md](analysis.md).

| Id | Coupling | Sources | Scenarios |
|---|---|---|---|
| U1 | **A planned new test file forces a seat literally named `test-author`.** The run stops an item (`no-test-owner`) when its planner returns `needsTestAuthor: true` or a non-empty `testFiles` and the item has no `test-author-v1` stage; that stage exists only when a declared seat is named exactly `test-author`. The schema declares neither who owns new test files nor that the seat name matters. The rule states the same condition in prose. | IW:1084-1086, 1121-1122, 1138-1141; RPL:1026, 1031, 1034, 1086; R/test-file-ownership.md:10-13; RE:1444-1446 (implementer owns `testFiles` when no test-author stage) | D3, E3, A1, B1 |
| U2 | **Seat names carry meaning the schema does not declare.** From the name alone the plugin derives the stage output, the dispatch class, the default rules and skills, the phase-guard role and the fix-cycle seat list. Renaming a seat silently changes all of them. | RPL:744 (`SEAT_CLASS`), 1022-1034; `seat-rules.json`; `seat-skill-defaults.json`; `PLUG/hooks/lib/seat-skill-state.mjs:41`; `PLUG/hooks/phase-guard-record.mjs:48`; `PLUG/hooks/phase-guard.mjs:80` (fallback only); RS:1058 | D1, E3, B2 |
| U3 | **Whether a failed review starts a planner is a model's judgement.** Under `review.onFail: "fix-cycle"` (`run-profile.json`) a `review-outcome` decision classes the Fail `mechanical` (one implementer or test-author fix) or `ruling-needed` (planner, implementer and test-author reseated in turn, each when the item has that stage). The criteria are prose ("when unsure, ruling-needed"). The schema declares only that `amendments` is planner-owned. | RS:1040-1060, 176; `PLUG/skills/run-wave/references/methods/review-outcome.md:9-16`; `.taskorchestrator/run-profile.json` (`review`); C `amendments` (trait `reviewed`) | B3, A4 |
| U4 | **Two reviews per child feature, reconciled nowhere.** The bundled rule `feature-closure` (an orchestrator default) requires one review of a parent with two or more children after every child is terminal; the `reviewed` trait on `feature-task` and `bug-fix` gives every child its own review; the schema guidance assumes both (the parent's checklist "never re-lists a child's"; child findings are disposed on the child). No element states that both are wanted, and a one-child parent follows "the project's own finalization", which nothing defines. | B/feature-closure.md:5-8; `seat-rules.json` (orchestrator defaults); C `reviewed` trait (`review-checklist`, `orchestrator-confirmation` guidance); `.claude/skills/implement/wave.md` (one consolidated reviewer for content-only waves) | B4, A2, A3, D2 |
| U5 | **Item size changes nothing in code.** No planner, verify or dispatch code reads a tier or a size; `tiers` in the dispatch policy is rendered as text; "Never on Direct tier" in `needs-test-author`'s `applies_when` is read by a model. Only the run's item cap (`maxItems`) reads a size. | `PLUG/scripts/lib/dispatch-policy.mjs:77-139`; `PLUG/scripts/tier-policy.mjs`; RPL:1406-1424; C `needs-test-author` `applies_when` | D1, B1 |
| U6 | **Verification checks are keyed on seat names in a client file.** `run-profile.json` `verify[].seats` decides which checks run for `implementer`, `test-author` and `orchestrator`. | `.taskorchestrator/run-profile.json` (`verify`) | E3 |
| U7 | **Model and effort per class come from a client file.** `.taskorchestrator/dispatch-policy.json` replaces model and effort per dispatch class and is never pushed to the server. | `PLUG/scripts/lib/dispatch-overlay.mjs`; RPL:18, 760-763 | E3 |

The unrecorded time between seats was found in the same pass and routed out of this analysis as item `ef7c04ab` ([analysis.md](analysis.md) "Outside this analysis").

## Capability facts the scenarios rest on

| Fact | Sources | Scenario |
|---|---|---|
| **No subtractive form exists.** Every config level is a closed key set with no remove or exclude key; an item's traits are `(itemTraits + defaultTraits).distinct()`; trait notes merge with `required` OR'd and seats first-wins. `{ add: [...] }` is the only list modifier and it only adds. A declared plain list replaces the plugin defaults, which is the one way to drop a default rule or skill, and it drops all of them. | `KT/config/internal/wire/YamlSchemaParser.kt:87-109` (`ConfigKeyCatalog`); `KT/config/internal/app/TraitResolver.kt:174-222, 248` | D1, D2 |
| **Open items are pinned.** An item resolves against the config versions it was pinned to until `items_write` `repin`; a push only marks it `stale`. A note write whose key the pin lacks but the head requires fails `schema_pinned_conflict`; `config` `validate` reports `affectedInFlight`. A run's own snapshot pins `itemTraits` and the config fingerprint in the plugin, not on the server. | `KT/config/EffectiveConfigResolver.kt:104-110`; `KT/config/SchemaPinService.kt:84-93`; `KT/note/NoteCommandService.kt:199-216`; `KT/config/internal/app/ConfigImpactService.kt:22-60`; RPL:1747-1753, 2314-2318 | E1 |
| **Length caps warn by default.** `maxLength` is enforced only under `note_limits: { mode: reject }`; absent, the write is accepted with a warning. | `KT/note/NoteCommandService.kt:176-195`; `YamlSchemaParser.kt:192, 1897-1911` | B2, D4 |
| **The server hard-codes no trait name, note key or test-author seat.** It hard-codes the default seats for a seat-less item (`planner`, `implementer`, plus `reviewer` when the schema has a review note), the reserved names `orchestrator`, `coordinator`, `unowned`, `director`, and the `default` type. | `KT/model/run/RunSeat.kt:88-100`; `YamlSchemaParser.kt:278-285`; `KT/model/note/OwningSeat.kt:20` | E3 |

## Cold reading per seat

Bytes of skills and rules a seat reads before its first useful action, from the plugin defaults plus this project's `add` lists at `8d839687f`. Notes and the task itself come on top: `task-scope` alone averages 6.1 KB.

| Seat (feature-task) | Skills | Rules | Total |
|---|---|---|---|
| Planner | planning-standards 15,783 + designing-modules 6,793 + spec-quality 6,724 (on `task-scope`) = 29,300 | red-first 2,317 + protocol.in-phase-seat 3,123 = 5,440 (see S1 below) | about 34.7 KB |
| Implementer | implementation-standards 20,284 + repo-architecture 7,967 = 28,251 | closure-notes 2,550 + commit-message 758 + seat-conduct 650 + zero-warnings 963 + protocol.entry-seat 6,377 + protocol.commit 3,267 = 14,565 | about 42.8 KB |
| Test author | test-authoring 17,007 | test-author 11,210 + commit-message 758 + seat-conduct 650 + protocol.in-phase-seat 3,123 + protocol.commit 3,267 = 19,008 | about 36.0 KB |
| Reviewer | review-method 13,123 + repo-architecture 7,967 + review-quality 3,567 (on `review-checklist`) = 24,657 | review-scoping 2,184 + review-cited-claims 1,655 + seat-conduct 650 + zero-warnings 963 + protocol.read-only-agent 2,556 = 8,008 | about 32.7 KB |
| Orchestrator (rules only) | - | 21,396; 29,776 with `needs-test-author` (adds arbitration and declarations-extractor) | about 21-30 KB |

A bug-fix implementer and reviewer each add red-first (2,317). Most of this is bound by the plugin's defaults by seat name (U2), so `C` shows only `repo-architecture`, `zero-warnings` and `red-first` of it.

## Stale and inconsistent couplings

| Id | Finding | Sources |
|---|---|---|
| S1 | **The planner seats drop their plugin defaults, probably by accident.** On `feature-task` and `bug-fix` the planner declares a plain `rules: [red-first]`, which replaces the planner defaults `planning-sweeps`, `review-cited-claims` and `seat-conduct`. #855 moved the implementer and reviewer seats to the add form "with resolved lists unchanged" and left the planner line as it was. To be confirmed with the owner. | C planner seats; `seat-rules.json` planner `defaults`; [seat-model.md](../seat-model.md) line 36; commit `d87784a72` |
| S2 | The root orchestrator list names `commit-discipline`, now a superseded stub that points at `protocol.commit` and `commit-message`. | C `orchestrator.rules`; B/commit-discipline.md |
| S3 | `declarations-extractor` exists twice (project copy with a repo addendum, bundled generic copy) and has a seat row in `seat-rules.json` but no seat in the schema. | R/declarations-extractor.md; B/declarations-extractor.md; C `needs-test-author` seats |
| S4 | Rules `forbidden-test-patterns`, `test-assertion-vacuity` and `test-harness.full-wiring` are bound to no seat or root list; they are reached only by name from skills. | R/; `.claude/skills/review-quality/SKILL.md:21`; `.claude/skills/test-author/SKILL.md:13,68` |
| S5 | Rule `test-author` asks for content that the schema guidance for `test-plan` and `test-manifest` omits (a `declarationModules:` line; the domain invariant each fixture satisfies). | R/test-author.md:9-12, 143; C `test-plan`, `test-manifest` guidance |
| S6 | Rule `trait-selection` names the retired trait `needs-task-review`. | R/trait-selection.md:17 |
