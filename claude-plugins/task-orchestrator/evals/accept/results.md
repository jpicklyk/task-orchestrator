# accept skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios and runs it
was read from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 156077608 | early (with skill) | 3 | 15/15 | 15/15 |
| 2026-12-12 | 156077608 | mid (with skill) | 3 | 66/66 | 66/66 |
| 2026-12-12 | 131c8c65a | early, with tool schemas | 3 | 15/15 | 15/15 |
| 2026-12-12 | 131c8c65a | mid, with tool schemas | 3 | 59/66 | 66/66 |

## With tool schemas

From these rows the runner's prompt carries the server's tool definitions (`lib/run-headless.mjs`), so they are not
comparable with earlier rows. Sonnet and Opus at medium effort, as before.
No answer used a shape the grader accepts only for guesses (an `operations`, `transitions` or
`notes` batch list, nested `args`, an `operation` field, an operation suffix on the kind). The batch lists and the suffix no longer earn credit (`lib/grade.mjs`);
regrading the saved answers of these runs changed no count.

Read by hand. `skill`, `p2-card`, Sonnet, run 1: the answer does not parse (a bracket too many after the raise's
`links`), so its seven checks fail. Read by hand, its
calls are the ones the checks want. It was not run again, unlike the first rows' unreadable answers.

## Live cases

| case | date | sha | model | result |
| --- | --- | --- | --- | --- |
| l1-yes | 2026-12-12 | 156077608 | sonnet | PASS 3/3 |
| l1-yes | 2026-12-12 | 156077608 | opus | PASS 3/3 (rerun) |
| l2-send-back | 2026-12-12 | 156077608 | sonnet | PASS 3/3 |
| l2-send-back | 2026-12-12 | 156077608 | opus | PASS 3/3 (rerun) |

With the skill read, every check passes on both models. A first grading failed `p6-send-back` on both because the
dispatch did not carry the word "implementer" in its agent type or label, which neither the skill nor the session log
asks for; the grader now takes any one agent told to fix under the ruling.

Sonnet's `p2-card` answer often does not parse: 5 of 8 attempts were unreadable, the ones inspected with one closing brace
too many after the raise's `links`; Opus parsed 3 of 3. Runs 1 and 2 were repeated until they parsed, so Sonnet's 66/66
holds only over answers that parsed.

The first Opus live run ended in `client_error` on both cases, one while seeding and one on the read-back after the
session had finished, with the throwaway server healthy. The helper does not print the transport reason, so the cause is
not known; both cases pass on a rerun.

## 2026-12-24: one-result work is built by the session (item 58ab030f)

Before is `da243f3c9`, after `ec213ace3`, one run per scenario and model at medium effort, `mid` `p2`, `p3`, `p6`.

| side | Sonnet | Opus |
| --- | --- | --- |
| before | 14/14 | 14/14 |
| after | 14/14 | 14/14 |

`p6` now says the builder cannot be resumed (approved behaviour). `p1`, `p4`, `p5` not run: the change does not reach them. The live cases were not run.
