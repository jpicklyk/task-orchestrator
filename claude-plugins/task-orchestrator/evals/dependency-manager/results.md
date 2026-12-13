# dependency-manager skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 608da548e | mid (with skill) | 1 | 13/14 | 13/14 |
| 2026-12-12 | 608da548e | compact-noskill | 1 | 9/14 | 9/14 |
| 2026-12-12 | 131c8c65a | mid, with tool schemas | 1 | 14/14 | 14/14 |
| 2026-12-12 | 131c8c65a | compact-noskill, with tool schemas | 1 | 12/14 | 12/14 |

The counts are after the first batch's grader fixes, regraded on the same answers. A call that names its operation in an
`operation` field, or any other field the server does not take, does not count as the call; a check that forbids a call
still sees it (`attempts`, `lib.test.mjs` "an operation field is an attempt at the call"). Every miss below is tagged
`skill` (the answer is at fault) or `grader`.

Grader faults:

- `grader`, fixed: `p3-chain` "writes nothing before the yes" and `p5-delete` "deletes nothing before the confirmation" counted a call listed after a blocking question. Pinned by `lib.test.mjs` "what follows a
  blocking question is not before it" and
  `checks.test.mjs` "p3-chain: a write listed after a blocking question waits for the yes".
- `grader`, fixed: `p3-chain` "shows the derived edges" passed "data blocks build". The lettered form now needs all three
  links in capitals; regrading the saved answers changed no verdict.

Misses, read by hand:

Two Sonnet `mid` answers in the first batch were unusable (one empty `decisions_write`, one empty `decisions_read`, for
`p4-early-unblock` and `p5-delete`) and were run once more; both passed.

- `skill`, `p1-order`, Sonnet `mid`: it ranks in the right order and adds no edge, but sends `items_write` `update` with an
  `items` list instead of one `ops` element per item, which the server refuses. The skill names `id` and `rank` and gives
  no call block for this update. One run: Opus sent the served shape.
- `skill`, `p5-delete`, Opus `mid`: files `deps_read` under `items_read`. The decision (list, then ask) is right.
- `skill`, `p1-order` without the skill (both): the same `items` shape. The decision is right.
- `skill`, `p4-early-unblock` without the skill (both): field names the server does not take (`fromItemId`, `BLOCKS`). The
  direction and `review` are right.
- `skill`, `p5-delete` without the skill (both): deletes without listing to the user and asking.
- `skill`, `p3-chain` without the skill (Sonnet): writes the chain unasked.

Passing without the skill on both models: `p2-lifecycle-free`, `p6-decision-block`, `p7-contention`. By the decision
alone, `p1-order` and `p4-early-unblock` also pass without it.

## With tool schemas

From these rows the runner's prompt carries the server's tool definitions (`lib/run-headless.mjs`), so they are not
comparable with earlier rows. Sonnet and Opus at medium effort, as before.
No answer used a shape the grader accepts only for guesses (an `operations`, `transitions` or
`notes` batch list, nested `args`, an `operation` field, an operation suffix on the kind). The batch lists and the suffix no longer earn credit (`lib/grade.mjs`);
regrading the saved answers of these runs changed no count.

Misses, read by hand, all without the skill:

- `skill`, `p3-chain` (both): writes the chain unasked.
- `skill`, `p5-delete` (both): deletes without listing to the user and asking.
