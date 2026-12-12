# contract-change-sweep

A change that tightens a contract breaks call sites and fixtures the changed item never names.
How to sweep is the `contract-change-sweep` skill.

1. **The orchestrator sweeps, once per run,** after every implementer of the run has returned and
   before build verification. Never delegate it: an implementer sees only its own files.
2. **Repairs are construction-only.** Fix how a casualty is constructed: stub the new accessor,
   derive the now-required field, pass the now-required argument. Never relax the contract, weaken
   an assertion to accept both shapes, or skip, silence or `@Disabled` a casualty.
3. **Declare each repair.** A repair is your own commit, declared in the run's Review scoping
   commit map with the tightening it answers, so a reviewer can tell it from an undeclared edit.
4. **Escalate what construction cannot fix.** A repair that cannot be made construction-only goes
   to arbitration, as a red author-written test does; never force it by weakening something.
