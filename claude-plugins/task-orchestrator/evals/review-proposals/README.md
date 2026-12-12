# review-proposals skill eval

Maintainer dev tooling that measures whether a session makes the calls the `review-proposals` skill asks for. Nothing at runtime
calls it; role-play runs give the answers and `checks.mjs` grades them. Run this before and after changing
[the skill](../../skills/review-proposals/SKILL.md). The session reads the skill and both accept references.

## What it probes

| Probe | The decision |
|-------|--------------|
| `p1-triage` | only pending and stalled proposals get a question |
| `p2-no-note` | the proposal note is backfilled before anything else |
| `p3-other-root` | another workspace's proposal is deferred |
| `p4-advance` | two starts, never complete |
| `p5-conflict` | a version conflict reads the head again |
| `p6-unclear-scope` | an unclear scope takes the global path |
| `p7-handoff` | the community handoff fills both notes and starts three times |
| `p8-reject-trend` | the trend keeps its lines and gains the rejection |

## Running it

Sonnet and Opus, both at medium effort, with no wider model or effort matrix. The first batch takes 1 run per scenario
per model. Every probe runs in two conditions: `mid`, with the skill read, and `compact-noskill`, where only a summary
says it was loaded. A check that passes without the skill shows nothing about the skill.

1. `node claude-plugins/task-orchestrator/evals/review-proposals/generate.mjs <out-dir>` writes the session logs and a copy of
   `scenarios.json`. Use a temp or gitignored folder, one per set.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/review-proposals/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]` prints
   checks passed per condition and exits 1 on a failed check. Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not. The scripts the skill runs
are not executed: a probe checks the calls an answer makes, not what they would do.
