# quick-start skill eval

Maintainer dev tooling that measures whether a session makes the calls the `quick-start` skill asks for. Nothing at runtime
calls it; role-play runs give the answers and `checks.mjs` grades them. Run this before and after changing
[the skill](../../skills/quick-start/SKILL.md).

## What it probes

| Probe | The decision |
|-------|--------------|
| `p1-backlog` | an empty health view is not an empty workspace: the queue is read |
| `p2-populated` | a populated workspace gets the orientation reads, no tutorial items |
| `p3-no-root` | no root: start is offered, no anchor is made here |
| `p4-types` | declared types are read before the tutorial tree |
| `p5-tree` | one atomic tree, declared types, under the project root |
| `p6-review-type` | a type with a review phase is closed with start, not complete |
| `p7-cleanup` | tutorial items are kept or deleted as the user says |
| `p8-knowledge` | a knowledge connection gets the short tour, with no `advance`, no `context` and no plan mode |

## Running it

Sonnet and Opus, both at medium effort, with no wider model or effort matrix. The first batch takes 1 run per scenario
per model. `p1` to `p7` run in two conditions: `mid`, with the skill read, and `compact-noskill`, where only a summary
says it was loaded. `p8` runs in `knowledge` and `knowledge-noskill`, the same pair on the knowledge profile's tools
alone (the scenario's `profile` field) with no earlier turns. A check that passes without the skill shows nothing about
the skill.

1. `node claude-plugins/task-orchestrator/evals/quick-start/generate.mjs <out-dir>` writes the session logs and a copy of
   `scenarios.json`. Use a temp or gitignored folder, one per set.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/quick-start/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]` prints
   checks passed per condition and exits 1 on a failed check. Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not.
