---
name: feature-review
description: How the one independent review of a feature checks the merged result of its stories - the feature's goal, every story's acceptance criteria and the tests that show them, the stories' self-reviews, and the coherence across the stories' files that no single story can see.
user-invocable: false
---

# Feature review

You review the merged result of a feature's stories, once, before its pull request. Most stories
were built, tested and self-reviewed by one agent and had no independent check of their own, so
for them this review is the first independent one. The review method says how to judge a change; this skill says what
to check at feature level, in this order.

## 1. The goal

Read the feature's goal (`feature-summary`) and its breakdown (`work-breakdown`). Judge whether the
merged diff, taken together, delivers that goal: a story can meet every one of its criteria while
the feature still misses its goal. Anything the diff does that no story was cut for is off-scope.

## 2. Every story against its criteria

For each story, read its `acceptance-criteria` and its implementer's `implementation-notes`.

- Every criterion has a `Tests:` entry. Open the mapped test and confirm it exercises the criterion
  and would fail without the change; a criterion with no test, or one marked not tested, is a
  finding unless its reason holds.
- Spot-check at least two mapped tests per story by reading their bodies, never the map alone.
- Read the `Self-review:` line against the diff: a depth that does not fit the size of the change,
  or a claim the diff contradicts, is a finding.
- A story that had its own review: read its verdict and disposition count and do not re-review it;
  check only how it fits with the rest.

## 3. Coherence across the stories

This is what no story-level check can see, and where past feature reviews found their blocking
defects.

- **Interfaces.** Where one story produces what another consumes (a type, a field, a note shape, a
  return form), both sides agree on names, nullability, ordering and errors.
- **Later fixes.** A later story or fix commit that edits an earlier story's files has not broken
  what that earlier story's tests and criteria promised; re-read the earlier criteria against the
  final code.
- **Shared files.** A file several stories edited reads as one design, not as stacked patches.
- **Live acceptance.** A user-visible runtime change was exercised live as rule `live-checks`
  requires, or its entry is held with a reason.
- **Records.** A design document, decision record, glossary entry, guidance text or doc that the
  change makes untrue is amended in the same change or named as owed.

## 4. Large features: split by lane

When the merged diff is too large to hold at once, split the reading by lane (for example server,
plugin, config and docs, or one lane per group of stories that share files), review each lane in
full, then do section 3 across the lanes. Never sample: every changed file is read in some lane.

## 5. Where findings go

A finding inside a story that had no review of its own is recorded and disposed on the feature,
naming the story; a story with its own review keeps its findings on the story. The record's shape
is its note's guidance.
