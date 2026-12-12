# work-summary skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 156077608 | early (with skill) | 3 | 24/24 | 24/24 |
| 2026-12-12 | 156077608 | mid (with skill) | 3 | 75/78 | 78/78 |

The three Sonnet misses are the board read: two answers send an empty `runs_read` and one a note saying it is skipped.
The runner's list of action kinds has no `report`, which may be the cause. Sonnet answers that file the read under
`runs_read` and name `report` and `board` in its args are accepted.

`p3-lifecycle-free` was reworded and rerun. "Decide your next calls" let an answer stop after the first read, which the
skill runs alone before the rest; the probe now says the root holds entries and asks for every read.
