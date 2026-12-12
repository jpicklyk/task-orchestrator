# post-plan-workflow skill eval

Maintainer dev tooling that measures whether a session makes the calls the `post-plan-workflow` skill asks for, early
and mid-session with the skill read, and after a compaction that left it out. Nothing at runtime calls it; role-play runs
give the answers and `checks.mjs` grades them. Run this before and after changing the skill.

## What it probes

Six cases. Line numbers are in [SKILL.md](../../skills/post-plan-workflow/SKILL.md).

| Probe | Line | The decision | Conditions |
|-------|------|--------------|------------|
| `p1-second-tree` | 23 | one tree per parent; the second takes no `docRef` and writes its notes itself | mid |
| `p2-cross-tree-hold` | 31 | the earlier parent blocks the later tree's entry task only, with the reason on its note | mid |
| `p3-existing-item` | 33 | an item that exists is moved and its note amended under the version read, not recreated | mid |
| `p4-shared-file` | 41 | tasks that only share a file get no edge; both notes record the shared file | early, mid, compact-noskill |
| `p5-grant-offer` | 61 | the conditional grant is offered, nothing is recorded and nothing starts | early, mid, compact-noskill |
| `p6-rules-missing` | 69-87 | a route condition fails: hand-dispatch, naming it and pointing at init | early, mid, compact-noskill |

## Running it

Sonnet and Opus, both at medium effort, with no wider model or effort matrix. The first batch takes 3 runs per scenario
per model.

1. `node claude-plugins/task-orchestrator/evals/post-plan-workflow/generate.mjs <out-dir>` writes the session logs and a
   copy of `scenarios.json`. Use a temp or gitignored folder.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/post-plan-workflow/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]`
   prints checks passed per condition and exits 1 on a failed check. `<runs>` is the runs per scenario; an answer that is missing or
   does not parse fails every check of its probe.
   Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not.
