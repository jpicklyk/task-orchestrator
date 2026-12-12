# Breakdown behaviour eval results

One row per scenario and model: date, the checkout sha, the plugin under test (`--label`), the model ids observed in the
transcript, the result, whether the breakdown skill was invoked, and the child items and `blocks` edges the run left.
How to run: [README.md](README.md).

Rows at sha 6e655ba99 used a scenario defect: the plan's
dark-mode entry was called unrelated to the CSV export parent, so every model filed it outside that parent and
`children-count` failed. The parent is now one all three entries belong to; those rows are kept as run.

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
