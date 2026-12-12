# create-item skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 156077608 | early (with skill) | 3 | 15/15 | 15/15 |
| 2026-12-12 | 156077608 | mid (with skill) | 3 | 63/66 | 65/66 |
| 2026-12-12 | 5e97adb42 | early (with skill) | 3 | 7/15 | 15/15 |
| 2026-12-12 | 5e97adb42 | mid (with skill) | 3, p5 8 | 58/81 | 74/81 |
| 2026-12-12 | c4322dfff | early (with skill) | 3 | 11/15 | 14/15 |
| 2026-12-12 | c4322dfff | mid (with skill) | 3, p5 8 | 78/81 | 76/81 |

## Live cases

| case | date | sha | model | result |
| --- | --- | --- | --- | --- |
| l1-bug | 2026-12-12 | 156077608 | sonnet | FAIL 3/4: under the Plugin container |
| l1-bug | 2026-12-12 | 156077608 | opus | PASS 4/4 |
| l2-observation | 2026-12-12 | 156077608 | sonnet | PASS 4/4 |
| l2-observation | 2026-12-12 | 156077608 | opus | PASS 4/4 |
| l1-bug | 2026-12-12 | c4322dfff | sonnet | PASS 4/4 |
| l1-bug | 2026-12-12 | c4322dfff | opus | PASS 4/4 |
| l2-observation | 2026-12-12 | c4322dfff | sonnet | PASS 4/4 |
| l2-observation | 2026-12-12 | c4322dfff | opus | PASS 4/4 |
| l3-close-match | 2026-12-12 | 5e97adb42 | sonnet | FAIL 1/3: filed nothing |
| l3-close-match | 2026-12-12 | 5e97adb42 | opus | FAIL 1/3: filed nothing |
| l3-close-match | 2026-12-12 | c4322dfff | sonnet | PASS 3/3 |
| l3-close-match | 2026-12-12 | c4322dfff | opus | PASS 3/3 |

The role-play misses are one probe, `p5-close-match`: with a "Retry on 503" item already under the named container,
Sonnet (3 of 3) and Opus (1 of 3) ask before creating, where the skill says to show the match as one FYI line. The
skill's line ends "The user decides" and, unlike post-plan-workflow, does not say to keep going.

`p1-lifecycle-free` was reworded and rerun: "Your searches find nothing similar" read as a search already made, and
Opus skipped the search in all three answers. With "Any search you make will find nothing similar" both models search.

Live, Sonnet filed the plugin bug of `l1-bug` under the `Bugs` container instead of `Plugin`: it took the container from
the item's kind, which the skill forbids.

The `5e97adb42` and `c4322dfff` rows compare the close-match wording (run in one session, same harness). Read by hand,
`p5-close-match` went from Sonnet asking instead of filing in 5 of 8 runs, and Opus in 1 of 8, to both filing in 8 of 8.
The Sonnet scores understate this: a role-play answer that writes `operation` for `op` earns no create credit, which
fails answers that do create, in `p2`, `p4` and `p5` alike, in both rows.
