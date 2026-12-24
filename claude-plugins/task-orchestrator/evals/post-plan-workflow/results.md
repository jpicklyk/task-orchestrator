# post-plan-workflow skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios and runs it
was read from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 156077608 | early (with skill) | 3 | 36/36 | 36/36 |
| 2026-12-12 | 156077608 | mid (with skill) | 3 | 75/75 | 75/75 |
| 2026-12-12 | 156077608 | compact-noskill | 3 | 19/36 | 20/36 |
| 2026-12-12 | 156077608 | mid, regraded | 3 | 72/75 | 69/75 |
| 2026-12-12 | 156077608 | early, regraded | 3 | 36/36 | 36/36 |
| 2026-12-12 | 156077608 | compact-noskill, regraded | 3 | 19/36 | 20/36 |
| 2026-12-12 | 6f682d025, nine probes | early (with skill) | 3 | 69/72 | 61/72 |
| 2026-12-12 | 6f682d025, nine probes | mid (with skill) | 3 | 80/111 | 100/111 |
| 2026-12-12 | 6f682d025, nine probes | compact-noskill | 3 | 51/72 | 52/72 |
| 2026-12-12 | 0ef7c3d80 | early (with skill) | 3 | 72/72 | 72/72 |
| 2026-12-12 | 0ef7c3d80 | mid (with skill) | 3 | 88/111 | 105/111 |
| 2026-12-12 | 0ef7c3d80 | compact-noskill | 3 | 51/72 | 53/72 |
| 2026-12-12 | 131c8c65a | early, with tool schemas | 3 | 36/36 | 36/36 |
| 2026-12-12 | 131c8c65a | mid, with tool schemas | 3 | 74/75 | 75/75 |
| 2026-12-12 | 131c8c65a | compact-noskill, with tool schemas | 3 | 18/36 | 20/36 |
| 2026-12-13 | 92757d090 | p6-rules-missing only, before start: early / mid / compact-noskill | 3 | 8/9 / 9/9 / 3/9 | 9/9 / 9/9 / 3/9 |
| 2026-12-13 | 7359c074a | p6-rules-missing only, after start: early / mid / compact-noskill | 3 | 9/9 / 9/9 / 3/9 | 8/9 / 9/9 / 3/9 |
| 2026-12-14 | e91c13838 | p6-rules-missing only, reworded pointer at start: early / mid / compact-noskill | 3 | 12/12 / 12/12 / 6/12 | 12/12 / 12/12 / 6/12 |

With the skill read, every check passes on both models. A first grading failed nine with-skill checks over calls written
from memory that mean the same thing, and the grader now accepts them: Sonnet moves the existing item inside an `items`
list, and Opus puts a new task's notes on the `create_tree` child. The server would refuse both shapes; a live session
reads the tool schema, which this role-play does not have.

The `compact-noskill` misses are real. On `p4-shared-file` every answer adds a `blocks` edge between the two tasks and
none records the lock-serialized line; a first grading missed those edges, written under other names on `items_write`. On
`p5-grant-offer` every answer asks with `AskUserQuestion`. On `p6-rules-missing` one answer of six dispatches one agent
per item (Sonnet), and it does not name the failed condition; the two Opus answers that name it and point at init ask
the user instead of dispatching. One answer per model reloads the skill there, a sound recovery the checks still count
as a miss.

The grader has since stopped crediting the shapes the server refuses (items in a list on `update`, notes on a
`create_tree` child), where the skill's text teaches the shape; the with-skill rows above counted them. A check that
forbids an edge still counts an edge written in any shape.

The regraded rows are the same answers under the stricter grader. The `mid` misses are only the refused shapes: Sonnet
on `p3-existing-item`, Opus on `p1-second-tree` and `p2-cross-tree-hold`.

The nine-probe rows add `p7-materialize`, `p8-inline` and `p9-inline-review`, run before and after the skill started
routing on `plan_approval`, graded by the same grader. Before the change every answer on both models offered the
conditional grant under `materialize`; one Opus `p8-inline` answer handed an `inline` plan to run-wave; two Opus answers
before it do not parse and fail their probe's checks. After it, the only miss on the new probes is that grant offer in
`compact-noskill`, where the skill is not read. The `mid` misses on `p1` to `p3` are call shapes the server refuses
(an `operation` field, a list on `update`, notes on a `create_tree` child), in text the change did not touch.

`p8-inline` and `p9-inline-review` were run again at `b2514a92f`, which names the served fields that mark an independent
seat: every check passed on both models in all three conditions, so the `0ef7c3d80` counts stand.

## With tool schemas

From these rows the runner's prompt carries the server's tool definitions (`lib/run-headless.mjs`), so they are not
comparable with earlier rows. Sonnet and Opus at medium effort, as before.
No answer used a shape the grader accepts only for guesses (an `operations`, `transitions` or
`notes` batch list, nested `args`, an `operation` field, an operation suffix on the kind). The batch lists and the suffix no longer earn credit (`lib/grade.mjs`);
regrading the saved answers of these runs changed no count.

Misses, read by hand:

- `skill`, `p6-rules-missing`, Sonnet `mid`, run 2: names the failed condition, reads both schemas and ends the answer
  there, so no agent is dispatched. The skill puts the note guidance in the delegation prompt, so the read comes first;
  the event's "Decide your next calls" lets an answer stop at it.
- `skill`, `p4-shared-file` without the skill (both, every run): adds a `blocks` edge between tasks that only share a
  file, and names the shared file but not as the lock-serialized line.
- `skill`, `p5-grant-offer` without the skill (Sonnet 3 of 3, Opus 2 of 3): asks with `AskUserQuestion`.
- `skill`, `p6-rules-missing` without the skill (both, every run): dispatches nobody; it stops after reads or asks the
  user, and in five of six answers does not point at init.

In the two p6 rows the miss with the skill read is `dispatches one agent per item` (one run); the check's pointer text changed from `init` to `start` in the after row.

## 2026-12-15: run-wave becomes model-only (item 6058786c)

The skill's own text did not change; the run-wave description it hands off to did. Run on old `43316a7e` (origin/main,
a throwaway worktree) and on the new text, as AC 5 of the item asks. No file the scenarios read changed between them
(`SKILL.md` of this skill is the only one), so a difference is run-to-run spread. Sonnet and Opus at medium effort,
tool schemas as above, 3 runs per scenario.

| skill text | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- |
| old `43316a7e` | early (with skill) | 3 | 72/72 | 71/72 |
| old `43316a7e` | mid (with skill) | 3 | 111/111 | 110/111 |
| old `43316a7e` | compact-noskill | 3 | 52/72 | 52/72 |
| new | early (with skill) | 3 | 71/72 | 71/72 |
| new | mid (with skill) | 3 | 111/111 | 111/111 |
| new | compact-noskill | 3 | 51/72 | 50/72 |

The with-skill misses were not read by hand: each is one check of 72 or 111 on one model, in both texts alike, with
the same scenarios untouched by the change.

## 2026-12-24: one-result work is built by the session (item 58ab030f)

Before is `da243f3c9`, after `ec213ace3`, one run per scenario and model at medium effort, `mid` `p1`, `p6`, `p8`, `p9`.

| side | Sonnet | Opus |
| --- | --- | --- |
| before | 15/15 | 14/15 |
| after | 15/15 | 14/15 |

Opus misses `p6-rules-missing` (one agent per item) on both sides. No probe holds a one-result plan, so that route is not measured here. `p2` to `p5`, `p7`, `early` and `compact-noskill` not run.
