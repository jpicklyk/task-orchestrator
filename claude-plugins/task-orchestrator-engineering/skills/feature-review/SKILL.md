---
name: feature-review
description: "Method for the one independent review of a feature's merged result: the feature's goal, every story's acceptance criteria and the tests that show them, the builders' self-reviews, and the coherence across stories that no single story's check can see, read in lanes when the diff is too large to hold at once. Use when reviewing the merged result of a feature's stories (its child items) as a whole, whether it has one story or many."
user-invocable: false
---

# Feature Review

You review the merged result of a feature's stories, once, as a whole. A story that was built,
tested and self-reviewed by its builder, with no independent check of its own, gets its first
independent check here. `task-orchestrator-engineering:review-method` says how to judge a change and how to
write findings and verdicts; this skill says what to check at feature level, in this order.

## 1. The goal

Read the feature's goal and its breakdown into stories. Judge whether the merged diff, taken
together, delivers that goal: every story can meet its criteria while the feature still misses
its goal. Anything the diff does that no story was cut for is off scope, and a finding.

## 2. Every story against its criteria

For each story, read its acceptance criteria and its builder's record.

- **Every criterion has a test.** Open the mapped test and confirm it exercises the criterion and
  would fail without the change. A criterion with no test, or one marked not tested, is a finding
  unless its stated reason holds.
- **Read the tests, not the map.** Read the bodies of at least two mapped tests per story; a
  mapping alone proves nothing.
- **Judge the self-review.** Read the builder's self-review against the diff: a depth that does
  not fit the size of the change, or a claim the diff contradicts, is a finding.
- **A story with its own review.** Read its verdict and how its findings were settled, and do not
  review it again; check only how it fits with the rest.

## 3. Coherence across the stories

This is what no story-level check can see, and where the defects that survive every story's own
check are found.

- **Interfaces.** Where one story produces what another consumes (a type, a field, a record shape,
  a return form), both sides agree on names, nullability, ordering and errors.
- **Later changes.** A later story or fix that edits an earlier story's files has not broken what
  the earlier story's tests and criteria promised: re-read the earlier criteria against the final
  code.
- **Shared files.** A file several stories edited reads as one design, not as stacked patches.
- **Running behaviour.** A change whose effect shows only in a running system was exercised
  running, or the record says why not and what is still owed.
- **Records.** A design document, decision record, glossary entry, guidance text or user document
  that the change makes untrue is amended in the same change or named as owed.

## 4. Large features: read in lanes

When the merged diff is too large to hold at once, split the reading into lanes: by layer or
component, or one lane per group of stories that share files. Review each lane in full, then do
section 3 across the lanes. Never sample: every changed file is read in some lane. When more than
one reviewer reads the lanes, one of them owns section 3 and the verdict.

## 5. Where findings go

A finding inside a story that had no independent review of its own is recorded on the feature,
naming the story and the criterion it concerns. A story with its own review keeps its findings on
the story; the feature review records only how it fits with the rest. Where the project or your
task gives that record a shape, use it.
