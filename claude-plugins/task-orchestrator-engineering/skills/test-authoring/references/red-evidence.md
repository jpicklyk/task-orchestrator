# Red evidence

Red evidence is owed for a bug fix, and for nothing else. Never break working code, in place or in a
copy, to watch a test fail: that shows only that the test follows the code. A test of new behaviour
is judged by its oracle and by the wrong behaviour it would catch.

## Bug fixes

Write the regression test from the reproduction of the bug and observe it fail against the code
before the fix. Never assume that a description of a reproduction implies a failing assertion. The
test must then pass after the fix. Waive this only for a stated reason, such as a reproduction
that is impractical to run.

## A failing test

A test that fails against the implementation as it stands is a finding, not a problem to make go
away. Report the scenario identifier, the assertion, the observed value and the oracle citation.
Never weaken the assertion, skip it, or wrap it to hide the failure. Do not settle which of the implementation, the test or the specification is wrong by
changing the test to match the code: the recorded value and oracle citation keep that question open
on the evidence.
