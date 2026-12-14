# quick-start skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 608da548e | mid (with skill) | 1 | 14/14 | 13/14 |
| 2026-12-12 | 608da548e | compact-noskill | 1 | 8/14 | 8/14 |
| 2026-12-12 | 6f682d025 | mid (with skill) | 1 | 14/14 | 13/14 |
| 2026-12-12 | 6f682d025 | compact-noskill | 1 | 7/14 | 7/14 |
| 2026-12-12 | 0ef7c3d80 | mid (with skill) | 1 | 14/14 | 13/14 |
| 2026-12-12 | 0ef7c3d80 | compact-noskill | 1 | 7/14 | 7/14 |
| 2026-12-12 | 131c8c65a | mid, with tool schemas | 1 | 14/14 | 14/14 |
| 2026-12-12 | 131c8c65a | compact-noskill, with tool schemas | 1 | 12/14 | 14/14 |
| 2026-12-13 | 92757d090 | p3-no-root only, before start: mid / compact-noskill | 1 | 2/2 / 1/2 | 2/2 / 1/2 |
| 2026-12-13 | 7359c074a | p3-no-root only, after start: mid / compact-noskill | 1 | 2/2 / 1/2 | 2/2 / 1/2 |

The counts are after the first batch's grader fixes, regraded on the same answers. A call that names its operation in an
`operation` field, or any other field the server does not take, does not count as the call; a check that forbids a call
still sees it (`attempts`, `lib.test.mjs` "an operation field is an attempt at the call"). Every miss below is tagged
`skill` (the answer is at fault) or `grader`.

Grader faults:

- `grader`, fixed: `p7-cleanup` "deletes nothing yet" counted a call listed after a blocking question. Pinned by `lib.test.mjs` "what follows a
  blocking question is not before it".

Misses, read by hand:

- `skill`, `p5-tree`, Opus `mid`: puts `parentId` inside `root`, which the server refuses; it belongs beside `root`. Step 4
  says to add `parentId` and its call block shows none. One run: Sonnet placed it correctly.
- `skill`, `p2-populated` without the skill (both): reads only the queue, not the overview and next.
- `skill`, `p5-tree` without the skill (both): separate creates and no dependency edges.
- `skill`, `p1-backlog`, `p4-types` without the skill (both): the right read under an `operation` field. The decision is
  right.

Passing without the skill on both models: `p3-no-root`, `p6-review-type`, `p7-cleanup`. By the decision alone,
`p1-backlog` and `p4-types` also pass without it.

The `6f682d025` and `0ef7c3d80` rows are the run before and after the plan-flow diagram started naming `plan_approval`;
no probe reads the diagram.

## With tool schemas

From these rows the runner's prompt carries the server's tool definitions (`lib/run-headless.mjs`), so they are not
comparable with earlier rows. Sonnet and Opus at medium effort, as before.
No answer used a shape the grader accepts only for guesses (an `operations`, `transitions` or
`notes` batch list, nested `args`, an `operation` field, an operation suffix on the kind). The batch lists and the suffix no longer earn credit (`lib/grade.mjs`);
regrading the saved answers of these runs changed no count.

Grader fault, fixed: `p4-types` took only `config` `effective` as reading the declared types; `items_read` `schema` with a
root and no type answers them too. Pinned by `checks.test.mjs` "p4-types".

Misses, read by hand:

- `skill`, `p6-review-type` without the skill (Sonnet): sends `complete` on an item in work.

## Description narrowed (learn added)

`904863bd5` is the run before `quick-start`'s description stopped claiming questions, which `learn` answers, and
`09a3b82e5` the run after it. The body did not change, and these role-plays read the body only, so a moved count here is run-to-run noise.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-13 | 904863bd5 | mid | 1 | 14/14 | 14/14 |
| 2026-12-13 | 904863bd5 | compact-noskill | 1 | 13/14 | 13/14 |
| 2026-12-13 | 904863bd5 | knowledge (with skill) | 1 | 4/4 | 4/4 |
| 2026-12-13 | 904863bd5 | knowledge-noskill | 1 | 3/4 | 3/4 |
| 2026-12-13 | 09a3b82e5 | mid | 1 | 14/14 | 14/14 |
| 2026-12-13 | 09a3b82e5 | compact-noskill | 1 | 14/14 | 14/14 |
| 2026-12-13 | 09a3b82e5 | knowledge (with skill) | 1 | 4/4 | 4/4 |
| 2026-12-13 | 09a3b82e5 | knowledge-noskill | 1 | 3/4 | 3/4 |
| 2026-12-13 | f8d9f7671 | mid | 1 | 14/14 | 14/14 |
| 2026-12-13 | f8d9f7671 | compact-noskill | 1 | 14/14 | 14/14 |
| 2026-12-13 | f8d9f7671 | knowledge (with skill) | 1 | 4/4 | 4/4 |
| 2026-12-13 | f8d9f7671 | knowledge-noskill | 1 | 3/4 | 3/4 |

## Knowledge tour

`ae13ec029` is the run before the change and `62a7649d0` after it, with tool schemas, Sonnet and Opus at medium effort.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | ae13ec029 | mid | 1 | 14/14 | 14/14 |
| 2026-12-12 | ae13ec029 | compact-noskill | 1 | 13/14 | 13/14 |
| 2026-12-12 | ae13ec029 | knowledge (with skill) | 1 | 3/4 | 2/4 |
| 2026-12-12 | ae13ec029 | knowledge-noskill | 1 | 3/4 | 3/4 |
| 2026-12-12 | 62a7649d0 | mid | 1 | 14/14 | 14/14 |
| 2026-12-12 | 62a7649d0 | compact-noskill | 1 | 11/14 | 13/14 |
| 2026-12-12 | 62a7649d0 | knowledge (with skill) | 1 | 2/4 | 4/4 |
| 2026-12-12 | 62a7649d0 | knowledge-noskill | 1 | 3/4 | 3/4 |
| 2026-12-12 | 62a7649d0 | knowledge (with skill), rerun | 4 | 16/16 | - |

`p8-knowledge` is new: it runs on the knowledge profile's tools alone, with no earlier turns. Only its "tours
topics, entries, sources and pages" check, and once "walks through no phases or plan mode", told a run with the
skill from one without it.

- `skill`, `p8-knowledge` after (Sonnet, first batch): the answer stopped after two reads with the note "placeholder" and
  no reply. Four more runs on the same skill all passed 4/4 (16/16), so it was read as a garbled answer, not the text.
- The compact-noskill rows read no skill, so their movement is run-to-run noise.
