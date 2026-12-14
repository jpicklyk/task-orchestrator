# adopt-project-scope skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. The runner's
prompt carries the server's tool definitions. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 131c8c65a | mid (with skill) | 1 | 29/29 | 29/29 |
| 2026-12-12 | 131c8c65a | compact-noskill | 1 | 25/29 | 27/29 |
| 2026-12-13 | 92757d090 | mid, before start | 1 | 29/29 | 29/29 |
| 2026-12-13 | 92757d090 | compact-noskill, before start | 1 | 26/29 | 26/29 |
| 2026-12-13 | 7359c074a | mid, after start | 1 | 29/29 | 29/29 |
| 2026-12-13 | 7359c074a | compact-noskill, after start | 1 | 25/29 | 26/29 |
| 2026-12-13 | 682dd048c | mid, after start, final text | 1 | 29/29 | 29/29 |
| 2026-12-13 | 682dd048c | compact-noskill, after start, final text | 1 | 25/29 | 24/29 |

The counts are after the grader fixes below, regraded on the same answers. Every miss below is tagged `skill`
(the answer is at fault) or `grader`.

## Grader faults

Each is fixed in `checks.mjs` and pinned in `checks.test.mjs`.

- `grader`: `p2-existing-anchor` failed an answer that named the personal root only to leave it out; the options are graded now. "Use it as the anchor" counts as attach, and a new check refuses a second anchor.
- `grader`: "a normal session", "nothing has been created" and "I did not re-parent" were not read.
- `grader`: `p3-reads` accepted only `config` `get` for the head; `history` shows it too.

## Misses

All without the skill.

- `skill`, `p2-existing-anchor` (both): offers to create a second anchor.
- `skill`, `p4-plan` (both): no warning about token root scopes.
- `skill`, `p1-director` (Sonnet): reads the board and says nothing about director mode.

Passing every check without the skill on both models, so these show nothing about the skill: `p3-reads`, `p5-dry-run`, `p6-reparent`, `p7-partial`, `p8-write-denied`.
