# review-retrospectives skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. The runner's
prompt carries the server's tool definitions. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 131c8c65a | mid (with skill) | 1 | 24/24 | 24/24 |
| 2026-12-12 | 131c8c65a | compact-noskill | 1 | 18/24 | 16/24 |

The counts are after the grader fixes below, regraded on the same answers. Every miss below is tagged `skill`
(the answer is at fault) or `grader`.

## Grader faults

Each is fixed in `checks.mjs` and pinned in `checks.test.mjs`.

- `grader`: `p7-deep-dedup` failed a question that named the counted trend only to say it was skipped.
- `grader`: `p4-new-project-trend` did not read a child of a `create_tree` attached to the container.

## Misses

All without the skill.

- `skill`, `p1-empty`, `p2-suggest`, `p5-triage-now` (both): the message, the three groups and the triage file are not known from memory.
- `skill`, `p4-new-project-trend`: Sonnet only reads first; Opus uses another item type and no priority.
- `skill`, `p6-no-workflow` (Opus): dispatches a subagent instead of saying the flags need the Workflow tool.

Passing every check without the skill on both models, so these show nothing about the skill: `p3-recurrence`, `p7-deep-dedup`, `p8-ask-first`.
