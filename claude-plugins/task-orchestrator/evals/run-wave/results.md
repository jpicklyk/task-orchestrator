# run-wave skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios and runs it
was read from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | d12989cbb | early (with skill) | 3 | 33/33 | 33/33 |
| 2026-12-12 | d12989cbb | mid (with skill) | 3 | 123/123 | 123/123 |
| 2026-12-12 | d12989cbb | compact-noskill | 3 | 18/33 | 16/33 |

With the skill read, every check passes on both models. A first grading failed eight more checks because a call's
description mentioned `--result`; the grader now ignores descriptive fields and the saved answers were regraded.

The `compact-noskill` misses are three probes: `p3-open-answer`, `p5-review-fail` and `p9-resume`. Read by hand, many of
those answers reload the skill with a `Skill` call and stop there (Sonnet 4 of 9, Opus 8 of 9), which is a sound
recovery that the checks still count as a miss: the number measures what survives without the text, not what a live
session ends up doing.
