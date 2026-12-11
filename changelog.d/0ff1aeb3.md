### Plugin

- **`protocol.orchestrator` gains rule 6: report each milestone and schedule your own check-in.** An orchestrator reports a run started or finished, a PR opened, a CI result, a merge and anything that needs the user to whoever launched it, and before ending a turn while background work runs it schedules its own check-in instead of waiting on background events. The rule's Claude section names the tools and says the PR monitor does not report merges, so the scheduled check-in catches them.
