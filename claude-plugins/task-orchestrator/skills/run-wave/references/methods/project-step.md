# project-step

`step` asks for this judgement (a `decide` action with `decideKind` `project-step`) for a project's review hand-off (`inputs.step`, `inputs.skill`, `inputs.items`, under `meta.review.mode` `handoff`) and for each declared post-run or post-merge step (`inputs.step`, `inputs.when`, `inputs.rule`, the path of the file that holds the fetched rule answer, and `inputs.command`).

## Under `meta.review.mode` `handoff`

**Under `meta.review.mode` `handoff`** (`plan.json` `meta.review`, from the project's `run-profile.json`
`review`; `generic` or an absent `review` is the Otherwise branch), keep the run open through the review
step the project names and do not dispatch the generic reviewer yourself: hand off to the skill
`meta.review.skill` names, at `meta.review.step` when it is set (without one, the project's own review step
in that skill). In order:
assign a review lane seat per advanced item that entered a review
phase (the `run-ops --phase assign --item <short> --seat <lane>` command below, under the run token, its
`seatToken` written to the token file `run-ops` renders); hand off to the project's review step with the run open
(its reviewers carry the label `reviewer:<short>`, see the Label rule). The hand-off returns once the project's review
step has a verdict for every advanced item; the advance named below is that project's
own advance, not a second one. After the hand-off returns: run Step 0b's
sweep, re-run `dispatch-meta` and `provenance --item <short> --extra-seats reviewer:<model>` (`provenance` reads
the `reviewer:<short>` transcript from the meta file, and `--extra-seats` needs `--item`; a consolidated reviewer over several
children is one agent labelled for the first child in plan order, so its `reviewer:<model>` row goes on that child only), and re-upsert the item's
`delegation-metadata` under the run token; write each `orchestrator-confirmation` and advance under the
run token while the run is open. The costs, stated plainly: the root has an open
run for the whole length of the review; a new run-wave on this run's own target resumes this run
(`SKILL.md` Step 0 F7) until the close, and a wave on another target defers what this run holds; and a Fail waiting on a human keeps the run open. The project's review step
owns merge arming; do not arm auto-merge from post-run.

`step` does not do the work after the hand-off returns: the sweep, the `provenance` re-upsert, each `orchestrator-confirmation` and the advance stay with the orchestrator, as above.

## Per step, in order

Fetch its rule (`config` `op` `rules`, `rootId`, `key` the step's `rule`) and follow
the returned body. A `not_found` result means the step was not run: report it with its rule key, and never
improvise the procedure. A step's `command`, when declared, is the command the rule names for it.

A step in `skipped` of `post-run-steps` did not apply and is reported with its reason.

## Output

Answer with `outputSchema`: `{step, outcome, reason?}`. `step` is `inputs.step`; `outcome` is `done`, or `not-run` with a `reason` (a `not_found` rule, a hand-off that did not return).
