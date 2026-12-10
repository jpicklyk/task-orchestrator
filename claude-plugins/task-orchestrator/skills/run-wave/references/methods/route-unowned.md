# route-unowned

`step` asks for this judgement (a `decide` action with `decideKind` `route-unowned`) once, before any reviewer is dispatched, when verify reported `<short> docs sweep unowned <file>` warnings. `inputs` holds `files` (the distinct unowned files) and `hits` (`{short, file}` rows).

## Route every unowned docs hit

Before any reviewer is dispatched or handed off, route every unowned docs hit: each
`<short> docs sweep unowned <file>` warning from Step 1 (the `unowned` file names also stay in a safe
result's `sweep`) gets an owner, either a sibling item's amendment (`reseat --cause carry-in`) or a
follow-up item created first, and the orchestrator's disposition for it names that owner. A hit with
no owner is not left for the reviewer to find.

Create a `follow-up:` item yourself (`/task-orchestrator:create-item`) before the answer names it; creating one is the orchestrator's own step and is never asked of the director or the user. An `amendment:` route is applied by `step` itself when its target is in review with a planner and an implementer stage (it writes the carry-in note and reseats `planner-a<n>` with `--carry-in`, then `implementer-a<n>`); otherwise it is carried out by hand through "Late carry-ins and orchestrator-originated fixes" in `post-run.md` Step 5. A route to a target that stopped while `step` applied it takes a new owner or its hit stops; it is not a late carry-in.

## Output

Answer with `outputSchema`: `{routes: [{file, owner}]}`, one route for each file in `inputs.files`, each file once and no other. `owner` is `amendment:<8 hex>` (the sibling item's short id) or `follow-up:<item-id>`.
