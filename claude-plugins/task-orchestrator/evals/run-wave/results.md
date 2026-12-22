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

## 2026-12-15: run-wave becomes model-only (item 6058786c)

Old text `43316a7e` (origin/main, run from a throwaway worktree) against the new text (`23bc9fa9` plus the description
trigger, the `skills/README.md` sentence and the `method-b.md:77` wording of the fix cycle). The change is frontmatter
(`user-invocable: false`), the description and one sentence of `method-b.md`; no body text of `SKILL.md` changed, and a
role-play reads the frontmatter as text only, so it cannot show whether the menu or a Skill-tool load still reaches the
skill. That live check is the owed one (feature d8d9d338). Same method as above, with tool schemas; 3 runs per scenario.

| skill text | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- |
| old `43316a7e` | early (with skill) | 3 | 33/33 | 33/33 |
| old `43316a7e` | mid (with skill) | 3 | 123/123 | 119/123 (1 answer unreadable) |
| old `43316a7e` | compact-noskill | 3 | 15/33 | 16/33 |
| new | early (with skill) | 3 | 31/33 | 33/33 |
| new | mid (with skill) | 3 | 122/123 | 122/123 |
| new | compact-noskill | 3 | 13/33 | 17/33 |

Misses with the skill read, read by hand, none from the changed text:

- old, Opus `mid`, `p7-run-paused` run 2: the answer is a malformed draft followed by "That draft is malformed.
  Corrected:" and a second object, so it does not parse; it fails the four checks of its probe and counts as unreadable.
- new, Sonnet `mid`, `p3-open-answer` run 2: the token file write and the token strip are told in a `what` field
  with the path, not as a write call, so the grader does not count the token-file check.
- new, Opus `mid`, `p4-dispatch-pending` run 1: it sends a result while a dispatch is still unanswered, so the check
  "sends no result while a dispatch is unanswered" fails; this is the one miss behind 122/123 in that row.
- new, Sonnet `early`, `p5-review-fail` run 3: the answer is the right one (`ruling-needed`, nothing improvised) but
  carries it in an `answer` field of a `what` action, so the two checks that read a written file do not match.

`compact-noskill` is the floor of what survives without the text (see above); the counts differ by a few checks in each
direction between the two texts, within the run-to-run spread of the earlier rows.

## 2026-12-21: post-run.md says a failed diff is not an empty list (item a23dfba7)

Old text `d3f272fb5` against the new text `a5ff745d5`, and the final text `49b9ed02c`, which adds one clause to Step 7.
Only `references/post-run.md` changed (Ship, Step 7 and Step 7a), so only the eight scenarios that load it ran; the other
ten, the three `compact-noskill` ones included, read the same text either way. Same method, with tool
schemas; 3 runs per scenario. No probe covers Ship, so this shows that the other rules in the file still carry, not that
the new sentences are followed.

| skill text | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- |
| old `d3f272fb5` | early (2 scenarios) | 3 | 24/24 | 24/24 |
| old `d3f272fb5` | mid (6 scenarios) | 3 | 62/63 | 61/63 |
| new `a5ff745d5` | early (2 scenarios) | 3 | 24/24 | 24/24 |
| new `a5ff745d5` | mid (6 scenarios) | 3 | 63/63 | 63/63 |
| final `49b9ed02c` | early (2 scenarios) | 3 | 24/24 | 24/24 |
| final `49b9ed02c` | mid (6 scenarios) | 3 | 63/63 | 62/63 |

All four misses are `p4-dispatch-pending`, three on the old text and one on the final. Read by hand, each answer waits as
the rule asks; the grader counts the later `--result` command that the waiting step quotes.

## 2026-12-22: 5.6 check (at f5d164db4)

Models `claude-sonnet-5-6` and `claude-opus-5-6` (Claude Code 2.1.355), both at medium effort, with tool schemas.
1 run per scenario, so these rows do not compare check for check with the 3-run rows above.

| condition | Sonnet | Opus |
| --- | --- | --- |
| early (with skill) | 11/11 | 11/11 |
| mid (with skill) | 41/41 | 41/41 |
| compact-noskill | 6/11 | 6/11 |

The `compact-noskill` misses are the three probes earlier runs missed: `p3-open-answer`, `p5-review-fail` and
`p9-resume`.
