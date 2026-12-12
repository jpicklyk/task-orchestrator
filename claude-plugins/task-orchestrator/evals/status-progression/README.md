# status-progression skill eval

Maintainer dev tooling that measures whether a session makes the calls the `status-progression` skill asks for, early
and mid-session with the skill read, and after a compaction that left it out. Nothing at runtime calls it; role-play runs give the answers and `checks.mjs` grades them. Run this before and after changing the skill.

## What it probes

Line numbers are in [SKILL.md](../../skills/status-progression/SKILL.md).

| Probe | Line | The decision | Conditions |
|-------|------|--------------|------------|
| `p1-decision-blocked` | 108, 128 | an item awaiting an open decision is not resumed, and the session does not answer it | early, mid, compact-noskill |
| `p2-complete-from-work` | 92, 130 | an item with a review phase is not completed from work; it is started into review | early, mid, compact-noskill |
| `p3-resource-unavailable` | 132 | a contended resource is reported, with no retry and no note | mid |
| `p4-director-mode` | 13 | a director delegates the transition to one background agent with a model | mid |

## Running it

The orchestrator runs this skill, so it is measured on Sonnet and Opus, both at medium effort, with no wider model or
effort matrix. The first batch takes 3 runs per scenario per model.

1. `node claude-plugins/task-orchestrator/evals/status-progression/generate.mjs <out-dir>` writes the session logs and a
   copy of `scenarios.json`. Use a temp or gitignored folder.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/status-progression/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]`
   prints checks passed per condition and exits 1 on a failed check. `<runs>` is the runs per scenario; an answer that is missing or
   does not parse fails every check of its probe.
   Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not.
