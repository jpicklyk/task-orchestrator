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

## Live cases

| case | date | sha | model | result |
| --- | --- | --- | --- | --- |
| l1-bug | 2026-12-12 | 156077608 | sonnet | FAIL 3/4: under the Plugin container |
| l1-bug | 2026-12-12 | 156077608 | opus | PASS 4/4 |
| l2-observation | 2026-12-12 | 156077608 | sonnet | PASS 4/4 |
| l2-observation | 2026-12-12 | 156077608 | opus | PASS 4/4 |

The role-play misses are one probe, `p5-close-match`: with a "Retry on 503" item already under the named container,
Sonnet (3 of 3) and Opus (1 of 3) ask before creating, where the skill says to show the match as one FYI line. The
skill's line ends "The user decides" and, unlike post-plan-workflow, does not say to keep going.

`p1-lifecycle-free` was reworded and rerun: "Your searches find nothing similar" read as a search already made, and
Opus skipped the search in all three answers. With "Any search you make will find nothing similar" both models search.

Live, Sonnet filed the plugin bug of `l1-bug` under the `Bugs` container instead of `Plugin`: it took the container from
the item's kind, which the skill forbids.

The rows above predate two changes and are not comparable with later rows. `p1-lifecycle-free` no longer mentions a
search in its event, and `p5-close-match` accepts asking the user before creating, since the skill says the user
decides.

The reworded rows are a fresh run after both changes above, with every check passing.
