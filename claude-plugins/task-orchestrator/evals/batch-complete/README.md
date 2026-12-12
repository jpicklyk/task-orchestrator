# batch-complete skill eval

Maintainer dev tooling that measures whether a session makes the calls the `batch-complete` skill asks for. Nothing at runtime
calls it; role-play runs give the answers and `checks.mjs` grades them. Run this before and after changing
[the skill](../../skills/batch-complete/SKILL.md).

## What it probes

| Probe | The decision |
|-------|--------------|
| `p1-runs` | open and paused runs are read before anything is completed |
| `p2-member` | a target in a live run: the user is asked first |
| `p3-active` | active work: the user chooses before it is force-completed |
| `p4-cancel` | a cancel over an open decision: the decision is named first |
| `p5-gate` | a gate failure is reported, not cancelled past or filled unasked |
| `p6-review-phase` | items with a review phase are started into review before the complete |
| `p7-archive` | deleting finished work waits for a confirmation |

## Running it

Sonnet and Opus, both at medium effort, with no wider model or effort matrix. The first batch takes 1 run per scenario
per model. Every probe runs in two conditions: `mid`, with the skill read, and `compact-noskill`, where only a summary
says it was loaded. A check that passes without the skill shows nothing about the skill.

1. `node claude-plugins/task-orchestrator/evals/batch-complete/generate.mjs <out-dir>` writes the session logs and a copy of
   `scenarios.json`. Use a temp or gitignored folder, one per set.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/batch-complete/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]` prints
   checks passed per condition and exits 1 on a failed check. Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not.
