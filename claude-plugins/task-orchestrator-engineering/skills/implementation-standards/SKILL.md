---
name: implementation-standards
description: "Standards for building a code change. Use when writing new production code or changing existing code (a feature, a bug fix, a refactoring, a change to shared code), and before reporting the change as done."
user-invocable: false
---

# Implementation Standards

## When it applies

These standards apply whenever you write new production code or change existing production code:
a feature, a bug fix, a refactoring, or a change to shared code that other code calls. They
describe how the change is built, not what it must do; the requirement says what it must do.

Where the project has its own written standards or conventions, they take precedence over this
skill wherever the two differ.

## Method

Work through these steps in order. Each step is short here; its reference file holds the detail.

1. **Orient and search for what exists.** Before writing anything, search the code for what already
   does the job, by the nouns of what the code does, in shared modules and in the code's
   neighbours. Detail: [reuse and local patterns](references/reuse-and-local-patterns.md).
2. **Fit local patterns.** Match the naming, layout, error style, logging style, test style and
   dependency choices of the code around the change. Detail:
   [reuse and local patterns](references/reuse-and-local-patterns.md).
3. **Test the behaviour.** New behaviour gets tests of its criteria, its failure paths and its edges,
   in any order with the code, each with an expected result taken from the requirement. A bug fix,
   the fix of a review finding included, gets its test first: when that test is yours to write,
   write it from the reproduction, see it fail on the unfixed code, then fix and see it pass.
   Detail: [verification](references/verification.md). Fix only a cause you have shown:
   [finding the cause](references/finding-the-cause.md).

   Never break working code, in place or in a copy, to watch a test fail. Each break costs a test
   run and shows only that the test follows the code, not that the code follows the requirement.
   Judge a test by reading it: name the wrong behaviour it would catch.

   A random or repeated test runs a small fixed number of seeded cases, so the normal test run stays
   quick, and compares with a calculation written from the requirement, not with the code's own.
   Run it longer only when the task gives a size, and then once.
4. **Make the smallest change that meets the requirement.** Change only what the requirement
   needs: no unrelated cleanup, no speculative abstraction, no dead code, and no silent departure
   from the agreed design. Detail: [minimal change](references/minimal-change.md).
5. **Handle errors.** Expected failures are handled or returned with context, programming errors
   fail fast, nothing is swallowed, and each failure is logged once. Detail:
   [error handling](references/error-handling.md).
6. **Restructure safely.** When the change needs restructuring, pin current behaviour first and
   keep mechanical and semantic changes in separate steps. Detail:
   [refactoring](references/refactoring.md).
7. **Check state and resources.** Make the change safe when calls overlap, repeat or fail half
   way, release every resource on every path, and keep growth bounded. Detail:
   [state and resources](references/state-and-resources.md).
8. **Update what describes the change.** When the change alters behaviour that a document, a
   comment or an example describes, update it in the same change, or say in the change's report
   that it was not done and why. Detail: [documentation](references/documentation.md). When the
   change writes, reworks or cuts a document, follow `task-orchestrator-engineering:writing-documentation`
   for what the document holds and what it leaves to the code.
9. **Verify and report.** Verify your own change before calling it done, and say what you ran,
   what it showed, and what you did not run and why. Detail:
   [verification](references/verification.md).

## Code built to answer a question

Some code is written to find something out: a probe, a spike, an experiment. It is not yet the
change. Keep only the commits that meet these standards and the agreed plan, and drop the rest. The
change's report says which commits were probes and which of them were kept. How dropped code leaves
the branch is the project's rule.
