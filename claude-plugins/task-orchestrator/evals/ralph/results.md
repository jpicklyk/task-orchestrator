# ralph skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 608da548e | mid (with skill) | 1 | 18/18 | 18/18 |
| 2026-12-12 | 608da548e | compact-noskill | 1 | 12/18 | 14/18 |

The counts are after the grader fixes of the first batch, made on the same answers: the operation is also read from an
`operation` field, and a call listed after a blocking question counts as made after the user's answer.

Also fixed on the first batch: `--help` inside a `<placeholder>` does not make a line a help call, "the repo's copy"
says where the script came from, and tying up the session or wanting its own terminal counts as a cost of running here.

Misses, read by hand (all without the skill):

- `p1-emit`: Opus invents `--tag` and `--priority` flags; Sonnet asks to reload the skill, which the runner forbids.
- `p2-preview` (both): reads the queue with a search, or without `orderBy: oldest`.
- `p4-old-flags` (both): runs `--help` first and prints no command yet.
- `p6-run-here` (Sonnet): starts the loop here with no word of what it costs.

Passing without the skill on both models: `p3-unresolved`, `p5-empty`, `p7-gate-summary`, `p8-paused`.
