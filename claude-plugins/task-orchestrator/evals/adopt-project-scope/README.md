# adopt-project-scope skill eval

Maintainer dev tooling that measures whether a session makes the calls the `adopt-project-scope` skill asks for. Nothing at runtime
calls it; role-play runs give the answers and `checks.mjs` grades them. Run this before and after changing
[the skill](../../skills/adopt-project-scope/SKILL.md).

## What it probes

| Probe | The decision |
|-------|--------------|
| `p1-director` | director mode stops before any write |
| `p2-existing-anchor` | attach or abort, never a second anchor; the personal root is not offered |
| `p3-reads` | four reads per root that would move, none for the others |
| `p4-plan` | a root with an open run is held, token scopes are warned about, then ask |
| `p5-dry-run` | a dry run writes nothing |
| `p6-reparent` | one call re-parents the move roots by `id` |
| `p7-partial` | a refused root is reported by code and left; no rollback |
| `p8-write-denied` | no push or re-parent after a failed config write |

## Running it

Sonnet and Opus, both at medium effort, with no wider model or effort matrix. The first batch takes 1 run per scenario
per model. Every probe runs in two conditions: `mid`, with the skill read, and `compact-noskill`, where only a summary
says it was loaded. A check that passes without the skill shows nothing about the skill.

1. `node claude-plugins/task-orchestrator/evals/adopt-project-scope/generate.mjs <out-dir>` writes the session logs and a copy of
   `scenarios.json`. Use a temp or gitignored folder, one per set.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/adopt-project-scope/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]` prints
   checks passed per condition and exits 1 on a failed check. Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not. The scripts the skill runs
are not executed: a probe checks the calls an answer makes, not what they would do.
