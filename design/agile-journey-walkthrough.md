# Agile journey walkthrough

One feature taken through the incremental-delivery journey, from the epic's goal to accepted, merged and closed work, against the target design. It is for whoever builds the incremental-delivery setup template ([0009](decisions/0009-setup-applies-tested-templates.md)) and for reviewers checking that the template, the entry skills and the seams carry this journey. It was worked out on a shared whiteboard on 2026-11-30 ([IDEA Loop Whiteboard](https://claude.ai/artifact/NtLVCWfUQz4ghLHvWqALQA), private to its owner); this document is the durable record of it. Terms follow [GLOSSARY.md](../GLOSSARY.md); the journey is journey 6 in [user-journey-map.html](user-journey-map.html).

The agile words here (epic, story, task, charter) are the template's schema vocabulary, never Task Orchestrator concepts ([0006](decisions/0006-method-words-are-schema-vocabulary.md)).

## How to read the walkthrough

Each step is drawn in three lanes, and each lane speaks one vocabulary:

| Lane | Speaks | Why |
|---|---|---|
| User | agile: epic, story, task, charter | the words the user works in |
| Agent and seats | Task Orchestrator: item, child item, goal note, question item, refined | what the tool knows |
| Your process | the template's schema | the only place where `story` is declared as a type with a `purpose: goal` note |

In the process lane a skill is set apart from config: a skill (a note's `skill:`, a seat's `skills:`, a trait, the orchestrator binding, a `postRun` skill) is method the project supplies; config (types, decision classes, run profile) is data the project declares.

## 1. Intend on the epic

| User | Agent | Process |
|---|---|---|
| Intend: says what they want ("I want to build X; let's shape it as an epic"), probes the bounds, approves the charter | `shape`, from plain words or typed, refines an existing backlog item if there is one; fills the `purpose: goal` note with the user; sorts each open choice; writes the top item with its goal note | the `epic` type and its `charter` note; the shaping skill bound to the charter (for example `grill-me`); decision classes |
| Decide: settles the shared calls | asks, researches or builds to learn; the ruling is recorded on the node | `scope-change` is `human-only` |

- **Entry.** Plan mode is for one known change; an epic is where scope is not known yet, so the entry is `shape`.
- **The charter holds** the goal, the bounds and non-goals, what done looks like, and one dated line per ruling or assumption. It is the epic's specification: the note body, or a short summary linking a page in `design/`.
- **Sorting open choices.** A goal change, an irreversible choice or a shared interface is settled now. The rest stays open as a stated assumption or a `builds: false` question item that holds back only what it gates ([0007](decisions/0007-certainty-is-judgement.md)).
- **Approve, not accept.** The user approves the charter here; acceptance comes at the end, judged against it. The approved epic is refined, not accepted.
- **Wording.** `shape` speaks the template's words to the user ("write the charter"), never "set the goal", so a host's own goal command or skill is never triggered by Task Orchestrator's text.

## 2. Break the epic into stories

| User | Agent | Process |
|---|---|---|
| Intend: reviews the stories, confirms the order, approves (optionally "yes, and accept on green") | `shape` proposes child items, each with its own goal note; classifies open choices; sets order; stores the agreed breakdown as a plan document; writes everything in one `create_tree` | the `story` type and its `charter`; `decomposing-work` on the story's `work-breakdown`; decision classes; what approval starts (S22) |
| Decide: settles the calls shared by two or more stories | a shared call still open becomes a question item tagged shared | |

- **Order comes in two kinds.** A real dependency is a `blocks` edge; a preferred order is `rank`, which never holds anything back ([0013](decisions/0013-sibling-rank.md)). Stories with no edge between them run in parallel.
- **Materializing** writes the approved breakdown under the epic; the epic stays the parent. What approval sets going is the project's config (S22), and only refined, unblocked items start.
- **A story is refined only once its `work-breakdown` is filled.** Cutting a story into tasks is the same loop one level down, now or later, but before it builds.
- **The conditional grant** is offered here, with the stories, in the user's own words ([0008](decisions/0008-acceptance-is-a-server-gate.md)).

## 3. Build a story

| User | Agent | Process |
|---|---|---|
| Intend: approves the story's tasks. Look: `board`. Decide: answers on a card, or the director answers within the class | `next` picks refined, unblocked items by rank; a run opens; seats work in schema order; a seat that meets a call it may not make raises a decision; the orchestrator resumes the item with the ruling | the `task` type and its `task-scope`; seats with their skills and rules; `verify`; decision classes |
| Decide: fix the code, or revise the ruling? | the reviewer seat checks the change against its task-scope, the story's goal note and the rulings, and records findings; a finding the orchestrator should not dispose alone is raised as a decision | the reviewer's skills; the required review notes, the project's definition of done |

- **Test first.** The test author enters the work phase first, blind to the code (`after`, `reads_exclude`); the implementer is the writing seat that commits.
- **Two Decides.** Decisions come from the build seats and from review; a blocking raise stops only its own item.
- **The story** has no build seats of its own; once its tasks are terminal it is reviewed once as a whole.

## 4. Accept, merge and close

| User | Agent | Process |
|---|---|---|
| Evaluate: accepts the story or sends it back (a fix cycle, or `shape` if scope changed) | the PR is open and green; the `accept` card raises the acceptance decision with its claims; the acceptance gate passes; merge is armed; the item goes terminal | the acceptance class; the acceptance note on gated types; the PR skill bound to the orchestrator; `postRun` steps |
| Evaluate: accepts the epic, which is the ship decision. Adapt: `tune` from the retro | the top item gets its own review and acceptance; the run closes; a retrospective per accepted item | `release-gate` is `human-only`; retrospective settings |

- **The epic's acceptance is the ship decision.** Its acceptance note is satisfied by the `release-gate` class with the option `ship`.
- **On a gated type merge follows acceptance**, and a step's skill never carries its own trigger ([0021](decisions/0021-parsed-formats.md)).
- **A conditional grant** answers the acceptance decision itself once review passed, findings are disposed, the build is green and no decision is open; the user is asked only when one fails.

## Specifications and decision records

Specifications are charters: the epic's charter, each story's charter with its acceptance criteria, and the plan document as the specification of the cut. Agile frameworks require neither specifications nor decision records as artifacts; both are common practice beside them, so the template makes decision records opt-in.

- **Decision record route.** A call worth a decision record is filed as a question item and ruled at once, at any level, so it gets a `ruling` note like any other question. The opt-in `records-decisions` trait adds a required `adr` note whose bound skill writes the record file and whose body links to it. Task Orchestrator never reads that file back ([0011](decisions/0011-no-sync-with-outside-tools.md)).

## The template's schema, as this walkthrough needs it

Target design. Every seat and the orchestrator binding state their whole lists ([0024](decisions/0024-seats-are-explicit.md)), as a setup template writes the recommended lists. A shipped template carries the types, notes, purposes, traits and decision classes; every skill name and the `verify` command below are one project's bindings (lines marked `# project's`), which the template leaves to the project ([0018](decisions/0018-content-placement.md)).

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
  story:
    lifecycle: auto
    default_traits: [delegated, session-tracked, reviewed]
    notes:
      - { key: charter, role: queue, required: true, purpose: goal, skill: spec-quality }   # project's
      - { key: work-breakdown, role: queue, required: true, skill: task-orchestrator:decomposing-work }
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
    default_traits: [delegated, session-tracked, reviewed, needs-test-author]
    seats:
      - { name: test-author, phase: work, enters: true, writes: true, reads_exclude: [implementation-notes],
          skills: [task-orchestrator:test-authoring], rules: [commit-message, seat-conduct] }   # 0024
      - { name: implementer, phase: work, after: [test-author], writes: true,
          skills: [task-orchestrator:implementation-standards, repo-architecture],   # 0024; repo-architecture is project's
          rules: [closure-notes, commit-message, seat-conduct] }
      - { name: reviewer, phase: review,
          skills: [task-orchestrator:review-method, review-quality],                 # 0024; review-quality is project's
          rules: [review-scoping, review-cited-claims, seat-conduct] }
    notes:
      - { key: task-scope, role: queue, required: true, skill: spec-quality }   # project's
      - { key: implementation-notes, role: work, required: true, seat: implementer }

traits:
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

# run profile (client file)
postRun:
  - { when: accept, skill: merge-pr }      # S30, S31; project's
verify:
  - { name: check, command: ./gradlew check }   # project's
```

The `reviewed`, `session-tracked` and `needs-test-author` traits bring the notes whose grammar Task Orchestrator parses (`findings-register`, `finding-dispositions`, `closure-record`, `test-plan`); under [0021](decisions/0021-parsed-formats.md) each purpose brings its grammar and the guidance holds only the project's shape.

## Open

- Whether the `goal` purpose value should be renamed (for example to `outcome`) so it never reads as a host's goal command; [0015](decisions/0015-note-purpose.md) can still be amended.
- The open questions in [0021](decisions/0021-parsed-formats.md). The add form of [0022](decisions/0022-additive-binding-lists.md) is withdrawn by [0024](decisions/0024-seats-are-explicit.md).
- The light-touch and knowledge-base journeys were walked against 0021 on 2026-11-30; the findings are in [0021](decisions/0021-parsed-formats.md), "Journeys walked".
