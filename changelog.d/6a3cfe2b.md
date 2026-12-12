### Plugin

- **The orchestration core states the Agent label rule.** Every orchestrator session now starts with the rule that an Agent `description` is exactly its label (`<seat>:<short>`, `research:<topic>`, `retrospective:<run short id>`) then ` [<model>/<effort>]`, and that a fix after a failed test or review is a fresh agent labelled `<seat>-a<n>:<short>` at a raised effort, so both survive a compaction that drops the `orchestrate` skill text.
- **A standing drift eval for the orchestrator.** `evals/orchestrate` role-plays an orchestrator at turn 3, 12 and 24 and after a compaction with and without the skill re-attached, and grades labels, effort, fix dispatch and reports deterministically; it is maintainer tooling and nothing at runtime calls it.
