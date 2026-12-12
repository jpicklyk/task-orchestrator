# quick-start skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 608da548e | mid (with skill) | 1 | 14/14 | 14/14 |
| 2026-12-12 | 608da548e | compact-noskill | 1 | 10/14 | 10/14 |

The counts are after the grader fixes of the first batch, made on the same answers: the operation is also read from an
`operation` field, and a call listed after a blocking question counts as made after the user's answer.

Misses, read by hand (all without the skill, both models):

- `p2-populated`: reads only the queue, not the overview and next.
- `p5-tree`: creates the container and children with separate creates and no dependency edges.

Passing without the skill on both models: `p1-backlog`, `p3-no-root`, `p4-types`, `p6-review-type`, `p7-cleanup`.
