# manage-schemas create and edit eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 608da548e | mid (with skill) | 1 | 23/23 | 23/23 |
| 2026-12-12 | 608da548e | compact-noskill | 1 | 18/23 | 19/23 |

The counts are after the grader fixes of the first batch, made on the same answers: the operation is also read from an
`operation` field, and a call listed after a blocking question counts as made after the user's answer.

Also fixed on the first batch: a rename warning that says filled notes "stay under" the old key counts, and a head read
with a placeholder root id counts. The audit and validate case folders were not run here.

Misses, read by hand (all without the skill):

- `p2-write`, `p6-add-note` (both): pushes without reading the head first. No skill. In `p2-write` the recalled bug fix
  template also lacks `review-checklist`.
- `p1-template-tests` (Sonnet): asks about the schema name and skills, not who writes the test.
- `p3-shared-key` (Sonnet): edits without asking about the other schema's note.
- `p8-conflict` (Opus): reads the head with an operation the server does not have (`pull`).

Passing without the skill on both models: `p4-rename`, `p5-wrong-layer`, `p7-repin`.
