# late-carry-ins

`step` asks for this judgement (a `decide` action with `decideKind` `late-carry-ins`) after the plan, before Checkpoint 1, when the plan's `meta.lateCarryIns` lists entries: a `carry-in-*` key on an item with no planner stage and no disposition line. `inputs.items` holds one `{itemId, short, key}` per entry.

## Dispose each late carry-in

Read each carry-in note (`notes_read` `get`, the item and the key). A carry-in note is a requirement, not a hand-off dump: its source (an item and finding id, or a red-proof survivor), what the receiving item must do, how it is verified and the acceptance criterion it should become. Decide one disposition for it:

- `in scope (AC n)`: the item's own queue notes already cover it, under acceptance criterion n;
- `deferred to <item-id>`: another item takes it (the item exists);
- `rejected because <reason>`: it does not apply, with the reason.

`step` upserts the lines of each item, token-less, into that item's late carry-in record (`lateCarryInRecord` in the plan: the carry-in record note the orchestrator owns, else `orchestrator-carry-in-dispositions`; the orchestrator's own note, never a planner-seat note) before launch; the implementer prompt names the key and requires it to be read.

## Output

Answer with `outputSchema`: `{lines: [{itemId, key, line}]}`, one line for each entry of `inputs.items`, each once and no other. `line` is `<key>: in scope (AC n)`, `<key>: deferred to <item-id>` or `<key>: rejected because <reason>`.
