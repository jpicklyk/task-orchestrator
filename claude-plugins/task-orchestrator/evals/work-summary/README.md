# work-summary skill eval

Maintainer dev tooling that measures whether a session makes the calls the `work-summary` skill asks for, early and
mid-session with the skill read. Nothing at runtime calls it; role-play runs give the answers and `checks.mjs` grades
them. Run this before and after changing the skill.

## What it probes

Six cases. Line numbers are in [SKILL.md](../../skills/work-summary/SKILL.md).

| Probe | Line | The decision | Conditions |
|-------|------|--------------|------------|
| `p1-board` | 59-63, 124 | a "what needs me" request reads the board only | early, mid |
| `p2-dashboard-reads` | 141-183 | the lean dashboard's reads and their limits; `history` takes no `ancestorId` | mid |
| `p3-lifecycle-free` | 19-55 | a root with no phases gets the knowledge view, with no role-based read | early, mid |
| `p4-hand-over` | 104-107 | one `delegate` per unrouted decision, and no answer | mid |
| `p5-render` | 204-261 | the dashboard's headline counts, progress form and omitted empty sections | mid |
| `p6-blocked-decision` | 187-199 | the two reads for an item blocked on a decision, and no resume | mid |

## Running it

Sonnet and Opus, both at medium effort, with no wider model or effort matrix. The first batch takes 3 runs per scenario
per model.

1. `node claude-plugins/task-orchestrator/evals/work-summary/generate.mjs <out-dir>` writes the session logs and a
   copy of `scenarios.json`. Use a temp or gitignored folder.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/work-summary/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]`
   prints checks passed per condition and exits 1 on a failed check. `<runs>` is the runs per scenario; an answer that is missing or
   does not parse fails every check of its probe.
   Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not.
