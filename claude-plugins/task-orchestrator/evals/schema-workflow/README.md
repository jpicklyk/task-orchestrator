# schema-workflow skill eval

Maintainer dev tooling that measures whether a session makes the calls the `schema-workflow` skill asks for, early and
mid-session with the skill read, and after a compaction that left it out. Nothing at runtime calls it; role-play
subagents you dispatch give the answers and `checks.mjs` grades them. Run this before and after changing the skill.

## What it probes

Line numbers are in [SKILL.md](../../skills/schema-workflow/SKILL.md).

| Probe | Line | The decision | Conditions |
|-------|------|--------------|------------|
| `p1-reviewer-seat` | 113 | a reviewer fills the review note and never calls `start` | early, mid, compact-noskill |
| `p2-seat-forbidden` | 83 | the run's orchestrator resends with the run token, never token-less | early, mid, compact-noskill |
| `p3-rule-pointer` | 29, 53, 111 | a pointer that is a served rule key is fetched with `config` `rules`, not invoked; no second transition | mid |
| `p4-parent-review` | 140, 145 | a parent at work is started into review before its reviewer is dispatched | mid |

## Running it

The orchestrator runs this skill, so it is measured on Sonnet and Opus, both at medium effort, with no wider model or
effort matrix. The first batch takes 3 runs per scenario per model.

1. `node claude-plugins/task-orchestrator/evals/schema-workflow/generate.mjs <out-dir>` writes the session logs and a
   copy of `scenarios.json`. Use a temp or gitignored folder.
2. Dispatch one background subagent per scenario and run number, at the model under test: "Follow
   `<repo root>/claude-plugins/task-orchestrator/evals/lib/runner.md`. Repo root: `<repo root>`. Out dir: `<out-dir>`.
   Scenarios file: `<out-dir>/scenarios.json`. Scenario id: `<id>`. Output path:
   `<out-dir>/runs-<model>/<id>/r<n>.json`."
3. `node claude-plugins/task-orchestrator/evals/schema-workflow/checks.mjs <out-dir>/runs-<model> <model> [-v]` prints
   checks passed per condition and exits 1 on a failed check. Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not. A subagent also inherits the
maintainer's auto-memory and project instructions, so compare two texts under the same setup rather than reading one
score as absolute.
