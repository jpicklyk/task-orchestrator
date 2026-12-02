---
name: contract-change-sweep
description: How the orchestrator finds and repairs the call sites and test fixtures a run's contract tightening breaks outside the changed item - what counts as tightening, the sweep steps, and the triggers seen in this codebase. Used by the orchestrator once per run, after every implementer returns and before build verification.
user-invocable: false
---

# Contract-Change Sweep

A change that tightens a contract breaks call sites and fixtures the changed item never names, and
those breakages typically surface on a later change's build, not the one that introduced the
tightening. The sweep finds them in the run that caused them.

## What counts as tightening

A change that makes previously-valid input or previously-valid test doubles now rejected or
uncompilable:

- A parameter or field moving from optional to required.
- A new validation invariant added to a constructed value.
- A previously-open case in an exhaustive check newly enforced (a switch/match/when gaining a
  case that used to fall through silently, or a sealed-type hierarchy gaining a new arm).
- A new accessor added to an interface that is widely doubled with a strict mock -- every strict
  double that does not already stub the new accessor now fails, even though the item that added
  it never touched those doubles.

Triggers seen in this codebase: a domain type's `validate()` gaining a new invariant; a new
accessor added to `RepositoryProvider`, which is widely doubled with strict `mockk<...>()` in
tests -- every strict double lacking a stub for the new accessor fails.

## The sweep

For each tightening change identified in the run:

1. Identify the affected type, function, or accessor.
2. Search the whole codebase -- production source **and** test source, not just one tree -- for
   every usage: both `src/main` and `src/test` under `current/`, e.g.
   `grep -rn "<type-or-tool-name>"`.
3. Check each usage against the new contract. A usage that still satisfies it needs nothing; one
   that doesn't is a casualty, repaired by construction only.
4. Re-run the run's own build verification (the `verify` steps of `.taskorchestrator/run-profile.json` whose seat is the orchestrator,
   such as `wave-build`), not the
   individual item's narrow check, to confirm no further casualty surfaced elsewhere. The full
   suite runs in the pull request's CI, not locally.

A planner's negative claim ("zero callers", "no stubs") does not discharge this sweep; it only
tells the sweep where to look first.
