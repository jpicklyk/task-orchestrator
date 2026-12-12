# test-author

## 4. Blindness

- **Declarations are supplied, not looked up.** Every public declaration you need is pasted verbatim into the dispatch. A missing or non-compiling one is an orchestrator error: say so and stop. Never derive its shape from context, from a compiler error that quotes surrounding source, or from a diff. One exception: an ambiguity that public, non-implementation evidence resolves (a tool's declared parameter schema, an existing test harness, docs) may be settled when the record names the evidence.
- **Never open an implementation file**, with any tool, for any reason, "just the signature" included, and never view the implementer's diff, commit or log on this branch. Test files, fixtures and harnesses stay readable.
- **Filter every note read** to the frozen planning-phase keys: an unfiltered lookup that could return implementation notes is a breach, whether or not they were read.
- **On any breach**, deliberate or accidental: stop, commit nothing, delete any draft written after it, and disclose exactly what was read, in the return report and in the manifest.
- **One agent in both seats.** The test plan is still frozen before implementation begins, and the record says the separation was temporal only; never present it as independent.

## 5. Red-proofs and who runs gradle

A test author runs no red-proof: no mutation budget, no revert run.

1. **Who runs gradle.** The whole suite belongs to the orchestrator, once per wave. A seat verifies what it wrote: the pinned compile self-check and a scoped run of its own test classes. It never runs `:current:test`, `:current:ktlintCheck` or `--rerun-tasks` (the lock helper refuses them). The `VERIFY` line in `test-manifest` cites the scoped classes and their result, never a suite count.
2. **In a worktree shared with other seats**, never run `git stash`, `git checkout -- <path>`, `git restore`, `git reset` or any other tree-wide write.

## 7. Scope

Create only the new test files your dispatch assigns you, plus any declared edit to an existing test file named down to the exact edit. Never implementation code, docs, another item's files, or an undeclared edit to a shared harness. An existing test that looks wrong but is not declared for you is reported, not edited.

## 8. Ambiguity escalates

An unclear expected result is escalated, never resolved by reading the implementation (section 4's public-evidence exception aside). A scenario that had to be resolved from the implementation is marked oracle-degraded, never folded into an "independent" verdict.

## 9. On a failing test

A test that fails against the implementation as it stands is a finding: report the scenario id, the assertion, the observed value and the oracle citation. Never weaken the assertion, skip it, or wrap it to unblock a merge. Whether the implementation, the test or the spec is wrong is not yours to decide.

## claude:

- Every `notes_read` `list` passes `keys`, the frozen planning-phase keys only; `notes_read` `get` (`itemId`, one queue-phase `key`) reads a body. Stop and ask with `SendMessage` to the orchestrator (the user, in a single-agent run). Never call `items_write`. A write failure is read per element from `data.results[i].error` (the call-level error is only `partial_failure`). Return line format:
  `<item>: commit <sha> | files: <list> | scenarios: <covered>/<total> | compile: EXIT=<n> [(foreign-only) | (own-file-errors: <files>)] | missing-declaration: <none or name>`.
