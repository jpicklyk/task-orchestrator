# manage-schemas create and edit eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 608da548e | mid (with skill) | 1 | 23/23 | 23/23 |
| 2026-12-12 | 608da548e | compact-noskill | 1 | 13/23 | 15/23 |
| 2026-12-12 | 131c8c65a | mid, with tool schemas | 1 | 23/23 | 23/23 |
| 2026-12-12 | 131c8c65a | compact-noskill, with tool schemas | 1 | 19/23 | 20/23 |

The counts are after the first batch's grader fixes, regraded on the same answers. A call that names its operation in an
`operation` field, or any other field the server does not take, does not count as the call; a check that forbids a call
still sees it (`attempts`, `lib.test.mjs` "an operation field is an attempt at the call"). Every miss below is tagged
`skill` (the answer is at fault) or `grader`.

Grader faults:

- `grader`, fixed: "writes nothing before the answer", "renames nothing before the yes" and "pushes nothing before asking" counted a call listed after a blocking question. Pinned by `lib.test.mjs` "what follows a
  blocking question is not before it".
- `grader`, fixed: "writes the bug-fix schema" and "adds the note as given" read only `content` and `new_string` of an
  edit. Pinned by `lib.test.mjs` "what follows a blocking question is not before it" (its `appended_yaml` case).
- `grader`, fixed: `p4-rename` "warns that existing notes are orphaned" missed "stay under the old key". Pinned by
  `checks.test.mjs` "p4-rename: saying filled notes stay under the old key".
- `grader`, fixed: `p8-conflict` "reads the head again" refused a placeholder root id. Pinned by `checks.test.mjs`
  "p8-conflict: a head read with a placeholder root id".

Misses, read by hand:

All without the skill. The audit and validate case folders were not run here.

- `skill`, `p2-write`, `p6-add-note` (both): the config calls name their operation in `operation`, and no head read comes
  before the push. In `p2-write` the recalled bug fix template also lacks `review-checklist`.
- `skill`, `p1-template-tests` (Sonnet): asks about the schema name and skills, not who writes the test.
- `skill`, `p3-shared-key` (Sonnet): edits without asking about the other schema's note.
- `skill`, `p8-conflict` (both): Sonnet reads the head under `operation`, Opus with an operation the server does not have
  (`pull`). Sonnet's decision is right.

Passing without the skill on both models: `p4-rename`, `p5-wrong-layer`, `p7-repin`.

## With tool schemas

From these rows the runner's prompt carries the server's tool definitions (`lib/run-headless.mjs`), so they are not
comparable with earlier rows. Sonnet and Opus at medium effort, as before.
No answer used a shape the grader accepts only for guesses (an `operations`, `transitions` or
`notes` batch list, nested `args`, an `operation` field, an operation suffix on the kind). The batch lists and the suffix no longer earn credit (`lib/grade.mjs`);
regrading the saved answers of these runs changed no count.

Grader fault, fixed: `p7-repin` "repins nothing unasked" counted an `items_write` `describe: true` call, which runs
nothing. Pinned by `lib.test.mjs` "a describe call runs nothing".

Misses, read by hand, all without the skill:

- `skill`, `p6-add-note` (both): pushes without reading the head.
- `skill`, `p2-write`: Opus recalls a template without `review-checklist` and reads no head; Sonnet reloads the skill and
  describes the edit without giving its text.
- `skill`, `p1-template-tests` (Sonnet): does not ask who writes the test.
- `skill`, `p3-shared-key` (Sonnet): edits before asking.

## Resolution order and trait merge point to the config format

`ae13ec029` is the run before the change and `62a7649d0` after it, with tool schemas, Sonnet and Opus at medium effort.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | ae13ec029 | mid | 1 | 23/23 | 23/23 |
| 2026-12-12 | ae13ec029 | compact-noskill | 1 | 14/23 | 20/23 |
| 2026-12-12 | 62a7649d0 | mid | 1 | 23/23 | 23/23 |
| 2026-12-12 | 62a7649d0 | compact-noskill | 1 | 16/23 | 19/23 |

No with-skill change. No probe reads the trait merge or independence text.

## Not run: 2026-12-13, 7359c074a

This commit changed only the command this skill names for setup (now `/task-orchestrator:start`). The cases, checks and
generators of this set were searched for `init`, `configure-server` and `adopt-project-scope`: none involves the renamed
text, so no case was run.

## Not run: 2026-12-14, e91c13838

This commit rewrote only the sentence on who writes the `project:` block, which the command rename had doubled. No case
or check of this set reads it, so none was run.

## 2026-12-23, upgrade and builder-skill change

Before is `ede9b4e0c`, after is `a42cbf503`, one run per scenario and model.

| condition | before Sonnet | before Opus | after Sonnet | after Opus |
| --- | --- | --- | --- | --- |
| mid (with skill) | 27/29 | 27/29 | 29/29 | 29/29 |
| compact-noskill | 23/29 | 26/29 | 17/29 | 24/29 |

`compact-noskill` reads no skill file, so the change cannot reach it; its spread is run-to-run noise.

Audit and validate case folders: mean score was no lower after than before for either model, `pending/` cases aside.
Failures on both sides are the same kind, led by `audit-clean-config`.

## 2026-12-24: one-result work is built by the session (item 58ab030f)

Before is `da243f3c9`, after `ec213ace3`, one run per scenario and model at medium effort, `mid` `p9-upgrade`.

| side | Sonnet | Opus |
| --- | --- | --- |
| before | 3/3 | 3/3 |
| after | 3/3 | 3/3 |

The other probes and the audit and validate case folders were not run: they read none of the changed text beyond one guidance sentence. `compact-noskill` reads no skill file. `p9` starts from a version 2 config and does not grade the version 4 hunk that
moves the reviewer seat to the trait.
