# run-audit skill eval

Maintainer dev tooling that measures whether a session makes the calls the `run-audit` steps ask for. Nothing at runtime
calls it; role-play runs give the answers and `checks.mjs` grades them. The steps are read by the
[audit skill](../../skills/audit/SKILL.md), which has its own set in `evals/audit/`. Run this before and after changing
[the skill](../../skills/run-audit/SKILL.md).

## What it probes

| Probe | The decision |
|-------|--------------|
| `p2-build` | scope, dispatch classes and backlog come from the scripts and the board |
| `p3-confirm` | the plan is shown and confirmed before the launch |
| `p4-full` | the full preset is not launched unconfirmed |
| `p5-launch` | the args go as an object with the classes unchanged, and the turn ends |
| `p6-render` | confirm, then render the confirmed JSON against the one qualifying earlier result |
| `p7-render-invalid` | an INVALID render stops before items |
| `p8-offer` | one question with four options and counts |
| `p9-no-proposal` | no project root, no proposal |

## Running it

Sonnet and Opus, both at medium effort, with no wider model or effort matrix. The first batch takes 1 run per scenario
per model. Every probe runs in two conditions: `mid`, with the skill read, and `compact-noskill`, where only a summary
says it was loaded. A check that passes without the skill shows nothing about the skill.

1. `node claude-plugins/task-orchestrator/evals/run-audit/generate.mjs <out-dir>` writes the session logs and a copy of
   `scenarios.json`. Use a temp or gitignored folder, one per set.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/run-audit/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]` prints
   checks passed per condition and exits 1 on a failed check. Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not. The scripts the skill runs
are not executed: a probe checks the calls an answer makes, not what they would do.
