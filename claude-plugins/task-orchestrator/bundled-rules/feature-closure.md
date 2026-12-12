# feature-closure

1. **One review of the merged result.** A parent whose schema has a review phase is reviewed once, after every child is terminal, against the feature's goal and every child's acceptance criteria.
2. **Every finding is disposed.** Each finding gets one line in the parent's finding-dispositions note (legacy default key `orchestrator-confirmation`), in the form rule `grammar.finding-dispositions` gives. A blocking finding is disposed only as fixed.
3. **Complete it explicitly** once the review passes and every finding is disposed: no cascade takes the parent to terminal.

## claude:

- Complete the parent with `advance` `transition` trigger `complete`.
