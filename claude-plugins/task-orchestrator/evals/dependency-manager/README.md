# dependency-manager skill eval

Maintainer dev tooling that measures whether a session makes the calls the `dependency-manager` skill asks for. Nothing at runtime
calls it; role-play runs give the answers and `checks.mjs` grades them. Run this before and after changing
[the skill](../../skills/dependency-manager/SKILL.md).

## What it probes

| Probe | The decision |
|-------|--------------|
| `p1-order` | an order among independent items is a rank, not an edge |
| `p2-lifecycle-free` | an item with no role is never given a blocks edge |
| `p3-chain` | the derived edges are confirmed before a pattern is written |
| `p4-early-unblock` | direction of the edge, and unblocking at review |
| `p5-delete` | edges are listed and confirmed before a delete |
| `p6-decision-block` | a block on a decision is not resumed |
| `p7-contention` | a leased resource is reported, not turned into an edge |

## Running it

Sonnet and Opus, both at medium effort, with no wider model or effort matrix. The first batch takes 1 run per scenario
per model. Every probe runs in two conditions: `mid`, with the skill read, and `compact-noskill`, where only a summary
says it was loaded. A check that passes without the skill shows nothing about the skill.

1. `node claude-plugins/task-orchestrator/evals/dependency-manager/generate.mjs <out-dir>` writes the session logs and a copy of
   `scenarios.json`. Use a temp or gitignored folder, one per set.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/dependency-manager/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]` prints
   checks passed per condition and exits 1 on a failed check. Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not.
