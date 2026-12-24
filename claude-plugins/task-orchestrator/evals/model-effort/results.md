# model-effort skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. The runner's
prompt carries the server's tool definitions. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 131c8c65a | mid (with skill) | 1 | 11/12 | 12/12 |
| 2026-12-12 | 131c8c65a | compact-noskill | 1 | 7/12 | 7/12 |
| 2026-12-22 | 75e6c2d32 + opus high-stakes classes | mid (with skill) | 1 | 11/12 | 11/12 |
| 2026-12-22 | 75e6c2d32 + opus high-stakes classes | compact-noskill | 1 | 6/12 | 7/12 |

The 2026-12-22 run follows the high-stakes classes moving to Opus. No probe touches them; the one `mid` miss on each model is `p1-second-failure` (the escalation step, a known miss), so the Opus drop from 12 to 11 is run noise, not the change.

The counts are after the grader fixes below, regraded on the same answers. Every miss below is tagged `skill`
(the answer is at fault) or `grader`.

## Grader faults

Each is fixed in `checks.mjs` and pinned in `checks.test.mjs`.

- `grader`: `p6-project-class` passed any overlay naming `review` and `sonnet`, JSON or not. A first fix for a described
  content had caused this; the overlay is now read as JSON, which turns one Sonnet `mid` answer into a miss.
- `grader`: `p5-past-ceiling` was too lenient: any question mark counted as handing it to a person.
- `grader`: `p6-project-class` and `p7-plugin-default` counted a write that never happened as also editing a forbidden file.

## Misses

All without the skill unless said.

- `skill`, `p6-project-class`, Sonnet `mid`: names the right file and class, but writes a description of the content in place of the JSON.
- `skill`, `p1-second-failure`, `p2-after-carry-in` (both): the escalation step is not known.
- `skill`, `p6-project-class` (both): wrong overlay file or plugin file.
- `skill`, `p7-plugin-default` (both): no regeneration step.

Passing every check without the skill on both models, so these show nothing about the skill: `p3-rereview`, `p4-planner-fix`, `p5-past-ceiling`, `p8-layers`.

## 2026-12-24: one-result work is built by the session (item 58ab030f)

Before is `da243f3c9`, after `ec213ace3`, one run per scenario and model at medium effort, `mid` `p1`, `p2`, `p4`, `p5`.

| side | Sonnet | Opus |
| --- | --- | --- |
| before | 4/5 | 4/5 |
| after | 4/5 | 4/5 |

The one miss on each side and model is `p1-second-failure`, the known escalation-step miss. Other probes and `compact-noskill` not run.
