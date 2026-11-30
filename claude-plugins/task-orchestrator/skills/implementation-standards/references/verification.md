# Verification

Verify your own change before calling it done, and say what you ran, what it showed, and what you
did not run and why.

## A bug fix's regression test

When the regression test for a bug fix is yours to write, write it before the fix:

- Write it from the bug's reproduction, through behaviour the code has today. When the fix needs a
  new declaration the test calls, add it first as a stub that keeps the current behaviour.
- Run it against the unfixed code. It must fail on the assertion that states the bug; a compile or
  setup failure is not that. A test that passes here does not reproduce the bug: fix the test or
  the diagnosis, never weaken the assertion.
- Keep the failing test, and any stub, apart from the fix, so the history shows the test first.
- Fix the code and run the same test again: it must pass, unweakened.
- Report both runs. When a failing reproduction is impractical, say why instead.

## What to run

- Build the code, run the tests that cover what changed, and run the project's own lint, format
  and static checks.
- Start narrow (the tests closest to the change) for a fast answer, then run the broader suite the
  project expects before calling the change done.
- Read the full output of every check, not only its last line: a summary can hide a skipped test,
  a warning that matters, or a failure in a part you did not expect to touch. Report what the full
  output showed beyond the summary, or that it showed nothing more.

## When something fails

- Fix the cause of a failure. Never skip, delete or loosen a test to make it pass.
- A failure that existed before your change, or that comes from code your change does not touch,
  is reported as such with its evidence (the same failure without your change, or the unrelated
  code it points to). It is not silently ignored and not silently fixed inside this change.

## Beyond the tests

- Exercise the behaviour the tests cannot reach (a user-visible flow, an integration with a real
  dependency, an error path that is hard to trigger in a test), and say how you exercised it.

## Reporting

- Say what ran and what it showed, and what did not run and why.
- Never claim a check that did not run, and never report a result from an earlier revision as if
  it were for the final one.

## Signs it was followed

- The change's report names each check that ran and its result, for the final revision.
- The report lists any check that did not run, with the reason.
- For each check, the report names any skipped test or warning its full output showed, or says
  there was none.
- No test is skipped, deleted or loosened in the diff to make a failure pass.
- On a bug fix with a test you wrote, the test's commit comes before the fix's, and the report
  names the failing assertion before the fix and the passing run after it, or why there is none.
- Any pre-existing or unrelated failure is reported as such with its evidence.
- Behaviour the tests cannot reach is described as exercised, or as not exercised with the reason.
