# Lane budgets

Status: target (proposed, not built).

A lane budget would cap how many runs one lane holds at once. A project would set it with `lane_budgets:` in its config,
and the server would refuse a run that exceeds it.
