# unowned-writes

`step` asks for this judgement (a `decide` action with `decideKind` `unowned-writes`) once, in Step 1 after verify, for every item whose only verify findings read `<seat> wrote unowned <file>`: a committed file that no planning note of the item names. An item with any other finding is not asked; it stops on verify as before. `inputs.items` holds one `{short, worktree, files, findings}` per item.

## Judge each item's unowned files

Read the item's planning notes (`task-scope`, `diagnosis`, `specification`, or the notes its schema names for them) and each file's change in the item's worktree. Judge `declared` only when a planning note names the file, or the change that needs it, and quote that text in the `reason`. A file the notes do not account for, or one that only seems reasonable, is `undeclared`: the item stops on verify with its first finding, as it did before this judgement existed.

A `declared` item continues: it is advanced and reviewed. `step` writes the judgement to the item's closure record `Deviations:` line, `wrote <files> outside its declared files: <reason>`, after any deviation the closure-lines judgement names. Where a seat owns the closure record, `step` cannot write that line and names the gap in the closed report's needs instead.

## Output

Answer with `outputSchema`: `{items: [{short, verdict, reason}]}`, one row for each item of `inputs.items`, each once and no other. `verdict` is `declared` or `undeclared`; a `declared` row needs a `reason` that quotes the note.
