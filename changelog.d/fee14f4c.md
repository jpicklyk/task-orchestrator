### Plugin

- **A session and the planner check the remote before sizing or planning.** The orchestrate skill and the planner agent now fetch the remote and look in its default branch for work that already does what was asked, stopping with the commit when it is there. A director has a background agent run the check, and a failed fetch is reported and compared against the remote-tracking ref the session holds.
