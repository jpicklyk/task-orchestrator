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
