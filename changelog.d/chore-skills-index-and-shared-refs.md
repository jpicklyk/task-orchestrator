### Plugin

- **Changed:** `status-progression`, `dependency-manager` and `batch-complete` are model-only and no longer appear as slash commands; Claude runs them when you ask in words ("why can't I advance this?", "what blocks this?", "close out this feature"). `run-audit` is user-only, so Claude no longer starts the costly audit on its own.
- **Changed:** the decision-loop, orchestrator-placement and layer-test references moved to `skills/_shared/`, and `skills/README.md` indexes every skill by class (entry, expert override, mechanics, engineering).
