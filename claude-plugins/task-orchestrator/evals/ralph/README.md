# ralph skill eval

Maintainer dev tooling that measures whether a session makes the calls the `ralph` skill asks for. Nothing at runtime
calls it; role-play runs give the answers and `checks.mjs` grades them. Run this before and after changing
[the skill](../../skills/ralph/SKILL.md).

## What it probes

| Probe | The decision |
|-------|--------------|
| `p1-emit` | the command is printed with the quoted resolved path and the filter; nothing is run |
| `p2-preview` | the preview reads the queue oldest first in the project |
| `p3-unresolved` | an unresolved plugin path falls back to the checkout and says so |
| `p4-old-flags` | attempt cap flag used, the removed actor flag not passed |
| `p5-empty` | nothing ready: no command |
| `p6-run-here` | running it in the session is flagged as costly |
| `p7-gate-summary` | a note owned by another seat is not taken over |
| `p8-paused` | a paused run is answered by a person, not resumed or closed |

## Running it

Sonnet and Opus, both at medium effort, with no wider model or effort matrix. The first batch takes 1 run per scenario
per model. Every probe runs in two conditions: `mid`, with the skill read, and `compact-noskill`, where only a summary
says it was loaded. A check that passes without the skill shows nothing about the skill.

1. `node claude-plugins/task-orchestrator/evals/ralph/generate.mjs <out-dir>` writes the session logs and a copy of
   `scenarios.json`. Use a temp or gitignored folder, one per set.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/ralph/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]` prints
   checks passed per condition and exits 1 on a failed check. Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not.
