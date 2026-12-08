# Agile journey walkthrough

One feature taken through the incremental-delivery journey, from the epic's goal to accepted, shipped and closed work, against the target design. It is for whoever builds the incremental-delivery setup template ([0009](decisions/0009-setup-applies-tested-templates.md)) and for reviewers checking that the template, the entry skills and the seams carry this journey. It was worked out on a shared whiteboard on 2026-11-30 ([IDEA Loop Whiteboard](https://claude.ai/artifact/NtLVCWfUQz4ghLHvWqALQA), private to its owner); this document is the durable record of it. Terms follow [GLOSSARY.md](../GLOSSARY.md), whose IDEAS loop names the user's moments (Intend, Decide, Evaluate, Adapt and, since [0026](decisions/0026-ship-is-a-composable-stage.md), Ship); the journey is journey 6 in [user-journey-map.html](user-journey-map.html).

The agile words here (epic, story, task, charter) are the template's schema vocabulary, never Task Orchestrator concepts ([0006](decisions/0006-method-words-are-schema-vocabulary.md)). In this template a `story` takes the part [0025](decisions/0025-feature-review-and-self-reviewed-stories.md) gives a feature (planned once, reviewed once as a whole), and a `task` the part it gives a story (built, tested and self-reviewed by its implementer).

## How to read the walkthrough

Each step is drawn in three lanes, and each lane speaks one vocabulary:

| Lane | Speaks | Why |
|---|---|---|
| User | agile: epic, story, task, charter | the words the user works in |
| Agent and seats | Task Orchestrator: item, child item, goal note, question item | what the tool knows |
| Your process | the template's schema | the only place where `story` is declared as a type with a `purpose: goal` note |

In the process lane a skill is set apart from config: a skill (a note's `skill:`, a seat's `skills:`, a trait, the orchestrator binding, a Ship step's `skill`) is method the project supplies; config (types, decision classes, run steps) and the run profile are data the project declares.

## 1. Intend on the epic

| User | Agent | Process |
|---|---|---|
| Intend: says what they want ("I want to build X; let's shape it as an epic"), probes the bounds, approves the charter | `shape`, from plain words or typed, refines an existing backlog item if there is one; fills the `purpose: goal` note with the user; sorts each open choice; writes the top item with its goal note | the `epic` type and its `charter` note; the shaping skill bound to the charter (for example `grill-me`); decision classes |
| Decide: settles the shared calls | asks, researches or builds to learn; the ruling is recorded on the node | `scope-change` is `human-only` |

- **Entry.** Plan mode is for one known change; an epic is where scope is not known yet, so the entry is `shape`.
- **The charter holds** the goal, the bounds and non-goals, what done looks like, and one dated line per ruling or assumption. It is the epic's specification: the note body, or a short summary linking a page in `design/`.
- **Sorting open choices.** A goal change, an irreversible choice or a shared interface is settled now. The rest stays open as a stated assumption or a `builds: false` question item that holds back only what it gates ([0007](decisions/0007-certainty-is-judgement.md)).
- **Approve, not accept.** The user approves the charter here; acceptance comes at the end, judged against it. The approved epic has its notes filled, not accepted.
- **Wording.** `shape` speaks the template's words to the user ("write the charter"), never "set the goal", so a host's own goal command or skill is never triggered by Task Orchestrator's text.

## 2. Break the epic into stories

| User | Agent | Process |
|---|---|---|
| Intend: reviews the stories, confirms the order, approves (optionally "yes, and accept on green") | `shape` proposes child items, each with its own goal note; classifies open choices; sets order; stores the agreed breakdown as a plan document; writes everything in one `create_tree` | the `story` type and its `charter`; `decomposing-work` on the story's `work-breakdown`; decision classes; what approval starts (S22) |
| Decide: settles the calls shared by two or more stories | a shared call still open becomes a question item tagged shared | |

- **Order comes in two kinds.** A real dependency is a `blocks` edge; a preferred order is `rank`, which never holds anything back ([0013](decisions/0013-sibling-rank.md)). Stories with no edge between them run in parallel.
- **Materializing** writes the approved breakdown under the epic; the epic stays the parent. What approval sets going is the project's config (S22), and only unblocked items with their notes filled start.
- **A story has its notes filled only once its `work-breakdown` is filled.** Cutting a story into tasks is the same loop one level down, now or later, but before it builds: the orchestrator plans it with the user, the breakdown records each task's opt-in traits with the reason for each, and each task's acceptance criteria go in its own `acceptance-criteria` note ([0025](decisions/0025-feature-review-and-self-reviewed-stories.md)).
- **The conditional grant** is offered here, with the stories, in the user's own words ([0008](decisions/0008-acceptance-is-a-server-gate.md)).

## 3. Build a story

| User | Agent | Process |
|---|---|---|
| Intend: approves the story's tasks. Look: `board`. Decide: answers on a card, or the director answers within the class | `next` picks unblocked items by rank, and the plan skips any whose notes are not filled; a run opens; each task's implementer builds it, tests it and self-reviews it against its acceptance criteria; a seat that meets a call it may not make raises a decision; the orchestrator resumes the item with the ruling | the `task` type, its implementer seat and its `acceptance-criteria`; `verify`; decision classes |
| Decide: fix the code, or revise the ruling? | the story's reviewer seat checks the merged result against the story's goal note, every task's acceptance criteria and the rulings, and records findings; a finding the orchestrator should not dispose alone is raised as a decision | the story's reviewer seat and its skills; the required review notes, the project's definition of done |

- **Opt-in process per task.** A task gets a planner, its own reviewer or a blind test author only through a trait chosen at breakdown ([0025](decisions/0025-feature-review-and-self-reviewed-stories.md); test ownership in [0023](decisions/0023-test-ownership-follows-the-trait.md)).
- **Two Decides.** Decisions come from the build seats and from review; a blocking raise stops only its own item. A Fail that needs a ruling is ruled by the task's planner seat where `planned` gave it one, else by the orchestrator, and the run records who ruled.
- **The story** has only its reviewer seat; once its tasks are terminal the server moves it to review, not terminal, and it is reviewed once as a whole.

## 4. Accept, ship and close

| User | Agent | Process |
|---|---|---|
| Evaluate: accepts the story or sends it back (a fix cycle, or `shape` if scope changed) | the PR is open and green; the `accept` card raises the acceptance decision with its claims; the acceptance gate passes | the acceptance class; the acceptance note on gated types; the PR skill bound to the orchestrator |
| Ship: the accepted story is released; the user is asked only if a step fails twice | the orchestrator runs the `when: accept` steps, which may change files in the pull request; the merge; the `when: post-merge` steps; it fills the ship record where the type requires one; the item goes terminal | the Ship steps in `run_steps` (S31), each naming a skill, a rule or both (S30); the ship record, opt-in per type (S80) |
| Evaluate: accepts the epic against its charter, ship or not. Ship: the release. Adapt: `tune` from the retro | the top item gets its own review and acceptance; its Ship stage runs the release steps; the run closes; a retrospective per accepted item | `release-gate` is `human-only`; the release steps; retrospective settings |

- **Acceptance decides, Ship carries it out.** On a gated type Ship starts from the answered acceptance decision, with no separate entry; on an ungated type it starts where the project's own merge step arms the merge ([0026](decisions/0026-ship-is-a-composable-stage.md)). The epic's acceptance note is satisfied by the `release-gate` class with the option `ship`, so accepting the epic is the decision to release and its Ship stage is the release.
- **Ship is a stage of the run, not a phase of the item.** It adds no seat: the orchestrator owns it, and a step that changes files is dispatched under the commit protocol, so its commits are verified as a writing seat's are. It is found from server state (accepted, or merge-ready on an ungated type, with no ship record), so it can run in a later session.
- **A failed step after the merge** is retried once; a second failure raises a decision, and the item stays accepted and unshipped until it is answered.
- **A step's skill never carries its own trigger.** `when:` is the tool's ([0021](decisions/0021-parsed-formats.md)).
- **A conditional grant** answers the acceptance decision itself once review passed, findings are disposed, the build is green and no decision is open; the user is asked only when one fails. Ship then follows with no further question.
- **The retrospective fires at run close, before Ship,** so it does not see this run's Ship; ship friction reaches the next retrospective.

## Specifications and decision records

Specifications are charters: the epic's charter, each story's charter, each task's acceptance criteria, and the plan document as the specification of the cut. Agile frameworks require neither specifications nor decision records as artifacts; both are common practice beside them, so the template makes decision records opt-in.

- **Decision record route.** A call worth a decision record is filed as a question item and ruled at once, at any level, so it gets a `ruling` note like any other question. The opt-in `records-decisions` trait adds a required `adr` note whose bound skill writes the record file and whose body links to it. Task Orchestrator never reads that file back ([0011](decisions/0011-no-sync-with-outside-tools.md)).

## The template's schema, as this walkthrough needs it

Target design. Every seat and the orchestrator binding state their whole lists, and every seat its agent, model and effort ([0024](decisions/0024-seats-are-explicit.md)), as a setup template writes them; a `<class model>` or `<class effort>` placeholder takes that class's value from `task-orchestrator:model-effort`. The opt-in traits are named in this template's words: `task-review` is what this project's config calls `story-review`. A shipped template carries the types, notes, purposes, traits and decision classes; every skill name and the `verify` command below are one project's bindings (lines marked `# project's`), which the template leaves to the project ([0018](decisions/0018-content-placement.md)).

```yaml
work_item_schemas:
  epic:
    lifecycle: auto
    default_traits: [session-tracked]
    notes:
      - key: charter
        role: queue
        required: true
        purpose: goal                      # 0015
        skill: grill-me                    # the project's shaping skill
        guidance: Goal, In and Out bounds, non-goals, what done looks like, one dated line per ruling.
      - key: acceptance
        role: review
        required: true
        seat: orchestrator                 # 0016
        satisfied_by: { class: release-gate, options: [ship] }   # S06, 0012
      # opt-in (S80, 0026): a ship record the note gate holds until filled
      # - { key: shipped, role: review, required: true, seat: orchestrator, purpose: ship-record }
  story:
    lifecycle: auto                        # 0025: held in review once its tasks complete
    default_traits: [delegated, session-tracked, reviewed]
    seats:                                 # 0025: the one review of the story's tasks
      - { name: reviewer, phase: review, agent: task-orchestrator:reviewer, model: <review model>, effort: <review effort>,
          skills: [task-orchestrator:review-method, task-orchestrator:feature-review, review-quality],   # review-quality is project's
          rules: [review-scoping, review-cited-claims, seat-conduct] }
    notes:
      - { key: charter, role: queue, required: true, seat: orchestrator, purpose: goal, skill: spec-quality }   # project's
      - { key: work-breakdown, role: queue, required: true, seat: orchestrator, skill: task-orchestrator:decomposing-work }
      - key: acceptance
        role: review
        required: true
        seat: orchestrator
        satisfied_by: { class: acceptance, options: [accept] }
  question:
    builds: false                          # 0004
    lifecycle: auto
    notes:
      - { key: ruling, role: queue, required: true, purpose: ruling }
  task:
    lifecycle: auto
    default_traits: [delegated, session-tracked]   # opt-in: task-review, planned, needs-test-author (0025)
    seats:                                 # 0025: one seat builds, tests and self-reviews
      - { name: implementer, phase: work, enters: true, agent: task-orchestrator:implementer,
          model: <implementation model>, effort: <implementation effort>,
          skills: [task-orchestrator:implementation-standards, repo-architecture, task-orchestrator:self-review],   # repo-architecture is project's
          rules: [closure-notes, commit-message, seat-conduct] }
    notes:
      - { key: acceptance-criteria, role: queue, required: true, seat: orchestrator }   # written at breakdown
      - { key: implementation-notes, role: work, required: true, seat: implementer }   # Tests:, Self-review:, Verified:

traits:
  task-review:                             # opt-in: a reviewer before a dependent task builds
    seats:
      - { name: reviewer, phase: review, agent: task-orchestrator:reviewer, model: <review model>, effort: <review effort>,
          skills: [task-orchestrator:review-method, review-quality], rules: [review-scoping, review-cited-claims, seat-conduct] }
    # notes: the reviewed trait's review notes
  planned:                                 # opt-in: the criteria need the code read first
    seats:
      - { name: planner, phase: queue, agent: task-orchestrator:planner, model: <planning model>, effort: <planning effort>,
          skills: [task-orchestrator:planning-standards], rules: [planning-sweeps, seat-conduct] }
    notes:
      - { key: task-scope, role: queue, required: true, seat: planner }
  # needs-test-author (0023) adds a test-author seat and brings planned and task-review
  records-decisions:                       # opt-in
    applies_when: the call is shared or hard to reverse
    notes:
      - { key: adr, role: queue, required: true, skill: adr-writer }   # project's

decision_classes:
  scope-change: { answerers: human-only }
  acceptance:   { answerers: director-or-human, autonomy: ask }
  release-gate: { answerers: human-only, severity: high }

orchestrator:
  skills: [pr-conventions]                 # S13, 0017; project's
  rules: [orchestration-discipline, closure-notes, feature-closure]   # 0024: the whole binding

run_steps:                                 # the Ship steps (S31, 0026)
  - { step: changelog, when: accept, skill: update-changelog }     # S30; project's: before the merge, may change files in the PR
  - { step: notes, when: post-merge, skill: release-notes }        # S30; project's: after the merge
  - { step: cleanup, when: post-merge, skill: task-orchestrator:post-merge-cleanup }  # shipped: the run's worktrees, branches and temporary refs

# run profile (client file)
verify:
  - { name: check, command: ./gradlew check }   # project's
```

The `reviewed` and `session-tracked` traits, and `needs-test-author` on a task that carries it, bring the notes whose grammar Task Orchestrator parses (`findings-register`, `finding-dispositions`, `closure-record`, `test-plan`); under [0021](decisions/0021-parsed-formats.md) each purpose brings its grammar and the guidance holds only the project's shape.

## Open

- How this template declares the merge itself. The whiteboard bound a `merge-pr` skill as a `when: accept` step, but under [0026](decisions/0026-ship-is-a-composable-stage.md) those steps run before the merge; the merge is the project's merge step, armed by acceptance on a gated type.
- Whether the template requires a ship record (S80) on `story`, on `epic`, or on neither; it is opt-in per type.
- [0026](decisions/0026-ship-is-a-composable-stage.md) is Proposed; section 4 follows it as the target.
- Whether the `goal` purpose value should be renamed (for example to `outcome`) so it never reads as a host's goal command; [0015](decisions/0015-note-purpose.md) can still be amended.
- The open questions in [0021](decisions/0021-parsed-formats.md). The add form of [0022](decisions/0022-additive-binding-lists.md) is withdrawn by [0024](decisions/0024-seats-are-explicit.md).
- The light-touch and knowledge-base journeys were walked against 0021 on 2026-11-30; the findings are in [0021](decisions/0021-parsed-formats.md), "Journeys walked".
