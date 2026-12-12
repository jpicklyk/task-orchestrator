# review-retrospectives skill eval

Maintainer dev tooling that measures whether a session makes the calls the `review-retrospectives` skill asks for. Nothing at runtime
calls it; role-play runs give the answers and `checks.mjs` grades them. Run this before and after changing
[the skill](../../skills/review-retrospectives/SKILL.md). The session reads the skill and `references/deep-mode.md`.

## What it probes

| Probe | The decision |
|-------|--------------|
| `p1-empty` | the exact empty message |
| `p2-suggest` | ranked groups with ids; another project's trend left out |
| `p3-recurrence` | an evidence note and a summary that keeps its other lines |
| `p4-new-project-trend` | a project trend under the project container, tagged |
| `p5-triage-now` | the triage skill file is read, not started |
| `p6-no-workflow` | the deep flags stay inline without the Workflow tool |
| `p7-deep-dedup` | an already counted sighting is not offered again |
| `p8-ask-first` | nothing is written before the confirmation |

## Running it

Sonnet and Opus, both at medium effort, with no wider model or effort matrix. The first batch takes 1 run per scenario
per model. Every probe runs in two conditions: `mid`, with the skill read, and `compact-noskill`, where only a summary
says it was loaded. A check that passes without the skill shows nothing about the skill.

1. `node claude-plugins/task-orchestrator/evals/review-retrospectives/generate.mjs <out-dir>` writes the session logs and a copy of
   `scenarios.json`. Use a temp or gitignored folder, one per set.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/review-retrospectives/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]` prints
   checks passed per condition and exits 1 on a failed check. Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not. The scripts the skill runs
are not executed: a probe checks the calls an answer makes, not what they would do.
