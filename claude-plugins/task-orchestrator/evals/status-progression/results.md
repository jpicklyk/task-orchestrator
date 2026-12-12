# status-progression skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 5c2cf48d1 | early (with skill) | 3 | 18/18 | 18/18 |
| 2026-12-12 | 5c2cf48d1 | mid (with skill) | 3 | 36/36 | 36/36 |
| 2026-12-12 | 5c2cf48d1 | compact-noskill | 3 | 18/18 | 18/18 |

Every check passes, with or without the skill in context: these probes show the text does not lead the models wrong,
but not that the decisions depend on it. A compaction condition that passes without the text cannot show a loss.
