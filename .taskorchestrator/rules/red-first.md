# red-first

A bug fix is test-driven, by its implementer, in the item's own worktree: the regression test is
written and seen failing against the unfixed code, then the fix makes it pass. No scratch worktree,
no revert, no mutation run. This rule is the single statement of the red-proof policy; every other
item gets no red-proof.

**Planner.** Write the item's red-proof shape as exactly `red-first` on a bug fix and
`skip: <category>` on any other item, with no other wording. `run-profile.json` lists both as
shapes that leave the orchestrator nothing to run; any other text asks it for a red-proof turn.

1. **Test first.** Before any production edit, write the regression test from the `diagnosis`
   reproduction, in the existing test file the `diagnosis` names (a run gives the implementer only
   the test files its planner names as existing-test edits; a new test file needs a test-author
   seat, so the `diagnosis` says when no test file fits and the item goes to the user before work
   starts). Test through a surface that exists today: a bug is visible through existing behaviour. When the fix must add a
   declaration the test needs, add it first as a stub that keeps the current (buggy) behaviour.
2. **See it red.** Run the test scoped to its own test classes against the unfixed code. It must
   fail on the behaviour it asserts; a compile or setup failure is not red. A test that passes
   here does not reproduce the bug: fix the test or revisit the diagnosis, never the assertion's
   strength.
3. **Commit the red test alone**, with any stub from point 1 and no fix, so the history shows the
   test before the fix.
4. **Fix, then see it green.** Implement the fix and run the same scoped tests plus the changed
   packages' test classes. Never weaken, skip or wrap the regression test to make it pass.
5. **Record** in `implementation-notes` one line:
   `Red-first: <test sha> red (<failing assertion>) -> <fix sha> green`. A waiver, when a failing
   reproduction is impractical, is the same line with `waived: <reason>` in place of the shas.
6. **Review** checks from the commit history that the test commit precedes the fix commit and
   touches only the named test file and any stub, and reads the `Red-first:` line. It runs no
   gradle; a result it doubts is a finding, not a re-run.
