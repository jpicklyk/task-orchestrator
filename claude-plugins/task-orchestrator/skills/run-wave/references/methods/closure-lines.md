# closure-lines

`step` asks for this judgement (a `decide` action with `decideKind` `closure-lines`) once, after verify and the notes audit, for the items whose schema declares a `session-tracking` note the orchestrator writes. `inputs` holds `items` (one `{short, status, reason, verifyFindings, auditMissing}` row each) and `warnings` (the verify warnings of the run).

## Deviations, Friction and Observations

Judge these lines of the item's closure record (the note of purpose closure-record, legacy default
key `session-tracking`); rule `grammar.closure-record` gives every line's form
(fetch it with `config` `rules` when the dispatch did not give it):

- `Deviations:` what differed from the plan, and why. When the item's schema has a review phase (a review-role note, or a review trait such as `needs-docs-accuracy-review`), label it "Deviations (before review)".
- `Friction:` tool errors, round-trips and workarounds; a server or plugin defect takes the grammar's defect form. The item's `Friction:` keeps only what is specific to that item: its declarations-scan hit count from Method B step 4, its own `verify`/notes-audit failure, a write refused on that item.
- `Observations:` a process signal worth a trend.

## Run-level friction

Run-level friction (any `SKILL.md` Step 0 fallback F0-F6, Method B degradations, no git remote, a missing seat, CRLF, a refusal that hit every item) is returned once as `runFriction`, never on an item.

## Output

Answer with `outputSchema`: `{items: [{short, deviations, friction, observations?}], runFriction}`, one row for each item in `inputs.items`, each `short` once and no other; `runFriction` is a string.
