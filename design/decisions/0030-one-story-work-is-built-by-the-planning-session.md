# 0030 One-story work is built by the planning session and reviewed only when risky

**Status:** Accepted | **Date:** 2026-12-23 | **Source:** item `58ab030f`; owner approval 2026-12-23 after the Envelopes benchmark builds

## Decision

One-story work is a `feature` item with no child stories. The planning session builds it on the feature itself, with no building agent. Its acceptance criteria are in `feature-summary`, and the user's acceptance gate stays. A lone bug is built the same way on the bug item, and the templates give it no review, risky or not.

- **The review is a trait, not a default.** The shipped templates bring the feature review, its reviewer seat included, with the `feature-review` trait, whose `applies_when` names a feature with several stories or a risky change: one that handles money, can lose or overwrite stored data, controls access or identity, or migrates data. The risk list lives only there, never in a skill. A one-story feature that is not risky holds only the acceptance note in review.
- **Fixes.** The session that built the work fixes the findings, and related bugs, itself in one pass. A separate builder is resumed to fix its own story. A fresh agent at raised effort is dispatched only when the builder cannot be resumed or its fix fails again.
- **No re-check for a standalone, childless item the orchestrator built** (no parent feature, no stories). Each fixed defect has a test that failed first. Other work keeps the reviewer's re-check.
- **A builder's brief** carries ids, paths, rules and the report form, and no testing or polish advice of the orchestrator's own.
- **Parts that build on each other are one story** (amended 2026-12-24, item `6be22c72`, owner approval), whatever they serve, however they are tested and however risky they are. They divide only when the first must be released and observed first, its result decides what is built next, or a project's own limit says so. Two of four planning runs had split a new application on the exceptions this removes.

This supersedes, in [0025](0025-feature-review-and-self-reviewed-stories.md): that every feature with a review phase is reviewed, one story or many; that a story is the only unit of building; the re-check for one-story work; and, from its 2026-12-23 amendment, that dependent parts are one story only while one builder can hold them, and that a part risky enough to need its own review stays apart. The rest of 0025 stands. It also supersedes, in [0027](0027-pull-request-lifecycle-rides-the-item-gates.md), that a pull request never belongs to a feature: a feature with no stories has its own.

## Context

On the Envelopes benchmark a Task Orchestrator build took 74 minutes against 18 for a plain session: 29.5 for a cold builder, 28 for two fix agents and 7 for two re-checks.

## Alternatives rejected

- **Keep a separate builder with a shorter brief.** The cold start is the cost, not only the brief.
- **Review every feature (0025).** A small change that cannot lose money, data or access pays a cold review agent for little.
- **Re-check the fixes of one-story work.** A test that failed first shows the fix, without a second review pass.
- **A risk list in the skills.** Which changes are risky is the project's workflow, so it belongs in the schema.

## Consequences

- A one-story change with no risk reaches the user's acceptance with no independent check.
- A review register of one-story work can stay `Fail` after its findings are fixed; the accept card reads the dispositions.
- The approval covered one-story work only: multi-story features and run fix cycles are unchanged.
- A long chain of dependent work goes to one builder unless the project sets a limit, a risky early part is not checked before the rest builds on it, and parts on a shared foundation are not built in parallel.

## Reopen when

Defects in unreviewed one-story work are found after acceptance, or fixes of one-story work are found wrong that a re-check would have caught.
