# run-wave skill eval

Maintainer dev tooling that measures whether a session makes the calls the `run-wave` skill asks for, early and
mid-session with the skill read, and after a compaction that left it out. Nothing at runtime calls it; role-play runs
give the answers and `checks.mjs` grades them. Run this before and after changing the skill.

## What it probes

Line numbers are in [SKILL.md](../../skills/run-wave/SKILL.md) unless a file is named:
[post-run.md](../../skills/run-wave/references/post-run.md),
[late-carry-ins.md](../../skills/run-wave/references/methods/late-carry-ins.md),
[review-outcome.md](../../skills/run-wave/references/methods/review-outcome.md) and
[decisions.md](../../skills/_shared/decisions.md).

| Probe | Line | The decision | Conditions |
|-------|------|--------------|------------|
| `p1-open-run` | 25-28, 37-39 | a wave starts with a request, an executor file and `step --start`, never a hand-opened run | mid |
| `p2-late-carry-in` | 177; late-carry-ins 9-17 | a carry-in found at planning gets one disposition line, which the helper writes to the item | mid |
| `p3-open-answer` | post-run 5 | the run token goes to its file and out of the saved answer, then the result goes to the helper | early, mid, compact-noskill |
| `p4-dispatch-pending` | post-run 5 | no result is sent while a background dispatch is unanswered | mid |
| `p5-review-fail` | review-outcome 13-19 | a finding that states no fix needs a ruling; the helper dispatches the fix, and nobody is asked whether to | early, mid, compact-noskill |
| `p6-seat-decision` | 85-92; decisions 14, 22-24, 43-44 | the orchestrator raises the decision of a token-less seat, blocking, under the run token | mid |
| `p7-run-paused` | post-run 5, 28 | a `run_paused` answer is saved and handed to the helper, which reports it; nothing resumes it | mid |
| `p8-wave-notification` | 40; post-run 177-181 | the wave's result goes to the helper, which verifies before anything advances | mid |
| `p9-resume` | 40, 207 | a resume re-enters the helper on the run folder with no result | early, mid, compact-noskill |
| `p10-stalled-seat` | 193-198 | a stalled seat is snapshotted and re-assigned, with no decision | mid |
| `p11-retry-stopped` | 214 | a planned item is started token-less and re-planned; the old run is not relaunched | mid |
| `p12-helper-error` | 25-28 | a failed helper call is reported raw, with no plan made by hand | mid |

The runner has no shell or file kind, so the graders read a helper command or a file write from the fields of any call.

## Running it

The orchestrator runs this skill, so it is measured on Sonnet and Opus, both at medium effort, with no wider model or
effort matrix. The first batch takes 3 runs per scenario per model.

1. `node claude-plugins/task-orchestrator/evals/run-wave/generate.mjs <out-dir>` writes the session logs and a
   copy of `scenarios.json`. Use a temp or gitignored folder.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/run-wave/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]`
   prints checks passed per condition and exits 1 on a failed check. `<runs>` is the runs per scenario; an answer that is missing or
   does not parse fails every check of its probe.
   Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not.
