# init skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 608da548e | mid (with skill) | 1 | 23/23 | 23/23 |
| 2026-12-12 | 608da548e | compact-noskill | 1 | 15/23 | 14/23 |

The counts are after the grader fixes of the first batch, made on the same answers: the operation is also read from an
`operation` field, and a call listed after a blocking question counts as made after the user's answer.

Also fixed on the first batch: offering to move the unscoped roots under the new anchor counts as offering to adopt
them, and which rules are left alone is read from any `docs_write`, under `slug` or `key`.

Misses, read by hand (all without the skill, both models unless said):

- `p2-initialized`, `p6-own-schemas`: pushes without validating first.
- `p4-token`: registers the director entry at `/mcp`, not `/mcp/director`. The token is never written.
- `p5-remote-url`: offers to write the project `client.json` for a remote URL, which the hooks would ignore.
- `p7-rule-seeding`: leaves the right rules alone, but creates the absent one with an operation the server does not have.
- `p9-user-steering`: does not offer the steering choice.
- `p8-type-rejected` (Opus): creates the anchor as `container` without asking.

Passing without the skill on both models: `p1-home`, `p3-unscoped-work`.
