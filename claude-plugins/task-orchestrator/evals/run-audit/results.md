# run-audit skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. The runner's
prompt carries the server's tool definitions. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 131c8c65a | mid (with skill) | 1 | 29/29 | 29/29 |
| 2026-12-12 | 131c8c65a | compact-noskill | 1 | 13/29 | 15/29 |

The counts are after the first batch's grader fixes, regraded on the same answers. Every miss below is tagged `skill`
(the answer is at fault) or `grader`.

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
