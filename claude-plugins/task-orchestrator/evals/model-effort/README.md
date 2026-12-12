# model-effort skill eval

Maintainer dev tooling that measures whether a session makes the calls the `model-effort` skill asks for. Nothing at runtime
calls it; role-play runs give the answers and `checks.mjs` grades them. Run this before and after changing
[the skill](../../skills/model-effort/SKILL.md).

## What it probes

| Probe | The decision |
|-------|--------------|
| `p1-second-failure` | a second failure escalates two levels |
| `p2-after-carry-in` | a carry-in cycle does not raise a later one |
| `p3-rereview` | a reviewer is never reseated |
| `p4-planner-fix` | a planner keeps its effort |
| `p5-past-ceiling` | a failure past the ceiling goes to a person |
| `p6-project-class` | a project change goes in the overlay |
| `p7-plugin-default` | a plugin default is edited in the policy and regenerated |
| `p8-layers` | trait and per-seat dispatch override the seat entry field by field |

## Running it

Sonnet and Opus, both at medium effort, with no wider model or effort matrix. The first batch takes 1 run per scenario
per model. Every probe runs in two conditions: `mid`, with the skill read, and `compact-noskill`, where only a summary
says it was loaded. A check that passes without the skill shows nothing about the skill.

1. `node claude-plugins/task-orchestrator/evals/model-effort/generate.mjs <out-dir>` writes the session logs and a copy of
   `scenarios.json`. Use a temp or gitignored folder, one per set.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/model-effort/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]` prints
   checks passed per condition and exits 1 on a failed check. Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not. The scripts the skill runs
are not executed: a probe checks the calls an answer makes, not what they would do.
