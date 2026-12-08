# project-step

`step` asks for this judgement (a `decide` action with `decideKind` `project-step`) for a project's review hand-off (`inputs.step`, `inputs.skill`, `inputs.items`, under `meta.review.mode` `handoff`) and for each declared post-run, accept or post-merge step (`inputs.step`, `inputs.when`, `inputs.skill`, `inputs.rule`, the path of the file that holds the fetched rule answer, and `inputs.command`; `inputs.skill` or `inputs.rule` is null when the step does not name it).

## Under `meta.review.mode` `handoff`

**Under `meta.review.mode` `handoff`**, keep the run open through the review
step the project names and do not dispatch the generic reviewer yourself: hand off to the skill
`meta.review.skill` names, at `meta.review.step` when it is set (without one, the project's own review step
in that skill). Hand off to the project's review step with the run open
(its reviewers carry the label `reviewer:<short>`). The hand-off returns once the project's review
step has a verdict for every advanced item; its advance is that project's
own, not a second one. After the hand-off returns: re-run `dispatch-meta` and `provenance --item <short> --extra-seats reviewer:<model>` (`provenance` reads
the `reviewer:<short>` transcript from the meta file, and `--extra-seats` needs `--item`; one reviewer agent the project's step runs over several
children is labelled for the first child in plan order, so its `reviewer:<model>` row goes on that child only), and re-upsert the item's
`delegation-metadata` under the run token; write each `orchestrator-confirmation` and advance under the
run token while the run is open. The costs, stated plainly: the root has an open
run for the whole length of the review; a new run-wave on this run's own target resumes this run
(`SKILL.md` Step 0 F7) until the close, and a wave on another target defers what this run holds; and a Fail waiting on a human keeps the run open. The project's review step
owns merge arming; do not arm auto-merge from post-run.

`step` does not do the work after the hand-off returns: the `provenance` re-upsert, each `orchestrator-confirmation` and the advance stay with the orchestrator, as above.

## Per step, in order

- `inputs.skill` set: invoke that skill for the step's procedure. A skill that cannot be invoked means the step was not run: answer `not-run` with the skill name in `reason`.
- `inputs.rule` set: read the rule answer at that path and follow its body as the step's must-dos. A `not_found` result means the step was not run: answer `not-run` with the rule key in `reason`.
- Both set: run the skill's procedure under the rule's must-dos.

Never improvise a missing procedure. A step's `command`, when declared, is the command the skill or rule names for it.

## An accept step

`inputs.when` `accept` also carries `inputs.worktrees` (`[{path, shorts}]`), `inputs.commitRule` (the file that holds the commit protocol) and `inputs.trailer`. Its runner is one foreground Agent per listed worktree, with `description` `<step>:<first short>` and an explicit `model` and `effort`. It works in that worktree and commits any change under the commit protocol: a subject ending with the `[<short>]` tag of one of that worktree's shorts, and `inputs.trailer` in the trailer block. `step` verifies those commits after the answer.

## A post-merge step

`inputs.when` `post-merge` also carries `inputs.sha`, the merged commit, and `inputs.shipped`, what the run made for the items that merge ships and for the event's items already terminal: `{runId, rootId, repoRoot, mode, scopeId, worktrees}`, each worktree as `{path, branch, created, unshipped, items: [{short, id, seats}]}`. `created` is true only for a worktree this run added; `unshipped` names the plan items in it that are neither.

## Output

Answer with `outputSchema`: `{step, outcome, reason?}`. `step` is `inputs.step`; `outcome` is `done`, `not-run` with a `reason` (a `not_found` rule, a skill that cannot be invoked, a hand-off that did not return), or `failed` with a `reason` (the step ran and did not pass).
