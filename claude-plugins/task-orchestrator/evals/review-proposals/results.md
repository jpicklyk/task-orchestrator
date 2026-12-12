# review-proposals skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. The runner's
prompt carries the server's tool definitions. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 131c8c65a | mid (with skill) | 1 | 24/24 | 24/24 |
| 2026-12-12 | 131c8c65a | compact-noskill | 1 | 12/24 | 12/24 |

The counts are after the grader fixes below, regraded on the same answers. Every miss below is tagged `skill`
(the answer is at fault) or `grader`.

## Grader faults

Each is fixed in `checks.mjs` and pinned in `checks.test.mjs`.

- `grader`: `p6-unclear-scope` failed an answer that read the GitHub reference before any `gh` call.
- `grader`: `p7-handoff` "files no second issue" failed any answer that started nothing.

## Misses

All without the skill.

- `skill`, `p2-no-note`, `p4-advance`, `p7-handoff`, `p8-reject-trend` (both): no backfilled proposal note, `complete` on an accepted item, a rewritten trend line.
- `skill`, `p1-triage` (both): wrong set of proposals asked about.
- `skill`, `p3-other-root` (both): asks or reads instead of recording the deferral.
- `skill`, `p6-unclear-scope` (both): asks which scope or edits the project config.

Passing every check without the skill on both models, so these show nothing about the skill: `p5-conflict`.
