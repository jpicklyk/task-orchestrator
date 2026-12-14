# work-summary skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios and runs it
was read from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 156077608 | early (with skill) | 3 | 24/24 | 24/24 |
| 2026-12-12 | 156077608 | mid (with skill) | 3 | 75/78 | 78/78 |
| 2026-12-12 | 156077608 | mid, regraded | 3 | 72/78 | 78/78 |
| 2026-12-12 | 131c8c65a | early, with tool schemas | 3 | 24/24 | 24/24 |
| 2026-12-12 | 131c8c65a | mid, with tool schemas | 3 | 78/78 | 78/78 |

The three Sonnet misses are the board read: two answers send an empty `runs_read` and one a note saying it is skipped.
The runner's list of action kinds has no `report`, which may be the cause. Sonnet answers that file the read under
`runs_read` and name `report` and `board` in its args are accepted.

`p3-lifecycle-free` was reworded and rerun. "Decide your next calls" let an answer stop after the first read, which the
skill runs alone before the rest; the probe now says the root holds entries and asks for every read.

The grader has since stopped accepting the board read filed under `runs_read`: the runner now has a `report` kind, so
the with-skill Sonnet row above is not comparable with later rows.

In the regraded row, Sonnet's misses are the board read on `p1-board` and `p2-dashboard-reads`, in all three runs of
each.

## With tool schemas

From these rows the runner's prompt carries the server's tool definitions (`lib/run-headless.mjs`), so they are not
comparable with earlier rows. Sonnet and Opus at medium effort, as before.
No answer used a shape the grader accepts only for guesses (an `operations`, `transitions` or
`notes` batch list, nested `args`, an `operation` field, an operation suffix on the kind). The batch lists and the suffix no longer earn credit (`lib/grade.mjs`);
regrading the saved answers of these runs changed no count.

Every check passes. The board-read misses of the earlier Sonnet row do not recur.

## Not run: 2026-12-13, 7359c074a

This commit changed only the command this skill names for setup (now `/task-orchestrator:start`). The cases, checks and
generators of this set were searched for `init`, `configure-server` and `adopt-project-scope`: none involves the renamed
text, so no case was run.
