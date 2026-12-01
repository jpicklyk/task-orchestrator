# feature-closure

A feature closes through one review of the whole, not through the reviews of its parts.

1. **One review of the merged result.** A parent with two or more children whose schema has a review phase is reviewed once, in review, after every child is terminal; that review judges the merged result of the children. A parent with one child follows the project's own finalization.
2. **Every finding is disposed.** Each finding of that review gets one line in the parent's `orchestrator-confirmation` (its guidance gives the line form). A blocking finding is disposed only as fixed.
3. **Fixes are re-checked.** Re-check fixes as rule `orchestration-discipline` point 3 says.
4. **No cascade to terminal.** A parent in review never cascades to terminal. The orchestrator completes it explicitly once the review passes and every finding is disposed.

## claude:

- Complete the parent with `advance` `transition` trigger `complete`.
