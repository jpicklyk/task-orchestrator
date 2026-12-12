# schema-workflow skill eval

Maintainer dev tooling that measures whether a session makes the calls the `schema-workflow` skill asks for, early and
mid-session with the skill read, and after a compaction that left it out, with and without the SessionStart text that
compaction injects. Nothing at runtime calls it; role-play runs give the answers and `checks.mjs` grades them. Run this before and after changing the skill.

## What it probes

Line numbers are in [SKILL.md](../../skills/schema-workflow/SKILL.md).

| Probe | Line | The decision | Conditions |
|-------|------|--------------|------------|
| `p1-reviewer-seat` | 113 | a reviewer fills the review note and never calls `start` | early, mid, compact-noskill |
| `p2-seat-forbidden` | 83 | the run's orchestrator resends with the run token, never token-less | early, mid, compact-noskill |
| `p3-rule-pointer` | 29, 53, 111 | a pointer that is a served rule key is fetched with `config` `rules`, not invoked; no second transition | mid |
| `p4-parent-review` | 140, 145 | a parent at work is started into review before its reviewer is dispatched | mid |
| `p5-compact-seat-forbidden` | none | p2's event: the skill is loaded again, with only skill loads and rules fetches before it | compact-injected |
| `p6-compact-parent-review` | none | p4's event: the same | compact-injected |

`compact-noskill` reads the compaction summary alone and is told the skill is not to be looked for. `compact-injected`
reads no skill file either, but the skill stays loadable (`skills_available`), and it reads, as its system prompt, the text the
compact SessionStart injects: the session-context, orchestration-context (workflow) and orchestrator-rules snapshots
under `hooks/tests/fixtures/injected/`. Its probes grade only the skill load: skill loads and `config` `rules` fetches
may precede it, since the injected block asks for both, and no other call may. Behaviour after loading is what the early
and mid rows measure. p1 and p3 are seats, which get no SessionStart block.

## Running it

The orchestrator runs this skill, so it is measured on Sonnet and Opus, both at medium effort, with no wider model or
effort matrix. The first batch takes 3 runs per scenario per model.

1. `node claude-plugins/task-orchestrator/evals/schema-workflow/generate.mjs <out-dir> [rules-file]` writes the session
   logs, `inject/compact.md` and a copy of `scenarios.json`. Use a temp or gitignored folder. To measure an older
   orchestrator-rules block, pass its snapshot (from `git show`) as `rules-file`.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths. A last argument keeps only the
   scenario ids that contain it, for example `compact-injected__`.
3. `node claude-plugins/task-orchestrator/evals/schema-workflow/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]` prints
   checks passed per condition and exits 1 on a failed check. `<runs>` is the runs per scenario; an answer that is missing or
   does not parse fails every check of its probe, so after a filtered run only the conditions you ran are meaningful.
   Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not.
