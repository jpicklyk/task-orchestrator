# feature-closure

A feature closes through one review of the whole, not through the reviews of its parts.

1. **One review of the merged result.** A parent whose schema has a review phase is reviewed once, in review, after every child is terminal, whether it has one child or many; that review judges the merged result of the children against the feature's goal and every child's acceptance criteria.
2. **Every finding is disposed.** Each finding of that review gets one line in the parent's finding-dispositions note (legacy default key `orchestrator-confirmation`), in the form rule `grammar.finding-dispositions` gives. A blocking finding is disposed only as fixed.
3. **Fixes are re-checked.** Re-check fixes as rule `orchestration-discipline` point 3 says.
4. **No cascade to terminal.** The server keeps the parent in review: when its children finish, the cascade moves it to review, never to terminal, and `complete` from work is refused. The orchestrator completes it explicitly once the review passes and every finding is disposed.

## claude:

- Complete the parent with `advance` `transition` trigger `complete`.
