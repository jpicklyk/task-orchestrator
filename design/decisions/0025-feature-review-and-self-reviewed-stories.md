# 0025 One independent review per feature; stories are built, tested and self-reviewed by their implementer

**Status:** Accepted | **Date:** 2026-12-01 | **Source:** [Schema tradeoff analysis](../schema-tradeoff/analysis.md), risk theme T1 and coupling U3 ("T1 options"); owner discussion 2026-12-01, which replaced the first draft's review placement (choices 1c and 2a) with this model; the feature reviews of `1f7c67b2`, `333e0248` and `9b3cdb82`

## Decision

**Stories.** A story (a child of a feature) is built by one agent by default. Its type declares one seat, the implementer, which writes the code and its tests, runs them, and reviews its own work against the story's acceptance criteria at a depth that fits the size of the change. The story has no review phase. Its acceptance criteria come from the feature's breakdown as an orchestrator note; it has no planner seat.

**Routing in the schema, method in skills.** The schema routes: it declares the story's single seat, binds the implementer's method skills (its implementation standards, a testing skill and a self-review skill, [0024](0024-seats-are-explicit.md)), and requires the record. How to test and how to self-review at this stage is in those skills. The record is the implementer's own note, `implementation-notes`, which states the tests that show each acceptance criterion (`Tests: AC n -> <test>`), the self-review, and the verify command; the story cannot leave `work` without it. The self-review is the builder's check and is recorded as such, never in a review note.

**Opt-in process per story.** A story gets more process only through a trait, chosen when the feature is broken down and recorded with its reason in `work-breakdown`:

- `story-review`: a separate reviewer seat and a review phase for the story, when a later story depends on it and its risk justifies an independent check before that dependent is built.
- `planned`: a planner seat that investigates the code and writes a technical plan before work, when the acceptance criteria cannot be written well without reading the code.
- `needs-test-author`: blind test authorship ([0023](0023-test-ownership-follows-the-trait.md)).

**Planning.** The feature is planned once, by the orchestrator with the user, before any story starts: the charter (`feature-summary`), and the breakdown (`work-breakdown`) with each story's acceptance criteria, edges, waves and opt-in traits. A story is planned by an agent only when it carries `planned`.

**The feature review.** A feature with two or more stories ends with one independent review before its pull request. Its reviewer checks that the merged result meets the charter, that every story meets its acceptance criteria with tests that show it, the stories' self-reviews, and coherence across the stories' files; how it does that, including splitting the work by lane, is in the skills its seat binds. Findings on a story without its own review are recorded and disposed on the feature.

**The phase holds the review.** An item whose schema has a review phase reaches `terminal` only from `review`: when its children complete, an `auto` parent with a review phase moves to `review`, not `terminal`, and `complete` from `work` is refused for it (`cancel` stays available). Rule `feature-closure` already assumes the parent is in `review`; the server now holds it there.

**A failed review's ruling is recorded.** The run's `review-outcome` judgement still classes each Fail `mechanical` (one fix seat) or `ruling-needed` (the planner rules first, where the item has one). The run records the class and its one-line reason with the fix seats it dispatched, in the item's dispatch provenance (purpose `dispatch-provenance`, [0015](0015-note-purpose.md)).

## Context

Every story today runs a planner, an implementer and a reviewer, plus a test author and an extractor with `needs-test-author`: a median of four seats per item, each a cold agent (about 185k tokens for a review, about 300k for a plan), with the orchestrator adding 25-82% on top and the first review waiting for the slowest implementer in the run ([value-stream-map.md](../schema-tradeoff/value-stream-map.md)). The smallest stories ran three seats and waited about 2.5 hours for review.

The three most recent feature reviews each found blocking defects after every story had passed its own review (6, 1 and 2 blocking findings, in 3, 1 and 1 fix rounds), all of a kind no story review can see: coherence across stories, a later fix breaking an earlier one, live acceptance, a record the change should have amended. The feature review is the check that cannot be dropped. Story reviews failed 26% of first reviews on defects inside one story; under this decision those are found by the implementer's tests and self-review, or by the feature review.

Two of those three parents left `work` for `terminal` without entering `review`, so the feature review ran on discipline while the phase stood open. Whether a Fail needed a ruling was decided by a model and recorded nowhere ([coupling-matrix.md](../schema-tradeoff/coupling-matrix.md) U3).

## Alternatives rejected

- **A review agent per story (today).** Independent story-level checks at a cold agent per story, whatever its size, risk or position; the waits before review grow with the run.
- **Review placement by dependents and risk, with a light type for small leaf stories** (this record's first draft). Fewer story reviews than today, but still a review agent per story that is not small and a leaf, and two story types to keep in step; the owner chose one story type, self-reviewed by default, with opt-in traits.
- **A story review phase filled by the implementer.** A review phase seat is a new seat and so a new cold agent ([0016](0016-seat-capability-and-orchestrator-notes.md)), and a self-review in a review note reads as an independent check. The self-review stays in the work phase, in the builder's own note.
- **A subtractive form for traits or seats.** New config language, against the "grow only on evidence" stance and against [0024](0024-seats-are-explicit.md).
- **Declare which findings need a ruling.** The classification is a judgement about a finding that no schema field states well; recording it closes the part that was decided nowhere.

## Consequences

- **Accepted risk.** Defects inside a story that a story review would have caught now reach the feature review, and a later story may build on an earlier one before any independent check; `story-review` is the opt-in for a dependency where that is too risky. The feature review grows; its skill keeps it workable (lanes, the `Tests:` map). The skill gate makes the implementer load its testing and self-review skills; nothing checks that it followed them, which the feature review judges.
- **Server:** the completion cascade moves an `auto` parent with a review phase to `review`; `complete` from `work` is refused on an item whose schema has a review phase. Transition-table changes behind an advertised feature string, with tests.
- **Config and templates:** a `story` type with the implementer as its only seat (explicit lists and dispatch per 0024, binding a testing skill and a self-review skill) and `acceptance-criteria` as an orchestrator note; `implementation-notes` guidance adds the `Tests:` and `Self-review:` lines; traits `story-review` and `planned`; the feature type's `review-checklist` guidance covers the charter and every story's acceptance criteria, and `work-breakdown` guidance records each story's opt-in traits and why. This project's `feature-task` moves to this shape.
- **Skills:** a self-review skill and a feature-review skill (method, bound by the schema); the orchestrate skill's sizing and the `implement` skill's consolidated-reviewer rule are replaced by this record.
- **Rule `feature-closure`** (bundled): its scope point names the charter and every story's acceptance criteria; point 4 states that the server holds the parent in `review`.
- **Run tooling:** the `review-outcome` class and reason are written with the fix seats into the item's dispatch provenance.
- **Measurement:** feature-review meters (theme T4) are still owed; the decision rests on finding yield and the measured cost of story seats.

## Reopen when

Defects inside stories that a story review would have caught are found after the feature merges; feature reviews routinely need more fix rounds than the three-feature baseline above; or a story needs a check that neither its implementer's self-review nor the feature review can give.
