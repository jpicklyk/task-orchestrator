# dispositions

`step` asks for this judgement (a `decide` action with `decideKind` `dispositions`) once for each item whose review passed (with or without observations), and for the wave parent's feature review. `inputs` holds `short`, `findings` (every finding id), `blocking` (the blocking ids) and, for an item, `fixed` (the observations a fix seat fixed).

## Dispositions at child close

**Dispositions at child close.** When a child's review returns Pass or Pass with observations,
its finding-dispositions note (legacy default key `orchestrator-confirmation`) settles every
non-blocking finding id, with the line and count forms of rule `grammar.finding-dispositions`
(fetch it with `config` `rules` when the dispatch did not give it). Nothing is left for the feature
review to carry.

## Dispose every finding

**Dispose every finding.** In the parent's finding-dispositions note, settle every finding in the
forms of `grammar.finding-dispositions`. Create a follow-up item yourself before its line is
written (`/task-orchestrator:create-item`); it is the orchestrator's own step, never a request to
the director or the user.

## Output

Answer with `outputSchema`: `{lines, count}`. Each line is `<id>: fixed <sha|PR>`, `<id>: follow-up <item-id>` or `<id>: accepted: <reason>`; every id of `inputs.findings` appears once, a blocking id only as `fixed`; `count` is `N of N disposed` with N the number of lines.
