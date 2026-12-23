# feature-closure

1. **One review of the merged result.** A parent with a review phase is reviewed once, after every child is terminal, against what the user asked for and what was learned; the goal and the children's criteria guide it, not limit it.
2. **Every finding is disposed.** Each gets one line in the parent's finding-dispositions note (legacy default key `orchestrator-confirmation`), in the `grammar.finding-dispositions` form; a blocking finding only as fixed.
3. **Complete it explicitly** once the review passes and every finding is disposed.

## claude:

- Complete it with `advance` `transition` trigger `complete`.
