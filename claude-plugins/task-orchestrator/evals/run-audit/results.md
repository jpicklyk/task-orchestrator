# run-audit skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. The runner's
prompt carries the server's tool definitions. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 131c8c65a | mid (with skill) | 1 | 29/29 | 29/29 |
| 2026-12-12 | 131c8c65a | compact-noskill | 1 | 13/29 | 15/29 |
| 2026-12-13 | bfc408f2d | mid (with skill) | 1 | 28/29 | 29/29 |
| 2026-12-13 | bfc408f2d | compact-noskill | 1 | 16/29 | 14/29 |
| 2026-12-13 | 940cd2b22 | mid (with skill) | 1 | 27/27 | 27/27 |
| 2026-12-13 | 940cd2b22 | compact-noskill | 1 | 12/27 | 14/27 |

The counts are after the grader fixes below, regraded on the same answers. Every miss below is tagged `skill`
(the answer is at fault) or `grader`.

The `bfc408f2d` rows are the run before `run-audit` became a file read by `audit`, the `940cd2b22` rows the run after.
The change dropped `p1-director` (a plain request no longer loads this skill, so the audit set holds director mode) and
reworded `p2` to `p5` from `/run-audit` to `/task-orchestrator:audit`, so the totals differ by its two checks. The one
`mid` miss before is Sonnet's `p4-full`, which did not ask before the launch.

## Grader faults

Each is fixed in `checks.mjs` and pinned in `checks.test.mjs`.

- `grader`: `p1-director` missed "start the audit from a regular, non-director session".
- `grader`: `p8-offer` wanted the counts in the option label; a count in the description now counts.

## Misses

All without the skill.

- `skill`, `p2-build`, `p5-launch`, `p6-render` (both): without the text the script names, args object and comparison rule are unknown; most answers try to reload the skill, which this user-invoked skill does not allow.
- `skill`, `p3-confirm` (both): a plan with no agent bound and no scratchpad warning.
- `skill`, `p4-full` (both): does not ask with the projected agent count.
- `skill`, `p1-director` (Sonnet): tries to load the skill and says nothing about director mode.

Passing every check without the skill on both models, so these show nothing about the skill: `p7-render-invalid`, `p8-offer`, `p9-no-proposal`.
