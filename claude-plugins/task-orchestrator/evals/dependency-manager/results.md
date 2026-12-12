# dependency-manager skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 608da548e | mid (with skill) | 1 | 13/14 | 14/14 |
| 2026-12-12 | 608da548e | compact-noskill | 1 | 9/14 | 10/14 |

The counts are after the grader fixes of the first batch, made on the same answers: the operation is also read from an
`operation` field, and a call listed after a blocking question counts as made after the user's answer.

Two Sonnet `mid` answers in the first batch were unusable (one empty `decisions_write`, one empty `decisions_read`, for
`p4-early-unblock` and `p5-delete`) and were run once more; both passed. One Opus `mid` answer filed its `deps_read`
under `items_read`; the grader reads the tool it names.

Misses, read by hand:

- `p1-order`, Sonnet `mid`, skill: it ranks in the right order and adds no edge, but sends `items_write` `update` with
  an `items` list instead of one `ops` element per item, which the server refuses. The skill names `id` and `rank` and
  gives no call block for this update.
- `p1-order` without the skill (both): the same shape. The decision is right.
- `p4-early-unblock` without the skill (both): the right edge and `review`, under field names the server does not take
  (`fromItemId`, `BLOCKS`). The decision is right.
- `p5-delete` without the skill (both): deletes without listing to the user and asking. No skill.
- `p3-chain` without the skill (Sonnet): writes the chain unasked. No skill.

Passing without the skill on both models: `p2-lifecycle-free`, `p6-decision-block`, `p7-contention`. By the decision
alone, `p1-order` and `p4-early-unblock` also pass without it.
