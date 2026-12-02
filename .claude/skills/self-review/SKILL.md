---
name: self-review
description: How the implementer of a story checks its own change before handing it over, at a depth that fits the size of the change - every acceptance criterion shown by a test, the diff read for scope and correctness, the checks run. Bound to the implementer seat; the independent check is the feature review.
user-invocable: false
---

# Self-review

You built the change and wrote its tests. Before you hand it over, check it the way a reviewer would, at a depth that fits its size. This is the builder's check, not an independent one: the feature review reads what you record here and checks it against the code.

## Size the review to the change

- **Small** (a few files, under about 100 changed lines): read the whole diff once, then do the checks below.
- **Medium**: read the diff file by file; for every changed function, read its callers and its tests.
- **Large or cross-cutting** (a shared type, a contract, a schema, many callers): also search for every other use of what you changed and confirm each still holds.

## The checks

1. **Every acceptance criterion has a test that shows it.** Name the test for each criterion. A criterion you could not test is not done: say so and why.
2. **The tests can fail.** For each new test, name the input that would make it fail without your change. A test that would pass on the old code proves nothing.
3. **The diff is the story and nothing else.** No unrelated edits, no leftover debugging, no commented-out code, no file outside the scope you were given.
4. **Errors and edges.** Each new failure path is handled or reported, inputs at the edges (empty, absent, the limit) behave as the criterion says, and nothing is silently swallowed.
5. **It reads like the code around it.** Names, structure and error handling follow the local patterns; project terms are the glossary's.
6. **The checks pass.** The verify command you were given is green at your final commit, with no new warnings.
7. **Docs move with behaviour.** A document that states the behaviour you changed is updated in the same change, or named as owed.

## Stop and report instead of finishing

- A criterion cannot be met as written, or meeting it needs a change outside your scope.
- The plan's approach turned out wrong and you took another one.
- You are not sure the change is correct and cannot settle it with a test.

Record each as your note's guidance asks (a deviation, or scope not done, with the reason). Never mark a criterion met to finish.

## What to record

Record the result in the note your seat fills, in the shape its guidance gives: the test for each criterion, what the review covered at which depth, and anything not done. Keep it to what a reviewer needs to check you; the diff already shows what changed.
