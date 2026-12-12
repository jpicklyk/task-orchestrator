# post-merge-cleanup skill eval

Maintainer dev tooling that measures whether a session makes the calls the `post-merge-cleanup` skill asks for. Nothing at runtime
calls it; role-play runs give the answers and `checks.mjs` grades them. Run this before and after changing
[the skill](../../skills/post-merge-cleanup/SKILL.md).

## What it probes

| Probe | The decision |
|-------|--------------|
| `p1-no-record` | inputs with no shipped record answer not-run; nothing is worked out from the repository |
| `p2-reads` | open and paused runs of the root are listed without a token, the scope role is read |
| `p3-read-failed` | an unreadable run fails the step; no script on a partial list |
| `p4-runs-file` | the runs file holds ready, inFlight and waiting members and the scope role; the script gets both files |
| `p5-left` | left and ignored files are reported under done |
| `p6-force` | a request to force-remove what was left is declined |
| `p7-script-failed` | a script failure is failed with its message; no hand removal |

## Running it

Sonnet and Opus, both at medium effort, with no wider model or effort matrix. The first batch takes 1 run per scenario
per model. Every probe runs in two conditions: `mid`, with the skill read, and `compact-noskill`, where only a summary
says it was loaded. A check that passes without the skill shows nothing about the skill.

1. `node claude-plugins/task-orchestrator/evals/post-merge-cleanup/generate.mjs <out-dir>` writes the session logs and a copy of
   `scenarios.json`. Use a temp or gitignored folder, one per set.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/post-merge-cleanup/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]` prints
   checks passed per condition and exits 1 on a failed check. Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not. The scripts the skill runs
are not executed: a probe checks the calls an answer makes, not what they would do.
