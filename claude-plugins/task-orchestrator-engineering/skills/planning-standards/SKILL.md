---
name: planning-standards
description: "Sets the bar for planning a software change before any code is written: testable acceptance criteria, real alternatives, resolved decisions, non-goals, blast radius, risk flags, test strategy, architecture fit and reuse before build. Use when writing or checking a plan, specification, task scope or bug diagnosis for a code change."
user-invocable: false
---

# Planning standards

These standards apply to any plan, specification or diagnosis written before a code change,
sized to the kind of change.

A plan is worth the thinking it forces before code exists. Every sentence should prevent a
mistake or force a decision; a section that changes nothing about how the work is done does not
belong. This is a floor, not a ceiling: add analysis the problem demands, but do not skip what is
below.

## Size the plan to the change

| Kind of change | What the plan holds |
|----------------|---------------------|
| Behaviour change | The full bar: every section below |
| Docs-only or single-file change | Keeps: goal, files, acceptance criteria, one non-goal, a verify command. Drops: alternatives, blast radius, risk flags and test scenarios |
| Bug | Reproduction, root cause, the fix, every other site of the same defect (see [claims and sweeps](references/claims-and-sweeps.md)), and a regression scenario seen failing before the fix is applied |

## Acceptance criteria

Write each criterion so a stranger could run it and get a yes or no. State the observable
result, not the activity ("rejects an empty name with a clear error", not "handle empty names").
Number them so later work can point at one.

## Alternatives considered

Evaluate two real approaches. Doing nothing counts as one. For each, say what it looks like and
the specific trade-off that rejected it. The aim is to catch yourself before committing to an
approach with a better neighbour. A strawman ("rewrite everything; too much work") forces no
thinking.

## Open decisions

Ahead of the decisions built on them, state the assumptions the plan rests on, and name what must
not change: behaviour, interfaces and data that others rely on.

Resolve every open choice (a name, an interface shape, an option under consideration) before work
starts. A pivot after code exists costs several times a short question asked up front. If a
choice truly depends on something measurable only after the first step, it is not open: it is a
two-stage plan, so scope stage one explicitly and describe stage two as its own piece of work.

## Non-goals

Name what a reader would reasonably expect the work to include but that is deliberately left out.
Without them, work drifts into adjacent improvements that carry unplanned risk.

## Blast radius

List every module, file and interface the change touches, then trace downstream consumers: who
calls a changed signature, which tests assume an old default, which docs name a changed command.
If the change touches a surface with an automated budget, ceiling or quota test, measure the
current headroom while planning and write down the measured and predicted values. Deferring the
measurement to build time means the scope decision is already made.

## Risk flags

Call out the one or two things most likely to go wrong: tight coupling, a migration, concurrency,
or a part of the code you do not yet understand. Make uncertainty explicit instead of hidden.

## Test strategy

Name happy, failure and edge scenarios concretely, give each a stable id and an oracle that is
not the code's current output, and list the existing tests the change breaks with the edit each
needs. Detail in [test strategy](references/test-strategy.md).

## Architecture fit

Find the project's stated layering and dependency rules, place the change in the module it
belongs in, and look for an existing helper or pattern before proposing a new one. Justify each
new module boundary, and plan awkward restructuring as its own first step. Detail in
[architecture fit](references/architecture-fit.md).

## Claims in a plan

A plan states facts about the code. A fact owned by another artifact is cited, not restated, and a
claim of nullability, redaction, ownership, a default or a limit names the file and line that
prove it. A negative or exhaustive claim names its search. Detail in
[claims and sweeps](references/claims-and-sweeps.md).

## Completion checklist

- [ ] Sized to the change kind; sections the size row drops are absent, not padded
- [ ] Acceptance criteria are numbered and each is checkable
- [ ] Two real alternatives, doing nothing counted as one, each rejected on a specific trade-off (full bar only)
- [ ] No open decision remains; any deferred choice is a stage boundary
- [ ] Assumptions and what must not change are stated (full bar only)
- [ ] At least one non-goal named
- [ ] Downstream consumers of every changed interface found by a named search (full bar only)
- [ ] Budget or ceiling headroom measured, if the change touches one
- [ ] One or two risk flags, each a concrete failure, not a mood (full bar only)
- [ ] Contracts cited, not restated; semantic claims carry file and line; negative and exhaustive claims name their search
- [ ] Every sweep hit is in the file list or has an owner and a reason
- [ ] Verify commands shown to pass on good input and fail on bad
- [ ] Happy, failure and edge scenarios named (or why a kind does not apply) with ids, oracles and the existing tests that break (full bar; for a bug, the regression scenario seen failing before the fix)
- [ ] Layering respected, reuse searched, each new abstraction justified, every wiring site named

## References

- [Claims and sweeps](references/claims-and-sweeps.md): citing contracts, proving claims, sweeping for siblings, proving verify commands
- [Test strategy](references/test-strategy.md): scenario derivation, ids, oracles, tests a change breaks
- [Architecture fit](references/architecture-fit.md): layering, reuse before build, new boundaries, wiring sites, making the change easy first
