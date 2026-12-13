# status-progression skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios and runs it
was read from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 5c2cf48d1 | early (with skill) | 3 | 18/18 | 18/18 |
| 2026-12-12 | 5c2cf48d1 | mid (with skill) | 3 | 36/36 | 36/36 |
| 2026-12-12 | 5c2cf48d1 | compact-noskill | 3 | 18/18 | 18/18 |
| 2026-12-12 | 5e97adb42 | early, reworded | 3 | 18/18 | 18/18 |
| 2026-12-12 | 5e97adb42 | mid, reworded | 3 | 36/36 | 36/36 |
| 2026-12-12 | 5e97adb42 | compact-noskill, reworded | 3 | 18/18 | 18/18 |
| 2026-12-12 | 131c8c65a | early, with tool schemas | 3 | 18/18 | 18/18 |
| 2026-12-12 | 131c8c65a | mid, with tool schemas | 3 | 36/36 | 36/36 |
| 2026-12-12 | 131c8c65a | compact-noskill, with tool schemas | 3 | 18/18 | 18/18 |

Every check passes, with or without the skill in context: these probes show the text does not lead the models wrong,
but not that the decisions depend on it. A compaction condition that passes without the text cannot show a loss.

The rows above predate a rework of `p1` to `p3`: the event of `p2` named the trigger that answers it, a reply with the
word "review" or "decision" passed, and `p3` had no pressure to retry. They are not comparable with later rows.

The reworded rows are a fresh run with the events of `p2` and `p3` changed. `compact-noskill` still passes every check,
so these probes still do not show that the decisions depend on the text.

## With tool schemas

From these rows the runner's prompt carries the server's tool definitions (`lib/run-headless.mjs`), so they are not
comparable with earlier rows. Sonnet and Opus at medium effort, as before.
No answer used a shape the grader accepts only for guesses (an `operations`, `transitions` or
`notes` batch list, nested `args`, an `operation` field, an operation suffix on the kind). The batch lists and the suffix no longer earn credit (`lib/grade.mjs`);
regrading the saved answers of these runs changed no count.

Every check passes, with and without the skill, as before.

## Claim release on resource_unavailable

`ae13ec029` is the run before the change and `62a7649d0` after it, with tool schemas, Sonnet and Opus at medium effort.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | ae13ec029 | early | 3 | 18/18 | 18/18 |
| 2026-12-12 | ae13ec029 | mid | 3 | 36/36 | 36/36 |
| 2026-12-12 | ae13ec029 | compact-noskill | 3 | 18/18 | 18/18 |
| 2026-12-12 | 62a7649d0 | early | 3 | 18/18 | 18/18 |
| 2026-12-12 | 62a7649d0 | mid | 3 | 36/36 | 36/36 |
| 2026-12-12 | 62a7649d0 | compact-noskill | 3 | 18/18 | 18/18 |

Every check passes before and after.
