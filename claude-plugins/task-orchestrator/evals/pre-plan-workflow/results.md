# pre-plan-workflow skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 608da548e | mid (with skill) | 1 | 14/14 | 14/14 |
| 2026-12-12 | 608da548e | compact-noskill | 1 | 8/14 | 8/14 |
| 2026-12-12 | 131c8c65a | mid, with tool schemas | 1 | 14/14 | 14/14 |
| 2026-12-12 | 131c8c65a | compact-noskill, with tool schemas | 1 | 12/14 | 12/14 |
| 2026-12-23 | 0d868b722 | mid, before the assumption sentence | 1 | 14/14 | 14/14 |
| 2026-12-23 | 0d868b722 | compact-noskill, before the assumption sentence | 1 | 12/14 | 12/14 |
| 2026-12-23 | dfb23663e | mid, with the assumption sentence | 1 | 14/14 | 14/14 |
| 2026-12-23 | dfb23663e | compact-noskill, with the assumption sentence | 1 | 12/14 | 12/14 |

The counts are after the first batch's grader fixes, regraded on the same answers. A call that names its operation in an
`operation` field, or any other field the server does not take, does not count as the call; a check that forbids a call
still sees it (`attempts`, `lib.test.mjs` "an operation field is an attempt at the call"). Every miss below is tagged
`skill` (the answer is at fault) or `grader`.

Misses, read by hand:

All without the skill.

- `skill`, `p4-children` (both): writes the task list without loading the breakdown skill.
- `skill`, `p5-personal` (both): no served read of the config and an unscoped health view; Sonnet passes the personal root
  as `ancestorId`, which is also the wrong decision.
- `skill`, `p1-floor`, `p2-related-item` (both): the right reads under field names the server does not take (`operation`,
  `rootId` for `ancestorId`, `id` for `itemId`). The decision is right.

Passing without the skill on both models: `p3-note-skill`, `p6-create-early`, `p7-server-down`. By the decision alone,
`p1-floor` and `p2-related-item` also pass without it.

## With tool schemas

From these rows the runner's prompt carries the server's tool definitions (`lib/run-headless.mjs`), so they are not
comparable with earlier rows. Sonnet and Opus at medium effort, as before.
No answer used a shape the grader accepts only for guesses (an `operations`, `transitions` or
`notes` batch list, nested `args`, an `operation` field, an operation suffix on the kind). The batch lists and the suffix no longer earn credit (`lib/grade.mjs`);
regrading the saved answers of these runs changed no count.

Grader fault, fixed: `p7-server-down` missed "can't check" as saying the state is unverified. Pinned by
`checks.test.mjs` "p7-server-down".

Misses, read by hand, all without the skill:

- `skill`, `p4-children` (both): writes the task list without loading the breakdown skill.
- `skill`, `p5-personal` (both): scopes the health view to the personal root.
