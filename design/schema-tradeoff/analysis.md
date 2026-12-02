# Schema tradeoff analysis

An architecture tradeoff analysis (after SEI's ATAM) of the work-item schema as a process architecture: what the config model lets a project express, what each declared choice costs in agents, tokens and elapsed time, and what assurance it buys. It is for the owner deciding how much process each kind of work should carry, and for whoever changes the schema model, the seat resolver, the run planner or this project's config. It describes `origin/main` at `8d839687f` on 2026-12-01 (config version 23 on the server is the same document). Terms follow [GLOSSARY.md](../../GLOSSARY.md).

Path prefixes: `KT/` is `current/src/main/kotlin/io/github/jpicklyk/mcptask/current/`; `PLUG/` is `claude-plugins/task-orchestrator/`; `CFG` is the dogfood config, `.taskorchestrator/config.yaml`; `RULES/` is `.taskorchestrator/rules/`.

## Method

1. **Utility tree** (this document, below). Quality attributes refined into concrete scenarios, each ranked by importance (I, the owner's call) and difficulty (D, how hard the current design makes it), H, M or L.
2. **Value stream map** per item type (`feature-task`, `bug-fix`, `plugin-change`), from recent run rollups and `delegation-metadata` meters: every seat, note and gate on the path, with touch time, wait time and tokens. Each seat boundary the schema declares adds one orchestrator hand-off; the map prices a hand-off as an assumption taken from existing run records and does not investigate it. Working file in this folder.
3. **Coupling matrix** (a design structure matrix) over `CFG` schema keys and traits, `RULES/`, seat-bound skills and the plugin's run scripts: which element reads, enforces or assumes which. It extends [enforcement-map.md](../enforcement-map.md), which places each check but not the dependencies between them. Working file in this folder.
4. **Scenario walkthrough.** Each (H, *) scenario is traced through the schema, rules and scripts, recording sensitivity points (one choice that drives one attribute), tradeoff points (one choice that helps one attribute and hurts another), risks and non-risks.
5. **Decision records** in [decisions/](../decisions/README.md) for the risks that need a choice.

What the config model can express today is catalogued in [evidence/config-catalogue.md](../evidence/config-catalogue.md); how seats and traits compose is in [seat-model.md](../seat-model.md) and [config-layering.md](../config-layering.md). This analysis cites them rather than restating them.

## Utility tree

Each scenario reads: stimulus, the condition it arrives in, the response wanted, and how the response is measured. "Today" is what the current design does, where it is already known; the walkthrough confirms or corrects it. **Importance is the owner's call: the values below are the recommended starting ranking (2026-12-01) and change when the owner ranks differently.** The reasons are under [Why this ranking](#why-this-ranking).

### A. Assurance

| Id | Scenario | Today | I | D |
|---|---|---|---|---|
| A1 | A change adds or alters a parser, validator or state transition; its tests are written by a seat that never read the implementation, and the reviewer's independence verdict is `independent` | `needs-test-author` trait: test-author seat, `test-plan` frozen in queue, `test-independence-audit` in review | H | L |
| A2 | A child item that other children build on has a defect; it is found before a dependent child is built on it | Every `feature-task` carries `reviewed`, so each child is reviewed before its dependents start | H | L |
| A3 | A feature's children each pass review but interact badly once merged; the defect is found before the feature closes | Rule `feature-closure`: one review of the merged result after every child is terminal | M | L |
| A4 | A review fails; the fix does not quietly change what the plan froze | `amendments` note, planner-owned; the frozen `task-scope` or `diagnosis` is never edited | M | L |

### B. Cost (agents and tokens)

| Id | Scenario | Today | I | D |
|---|---|---|---|---|
| B1 | A docs-only child of a feature is built and checked with at most two agent dispatches | Planner, implementer and reviewer seats, whatever the size; `repo-architecture` (8 KB) bound to implementer and reviewer. Measured: the smallest items ran three seats for about 250-280k seat tokens and waited about 2.5 hours for review ([value-stream-map.md](value-stream-map.md)) | H | H |
| B2 | A seat starts cold; what it must read before its first useful action stays under a stated budget | `task-scope` averages 6.1 KB and reaches 17.5 KB against a 12,000 cap (note writes since 2026-11-09); caps are advisory because `note_limits` is unset (`KT/config/internal/wire/YamlSchemaParser.kt:192`). On top, each seat reads about 33-43 KB of skills and rules, most of it bound by the plugin's defaults by seat name and invisible in `CFG` ([coupling-matrix.md](coupling-matrix.md) "Cold reading per seat", U2) | H | M |
| B3 | A review fails on a finding whose fix is unambiguous; the fix costs one fix dispatch and the reviewer's re-check | A model's judgement: under `onFail: fix-cycle` a `review-outcome` decision classes the Fail `mechanical` (one implementer or test-author fix) or `ruling-needed` (planner first, when the item has one), from prose criteria; the schema declares only that `amendments` is planner-owned ([coupling-matrix.md](coupling-matrix.md) U3). 44 `amendments` notes against 247 reviewed items since 2026-11-09 | M | M |
| B4 | A feature with several children pays for each kind of review once | Each child is reviewed (`reviewed` trait) and the merged feature is reviewed again (bundled rule `feature-closure`, an orchestrator default); the note guidance assumes both, and nothing states that both are wanted ([coupling-matrix.md](coupling-matrix.md) U4). Measured: a child review costs a median 185k tokens and 4.4 min; the feature review left no meters ([value-stream-map.md](value-stream-map.md)) | H | M |

### C. Elapsed time

| Id | Scenario | Today | I | D |
|---|---|---|---|---|
| C1 | Two items that share no files run in the same wave | `work-breakdown` records edges, waves and shared files | M | L |
| C2 | An item that needs only part of another item's result starts before that item closes | Dependency edges are whole-item; splitting the dependent part out is a planning choice | M | M |

### D. Proportionality and expressiveness (capability)

| Id | Scenario | Today | I | D |
|---|---|---|---|---|
| D1 | The owner declares that a small item of a type skips a seat or a phase, without inventing a new type | No subtractive form at any config level; `{ add: [...] }` only adds ([0022](../decisions/0022-additive-binding-lists.md)); a declared plain list drops every plugin default at once; no code reads item size or tier ([coupling-matrix.md](coupling-matrix.md) "Capability facts", U5) | H | H |
| D2 | The owner declares "review the whole feature, not each child" for chosen children | Only by a new child type without `reviewed` | M | H |
| D3 | What puts an item on the heaviest path (a blind test author) is declared in one place | Declared in `needs-test-author` `applies_when`, and also decided outside the schema: a planned new test file stops the item (`no-test-owner`) unless a seat named exactly `test-author` exists, in plugin code and restated in rule `test-file-ownership` ([coupling-matrix.md](coupling-matrix.md) U1) | H | M |
| D4 | A declared limit is enforced as declared | `maxLength` only warns unless `note_limits.mode: reject` is set | L | L |

### E. Changeability

| Id | Scenario | Today | I | D |
|---|---|---|---|---|
| E1 | The owner changes a type's `default_traits` while items of that type are open; no open item fails a gate it could not have known about | Open items are pinned to the config they were created under until `repin`; a push only marks them `stale`, a write the pin cannot satisfy fails `schema_pinned_conflict`, and `config` `validate` lists `affectedInFlight`. A run also pins `itemTraits` in its plan ([coupling-matrix.md](coupling-matrix.md) "Capability facts") | M | L |
| E2 | A stale local config is pushed; the newer server version is not overwritten | `expectedVersion` and the older-content guard refuse it | L | L |
| E3 | A change to the process is made in one place | Process is spread over `CFG`, project rules, bundled rules, plugin defaults by seat name, plugin code and two client files (`run-profile.json`, `dispatch-policy.json`); seven couplings decide process outside the schema ([coupling-matrix.md](coupling-matrix.md) U1-U7) | H | H |

### F. Traceability

| Id | Scenario | Today | I | D |
|---|---|---|---|---|
| F1 | For any closed run, cost is attributed per seat and per item | `report` `rollup` gives calls, attempts and response tokens per run; per-seat meters are in each item's `delegation-metadata` | M | M |
| F2 | For any item, the record shows why it carried each trait | Trait choice is made by the orchestrator under rule `trait-selection`; the reason is not recorded on the item | L | M |

### G. Separation of concerns ([0018](../decisions/0018-content-placement.md))

| Id | Scenario | Today | I | D |
|---|---|---|---|---|
| G1 | How a seat does its work changes (for example the test-first method for bug fixes); only a skill changes, and no note guidance, rule or run-tooling token does | The test-first method for bug fixes lives in rule `red-first`, is cited by point number from note guidance, and its token `red-first` / `skip:` is parsed by `run-profile.json`; other note guidance carries method too ([placement-audit.md](placement-audit.md)) | H | M |
| G2 | The schema reads as workflow only: every text field says what a note records and in what shape, or why a trait applies, and binds a skill or rule for anything more | Mixed: some guidance defers to its bound skill, some restates method, conduct or design reasoning ([placement-audit.md](placement-audit.md)) | H | M |

## Why this ranking

- **Assurance that is the product's reason to exist is H.** Blind test oracles (A1) and catching a child's defect before dependents build on it (A2) are what the seats and gates are for; 44 fix cycles against 247 reviewed items since 2026-11-09 say per-item review finds real defects. A3 and A4 are M: the feature review and the plan freeze matter, but each backs up another check.
- **Cost that repeats on every item is H.** B1 (agents per small item), B2 (cold-start reading) and B4 (paying for two reviews) recur on every item or every feature; B3 recurs only on a review failure, so it is M.
- **A1, A2 and B1, B4 being H together is deliberate.** They pull against each other; the walkthrough's main job is the tradeoff point between them, so neither side is ranked down in advance.
- **Elapsed time is traced, not targeted.** A time target for agent work would be a guess, so no scenario sets one. C1 and C2 are planning choices, so they are M. Tracing where a run's time goes is run execution's concern, not the schema's (see [Outside this analysis](#outside-this-analysis)).
- **Capability gaps that force the H tradeoffs are H.** D1 (vary process by item size) and D3 (one declaration for the heaviest path) are what any fix to B1, B4 and the test-ownership coupling needs; D2 is a narrower case of D1. D4 is L: one config line closes it.
- **One place per process change (E3) is H**, because D3 shows a change spread over config, a rule and a script; E1 is M (pinning already contains it), E2 is L since guards already exist.
- **Separation of concerns (G1, G2) is H.** Method in the schema or a rule is the same leak as process in plugin code (E3) seen from the other side: a change to how work is done then needs a schema push, and every seat pays for the method text in its guidance whether or not it needs it. The rule is already accepted in 0018; the scenarios measure how far the dogfood config follows it.
- **Traceability is M or L.** F1 is M because per-seat token meters already exist in `delegation-metadata`; F2 is useful but not blocking, so it is L.

## Leads from the first look

Found before the tree was written. The coupling matrix has checked each one; the walkthrough judges them.

- **Process weight is fixed by type, not by item size** (D1, B1). Confirmed: no subtractive form exists and no code reads size or tier (matrix U5).
- **The heaviest path has a second trigger** (D3). Confirmed, and it hangs on the seat's literal name (matrix U1, U2).
- **Two reviews per child, unreconciled** (B4). Confirmed: `reviewed` on every child, bundled `feature-closure` on the parent, guidance that assumes both, and no schema element that chooses (matrix U4); the `implement` skill already swaps in one consolidated reviewer for content-only waves. Dropping child reviews is a coupled change (walkthrough A2 and B4).
- **A review failure may or may not start a planner** (B3). Explained: a model classes each Fail; only a `ruling-needed` Fail reseats the planner (matrix U3).
- **Caps are advisory** (B2, D4). Confirmed; a config omission, not a design flaw.
- **The planner seats drop their plugin defaults** (new). A plain `rules: [red-first]` on the `feature-task` and `bug-fix` planners replaces the planner defaults; probably an oversight when the other seats moved to the add form (matrix S1). Owner to confirm.

## Walkthrough

Each (H, *) scenario traced against [coupling-matrix.md](coupling-matrix.md) (U, S), [placement-audit.md](placement-audit.md) (P) and [value-stream-map.md](value-stream-map.md) (VSM). **SP** is a sensitivity point, **TP** a tradeoff point, **R** a risk, **NR** a non-risk. Ids are local to this document.

### A1 Blind test oracles

- **SP1** `needs-test-author`'s presence decides one extra seat, an extractor pass and a larger planner: about 0.4-0.5M tokens per item (VSM 4).
- **R1** What puts an item on that path is not only `applies_when`: a planned new test file forces a seat literally named `test-author` (U1). The heaviest path therefore follows the plan's file layout, not the risk of the change, and the condition is declared nowhere in the schema.
- **NR1** Where the trait is applied, the guarantee holds by structure: `test-plan` is a queue note frozen before work, and `test-independence-audit` attests it (0018's worked example).
- Lead, not finding: items with the trait failed first review 19% of the time against 36% without (VSM 4, small sample).

### A2 and B4 Each child reviewed, and the feature reviewed again

- **Cost.** The `reviewed` trait on every child buys early defect detection (A2) and costs a median 185k tokens and 4.4 min per child plus a hand-off (B4). The bundled `feature-closure` rule then reviews the merged result again (A3).
- **What each review covers.** The feature review is scoped to exclude the children's own correctness: its `review-checklist` "lists only feature-level findings and never re-lists a child's", and child findings are disposed on the child. So a child without its own review would have no correctness check at all unless the feature review's scope grows too, in that guidance and in `feature-closure`. Dropping child reviews is a coupled change, not a free saving.
- **Siblings interact even without edges.** Children of one wave share no dependency edge, but `work-breakdown` allows them to edit the same file (`Shared files:`), the sampled runs share one worktree, and `contract-change-sweep` exists because a change breaks call sites its item never names.
- **TP1** The choice is between keeping child-level correctness in per-child reviews (today), moving it into one larger review of the merged diff, or keeping child reviews only where a later wave builds on the child. The last two trade early detection and focused review for fewer seats.
- **Precedent.** The project skill `implement` already dispatches one consolidated reviewer over the feature diff, in place of per-child reviewers, when every child of a wave is content-only and the wave shares a pinned plan-file contract (`.claude/skills/implement/wave.md`, "Reviewer scoping"). That is TP1's second option (one merged-diff review) in use, and it is also a review structure decided by a project skill rather than the schema.
- **R2** For code-bearing multi-child features both reviews run, and no schema element or decision record chooses that (U4). On a nine-child feature that is about 1.7M tokens of child review before the feature review.
- **R3** The feature review's own cost is not recorded (it runs outside a run, with no meters), so TP1 cannot be priced on both sides yet.

### B1 Small items at two dispatches

- **SP2** The type sets the seat path at creation: planner, implementer and reviewer for every `feature-task`, whatever its size (VSM: the smallest items ran three seats for 250-280k tokens and waited about 2.5 hours).
- **SP3** The planner is the costliest seat (median 302k tokens, opus at high effort), so it is the one B1 most wants to skip.
- **R4** Size cannot reach the process: no subtractive form, and no code reads size or tier (U5). Every remedy needs D1.

### B2 Cold-start reading

- **SP4** Plugin defaults by seat name decide most of each seat's 33-43 KB of skills and rules, and they are invisible in `CFG` (U2).
- **TP2** Defaults by seat name are an accepted choice ([0016](../decisions/0016-seat-capability-and-orchestrator-notes.md): a `kind` field was held, not refused). It keeps the config short and costs visibility: the owner cannot see what a seat reads without the plugin's tables.
- **R5** Method sits in rules a seat also reads as a skill: the test author reads rule `test-author` (11.4 KB, mostly method) and skill `test-authoring` (17 KB) on the same craft (P table, G).
- **NR2** Note caps: one config line (`note_limits: { mode: reject }`) makes them hold (D4).

### D1 Process weight by item size

- **R6** No config level has a subtractive form, and an item cannot opt out of a default trait (matrix "Capability facts"). The only ways to vary weight today are another type or another default list.
- **Constraint.** [0022](../decisions/0022-additive-binding-lists.md) settled that binding lists (a seat's `skills` and `rules`, the orchestrator lists) carry `add` only, and that the form "grows only on evidence". It does not cover an item's traits, but the owner's stance applies: a new subtractive form is raised with the owner, with the VSM as its evidence.
- **Candidate approaches** for a decision record:
  - (a) A light variant per type. No new language; more types to keep in step.
  - (b) Traits chosen at creation from the sizing tier, applying `reviewed`, and the planner seat, through a trait rather than the type. No new language, but it moves a gate into a choice the orchestrator makes, which is the risk rule `trait-selection` names ("a missing trait is a missing gate"). If the planner seat moves into a trait, `task-scope` has no owning seat on an item without it (`KT/model/note/OwningSeat.kt:17-28`); the record settles who fills it.
  - (c) A subtractive form for an item's default traits. New language, against the "grows only on evidence" stance.

### D3 and E3 Process declared in one place

- **R7** Seven couplings decide process outside the schema (U1-U7): plugin code, a model's judgement and two client files.
- **TP3** U2, U6 and U7 are deliberate (0016 keys defaults by name; `run-profile.json` and `dispatch-policy.json` are project process files under 0018). They trade one-place declaration for a shorter schema. U1, U3 and U4 are not traced to any decision.
- **R8** U3: whether a failed review starts a planner is a model's judgement from prose criteria; the schema declares only who owns `amendments`.

### G1 and G2 Method out of the schema

- **R9** Sixteen of 28 note guidances carry method, conduct, mechanics or rationale (P1-P17), and four project rules are mostly or half method. The leak also runs inward: note shapes for `test-plan`, `test-manifest`, the `Red-first:` line and the State matrix live in rules.
- **NR3** No new decision is needed: [0018](../decisions/0018-content-placement.md) already places every sentence. The fix is applying it.
- **SP5** `red-first` is the knot: its method, a record line, a reviewer check and a run-tooling token sit in one rule bound to four seats, and its planner binding drops the planner defaults (S1).

### Non-risks found

- **NR4** Open items are pinned, so a schema push does not change an open item's gates (E1).
- **NR5** The server hard-codes no trait name, note key or test-author seat (matrix "Capability facts").
- **NR6** `review-checklist` and `api-compatibility` guidance already defer method to their bound skills (P "what is clean").

## Risk themes

| Theme | Risks | Scenarios | What it needs | Owner's call |
|---|---|---|---|---|
| **T1 Process weight is fixed by type at creation** | R2, R4, R6 | B1, B4, A2, D1 | A decision record choosing among D1's approaches (a), (b), (c), and settling TP1: where child-level correctness is reviewed (per child, in one merged-diff review, or per child only where a later wave builds on it), starting from the consolidated-reviewer precedent in `implement`; R3 measured first | Yes: weighs assurance against cost, and (c) adds config language |
| **T2 Process decided outside the schema without a decision** | R1, R7 (U1, U3, U4), R8 | A1, D3, E3 | U1: declare who owns new test files, or drop the stop; U3: declare when a Fail needs a ruling; U4 and the `implement` skill's reviewer scoping: settled by T1's record | Yes for U1 (it is the reach of the independent-test guarantee); proposed in [0023](../decisions/0023-test-ownership-follows-the-trait.md), which also answers item `21b8064f` |
| **T3 Method in the wrong layer** | R5, R9, SP5 | G1, G2, B2 | Cleanup items applying 0018, red-first first (it also fixes S1); no new record | No: 0018 decides it |
| **T4 Costs the records cannot show** | R3, the seat start time | B4, F1 | Feature-review meters; item `ef7c04ab` for seat start | No |

## T1 options

T1 holds two choices: where an item's correctness is reviewed (TP1), and how an item's process scales with its size (D1). U3, how a failed review is ruled, is settled in the same record because it is the third part of how much review and fix process an item carries.

### Evidence added for T1

The feature reviews of the three most recent multi-child features, read from their `review-checklist` notes and transition histories (2026-12-01):

| Feature | Children | Feature review found, after every child had passed its own review | Fix rounds | Did the parent pass through `review`? |
|---|---|---|---|---|
| `1f7c67b2` P12 | 9 | 6 blocking (B1-B6), 4 observations: a stage missing two rules, commit style left in a protocol rule, no changelog fragments, a run prompt contradicting the new rule, two defects introduced by earlier fixes | 3 | No: work to terminal by cascade |
| `333e0248` director decisions | 6 | 1 blocking, 9 observations: a user-facing guide contradicting the skill, three copies of one criterion | 1 | Yes: work, review, terminal |
| `9b3cdb82` P14 | 2 | 2 blocking, 3 observations: the dogfood config never pushed (the feature's live acceptance), a record amendment missing | 1 | No: work to terminal by `complete` |

- **Every feature review found blocking defects that no child review could see:** coherence across children's files, a later fix breaking an earlier one, live acceptance, records the change should have amended. Child reviews meanwhile failed 26% of first reviews on defects inside one child (VSM). The two reviews catch different defect classes; neither substitutes for the other on this evidence.
- **The feature review is held by discipline, not by the phase.** Two of the three parents left `work` for `terminal` without entering `review`, one by the children's completion cascade and one by `complete` from `work`; the review ran while the parent sat in `work`, and the note gate passed because the `review-checklist` already existed. Rule `feature-closure` point 4 assumes the parent is in `review`.
- **R3 stays unpriced in tokens** (the feature reviewer runs outside a run and records no meters), but its yield is clear: 9 blocking findings across 3 features, against a median 185k tokens per child review.

### Choice 1: where correctness is reviewed (TP1)

| Option | Child reviews | Feature review | Cost | Assurance | Notes |
|---|---|---|---|---|---|
| **1a. Both, as today, made explicit** | Every child | Every multi-child feature | Highest: a child review per child plus the feature review | Highest | Records what runs today, so nothing is decided nowhere |
| **1b. Feature review only** | None | Scope widened to each child's own correctness | Lowest seat count; one very large review (P12's was already 3 rounds) | Loses early detection for children that later waves build on; one reviewer holds 9 children's correctness | Couples to `feature-closure` and the `review-checklist` scope line |
| **1c. Child review where it pays, feature review always** | Only for a child that a later wave builds on, or that carries a risk trait (`needs-test-author`, a review trait); other children are reviewed inside the feature review | Always, scope widened to the children without their own review | Drops the child reviews of leaf and content-only children | Keeps early detection where dependents exist and keeps the feature-level class | Generalises the `implement` skill's consolidated reviewer for content-only waves; the wave structure in `work-breakdown` already says which children have dependents |

### Choice 2: how process scales with item size (D1)

| Option | How | Language change | Risk |
|---|---|---|---|
| **2a. A light variant type** | A second type per kind (for example `feature-task` and `light-task`) with its own explicit seats: no planner seat (its queue note is an orchestrator note filled at refinement), and review per Choice 1 | None | More types to keep in step; with explicit seats ([0024](../decisions/0024-seats-are-explicit.md)) each type reads whole, so a setup template can carry both |
| **2b. Traits chosen at creation from the size** | `reviewed` and the planner seat move into traits the orchestrator applies by tier | None | A gate becomes an orchestrator choice: rule `trait-selection`'s "a missing trait is a missing gate"; `task-scope` loses its owning seat on items without the planner trait |
| **2c. A subtractive form** | An item drops a default trait or a seat | New config language | Against the "grow only on evidence" stance; makes an item's effective schema harder to read, the opposite of 0024 |

### Choice 3: how a failed review is ruled (U3)

| Option | How |
|---|---|
| **3a. Keep the judgement, make it visible** | The run's `review-outcome` decision still classes a Fail `mechanical` or `ruling-needed`; the class and its reason are recorded on the item (one line per Fail in `orchestrator-confirmation`), so a reader sees why a planner did or did not rule |
| **3b. Declare it** | The schema or run profile states which findings need a ruling (for example: any spec-axis blocking finding) |

### Recommendation

- **1c**, with one structural fix: a parent that has a review phase reaches `terminal` only through `review`, so the feature review is held by the phase as rule `feature-closure` already assumes (today a cascade or a `complete` from `work` skips it).
- **2a**, because the type is already the declared, pinned unit an item is created with, and with explicit seats a light type is as readable as a full one. 2b turns a gate into a choice; 2c adds the kind of language 0024 removes.
- **3a**: the classification is a judgement about a finding, which no schema field states well; recording it closes the part that is decided nowhere.

Decided as [0025](../decisions/0025-feature-review-and-self-reviewed-stories.md), which keeps the phase fix and 3a but replaces 1c and 2a with the owner's model: one story type built, tested and self-reviewed by its implementer, opt-in `story-review` and `planned` traits, and one independent feature review.

## Outside this analysis

Found while building the tree, owned elsewhere, and tracked as item `ef7c04ab`.

- **Time between seats is unrecorded.** A seat's `assignedAt` is when the run issued it, not when the agent started (in run `61ba60dd` all eleven first-batch seats show `05:22:54`), and the orchestrator's steps between seats are recorded nowhere. In that run about 30 of its 89 minutes fall between one seat's end and the next seat's assignment. Owners: run execution ([run-execution.md](../run-execution.md), [0020](../decisions/0020-one-owner-per-orchestration-concern.md)) for what the orchestrator does in a hand-off, and the server's run and seat record for when a seat starts. This analysis uses only the cost of one hand-off, as an input to the value stream map.

## Next

The walkthrough is done. Accepted 2026-12-01: [0023](../decisions/0023-test-ownership-follows-the-trait.md) (T2, U1) and [0024](../decisions/0024-seats-are-explicit.md) (explicit bindings, from U2, S1 and the B2 cold-reading measure). Next are the owner's calls on the rest of T1 and T2, which become decision records in [decisions/](../decisions/README.md), and tracked items for T3 and T4.

**Status (2026-12-02).** The findings above stay as measured; the implementation landed in #860-#875.

- **Resolved:** T1 and U4 by [0025](../decisions/0025-feature-review-and-self-reviewed-stories.md) (stories self-reviewed, opt-in traits, one feature review held by the review phase); U1 by [0023](../decisions/0023-test-ownership-follows-the-trait.md); U3 by 0025 (a Fail's class, reason and ruler recorded in dispatch provenance); U2 and S1 by [0024](../decisions/0024-seats-are-explicit.md); U7 for seats, which now declare their own dispatch (the client file keeps classes for work that is not a seat); T3 by the cleanup in #864 and #865.
- **Open:** T4 (feature-review meters, and item `ef7c04ab` for seat start times); U6 (`verify[].seats` still names seats in `run-profile.json`).
