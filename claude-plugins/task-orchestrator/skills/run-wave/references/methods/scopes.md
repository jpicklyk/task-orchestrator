# scopes

`step` asks for this judgement (a `decide` action with `decideKind` `scopes`) when the snapshot helper's summary lists ids under `needs.scopes`. `inputs` holds `ids` (the candidates whose files the plan must compare) and `snapshot` (the snapshot written so far). With another run open on the root the list also holds every candidate and every member of that run.

## Project each item's scope

For each id, read its planner queue note (`notes_read` `get` of the item's `task-scope`, `specification` or `diagnosis`) and its summary (`items_read` `get`). From them:

- `files` is every repo path the note or the summary names as a file to edit, `Shared file, lock-serialized:` lines included. A file the note only reads, cites or names as context is not one.
- `dependsOn` is the ids on the note's `Depends on <id>:` lines; leave it out when there are none.

Copy paths as the note writes them; do not resolve, guess or add paths the note does not name. An item whose note names no file gets `files: []`.

## Output

Answer with `outputSchema`: `{scopes: {<id>: {files, dependsOn?}}}`, one entry for each id in `inputs.ids`, each once and no other. `step` writes it to `scopes.json` in the pre folder and runs the snapshot again with it.
