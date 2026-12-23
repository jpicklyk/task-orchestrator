---
name: test-authoring
description: "Method for a test author who works from the specification without seeing the implementation. Load only when your assignment, the seat's skill list, a project rule or the user names it; testing your own change does not call for it."
user-invocable: false
---

# Test Authoring

## Working order

Each step's detail is in the reference it links.

1. **Scenarios**: derive numbered scenarios from the stated requirements, partitioned into happy,
   failure and edge cases. [Scenarios and oracles](references/scenarios-and-oracles.md).
2. **Oracles**: fix each scenario's expected result from a source outside the implementation,
   before any test is written. [Scenarios and oracles](references/scenarios-and-oracles.md).
3. **Tests against declarations**: write each test against the public declarations supplied to
   you, never against production source. [Blindness](references/blindness.md).
4. **Probes**: add the adversarial probes that apply to the surface. [Probes](references/probes.md).
5. **What it catches**: for every assertion, name the wrong behaviour it would catch.
   [Forbidden patterns](references/forbidden-patterns.md), "Vacuous negative assertions".
6. **Red evidence**, for a bug fix only: observe the regression test fail before the fix, then pass.
   [Red evidence](references/red-evidence.md).
7. **Coverage account**: every scenario is mapped to a test or marked not covered with a reason;
   every probe is listed, including those that found nothing and those that do not apply. The
   scenario rule is stated here; the probe rule is in [probes](references/probes.md), "Accounting".
8. **Forbidden patterns**: list each one present, with its justification. An empty list is a claim
   and must be true. [Forbidden patterns](references/forbidden-patterns.md).
9. **Fixture invariants**: state what each fixture satisfies by construction.
   [Forbidden patterns](references/forbidden-patterns.md), "Fixtures satisfy invariants by
   construction".
10. **Ambiguities**: list each one raised, what was unclear and what each reading would require.
    [Blindness](references/blindness.md), "Ambiguity".

An item left out of the account reads as not done. Use an explicit not-applicable marker with a
reason for an item that genuinely does not apply, a scenario partition included.
