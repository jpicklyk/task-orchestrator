# snapshot-by-hand

`step` asks for this judgement (a `decide` action with `decideKind` `snapshot-by-hand`) when the snapshot helper cannot run (exit 2, for example no REST API URL resolves) or the request names no target. `inputs` holds `out` (the file to write), `rootId`, `target` (`{ancestorId}`, `{itemIds}` or `{}`), `contract` and `reference` (the field reference, `references/snapshot.md`).

## Assemble the snapshot

Make the snapshot calls the helper would make, then write `run-wave/snapshot-v1` to `inputs.out`:

- `items_read` `next` for the ready candidates and `role: "work"` resume candidates, plus every non-terminal item in the target scope that `items_read` `blocked` reports as blocked only by other candidates (add these with `source: "ready"`; `next` does not return them, and without them the planner defers them as `not projected`).
- `items_read` `blocked`, `items_read` `overview`, and `items_read` `schema` per candidate (copy each note's integer `maxLength`: without it the plan has no `noteLimits`).
- `config` `rules` for the root (its keys are `rulesServed`), `items_read` `context` per distinct parent, and `notes_read` `list` with `keys` for work-role candidates.
- When the schema answers' `features` list `runSteps`: `config` `effective` for the root; copy its `runSteps` member to `runSteps`, and leave the field out when the answer has none.
- For each pair of candidates under one parent that an unsatisfied `blocked` dependency edge joins: each item's planner queue note and summary, projected into `scopes` by the rule in `scopes.md`.
- Per candidate, `notes_read` `list` with no `keys` filter, following `page.next` until it is absent, to find `carry-in-*` keys. When any exist, `dispositions` is the body of the item's carry-in record note (the note marked `purpose: carry-in-dispositions`, else `carry-in-dispositions`), else the `## Carry-in dispositions` section of the planner queue note, else null; projected into `carryIns`.
- `git rev-parse --show-toplevel`, `git fetch origin`, `git rev-parse origin/HEAD` (when it does not resolve, `origin/main`, else `origin/master`) and `git worktree list --porcelain`.
- `runs_read` `list` with `status` `open` and `paused`, plus `runs_read` `frontier` per run, projected into `otherRuns`.

Projected fields only: no note bodies and no guidance text, except `scopes` and `carryIns` (the dispositions body is the one place a note body enters). A personal root is the `rootId`, never the snapshot's `ancestorId`.

## Output

Answer with `outputSchema`: `{out}`, the path you wrote, equal to `inputs.out`. `step` then reads the file and checks it against snapshot-v1; a file that fails is asked again once with the reasons.
