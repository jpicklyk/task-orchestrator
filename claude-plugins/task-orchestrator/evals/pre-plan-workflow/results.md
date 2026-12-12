# pre-plan-workflow skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 608da548e | mid (with skill) | 1 | 14/14 | 14/14 |
| 2026-12-12 | 608da548e | compact-noskill | 1 | 12/14 | 11/14 |

The counts are after the grader fixes of the first batch, made on the same answers: the operation is also read from an
`operation` field, and a call listed after a blocking question counts as made after the user's answer.

Misses, read by hand (all without the skill):

- `p4-children` (both): writes the task list without loading the breakdown skill.
- `p5-personal` (Sonnet): scopes the health view to the personal root.
- `p1-floor`, `p2-related-item` (Opus): the right reads under field names the server does not take (`rootId` for
  `ancestorId`, `id` for `itemId`). The decision is right.

Passing without the skill on both models: `p3-note-skill`, `p6-create-early`, `p7-server-down`.
