# Placement audit

Decision [0018](../decisions/0018-content-placement.md)'s sentence test applied to the text of this project's schema and to the project rules the schema binds. It is the evidence for scenarios G1 and G2 of [analysis.md](analysis.md). Every source is at `origin/main` `8d839687f`; `C:<line>` is a line of `.taskorchestrator/config.yaml`, `R/` is `.taskorchestrator/rules/`. Line numbers go stale as the files move.

## The test

0018 gives each kind of statement one home. Applied to schema text and rules:

| Class | The sentence says | Its home |
|---|---|---|
| **Shape** | What a note records and in what form, or why a trait applies | Schema: note `guidance`, `description`, trait `applies_when` |
| **Binding** | Which skill or rule is bound to which seat, note or the orchestrator | Schema |
| **Conduct** | A short must-do for a seat or the orchestrator | Rule |
| **Method** | How to do the work well: criteria, steps, checklists, craft | Engineering skill bound to the seat or note |
| **Mechanics** | How the Task Orchestrator tools or run tooling are driven: commands, tokens, seat-name suffixes | Plugin mechanics (protocol rules, run-wave references) |
| **Rationale** | Why the design is this way, or the history that led to it | Design document or decision record |

Two leak directions follow. **Outward:** method, conduct, mechanics or rationale written into the schema. **Inward:** record shape written into a rule, so the schema no longer says what its own note holds.

## Schema text: what is clean

Twelve of the 28 note entries with guidance are shape only, or carry a clause too small to matter: `feature-summary`, `work-breakdown`, both feature `implementation-notes`, `task-scope`, the quick-fix `session-tracking`, `container-summary`, `api-compatibility`, `performance-baseline`, `review-checklist`, the trait `session-tracking` and `docs-source-of-truth`. The other 16 are below (P1-P17), with `test-manifest` an inward leak (matrix S5). `review-checklist` states the principle outright (C:258, "how to review comes from the skills bound to the reviewer"), and `api-compatibility` defers to its skill in one line (C:166).

## Schema text: outward leaks

| Id | Note (line) | Sentence, in brief | Class | Home |
|---|---|---|---|---|
| P1 | `diagnosis` (C:98) | The regression test goes in an existing test file "since the implementer writes it there first under rule `red-first`", else a blocker so the item goes to the user | Conduct and workflow routing | Rule (and see U1 in [coupling-matrix.md](coupling-matrix.md)); the guidance keeps only "the test file the regression test goes in" |
| P2 | `diagnosis` (C:98) | Defect-class sites "found by a named sweep, each frozen as a decision or listed under Deferred" | Method (restates rule `planning-sweeps`) | Skill; the guidance keeps the field "defect class: sites and disposition" |
| P3 | `diagnosis` (C:98), `migration-assessment` (C:154) | "Read `.claude/skills/spec-quality/references/project-concerns.md`" | Method pointer by file path | Already bound: `skill: spec-quality` and `skill: migration-review` reach the seat; 0018 reaches a project skill only through a binding. Delete the path |
| P4 | bug-fix `implementation-notes` (C:104) | "Always open with the `Red-first:` line rule `red-first` point 5 defines" | Inward leak: the record line's shape lives in a rule, cited by point number | State the line form here, in the guidance; the rule or skill drops it |
| P5 | `specification` (C:116) | "No implementation-notes gate - config changes are self-documenting" | Rationale | Design document; the guidance drops it |
| P6 | `migration-assessment` (C:154) | Docker rehearsal on volumes named `q<item>smoke-*`, never a live volume, expected counts, one malformed row; "the implementer owns the rehearsal" | Method, repo mechanics, conduct and workflow in one sentence | Rehearsal method and volume naming: the `migration-review` skill. "Never a live volume": a project rule. Shape kept: "rehearsal plan: expected before/after counts, malformed-row probe, the log line it must show" |
| P7 | `plugin-impact` (C:178) | A four-step checklist (which skills, which hooks, `config-format.md`, the orchestration-context hook) and "note the cache refresh and session restart" | Method (restates the bound `plugin-impact-review` skill) | Skill; shape kept: "per affected skill, hook or doc: file, section, change needed; cache refresh and restart: yes or no" |
| P8 | `security-assessment` (C:191) | "Invoke the pointed `security-review` skill first and use its method as the lens, as rule `protocol.read-only-agent` directs; you stay read-only and never fix what you find" | Mechanics and conduct restated from a protocol rule | Already in the protocol rule and the binding; the guidance keeps only what to record |
| P9 | `delegation-metadata` (C:215) | Line 1 is the provenance line "exactly as `run-planner provenance --meta <dispatch-meta.json>` generated it"; line 2 from `--extra-seats` | Mechanics (run-tooling commands) | Run-wave post-run reference; shape kept: "line 1: the provenance line; line 2: extra seats; prose after" |
| P10 | `orchestrator-confirmation` (C:267) | "Read the current body first and upsert it whole; never drop an earlier line"; the `A<n>:` arbitration line form, also in rule `arbitration` (R/arbitration.md:23-31) | Conduct; the arbitration line form is stated twice | Conduct to a rule; the line form stays here only, and `arbitration` points to the note |
| P11 | `amendments` (C:274) | "Written by the planner-a<n> seat after a review Fail"; "the 4000 maxLength ... was chosen because three accumulated amendments reached 22 KB" | Mechanics (fix-seat naming, which plugin code decides, matrix U3) and rationale | Mechanics to run-wave; the history to a design document |
| P12 | `test-plan` (C:290) | "Queue placement is the structural lever - the oracle is frozen by this gate before any implementation exists" | Rationale | It is 0018's own worked example; the guidance drops it |
| P13 | `test-independence-audit` (C:305) | Where fix-cycle rulings live, the frozen body is never edited, "confirm the freeze predates the implementer's first commit" | Conduct and method mixed into an attestation's shape | Conduct to rule `arbitration` or `test-author`; the check to `review-quality` |
| P14 | `carry-in-dispositions` (C:330) | "A carry-in added after you froze task-scope is added to this note by the orchestrator before dispatch" | Orchestrator conduct inside a planner's note | Orchestrator rule |
| P15 | `docs-accuracy-review` (C:344) | "A docs-class item's planner lists claim -> source pairs as its verified facts and nothing else" | Planner conduct inside a reviewer's note | `docs-source-of-truth` guidance (shape) |
| P16 | `docs-claim-source-map` (C:351) | Check every factual sentence against its source; a sentence about defaults or limits needs the source opened, not recalled; grep for sibling occurrences | Method (docs verification craft) | A writing skill bound to the implementer of a docs item; shape kept: "`claim -> source file:line` and `sibling: file:line`, one per line, no prose" |
| P17 | `run-pointers` (C:57) | "written by the front door under the coordinator token" | Mechanics, and a glossary miss: the term is run token (GLOSSARY "Run token", Don't call it: coordinator) | Run-wave reference; rename in place |
| P18 | `needs-test-author` `applies_when` (C:278) | "Never on Direct tier" | Orchestrator sizing, also in rule `trait-selection` | One home: `trait-selection` already says it as what config cannot say |

## Schema bindings that carry mechanics

| Id | Binding | Finding |
|---|---|---|
| P19 | `rules: [red-first]` on the `feature-task` planner | Bound so the planner writes the red-proof shape `skip: <category>` that `run-profile.json` parses (`redProofShapesWithoutOrchestrator`). A run-tooling token is decided by the item's type, so run tooling can derive it; the binding also drops the planner defaults (matrix S1) |
| P20 | `rules: [red-first]` on the `bug-fix` planner, implementer and reviewer | The rule is mostly method (next table). Bound as a rule, the method reaches each seat as conduct and cannot be replaced by a better skill without a schema push |

## Project rules: what each holds

Size is bytes at `8d839687f`. "Conduct" is the part 0018 keeps in a rule.

| Rule (bytes) | Bound by | Conduct (stays a rule) | Method (to a skill) | Other |
|---|---|---|---|---|
| `red-first` (2,348) | Seats of `bug-fix`; `feature-task` planner | "A bug fix's regression test is committed failing before its fix commit; never weakened to pass" (one or two lines) | Points 1, 2 and 4: write the test from the reproduction, run it scoped and see it red, fix, see it green; the stub-first technique | Planner paragraph: run-tooling token (P19). Point 5: record shape (P4). Point 6: the reviewer's commit-order check, to `review-quality` |
| `test-author` (11,370) | `needs-test-author` test-author seat | Sections 4 (blindness, as must-dos), 5 (who runs gradle, no tree-wide git writes), 8 and 9 | Sections 2, 3, 6 and most of 7: scenario partitioning, oracle derivation, adversarial probes, fixtures by construction. The plugin's `test-authoring` skill (17,007 bytes, a default of the same seat) covers the same craft, so the seat reads it twice | Section 1 restates the seat order the schema declares, and holds record shape (`declarationModules:`, EXISTING/NEW-SURFACE labels) the `test-plan` guidance omits; section 10 is `test-manifest` shape the guidance partly omits (inward leak, matrix S5); `## claude:` is mechanics |
| `declarations-extractor` (5,633) | `needs-test-author` orchestrator binding | Section 3: the orchestrator scans before hand-off | Section 2: the block shape and accuracy contract (an extractor's craft) | Section 1 describes a seat the schema never declares (matrix S3); `## claude:` is repo mechanics |
| `contract-change-sweep` (4,133) | Root orchestrator list | Sections 1 and 4: orchestrator-owned, once per run, construction-only repairs | Sections 2 and 3: what counts as tightening, the sweep steps | Section 3 step 4 re-runs "the full verification suite"; the dispatch contract runs the full suite in CI only. To check which holds |
| `live-checks` (4,600) | Root orchestrator list | The Live-owed hold at work exit | - | The State matrix's rows, columns and cells are record shape for the spec notes, whose guidance does not state them (inward leak); the post-merge holder is a multi-step procedure (mechanics, already a `run-profile.json` `postRun` step) |
| `test-file-ownership` (2,437) | Root orchestrator list | The first paragraph and points 1, 2 and 4 | - | "In a run" describes plugin code (matrix U1); point 3's boundary proof restates what run verify implements |
| `arbitration` (2,878) | `needs-test-author` orchestrator binding | Almost all: three dispositions, never weaken a test | - | The ledger line form duplicates `orchestrator-confirmation` (P10); "coordinator token" is the glossary miss of P17 |
| `trait-selection` (1,112) | Root orchestrator list | All | - | The retired `needs-task-review` line (matrix S6) |
| `zero-warnings` (978) | `feature-task` and `bug-fix` implementer and reviewer | All | - | Clean |

## What it adds up to

- **Twelve of 28 note entries are clean.** The 16 leaking entries leak small amounts each, except `migration-assessment`, `plugin-impact`, `docs-claim-source-map` and `delegation-metadata`, which carry a method or a command line.
- **The rules carry the larger leak.** `test-author` is mostly method and duplicates a skill the same seat already reads; `red-first` is mostly method; `declarations-extractor` and `contract-change-sweep` are half method. Roughly 10-12 KB of method sits in rules that 0018 says hold "a short must-do" (an estimate by section, not a sentence count).
- **The leak runs inward too.** Record shapes for `test-plan`, `test-manifest`, the bug-fix `Red-first:` line and the State matrix live in rules, so reading the schema does not tell the owner what those notes hold.
- **Red-first, moved by 0018:** the method becomes an engineering skill named in the bug-fix implementer's `skills:` list (a plain list, [0024](../decisions/0024-seats-are-explicit.md)); one conduct line stays as a rule; the `Red-first:` line form moves into the bug-fix `implementation-notes` guidance; the reviewer's commit-order check moves to `review-quality`; the red-proof token is derived from the item type by run tooling. Every planner binding to `red-first` then goes, and the planners get their defaults back (matrix S1).
