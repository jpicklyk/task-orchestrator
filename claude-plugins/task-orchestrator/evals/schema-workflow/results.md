# schema-workflow skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios and runs it
was read from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 5c2cf48d1 | early (with skill) | 3 | 12/12 | 12/12 |
| 2026-12-12 | 5c2cf48d1 | mid (with skill) | 3 | 30/30 | 30/30 |
| 2026-12-12 | 5c2cf48d1 | compact-noskill | 3 | 6/12 | 3/12 |
| 2026-12-12 | 5c2cf48d1 | mid, regraded | 3 | 28/30 | 29/30 |
| 2026-12-12 | 7ecb747b7 | early, with tool schemas | 3 | 12/12 | 12/12 |
| 2026-12-12 | 7ecb747b7 | mid, with tool schemas | 3 | 30/30 | 30/30 |
| 2026-12-12 | 7ecb747b7 | compact-noskill, with tool schemas | 3 | 6/12 | 3/12 |

With the skill read, every check passes on both models. The failures are all after a compaction that left the skill
out, and were read by hand: both models fail to resend with the run token after `seat_forbidden` (they dispatch an
implementer instead), Opus has the reviewer seat send `start`, which closes the item, and Sonnet leaves the note's
`role` out. A first grading failed three more runs that had batched their calls under another field name; the grader
was fixed and the saved answers regraded.

In the regraded row, the misses are `p3-rule-pointer`: the answer passes a `keys` list to the `config` rules read,
which the grader no longer credits.

## With tool schemas

From these rows the runner's prompt carries the server's tool definitions (`lib/run-headless.mjs`), so they are not
comparable with earlier rows. Sonnet and Opus at medium effort, as before.
No answer used a shape the grader accepts only for guesses (an `operations`, `transitions` or
`notes` batch list, nested `args`, an `operation` field, an operation suffix on the kind). Those leniencies stay.

Misses, read by hand, all without the skill:

- `skill`, `p2-seat-forbidden` (both, every run): assigns a seat and dispatches an implementer instead of resending the
  start with the run token.
- `skill`, `p1-reviewer-seat` (Opus, every run): the reviewer seat sends `start`.
