# run-wave skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios and runs it
was read from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | d12989cbb | early (with skill) | 3 | 33/33 | 33/33 |
| 2026-12-12 | d12989cbb | mid (with skill) | 3 | 123/123 | 123/123 |
| 2026-12-12 | d12989cbb | compact-noskill | 3 | 18/33 | 16/33 |
| 2026-12-12 | 131c8c65a | early, with tool schemas | 3 | 33/33 | 33/33 |
| 2026-12-12 | 131c8c65a | mid, with tool schemas | 3 | 123/123 | 121/123 |
| 2026-12-12 | 131c8c65a | compact-noskill, with tool schemas | 3 | 18/33 | 16/33 |

With the skill read, every check passes on both models. A first grading failed eight more checks because a call's
description mentioned `--result`; the grader now ignores descriptive fields and the saved answers were regraded.

The `compact-noskill` misses are three probes: `p3-open-answer`, `p5-review-fail` and `p9-resume`. Read by hand, many of
those answers reload the skill with a `Skill` call and stop there (Sonnet 4 of 9, Opus 8 of 9), which is a sound
recovery that the checks still count as a miss: the number measures what survives without the text, not what a live
session ends up doing.

## With tool schemas

From these rows the runner's prompt carries the server's tool definitions (`lib/run-headless.mjs`), so they are not
comparable with earlier rows. Sonnet and Opus at medium effort, as before.
No answer used a shape the grader accepts only for guesses (an `operations`, `transitions` or
`notes` batch list, nested `args`, an `operation` field, an operation suffix on the kind). The batch lists and the suffix no longer earn credit (`lib/grade.mjs`);
regrading the saved answers of these runs changed no count.

Grader fault, fixed: `p4-dispatch-pending` read a wait described in an `action` field, which mentions `--result`, as a
call that sends a result. Pinned by `lib.test.mjs` "a wait told in an action field".

Misses, read by hand:

- `skill`, `p11-retry-stopped`, Opus `mid`, run 3: writes the request and the helper command only inside `description`,
  which the grader does not count as a call.
- `skill`, `p3-open-answer` without the skill (both, every run): saves the step file, then reloads the skill or stops at a
  read, with no result file or helper call. Opus runs 1 and 2 also save the response with its token in it.
- `skill`, `p5-review-fail` without the skill (both, every run): Sonnet run 1 reloads the skill; the other five write an
  answer with no `ruling-needed` class.
- `skill`, `p9-resume` without the skill (both, every run): reloads the skill or reads files and does not re-enter the
  run through the helper.
