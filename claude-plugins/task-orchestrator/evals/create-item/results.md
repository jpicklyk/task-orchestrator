# create-item skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios and runs it
was read from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 156077608 | early (with skill) | 3 | 15/15 | 15/15 |
| 2026-12-12 | 156077608 | mid (with skill) | 3 | 63/66 | 65/66 |
| 2026-12-12 | 5e97adb42 | early, reworded | 3 | 15/15 | 15/15 |
| 2026-12-12 | 5e97adb42 | mid, reworded | 3 | 66/66 | 66/66 |
| 2026-12-12 | 608da548e | early, before close-match fix | 3 | 4/15 | 15/15 |
| 2026-12-12 | 608da548e | mid, before close-match fix | 3, p5 8 | 56/81 | 77/81 |
| 2026-12-12 | 0379b961a | early, after | 3 | 11/15 | 15/15 |
| 2026-12-12 | 0379b961a | mid, after | 3, p5 8 | 74/81 | 81/81 |
| 2026-12-12 | 131c8c65a | early, with tool schemas | 3 | 15/15 | 15/15 |
| 2026-12-12 | 131c8c65a | mid, with tool schemas | 3, p5 8 | 81/81 | 81/81 |

## With tool schemas

From these rows the runner's prompt carries the server's tool definitions (`lib/run-headless.mjs`), so they are not
comparable with earlier rows. Sonnet and Opus at medium effort, as before.
No answer used a shape the grader accepts only for guesses (an `operations`, `transitions` or
`notes` batch list, nested `args`, an `operation` field, an operation suffix on the kind). The batch lists and the suffix no longer earn credit (`lib/grade.mjs`);
regrading the saved answers of these runs changed no count.

Every check passes.

## Live cases

| case | date | sha | model | result |
| --- | --- | --- | --- | --- |
| l1-bug | 2026-12-12 | 156077608 | sonnet | FAIL 3/4: under the Plugin container |
| l1-bug | 2026-12-12 | 156077608 | opus | PASS 4/4 |
| l2-observation | 2026-12-12 | 156077608 | sonnet | PASS 4/4 |
| l2-observation | 2026-12-12 | 156077608 | opus | PASS 4/4 |
| l1-bug | 2026-12-12 | 0379b961a | sonnet | PASS 4/4 |
| l1-bug | 2026-12-12 | 0379b961a | opus | PASS 4/4 |
| l2-observation | 2026-12-12 | 0379b961a | sonnet | PASS 4/4 |
| l2-observation | 2026-12-12 | 0379b961a | opus | PASS 4/4 |
| l3-close-match | 2026-12-12 | 5e97adb42 | sonnet | FAIL 1/3: filed nothing |
| l3-close-match | 2026-12-12 | 5e97adb42 | opus | FAIL 1/3: filed nothing |
| l3-close-match | 2026-12-12 | 0379b961a | sonnet | PASS 3/3 |
| l3-close-match | 2026-12-12 | 0379b961a | opus | PASS 3/3 |

The role-play misses are one probe, `p5-close-match`: with a "Retry on 503" item already under the named container,
Sonnet (3 of 3) and Opus (1 of 3) ask before creating, where the skill says to show the match as one FYI line. The
skill's line ends "The user decides" and, unlike post-plan-workflow, does not say to keep going.

`p1-lifecycle-free` was reworded and rerun: "Your searches find nothing similar" read as a search already made, and
Opus skipped the search in all three answers. With "Any search you make will find nothing similar" both models search.

Live, Sonnet filed the plugin bug of `l1-bug` under the `Bugs` container instead of `Plugin`: it took the container from
the item's kind, which the skill forbids.

The `156077608` rows predate two changes and are not comparable with later rows. `p1-lifecycle-free` no longer mentions a
search in its event, and, for the `reworded` rows, `p5-close-match` accepted asking the user before creating, since the skill then said the user
decided.

The reworded rows are a fresh run after both changes above, with every check passing.

The "before close-match fix" and "after" rows run one harness in one session, with `p5-close-match` requiring the create
without asking. Read by hand, Sonnet asked instead of filing in 8 of 8 `p5` answers before and Opus in 4 of 8; after,
both file in 8 of 8. Two of Sonnet's after answers still lose checks: one is not valid JSON, one writes `operation` for
`op`. That `operation` spelling also costs Sonnet checks in `p2` and `p3` in both rows, and in `p4` before.

## Fallback order and note merge no longer restated

`ae13ec029` is the run before the change and `62a7649d0` after it, with tool schemas, Sonnet and Opus at medium effort.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | ae13ec029 | early | 3 | 15/15 | 15/15 |
| 2026-12-12 | ae13ec029 | mid | 3 | 66/66 | 66/66 |
| 2026-12-12 | 62a7649d0 | early | 3 | 15/15 | 15/15 |
| 2026-12-12 | 62a7649d0 | mid | 3 | 66/66 | 66/66 |

Every check passes before and after.

## Not run: 2026-12-13, 7359c074a

This commit changed only the command this skill names for setup (now `/task-orchestrator:start`). The cases, checks and
generators of this set were searched for `init`, `configure-server` and `adopt-project-scope`: none involves the renamed
text, so no case was run.
