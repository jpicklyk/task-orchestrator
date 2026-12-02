### Plugin

- **The planner prompt names the project's red-proof shapes.** When `run-profile.json` lists `redProofShapesWithoutOrchestrator`, the planner is told to write one of those values (alone or followed by `: <reason>`) as its `redProofShape`, since any other value asks the orchestrator for a red-proof turn. A project no longer needs a rule to teach its planner the values.
- **`implementation-standards` asks for the failing test on its own commit.** On a bug fix, the regression test is committed failing, before the fix, so the history shows it failing first.
