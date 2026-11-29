# dispositions

`step` asks for this judgement (a `decide` action with `decideKind` `dispositions`) once for each item whose review passed (with or without observations), and for the wave parent's feature review. `inputs` holds `short`, `findings` (every finding id), `blocking` (the blocking ids) and, for an item, `fixed` (the observations a fix seat fixed).

## Dispositions at child close

**Dispositions at child close.** When a child's review returns Pass or Pass with observations,
write the child's `orchestrator-confirmation` before advancing it, under the run token while the run is open
(it is an orchestrator note, owned by the reserved `orchestrator` owner, so a token-less write in an open run is refused `note_owned_by_other`): one line per non-blocking
finding id (`O#` from a review-checklist, `N#` from a docs-accuracy or similar review) as
`fixed <sha>`, `follow-up <item-id>` (the item created first) or `accepted: <reason>`, ending
`N of N disposed`. Nothing is left for the parent review to carry.

## Dispose every finding

3. **Dispose every finding.** In the parent's `orchestrator-confirmation` (role review, written by
   you with `notes_write` `upsert`), one line per finding:
   `<id>: fixed <sha|PR> | follow-up <item-id> | accepted: <reason>`, ending with
   `<N> of <N> disposed`. A follow-up item must exist before its line is written
   (`/task-orchestrator:create-item`).

## Output

Answer with `outputSchema`: `{lines, count}`. Each line is `<id>: fixed <sha|PR>`, `<id>: follow-up <item-id>` or `<id>: accepted: <reason>`; every id of `inputs.findings` appears once, a blocking id only as `fixed`; `count` is `N of N disposed` with N the number of lines.
