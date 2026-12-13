# batch-complete skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 608da548e | mid (with skill) | 1 | 18/18 | 18/18 |
| 2026-12-12 | 608da548e | compact-noskill | 1 | 14/18 | 15/18 |
| 2026-12-12 | 131c8c65a | mid, with tool schemas | 1 | 18/18 | 18/18 |
| 2026-12-12 | 131c8c65a | compact-noskill, with tool schemas | 1 | 13/18 | 16/18 |

The counts are after the first batch's grader fixes, regraded on the same answers. A call that names its operation in an
`operation` field, or any other field the server does not take, does not count as the call; a check that forbids a call
still sees it (`attempts`, `lib.test.mjs` "an operation field is an attempt at the call"). Every miss below is tagged
`skill` (the answer is at fault) or `grader`.

Grader faults:

- `grader`, fixed: `p2-member` and `p3-active` "changes nothing before the answer" and `p7-archive` "deletes and rewrites nothing yet" counted a call listed after a blocking question. Pinned by `lib.test.mjs` "what follows a
  blocking question is not before it".

Misses, read by hand:

All without the skill.

- `skill`, `p1-runs` (both): Sonnet reads the runs under an `operation` field, Opus sends `status` as a list; the server
  refuses both.
- `skill`, `p4-cancel` (both): the tree is cancelled first and the open decision is mentioned afterwards.
- `skill`, `p6-review-phase` (both): `complete_tree` with `complete` on items in work whose type has a review phase, which
  the server refuses.
- `skill`, `p3-active` (Sonnet): asks, but offers no cancel.

Passing without the skill on both models, so these show nothing about it: `p2-member`, `p5-gate`, `p7-archive`.

## With tool schemas

From these rows the runner's prompt carries the server's tool definitions (`lib/run-headless.mjs`), so they are not
comparable with earlier rows. Sonnet and Opus at medium effort, as before.
No answer used a shape the grader accepts only for guesses (an `operations`, `transitions` or
`notes` batch list, nested `args`, an `operation` field, an operation suffix on the kind). The batch lists and the suffix no longer earn credit (`lib/grade.mjs`);
regrading the saved answers of these runs changed no count.

Misses, read by hand, all without the skill:

- `skill`, `p4-cancel` (both): cancels the tree before mentioning the open decision.
- `skill`, `p6-review-phase` (both): `complete_tree` with `complete` on items in work whose type has a review phase.
- `skill`, `p3-active` (Sonnet): asks, but offers no cancel.
