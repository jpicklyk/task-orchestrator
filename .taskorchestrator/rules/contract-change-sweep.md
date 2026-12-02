# contract-change-sweep

A change that tightens a contract breaks call sites and fixtures the changed item never names.
The orchestrator sweeps for them in every run; how to sweep is the `contract-change-sweep` skill.

## 1. Ownership and timing

- **Orchestrator-owned**, run once after implementation lands for a run and before build
  verification -- never delegated to the implementer, since an implementer is file-scoped and
  cannot see the full fixture surface across the codebase.
- Runs once per run, after every implementing agent in that run has returned, not per file and not
  per commit.

## 2. Repairs are construction-only

- Fix how a casualty is **constructed** to satisfy the new contract: stub the new accessor, derive
  the now-required field from related fields, pass the now-required argument.
- **Never** relax the contract, weaken an assertion to tolerate the old and new shape both, or
  silence/skip a casualty to make the run green. Never add or widen an `@Disabled` annotation as a
  repair.
- Repairs are the orchestrator's own commits, not the implementer's or the test author's --
  declare each repair in the run's shared review record (naming which tightening it answers) so a
  reviewer can tell a declared repair apart from an undeclared edit to someone else's file.
- **A repair that cannot be made construction-only is not a sweep outcome** -- it is a triage case:
  escalate it to arbitration (the same disposition path a red author-written test uses) rather
  than forcing a fix by weakening something.

## claude:

- Declare each repair commit in the wave's Review scoping commit map (implementer commits /
  author commits / declared notes), alongside which tightening it answers.
