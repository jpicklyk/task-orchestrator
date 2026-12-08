# 0026 Ship is a composable stage

**Status:** Accepted | **Date:** 2026-12-06 | **Source:** owner direction and rulings of 2026-12-06, after the comparison of skill-driven lifecycles with the seam catalogue ([seams.md](../seams.md))

**Amended 2026-12-08:** accepted after live checks of Ship. The State bullet now says what was built.

## Decision

The IDEA loop gains a fifth stage, Ship: the release of an accepted result, made of the project's declared steps before the merge, the merge, and its declared steps after it. Ship is a stage of the run sequence owned by the run helper, not an item phase. The five names, remembered as IDEAS, are composable stages that a workflow uses as it needs, not a fixed order.

- **Trigger.** On a type with the acceptance gate ([0008](0008-acceptance-is-a-server-gate.md)), Ship starts from the answered acceptance decision, and acceptance flows into it with no separate entry. On a type without the gate, Ship starts where the project's own merge step arms the merge.
- **Steps.** A project declares them in its config (`run_steps`). A `when: accept` step runs before the merge and may change files in the pull request. A `when: post-merge` step runs after it. Each step names a skill for its procedure, a rule for its must-dos, or both.
- **Owner.** The orchestrator. Ship adds no seat. A step that changes files is dispatched under the commit protocol, so its commits are verified as a writing seat's are.
- **Record.** A type may require a ship record: an orchestrator note of purpose `ship-record` ([0015](0015-note-purpose.md)) in the item's last phase, holding a short reference to what shipped. It is opt-in per type. Where a type declares it, the note gate refuses the move into terminal until it is filled.
- **State.** Ship is found from server state: an item that is ready to ship and has no ship record. It can therefore run in a later session, from the run folder or from one rebuilt from the server and git. A type with no ship record has no such server fact, so its merge-ready mark lives only in the folder.
- **Failure.** A step that fails after the merge is retried once. A second failure raises a decision, and the item stays accepted and unshipped until it is answered.
- **Retrospective.** It keeps firing at run close, before Ship.

## Context

Fold-back of a specification kept in git, changelog and generated-document updates, and cleanup of worktrees, branches and temporary refs had no declared home. They lived in project skills, rules and memory, and the only designed hook was one `when: accept` step read by the accept skill. A comparison with skill-driven lifecycles (spec, plan, build, test, review, simplify, ship) found every stage but the last mapped onto an existing seam. A project that brings an outside specification framework also needs a place where its change is folded back after acceptance.

## Alternatives rejected

- **A ship phase in the item lifecycle.** A lifecycle change and a migration for every schema, when a required note in the last phase gives the same hold through a gate that exists.
- **Ship inside the build run.** The run would stay open across the merge, which can wait hours on checks or a person, and a stale open run blocks the next.
- **A ship seat.** Seats belong to an item's phases and are declared per type. Release work is the orchestrator's, and a project that wants an independent release check can declare a seat in its own schema.
- **Keeping `when: accept` as a step of the accept skill.** It leaves cleanup after the merge in a separate mechanism and gives an ungated type no ship step at all.
- **A project-declared failure policy.** Nothing has shown a need for more than one behaviour; the decision class that the second failure raises is already the project's to configure.

## Consequences

- The run helper's step sequence gains a Ship stage that a later session can resume. Post-run Step 7a becomes its after-merge half ([run-execution.md](../run-execution.md)).
- Seam S31 is redefined as the Ship steps and S80 is added for the ship record ([seams.md](../seams.md)). Note purpose gains the value `ship-record`.
- The glossary entry is renamed IDEAS loop and gains Ship.
- Package P4's ship seam is this record ([architecture-breakdown.md](../architecture-breakdown.md)). Decisions [0008](0008-acceptance-is-a-server-gate.md), [0011](0011-no-sync-with-outside-tools.md) and [0012](0012-acceptance-gate-note-form.md) hold as written: the ship record is a reference note of the kind 0011 describes, and a gate checks only that it is filled.
- The retrospective does not see the Ship of the run it analyses. Ship friction reaches the next one.
- A step has no command. Config is shared by every client of a root, so a command stays in each checkout, in what the step's skill or rule names.

## Reopen when

A project needs release approval separate from acceptance, the retrospective repeatedly misses ship friction, or a project needs a failure behaviour other than retry once and raise.
