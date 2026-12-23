---
name: self-review
description: "A checklist for a builder's own change, for a project that wants a written self-review. Load only when your assignment, the seat's skill list, a project rule or the user names it; finishing a change does not call for it by itself."
user-invocable: false
---

# Self-Review

## Stance

You built the change and wrote its tests. Before you hand it over, check it the way a reviewer
would, at a depth that fits its size. An author tends to explain its own work rather than test it,
so read the diff as someone looking for what is wrong with it.

This is the builder's check, not an independent one. Record it as such, in the record your own work
fills, never in a review record. A later independent review may read your record and judge it, so
write each claim so someone else can verify it.

## Size the review to the change

- **Small** (a few files, around a hundred changed lines or fewer): read the whole diff once, then
  do the checks below.
- **Medium**: read the diff file by file; for every changed function, read its callers and its
  tests.
- **Large or cross-cutting** (a shared type, a contract, a data format, many callers): also search
  for every other use of what you changed and confirm each still holds.

A depth smaller than the change is the first thing a later reviewer will question.

## The checks

1. **Every acceptance criterion has a test that shows it.** Name the test for each criterion, and
   check that it exercises the behaviour the criterion states, not a neighbouring one. A criterion
   you could not test is not done: say so and why.
2. **Each test would catch wrong behaviour.** For each new test, name the wrong behaviour it would
   catch, and strengthen one you can name none for. Judge this by reading: do not break working
   code, in place or in a copy, to see a test fail. A bug fix's test has its failing run from before
   the fix.
3. **The diff is the scope and nothing else.** No unrelated edits, no leftover debugging, no
   commented-out code, no file outside the scope you were given. Simplify what is left: take out
   what the requirement turned out not to need, even where it works. A problem you noticed nearby
   goes in your record, not in the diff.
4. **Errors and edges.** Each new failure path is handled or reported with context, inputs at the
   edges (empty, absent, at the limit, repeated) behave as the criteria say, and nothing is
   silently swallowed.
5. **It reads like the code around it.** Names, structure, error handling and test style follow
   the local patterns, and domain words are the project's own.
6. **The checks pass.** The verify command you were given is green at your final commit, with no
   new warnings.
7. **Documents move with behaviour.** A document that states the behaviour you changed is updated
   in the same change, or named as owed.
8. **The edited file agrees with itself.** When the change adds or changes a general rule, a numbered
   step or a cross-reference in a prose file, re-read the whole file and fix each section that now
   contradicts it and each reference it left stale.

These checks look back at a change built to `task-orchestrator-engineering:implementation-standards`; that
skill holds the method, this one checks its result.

## Stop and report instead of finishing

- A criterion cannot be met as written, or meeting it needs a change outside your scope.
- The planned approach turned out wrong and you took another one.
- You are not sure the change is correct and cannot settle it with a test.

Record each one as a deviation or as scope not done, with the reason. Never mark a criterion met
to finish.

## What to record

Where the project or your task gives the record a shape, use it. Its content:

- for each criterion, the test that shows it, or `not tested` with the reason;
- the depth you reviewed at and what that covered;
- the verify command and the commit it was green at;
- anything not done, anything that departs from the plan, and problems you noticed nearby.

Keep it to what a reviewer needs to check you: the diff already shows what changed.
