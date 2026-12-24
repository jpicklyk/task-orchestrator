---
name: decomposing-work
description: "How big one pull request of a code change should be. Use when dividing a code change into stories, when a proposed story looks too big or too small, or when asked whether code work should ship as one pull request or several."
user-invocable: false
---

# Decomposing work

This skill is about code: how big each story of a change is, and in what order the stories reach the main line. Where the project sets its own rules for pull requests or item limits, they take precedence over everything below.

## One story, one pull request

A story is one implementer's unit, and it ships as its own pull request: one branch, one set of acceptance criteria, one review, one merge. A feature whose work is one result has no story and ships as one pull request; a feature with several stories has none of its own.

So the question "one pull request or several?" is the question "one result, or several stories?". Changes that must reach the main line together are never divided. That changes could land separately is not by itself a reason to divide them: every story pays again for its own branch, review and CI run, and for a builder that has to read the project from the start.

Start with no story and divide only for a reason below. A part that cannot start until another part is built is the rest of the same work, not a second story, and this holds for a whole new application, screens and reports included, because its parts serve one purpose: the builder that keeps the whole in view works faster and misreads less than one that joins half way. So test every edge between two stories before you record it: merge the two unless one of the two reasons under Order divides them. Each pull request leaves the main line building, its tests passing, and nothing half-usable exposed.

## How big a story is

Where one part needs what another produces, they are one story, whatever they serve, however they are tested and however risky they are; only the two reasons under Order divide them.

**Make two stories of parts that need nothing from each other when**
- the changes serve different purposes, so judging one tells a reviewer nothing about the other;
- the files that need judgement are more than one context can hold (when the project sets a file limit for one implementer's unit, use it; this skill adds no number);
- a reviewer could not give the whole one verdict;
- one change is risky enough to need its own check, or to be reverted without the rest;
- a mechanical diff is large enough to bury a behaviour change for the reader of the pull request.

**Do not divide when**
- one part cannot be green on the main line without the other;
- they are several small changes to one area, such as fixes to one screen or module, that one reviewer can judge together;
- the fixed cost of a story (planning, records, review, tests, a CI run) exceeds the work, and a related story can take it in;
- two parts would be built at once in the same files and neither can simply wait for the other.

Size by judgement, not volume. A scripted move across many files is one story; a semantic change across a few files may be two. Being listed together, or found at the same time, does not make changes related.

Where you do divide, each story leaves something working end to end; a layer (storage, logic, interface) is not a story.

## Order

A story waits for another only for one of two reasons: the other's state has to be released and observed first (a data migration), or the other's result decides the rest of the plan (a measurement, a spike). Any other part that needs what another produces is the rest of the same story. A story that waits starts from a main line that already holds the one it waited for. Preferring an order is not a reason.
