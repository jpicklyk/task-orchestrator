# 0027 The pull request lifecycle rides the item gates

**Status:** Accepted | **Date:** 2026-12-10 | **Source:** owner direction and rulings of 2026-12-10, after a study of the threads behind pull requests 960 to 970 (item 12efb10a, parent 98f9b0df)

## Decision

A pull request has three owned moments, and each is held by a gate that already exists, so the pull request skill loads because a note needs it and not because the session remembers it.

- **Draft.** On a type that carries the pull request trait, the implementer seat writes a required work-phase note holding the pull request body in the shape the engineering plugin's pull request skill gives. The note's `skill:` pointer makes the skill load at that write, because a subagent's write of that note is refused until the skill is on record (the note-skill hold, not the seat's own skill gate). The orchestrator pushes the branch and opens the draft from that body, and records the draft in an orchestrator-owned work-phase note.
- **Ready.** The orchestrator marks the pull request ready only after the review-phase note it owns records the merge danger, the review verdict and the CI result as a command and a sha. Where the type has a reviewer seat, the reviewer's notes supply the merge danger; where it has none, the orchestrator records its own check. A type with no review notes gets a review phase from this trait.
- **Merge.** The merge is the orchestrator's, under Ship ([0026](0026-ship-is-a-composable-stage.md)). A project rule bound to the orchestrator says whether the merge is armed, once the type's own gates are met, or left to a person. This project arms auto-merge and enables auto-fix once review has passed and CI is recorded, and arms nothing on a draft or before review.

The trait is opt-in per type, so a project that merges a branch with no pull request never carries it. One pull request belongs to one story, never to a feature; how a feature splits into stories is the decomposition skill's. The server adds no state and no `when:` value for this, and the decision composes with 0026 and amends no record.

## Context

Pull requests 960 to 970 mostly missed the skill's shape: no work item line, no before and after, no merge danger. The transcripts show the cause. The thread session opens each pull request itself, and across eight pull-request-opening sessions it never loaded the skill: the skill's one-line description in the skill list gave the model the impression it knew the shape, and the repository's old pull request template, which two sessions listed before writing, won. The moments where skills load reliably are those with an owner and a gate: a seat's declared skills held by the seat skill gate and a note's `skill:` pointer held for a subagent. The orchestrator binding only names a skill at session start; nothing enforces it. Opening a pull request had none of them.

## Alternatives rejected

- **A pull request seat.** It would re-read the diff and the review notes to write what the implementer and reviewer already know, at a cost per pull request far above the skill's own.
- **A run step with a new `when:` value.** A run step fires at the run's close or at Ship (before and after the merge), never at the draft, and the server's allowed values (an enum) would change for a rule a note gate already holds.
- **A hook on `gh pr create` as the first line.** It enforces before the gate has been shown to miss. It stays the next step if untracked work keeps missing the shape.
- **Binding the skill to the orchestrator.** It names the skill every session and cannot be held to the moment the body is written.

## Consequences

- A project's schema and rules carry the lifecycle: the trait and its notes in the schema, the must-dos in rules, the `gh` commands in a rule's `claude:` section. The engineering plugin's skill keeps the how-to, and no plugin text names the project's commands ([0018](0018-content-placement.md)).
- Every new item of a type that carries the trait gains required notes and a review phase; items already open keep their pin.
- The notes are recorded claims, each with a command and a sha, because the server holds no pull request state ([0011](0011-no-sync-with-outside-tools.md)).
- The note-skill hold refuses only a subagent; the main session is advised, not held. A story the orchestrator builds itself in the main session is therefore not held at the draft note, and the orchestrator rule is its only support.
- Work with no item, or an item type with no gate, is not covered: it keeps the orchestrator's rule and a corrected repository template as its only support.

## Reopen when

Pull requests of untracked work keep missing the shape after the notes, rules and template are in place: then a hook that refuses the `gh` call until the skill is on record is the next step.
