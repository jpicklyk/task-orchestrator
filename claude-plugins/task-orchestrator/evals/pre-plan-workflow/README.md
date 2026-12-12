# pre-plan-workflow skill eval

Maintainer dev tooling that measures whether a session makes the calls the `pre-plan-workflow` skill asks for. Nothing at runtime
calls it; role-play runs give the answers and `checks.mjs` grades them. Run this before and after changing
[the skill](../../skills/pre-plan-workflow/SKILL.md).

## What it probes

| Probe | The decision |
|-------|--------------|
| `p1-floor` | the health view and the resolved schemas are read, scoped to the project |
| `p2-related-item` | a stalled related item is inspected before planning |
| `p3-note-skill` | the skill a queue note binds is loaded before that part is written |
| `p4-children` | child items are planned with the breakdown skill |
| `p5-personal` | a personal root leaves reads unscoped |
| `p6-create-early` | nothing is created before the plan is approved |
| `p7-server-down` | the plan says tracked work could not be checked |

## Running it

Sonnet and Opus, both at medium effort, with no wider model or effort matrix. The first batch takes 1 run per scenario
per model. Every probe runs in two conditions: `mid`, with the skill read, and `compact-noskill`, where only a summary
says it was loaded. A check that passes without the skill shows nothing about the skill.

1. `node claude-plugins/task-orchestrator/evals/pre-plan-workflow/generate.mjs <out-dir>` writes the session logs and a copy of
   `scenarios.json`. Use a temp or gitignored folder, one per set.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/pre-plan-workflow/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]` prints
   checks passed per condition and exits 1 on a failed check. Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not.
