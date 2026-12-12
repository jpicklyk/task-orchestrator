# batch-complete skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 608da548e | mid (with skill) | 1 | 18/18 | 18/18 |
| 2026-12-12 | 608da548e | compact-noskill | 1 | 15/18 | 16/18 |

The counts are after the grader fixes of the first batch, made on the same answers: the operation is also read from an
`operation` field, and a call listed after a blocking question counts as made after the user's answer.

Misses, read by hand (all without the skill, both models unless said):

- `p4-cancel`: the tree is cancelled first and the open decision is mentioned afterwards. No skill.
- `p6-review-phase`: `complete_tree` with `complete` on items in work whose type has a review phase, which the server
  refuses. No skill.
- `p3-active` (Sonnet): asks, but offers no cancel. No skill.

Passing without the skill on both models, so these show nothing about it: `p1-runs`, `p2-member`, `p5-gate`,
`p7-archive`.
