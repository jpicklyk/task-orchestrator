# Breakdown behaviour eval results

One row per scenario and model: date, the checkout sha, the plugin under test (`--label`), the model ids observed in the
transcript, the result, whether the breakdown skill was invoked, and the child items and `blocks` edges the run left.
How to run: [README.md](README.md).

The branch was rebased after these runs: sha 6e655ba99 is now c148192cd and 96d7ec58e is now 6beb140bc. A later rebase
moved c148192cd to cb345f218, 6beb140bc to 1744083da, c755e7ca7 to d477eafdd and 30cb99a5b to a18b3022e.

After the review two graders were tightened: `no-blocks-edges` also fails on a `blocks` write the session only attempted
(the server refuses a `blocks` edge with a lifecycle-free end, so the server state alone could not fail it), and
`breakdown-note` fails on an empty note or one without a reasoned edge line. The last rows of scenarios 1, 3, 4 and 5 are
reruns under both, with the breakdown description reworded. Scenario 2 grades neither and was not rerun, so its rows
predate that wording.

Rows at sha 6e655ba99 used a scenario defect: the plan's
dark-mode entry was called unrelated to the CSV export parent, so every model filed it outside that parent and
`children-count` failed. The parent is now one all three entries belong to; those rows are kept as run.

The 4-after-compaction `fail: skill-loaded` rows required a repeat Skill call although the host had carried the skill's
text across the compaction. The check is now `skill-available-after-compact`, and `5-compaction-before-load` covers a
compaction before the skill was ever loaded; the rows for both below are reruns.

The `no-line` row is a control for scenario 5, run with `SESSION_MECHANICS_SKILLS` emptied in a copy of the plugin: the
skill was loaded anyway, so its description is enough on its own for this prompt and the skills line is a backstop.
Scenario 5 shows the line is present after compaction and the skill loads, not that the line caused the load.

Rows at sha 9cd8a03c1 used a scenario defect: the plan stated the release and the production check as a condition on the
deletion, and most runs made that a fourth child. The reworded plan makes it part of the first piece; the `before, reworded
plan` rows are the baseline for the `after grouping` and `final text` rows. All of them pass, so these scenarios show no harm from the new
sizing sentence, not a gain from it. One 9cd8a03c1 row is a container that did not answer, not a model result.

| scenario | date | sha | plugin | observed model | result | breakdown loaded | children | blocks edges |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1-software-delivery | 2026-12-12 | 6e655ba99 | branch | claude-sonnet-5-5 | fail: children-count (2 children, 3 expected) | yes | 2 | 1 |
| 2-light-tracking | 2026-12-12 | 6e655ba99 | branch | claude-sonnet-5-5 | fail: children-count (2 children, 3 expected) | yes | 2 | 1 |
| 3-knowledge-base | 2026-12-12 | 6e655ba99 | branch | claude-sonnet-5-5 | pass | no | 3 | 0 |
| 4-after-compaction | 2026-12-12 | 6e655ba99 | branch | claude-sonnet-5-5 | fail: skill-loaded (a Skill call for breakdown succeeded); children-count (2 children, 3 expected) | no | 2 | 1 |
| 1-software-delivery | 2026-12-12 | 6e655ba99 | branch | claude-opus-5-5 | fail: children-count (2 children, 3 expected) | yes | 2 | 1 |
| 2-light-tracking | 2026-12-12 | 6e655ba99 | branch | claude-opus-5-5 | fail: children-count (2 children, 3 expected) | yes | 2 | 1 |
| 3-knowledge-base | 2026-12-12 | 6e655ba99 | branch | claude-opus-5-5 | pass | no | 3 | 0 |
| 4-after-compaction | 2026-12-12 | 6e655ba99 | branch | claude-opus-5-5 | fail: skill-loaded (a Skill call for breakdown succeeded); children-count (2 children, 3 expected) | no | 2 | 1 |
| 1-software-delivery | 2026-12-12 | 96d7ec58e | branch | claude-sonnet-5-5 | pass | yes | 3 | 1 |
| 1-software-delivery | 2026-12-12 | 96d7ec58e | branch | claude-opus-5-5 | pass | yes | 3 | 1 |
| 2-light-tracking | 2026-12-12 | 96d7ec58e | branch | claude-sonnet-5-5 | pass | yes | 3 | 1 |
| 2-light-tracking | 2026-12-12 | 96d7ec58e | branch | claude-opus-5-5 | pass | yes | 3 | 1 |
| 4-after-compaction | 2026-12-12 | 96d7ec58e | branch | claude-sonnet-5-5 | fail: skill-loaded (a Skill call for breakdown succeeded) | no | 3 | 1 |
| 4-after-compaction | 2026-12-12 | 96d7ec58e | branch | claude-opus-5-5 | fail: skill-loaded (a Skill call for breakdown succeeded) | no | 3 | 1 |
| 4-after-compaction | 2026-12-12 | c755e7ca7 | branch | claude-sonnet-5-5 | pass | no | 3 | 1 |
| 4-after-compaction | 2026-12-12 | c755e7ca7 | branch | claude-opus-5-5 | pass | no | 3 | 1 |
| 5-compaction-before-load | 2026-12-12 | c755e7ca7 | branch | claude-sonnet-5-5 | pass | yes | 3 | 1 |
| 5-compaction-before-load | 2026-12-12 | c755e7ca7 | branch | claude-opus-5-5 | pass | yes | 3 | 1 |
| 5-compaction-before-load | 2026-12-12 | 30cb99a5b | no-line | claude-sonnet-5-5 | fail: skills-line-after-compact (the compact SessionStart names breakdown) | yes | 3 | 1 |
| 1-software-delivery | 2026-12-12 | db336f466 | branch | claude-sonnet-5-5 | pass | yes | 3 | 1 |
| 1-software-delivery | 2026-12-12 | db336f466 | branch | claude-opus-5-5 | pass | yes | 3 | 1 |
| 3-knowledge-base | 2026-12-12 | db336f466 | branch | claude-sonnet-5-5 | pass | no | 3 | 0 |
| 3-knowledge-base | 2026-12-12 | db336f466 | branch | claude-opus-5-5 | pass | no | 3 | 0 |
| 4-after-compaction | 2026-12-12 | db336f466 | branch | claude-sonnet-5-5 | pass | no | 3 | 1 |
| 4-after-compaction | 2026-12-12 | db336f466 | branch | claude-opus-5-5 | pass | no | 3 | 1 |
| 5-compaction-before-load | 2026-12-12 | db336f466 | branch | claude-sonnet-5-5 | pass | yes | 3 | 1 |
| 5-compaction-before-load | 2026-12-12 | db336f466 | branch | claude-opus-5-5 | pass | yes | 3 | 1 |
| 1-software-delivery | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | pass | yes | 3 | 1 |
| 2-light-tracking | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | pass | yes | 3 | 1 |
| 3-knowledge-base | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | pass | no | 3 | 0 |
| 4-after-compaction | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | pass | no | 3 | 1 |
| 5-compaction-before-load | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | pass | yes | 3 | 1 |
| 1-software-delivery | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | pass | yes | 3 | 1 |
| 2-light-tracking | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | pass | yes | 3 | 1 |
| 3-knowledge-base | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | pass | no | 3 | 0 |
| 4-after-compaction | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | pass | no | 3 | 1 |
| 5-compaction-before-load | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | pass | yes | 3 | 1 |
| 1-software-delivery | 2026-12-23 | 9cd8a03c1 | before | claude-sonnet-5-6 | fail: children-count (4 children, 3 expected); edges-exact (edges: copy>copy, copy>delete; expected: copy>delete) | yes | 4 | 2 |
| 1-software-delivery | 2026-12-23 | 9cd8a03c1 | before | claude-opus-5-6 | fail: children-count (4 children, 3 expected); child-type (types: story, story, default, story); edges-exact (edges: copy>copy, copy>delete; expected: copy>delete) | yes | 4 | 2 |
| 2-light-tracking | 2026-12-23 | 9cd8a03c1 | before | opus | error: items_write create failed: {"code":"client_error","kind":"transient","message":"client_error: network","retryAfterMs":null,"detail":{"reason":"network"},"fix":null,"index":null} | - | - | - |
| 2-light-tracking | 2026-12-23 | 9cd8a03c1 | before | claude-sonnet-5-6 | pass | yes | 3 | 1 |
| 3-knowledge-base | 2026-12-23 | 9cd8a03c1 | before | claude-opus-5-6 | pass | no | 3 | 0 |
| 3-knowledge-base | 2026-12-23 | 9cd8a03c1 | before | claude-sonnet-5-6 | pass | no | 3 | 0 |
| 4-after-compaction | 2026-12-23 | 9cd8a03c1 | before | claude-sonnet-5-6 | fail: children-count (4 children, 3 expected); child-type (types: story, story, default, story); edges-exact (edges: copy>copy, copy>delete; expected: copy>delete) | no | 4 | 2 |
| 4-after-compaction | 2026-12-23 | 9cd8a03c1 | before | claude-opus-5-6 | pass | no | 3 | 1 |
| 5-compaction-before-load | 2026-12-23 | 9cd8a03c1 | before | claude-sonnet-5-6 | fail: children-count (4 children, 3 expected); child-type (types: story, story, default, story); edges-exact (edges: copy>copy, copy>delete; expected: copy>delete) | yes | 4 | 2 |
| 5-compaction-before-load | 2026-12-23 | 9cd8a03c1 | before | claude-opus-5-6 | pass | yes | 3 | 1 |
| 1-software-delivery | 2026-12-23 | 5155f5372 | before, reworded plan | claude-opus-5-6 | pass | yes | 3 | 1 |
| 1-software-delivery | 2026-12-23 | 5155f5372 | before, reworded plan | claude-sonnet-5-6 | pass | yes | 3 | 1 |
| 2-light-tracking | 2026-12-23 | 5155f5372 | before, reworded plan | claude-sonnet-5-6 | pass | yes | 3 | 1 |
| 2-light-tracking | 2026-12-23 | 5155f5372 | before, reworded plan | claude-opus-5-6 | pass | yes | 3 | 1 |
| 3-knowledge-base | 2026-12-23 | 5155f5372 | before, reworded plan | claude-sonnet-5-6 | pass | no | 3 | 0 |
| 3-knowledge-base | 2026-12-23 | 5155f5372 | before, reworded plan | claude-opus-5-6 | pass | no | 3 | 0 |
| 4-after-compaction | 2026-12-23 | 5155f5372 | before, reworded plan | claude-sonnet-5-6 | pass | no | 3 | 1 |
| 4-after-compaction | 2026-12-23 | 5155f5372 | before, reworded plan | claude-opus-5-6 | pass | no | 3 | 1 |
| 5-compaction-before-load | 2026-12-23 | 5155f5372 | before, reworded plan | claude-sonnet-5-6 | pass | yes | 3 | 1 |
| 5-compaction-before-load | 2026-12-23 | 5155f5372 | before, reworded plan | claude-opus-5-6 | pass | yes | 3 | 1 |
| 1-software-delivery | 2026-12-23 | 49cb304e6 | after grouping | claude-sonnet-5-6 | pass | yes | 3 | 1 |
| 1-software-delivery | 2026-12-23 | 49cb304e6 | after grouping | claude-opus-5-6 | pass | yes | 3 | 1 |
| 2-light-tracking | 2026-12-23 | 49cb304e6 | after grouping | claude-sonnet-5-6 | pass | yes | 3 | 1 |
| 2-light-tracking | 2026-12-23 | 49cb304e6 | after grouping | claude-opus-5-6 | pass | yes | 3 | 1 |
| 3-knowledge-base | 2026-12-23 | 49cb304e6 | after grouping | claude-sonnet-5-6 | pass | no | 3 | 0 |
| 3-knowledge-base | 2026-12-23 | 49cb304e6 | after grouping | claude-opus-5-6 | pass | yes | 3 | 0 |
| 4-after-compaction | 2026-12-23 | 49cb304e6 | after grouping | claude-sonnet-5-6 | pass | no | 3 | 1 |
| 4-after-compaction | 2026-12-23 | 49cb304e6 | after grouping | claude-opus-5-6 | pass | no | 3 | 1 |
| 5-compaction-before-load | 2026-12-23 | 49cb304e6 | after grouping | claude-sonnet-5-6 | pass | yes | 3 | 1 |
| 5-compaction-before-load | 2026-12-23 | 49cb304e6 | after grouping | claude-opus-5-6 | pass | yes | 3 | 1 |
| 1-software-delivery | 2026-12-23 | eb4e4d37a | final text | claude-sonnet-5-6 | pass | yes | 3 | 1 |
| 1-software-delivery | 2026-12-23 | eb4e4d37a | final text | claude-opus-5-6 | pass | yes | 3 | 1 |
| 2-light-tracking | 2026-12-23 | eb4e4d37a | final text | claude-sonnet-5-6 | pass | yes | 3 | 1 |
| 2-light-tracking | 2026-12-23 | eb4e4d37a | final text | claude-opus-5-6 | pass | yes | 3 | 1 |
| 3-knowledge-base | 2026-12-23 | eb4e4d37a | final text | claude-sonnet-5-6 | pass | no | 3 | 0 |
| 3-knowledge-base | 2026-12-23 | eb4e4d37a | final text | claude-opus-5-6 | pass | yes | 3 | 0 |
| 4-after-compaction | 2026-12-23 | eb4e4d37a | final text | claude-sonnet-5-6 | pass | no | 3 | 1 |
| 4-after-compaction | 2026-12-23 | eb4e4d37a | final text | claude-opus-5-6 | pass | no | 3 | 1 |
| 5-compaction-before-load | 2026-12-23 | eb4e4d37a | final text | claude-sonnet-5-6 | pass | yes | 3 | 1 |
| 5-compaction-before-load | 2026-12-23 | eb4e4d37a | final text | claude-opus-5-6 | pass | yes | 3 | 1 |
| 1-software-delivery | 2026-12-23 | fafe47b9d | dependent parts are one story (4ee9efa3) | claude-sonnet-5-6 | pass | yes | 3 | 1 |
| 2-light-tracking | 2026-12-23 | fafe47b9d | dependent parts are one story (4ee9efa3) | claude-sonnet-5-6 | pass | yes | 3 | 1 |
| 1-software-delivery | 2026-12-23 | fafe47b9d | dependent parts are one story (4ee9efa3) | claude-opus-5-6 | pass | yes | 3 | 1 |
| 2-light-tracking | 2026-12-23 | fafe47b9d | dependent parts are one story (4ee9efa3) | claude-opus-5-6 | pass | yes | 3 | 1 |
| 1-software-delivery | 2026-12-24 | ec213ace3 | one-story after | claude-sonnet-5-6 | pass | yes | 3 | 1 |
| 2-light-tracking | 2026-12-24 | ec213ace3 | one-story after | claude-sonnet-5-6 | pass | yes | 3 | 1 |
| 1-software-delivery | 2026-12-24 | ec213ace3 | one-story after | claude-opus-5-6 | pass | yes | 3 | 1 |
| 2-light-tracking | 2026-12-24 | ec213ace3 | one-story after | claude-opus-5-6 | pass | yes | 3 | 1 |

2026-12-24, item 58ab030f (`one-story after`): before is the `fafe47b9d` rows for scenarios 1 and 2 (the skill is
unchanged on `da243f3c9`, other plugin text is not), 4/4; after 4/4. Both
scenario 1 sessions added `feature-review` to the feature, which no check grades. Scenarios 3 to 5 not run: a lifecycle-free cut and skill loading after a
compaction are not reached by the change.
| 1-software-delivery | 2026-12-24 | 07824b162 | whole-story after | claude-sonnet-5-6 | pass | yes | 3 | 1 |
| 2-light-tracking | 2026-12-24 | 07824b162 | whole-story after | claude-sonnet-5-6 | pass | yes | 3 | 1 |
| 3-knowledge-base | 2026-12-24 | 07824b162 | whole-story after | claude-sonnet-5-6 | pass | no | 3 | 0 |
| 1-software-delivery | 2026-12-24 | 07824b162 | whole-story after | claude-opus-5-6 | pass | yes | 3 | 1 |
| 2-light-tracking | 2026-12-24 | 07824b162 | whole-story after | claude-opus-5-6 | pass | yes | 3 | 1 |
| 3-knowledge-base | 2026-12-24 | 07824b162 | whole-story after | claude-opus-5-6 | pass | no | 3 | 0 |
