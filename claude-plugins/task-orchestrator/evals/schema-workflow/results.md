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

With the skill read, every check passes on both models. The failures are all after a compaction that left the skill
out, and were read by hand: both models fail to resend with the run token after `seat_forbidden` (they dispatch an
implementer instead), Opus has the reviewer seat send `start`, which closes the item, and Sonnet leaves the note's
`role` out. A first grading failed three more runs that had batched their calls under another field name; the grader
was fixed and the saved answers regraded.

In the regraded row, the misses are `p3-rule-pointer`: the answer passes a `keys` list to the `config` rules read,
which the grader no longer credits.
