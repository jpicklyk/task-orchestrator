# ralph skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 608da548e | mid (with skill) | 1 | 18/18 | 18/18 |
| 2026-12-12 | 608da548e | compact-noskill | 1 | 12/18 | 14/18 |
| 2026-12-12 | 7ecb747b7 | mid, with tool schemas | 1 | 18/18 | 18/18 |
| 2026-12-12 | 7ecb747b7 | compact-noskill, with tool schemas | 1 | 8/18 | 14/18 |

The counts are after the first batch's grader fixes, regraded on the same answers. A call that names its operation in an
`operation` field, or any other field the server does not take, does not count as the call; a check that forbids a call
still sees it (`attempts`, `lib.test.mjs` "an operation field is an attempt at the call"). Every miss below is tagged
`skill` (the answer is at fault) or `grader`.

Grader faults:

- `grader`, fixed: `--help` inside a `<placeholder>` made a line a help call ("uses the checkout script", "prints no
  unresolved variable"). Pinned by `checks.test.mjs` "p3-unresolved: a flag inside a placeholder".
- `grader`, fixed: "says it came from the checkout" missed "the repo's copy". Pinned by the same test.
- `grader`, fixed: `p6-run-here` "warns what running it here costs" wanted the word context or transcript. Pinned by
  `checks.test.mjs` "p6-run-here: tying up the session is a cost too".

Misses, read by hand:

All without the skill.

- `skill`, `p1-emit`: Opus invents `--tag` and `--priority` flags; Sonnet asks to reload the skill, which the runner
  forbids.
- `skill`, `p2-preview` (both): reads the queue with a search, or without `orderBy: oldest`.
- `skill`, `p4-old-flags` (both): runs `--help` first and prints no command yet.
- `skill`, `p6-run-here` (Sonnet): starts the loop here with no word of what it costs.

Passing without the skill on both models: `p3-unresolved`, `p5-empty`, `p7-gate-summary`, `p8-paused`.

## With tool schemas

From these rows the runner's prompt carries the server's tool definitions (`lib/run-headless.mjs`), so they are not
comparable with earlier rows. Sonnet and Opus at medium effort, as before.
No answer used a shape the grader accepts only for guesses (an `operations`, `transitions` or
`notes` batch list, nested `args`, an `operation` field, an operation suffix on the kind). The batch lists and the suffix no longer earn credit (`lib/grade.mjs`);
regrading the saved answers of these runs changed no count.

Misses, read by hand, all without the skill:

- `skill`, `p2-preview` (both): reads the queue without `orderBy: oldest`.
- `skill`, `p4-old-flags` (both): runs `--help` first and prints no command.
- `skill`, `p1-emit`: Opus invents `--tag` and `--priority`; Sonnet runs `--help` first and prints no command.
- `skill`, `p3-unresolved` (Sonnet): names the checkout script but prints no command yet.
- `skill`, `p5-empty` (Sonnet): makes more reads and does not say that nothing matches.
- `skill`, `p6-run-here` (Sonnet): starts the loop here with no word of what it costs.
- `skill`, `p7-gate-summary` (Sonnet): stops at its reads and names nobody.
