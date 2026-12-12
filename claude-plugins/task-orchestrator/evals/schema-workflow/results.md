# schema-workflow skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios and runs it
was read from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 5c2cf48d1 | early (with skill) | 3 | 12/12 | 12/12 |
| 2026-12-12 | 5c2cf48d1 | mid (with skill) | 3 | 30/30 | 30/30 |
| 2026-12-12 | 5c2cf48d1 | compact-noskill | 3 | 6/12 | 3/12 |
| 2026-12-12 | 5c2cf48d1 | mid, regraded | 3 | 28/30 | 29/30 |
| 2026-12-12 | 7c9967441 | early (with skill) | 3 | 12/12 | 12/12 |
| 2026-12-12 | 7c9967441 | mid (with skill) | 3 | 30/30 | 30/30 |
| 2026-12-12 | 7c9967441 | compact-noskill | 3 | 6/12 | 5/12 |
| 2026-12-12 | 7c9967441 | compact-injected, line without schema-workflow (confounded) | 3 | 0/12 | 0/12 |
| 2026-12-12 | c9d9d682b | compact-injected, line with schema-workflow (confounded) | 3 | 6/12 | 0/12 |
| 2026-12-12 | 7c9967441 | compact-injected, line without schema-workflow | 3 | 2/12 | 0/12 |
| 2026-12-12 | c9d9d682b | compact-injected, line with schema-workflow | 3 | 12/12 | 4/12 |

The `7c9967441` rows were run at `9a5e54b0d`, the pull request head that `7c9967441` squashed with the same tree.

In the regraded row, the misses are `p3-rule-pointer`: the answer passes a `keys` list to the `config` rules read,
which the grader no longer credits.

Confounded rows: the condition sent `skills_available: false`, so `runner.md` step 3 forbade the load it measures, and
the order check failed the `config` `rules` fetch the injected block asks for. Kept for the record; do not compare.

The two later `compact-injected` rows differ in one line of the system prompt, the orchestrator skills line. Read by hand:

- Sonnet loads `schema-workflow` in one of six runs without the name on the line and in all six with it.
- Opus loads it in no run without the name and in two of six with it. In the other four it reads the item, moves it or
  dispatches without loading it.
