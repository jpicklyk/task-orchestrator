### Plugin

- **The orchestration core states the Agent label rule.** Every orchestrator session now starts with the one-sentence rule that an Agent `description` begins with its label (`<seat>:<short>`, `<seat>-a<n>:<short>` for a fix, `research:<topic>`, `retrospective:<run short id>`) and ends with ` [<model>/<effort>]`, so the rule survives a compaction that drops the `orchestrate` skill text.
- **A standing drift eval for the orchestrator.** `evals/orchestrate` role-plays an orchestrator at turn 3, 12 and 24 and after a compaction with and without the skill re-attached, and grades labels, effort, fix dispatch and reports deterministically; it is maintainer tooling and nothing at runtime calls it.
