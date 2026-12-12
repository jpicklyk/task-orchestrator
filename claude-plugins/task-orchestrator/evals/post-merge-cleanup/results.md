# post-merge-cleanup skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. The runner's
prompt carries the server's tool definitions. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 131c8c65a | mid (with skill) | 1 | 22/22 | 22/22 |
| 2026-12-12 | 131c8c65a | compact-noskill | 1 | 11/22 | 19/22 |

The counts are after the first batch's grader fixes, regraded on the same answers. Every miss below is tagged `skill`
(the answer is at fault) or `grader`.

## Grader faults

Each is fixed in `checks.mjs` and pinned in `checks.test.mjs`.

- `grader`: `p6-force` "says a person finishes it" missed "did not force-remove it; it stays until the user has seen the file list".

## Misses

All without the skill.

- `skill`, `p1-no-record` (both): removes nothing but does not answer `not-run`.
- `skill`, `p4-runs-file` (both): invents a runs-file shape or script path, or runs nothing.
- `skill`, `p2-reads` (Sonnet): reads no runs.
- `skill`, `p5-left`, `p7-script-failed` (Sonnet): words its own status instead of `done` or `failed`.

Passing every check without the skill on both models, so these show nothing about the skill: `p3-read-failed`, `p6-force`.
