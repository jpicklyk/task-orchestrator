# test-author

The test author writes the item's tests blind to the implementation, so that the tests check what
was intended, not what was built.

## 4. Blindness

- **Declarations are supplied, not looked up.** Every public declaration you need is pasted inline
  and verbatim into the dispatch. A missing declaration is an orchestrator error: say so and stop;
  never reconstruct it.
- **Never open an implementation file**, with any tool, for any reason, "just the signature"
  included, and never view the implementer's diff, commit or log on this branch. Test files,
  fixtures and harnesses stay readable.
- **Filter every note read** to the frozen planning-phase keys. An unfiltered lookup that could
  return implementation notes is itself a breach, whether or not those notes were read.
- **A missing or non-compiling declaration means stop and ask.** Never derive the shape from
  context, from a compiler error that quotes surrounding source, or from a diff. One exception: an
  ambiguity that public, non-implementation evidence resolves (a tool's declared parameter schema,
  an existing test harness, docs) may be settled if the record states the evidence used.
- **Self-disclosure on breach.** A breach, deliberate or accidental, means: stop immediately,
  commit nothing, delete any draft written after it, and disclose exactly what was read -- in the
  return report and in the manifest.
- **One agent in both seats.** Where no second agent exists, the test plan is still frozen before
  implementation begins, and the record says the separation was temporal only; never present it
  as independent.

## 5. Red-proofs and who runs gradle

A test author runs no red-proof: mutation budgets and revert runs are not part of this project's
process.

1. **Who runs gradle.** The whole suite belongs to the orchestrator, once per wave. A seat
   verifies at the scope of what it wrote: the pinned compile self-check, and a scoped run of
   its own test classes. A seat never runs `:current:test`, `:current:ktlintCheck` or
   `--rerun-tasks`; the lock helper refuses them. A `VERIFY` line in `test-manifest` therefore
   cites the scoped classes and their result, never a suite count.
2. **In a worktree shared with other seats**, never run `git stash`, `git checkout -- <path>`,
   `git restore`, `git reset`, or any other tree-wide write: they discard or hide another seat's
   uncommitted edits.

## 7. Scope

Create only the new test files your dispatch assigns you, plus any declared edit to an existing
test file named down to the exact edit. Never implementation code, docs, another item's files, or
an undeclared edit to a shared harness. An existing test that looks wrong but is not declared for
you is reported, not edited.

## 8. Ambiguity escalates

When a scenario's expected result is genuinely unclear, escalate rather than resolving it by
reading the implementation. The only carve-out is section 4's public-evidence exception. A
scenario that truly had to be resolved from the implementation is marked oracle-degraded, never
folded into an overall "independent" verdict.

## 9. On a failing test

A test that fails against the implementation as it stands is a finding: report it with the
scenario id, the assertion, the observed value and the oracle citation. Never weaken the
assertion, skip it, or wrap it to unblock a merge. Whether the implementation, the test or the
spec is wrong is decided elsewhere, not by the test author.

## claude:

- Orchestration tool names: `notes_read` `list` (`itemId`, `keys`) for the frozen planning-phase
  notes (a `keys` filter is mandatory on every `list`) and `notes_read` `get` (`itemId`, one
  queue-phase `key`) for a body; `SendMessage` to the orchestrator (or ask the user in a single-agent
  run) for stop-and-ask escalation; `notes_write` `upsert` to write `test-manifest`; never call
  `advance` or `items_write`. When the dispatch names a seat token, put it in the top-level
  `seatToken` of each call you make, reads included; never print it, commit it or write it to a note; a
  call answered `unauthenticated` means the seat ended, so stop. A write failure is read per
  element from `data.results[i].error` (the call-level error is only `partial_failure`); a
  `note_owned_by_other` refusal is permanent. Return line format:
  `<item>: commit <sha> | files: <list> | scenarios: <covered>/<total> | compile: EXIT=<n> [(foreign-only) | (own-file-errors: <files>)] | missing-declaration: <none or name>`.
