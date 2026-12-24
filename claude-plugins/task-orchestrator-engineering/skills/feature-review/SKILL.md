---
name: feature-review
description: "The one independent review of a feature as a whole. Use when reviewing a feature's finished result: the merged work of its stories (child items), or a feature with none, built as one piece."
user-invocable: false
---

# Feature Review

You review a feature's finished result, once, as a whole: its stories merged, or with no stories the feature itself, whose criteria are in its goal note. `task-orchestrator-engineering:review-method` says how to write findings and the verdict; this skill says what to check at feature level.

- **What was asked, and what was learned.** Judge the finished work against the user's own request and what came to light while it was built. The plan, the goal note and the criteria are one reading of that: use them, but do not let them limit the review. Work that follows a wrong plan is a finding; a sound departure from the plan is not. When the request is nowhere in the record, say so.
- **The goal.** Every story can meet its criteria while the feature still misses its goal. Anything the diff does that nobody asked for and nothing learned explains is a finding.
- **Every story against its criteria.** A story checked only by its builder gets its first independent check here. Read the test behind each criterion, not the builder's map of them: one that would pass without the change is a finding. A story with its own review is not reviewed again; check only how it fits with the rest.
- **Fit between the stories.** What one produces and another consumes agrees on names, absent values, ordering and errors. A later story has not broken what an earlier one promised.
- **Records.** A document, decision record, glossary entry or guidance text the change makes untrue is amended with it or named as owed. Behaviour that shows only in a running system was seen running, or the record says what is owed.
- **A diff too large to hold at once** is read in lanes, by component or by stories that share files. Every changed file is read in some lane, and one reader owns the fit between them and the verdict.
- **Where findings go.** On the feature, naming the story and the criterion; a story with its own review keeps its own.
