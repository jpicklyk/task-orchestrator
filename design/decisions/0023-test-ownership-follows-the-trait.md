# 0023 Test ownership follows the trait: blind where `needs-test-author` applies, the implementer's elsewhere

**Status:** Accepted | **Date:** 2026-12-01 | **Source:** [Schema tradeoff analysis](../schema-tradeoff/analysis.md) risk theme T2, coupling U1 ([coupling-matrix.md](../schema-tradeoff/coupling-matrix.md)); item `21b8064f` (test ownership in run-wave when no test-author seat runs), which this record answers

**Amended 2026-12-02:** the implementer owns the test files the item's plan names, whoever wrote the plan; the tests of an item without its own review are read by the feature review; the owner's two open questions are recorded as settled. Why: under [0025](0025-feature-review-and-self-reviewed-stories.md) a default story has neither a planner nor a reviewer.

## Decision

Whether an item's tests are written blind to its implementation is declared in one place: the `needs-test-author` trait. On an item that carries it, the test-author seat owns every test file, new or existing, and the implementer touches none. On an item that does not, the implementer owns the test files the item's plan names (its planner's, or the acceptance criteria and breakdown the orchestrator wrote), new or existing, and writes, runs and commits them with the change; the item's review checks them as part of the change, or the feature review for a story without one ([0025](0025-feature-review-and-self-reviewed-stories.md)). A planned new test file no longer decides anything by itself.

## Context

Today three places decide who owns an item's tests, and they disagree:

- **Rule `test-file-ownership`** (project rule): the implementer never creates or modifies a file under `src/test/**` except a bug fix's named regression-test file; without the trait, the orchestrator owns test code.
- **Plugin code, seat-aware item without the trait:** the planner's existing-test edits go to the implementer with "TESTS ARE YOURS" (`claude-plugins/task-orchestrator/workflows/implement-wave.js:1670-1679`), against the rule. A planned *new* test file stops the item (`no-test-owner`, `implement-wave.js:1136-1141`) unless a seat named exactly `test-author` exists (`run-planner-lib.mjs:1026`).
- **Plugin code, seat-less item:** the implementer owns both new and existing test files (`implicitOwner`), against the rule, which records the exemption as an open question.

The effect is that the heaviest path, a blind test author with an extractor pass and a larger planner (about 0.4-0.5M tokens and one more seat per item, [value-stream-map.md](../schema-tradeoff/value-stream-map.md)), is triggered by the plan's file layout rather than by the risk of the change, and the trigger is declared nowhere in the schema. Two side effects follow: a `bug-fix`, which never carries the trait, cannot add a new test file and goes to the user instead (`diagnosis` guidance; rule `red-first` point 1); and the orchestrator, the rule's owner of non-blind tests, is bypassed in a run, where the plugin hands existing-test edits to the implementer.

The blind guarantee itself is not in question. Where the trait applies it holds by structure: `test-plan` is a queue note frozen before work, and `test-independence-audit` attests it ([0018](0018-content-placement.md)'s worked example). The question is only what happens where it does not apply.

## Alternatives rejected

- **Declare the current behaviour: any planned new test file requires the trait.** Keeps the trees apart on every item that adds a test file, at the trait's full cost, and keeps bug fixes from adding test files. It makes independence depend on whether a test happens to need a new file rather than on the risk of the change, which is the defect this record removes.
- **The orchestrator owns tests on items without the trait (the rule's literal text).** The orchestrator did not write the implementation, so it is independent of it, but it is not blind either, and it already adds 25-82% of a run's seat tokens; writing tests would grow the one context that must stay lean.
- **A declared test-owner attribute on seats.** One-place declaration without the trait, but new config language for a choice the trait already expresses; [0016](0016-seat-capability-and-orchestrator-notes.md) held a `kind` field for the same reason, since retired by [0024](0024-seats-are-explicit.md).

## Consequences

- **Rule `test-file-ownership`** narrows to items carrying `needs-test-author`: there, the implementer touches no test file and the boundary proof (point 3) applies. Elsewhere it no longer applies; its "In a run" paragraph and the seat-less exemption question go.
- **Run-wave:** the `no-test-owner` stop on planned new test files goes; "TESTS ARE YOURS" covers new and existing files on every item without a test-author stage. The stop on a planner that returns `needsTestAuthor: true` for an item without the trait stays, with its reason restated: the planner judged the trait applies, so the orchestrator adds the trait (re-pinning the item) or overrules the planner, and does not dispatch the implementer meanwhile. Touches `implement-wave.js`, `run-wave/references/snapshot.md` and the run-exec verify ownership check.
- **Bug fixes:** the implementer may create a new test file for the regression test; the `diagnosis` blocker clause and rule `red-first` point 1's new-file restriction go (placement-audit P1).
- **Rule `trait-selection`** keeps its bug-fix line; `needs-test-author`'s `applies_when` stays the single trigger for blind tests.
- **Review:** on an item without the trait, the item's review reads the tests as part of the change, or the feature review for a story without one; `review-quality`'s boundary checks apply only where the trait applies.
- **Docs and skills that state today's ownership** (the `implement` skill's dispatch contract, `wave.md`, `delegated.md`, `hand-dispatch.md`, `review-quality`, the run-wave references) are updated in the same change.
- Item `21b8064f` closes when this record is accepted and implemented.
- Under [0024](0024-seats-are-explicit.md) the seats this record names are bound by explicit lists, so an implementer's testing method on an item without the trait is whatever skill its list names; the two records are accepted together.

## Open questions, settled 2026-12-01 (owner answers)

1. **The split is accepted as stated:** blind tests only where `needs-test-author` applies, the implementer's tests everywhere else.
2. **A planner's `needsTestAuthor: true` on an item without the trait stops the item;** the orchestrator adds the trait (re-pinning the item, which under [0025](0025-feature-review-and-self-reviewed-stories.md) also brings `planned` and `story-review`) or overrules the planner, and does not dispatch the implementer meanwhile.

## Reopen when

Items without the trait show review failures that blind tests would have caught, at a rate that outweighs the trait's cost per item; the first-review failure rates in [value-stream-map.md](../schema-tradeoff/value-stream-map.md) (19% with the trait, 36% without, small sample) are the baseline to compare against.
