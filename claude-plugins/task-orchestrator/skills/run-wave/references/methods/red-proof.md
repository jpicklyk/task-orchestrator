# red-proof

`step` asks for this judgement (a `decide` action with `decideKind` `red-proof`) after verify, once per run, for the items whose `verify` budget has work for you: `items[].redProof.commands` is non-empty, or `items[].redProof.orchestratorTurn` is true. It asks again for an item after a ruling-needed fix cycle unless that item's shape matches the project's list below. `inputs` holds `baseSha` and `items`, one `{short, worktree, shape, commands}` row per item, plus `knownRed` on the ask after verify; the ask after a fix cycle has no `knownRed` and empty `commands`.

## Shapes that need no orchestrator turn

`orchestratorTurn` is false when the item has no shape, and when the shape matches an entry of the project's `run-profile.json` -> `redProofShapesWithoutOrchestrator`: the trimmed shape equals the entry, or starts with the entry followed by a colon (an entry `name` matches `name` and `name: anything`). List there the shapes for which the project's process leaves you nothing to run. With no list, every non-empty shape takes a turn.

The planner's shape is free text, so the match works only when the planner writes a listed shape in that form: exactly `<entry>`, or `<entry>: <detail>`. A project that lists shapes must say so to its planner in its own rules; any other wording takes a turn. `verify` keeps the planner's shape string in `items[].redProof.shape` either way.

## Red-proofs themselves are run by you, the orchestrator

**Red-proofs themselves are run by you, the orchestrator**, not the helper — `verify` only
returns the budget (`items[].redProof.shape` and `orchestratorTurn`, plus `items[].redProof.commands` for whichever
of the project's `run-profile.json` -> `verify[]` entries name the `orchestrator` seat and apply to the item).

## The red-proof policy

**The red-proof policy is a targeted budget, not one proof per scenario, and it runs in two
places.** The full policy is in the rules the item's stages list (`plan.json`
`args.items[].stages[].rules`, fetched with `config` `op` `rules`); with none listed, run what
`items[].redProof.shape` names. What you run HERE, per item, before the item advances
or merges, is the per-item part of that policy. Record per item in the Review scoping slot:
proofs run, gaps found, approximate minutes. Reviewers read these results and do not re-run
them, except to verify one they doubt, and then scoped to the owned tests (the `verify[]` entry
carrying `ownedTestsPattern`), never as the whole suite.

## `appliesTo` and `knownRed`

**`appliesTo` and `knownRed`.** `verify` keeps an `orchestrator`-seat entry with `appliesTo` in an item's
`redProof.commands` only when a file of that item's `[<short>]`-tagged commits matches one of its patterns; an
entry without `appliesTo` applies to every item. A run where no item keeps a command and no shape takes a turn
asks no red-proof judgement. Entries that reach you still carry their `appliesTo`. The verify output's top-level `knownRed` lists tests already known red (each with `expires` or
`tracking`): report them once, do not triage them as regressions. A failure the seat recorded in its work note as unrelated to its change does not make `ok` false either: list it in `gaps`, for the review to judge.

## Applying a mutation or a narrowest revert in the scratch copy

**Applying a mutation or a narrowest revert in the scratch copy** is a text edit you must be able
to trust, so never do it with a shell one-liner (`sed -i`, `node -e`, a heredoc-built script):
those lose backslashes in the Bash tool and miss anchors in a CRLF checkout, and a missed anchor
leaves the file unchanged, so the red-proof is wasted or falsely green. Write the edit spec or script with
the Write tool into the scratchpad, normalize line endings before matching, require each anchor
to match exactly once, dry-run first, and confirm the diff in the scratch copy before building.
When the project ships an anchored-patch helper, use it instead of a
hand-written script.

## Output

Answer with `outputSchema`: `{items: [{short, ok, proofs, gaps, minutes, verified?}]}`, one row for each item in `inputs.items`, each `short` once and no other. `ok` is false when a proof failed or the budget was not met; `verified` is `{command, sha, green}` when a command was run. A bad answer is asked once more, then the item stops.
