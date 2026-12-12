# check-remote-first

1. **Check the remote before sizing or planning.** Fetch it and search its default branch's log and tree by the item's subject for work that does what was asked. Found: stop and report the commit. Not found: open your note or report with `remote head <sha>: work not merged`. Fetch failed: say so and use your remote-tracking ref, naming its sha. No remote: say so and skip it.

## claude:

- A director has a background agent run this check.
